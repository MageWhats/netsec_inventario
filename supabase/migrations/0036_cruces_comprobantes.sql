-- =====================================================================
-- 0036: cruces de comprobantes contables con ventas y entradas
--
-- Un comprobante contable manual que toca a un cliente o a un proveedor se
-- puede cruzar con sus facturas: cada línea crédito a la 1305 (clientes) se
-- aplica a una o varias ventas a crédito de ese cliente, y cada línea débito
-- a la 2205 (proveedores), a entradas de ese proveedor. El cruce baja el
-- saldo de la venta en la cartera, o lo pendiente de pagar de la entrada,
-- igual que un abono o un pago. Sirve para cruzar anticipos, abonos
-- recibidos por otra vía, compensaciones…
-- - Lo cruzado no supera el valor de la línea ni el saldo de la factura.
-- - Anular el comprobante deshace sus cruces; editarlo los vuelve a aplicar.
-- - Una venta o entrada con cruces vigentes no se anula (primero se anula el
--   comprobante).
-- =====================================================================

create table public.cruces (
  id            uuid primary key default gen_random_uuid(),
  -- La línea del comprobante (al editarlo se borran sus líneas y con ellas sus cruces)
  asiento_id    uuid not null references public.asientos (id) on delete cascade,
  movimiento_id uuid not null references public.movimientos (id) on delete restrict,
  valor         numeric(14, 2) not null check (valor > 0),
  created_at    timestamptz not null default now(),
  unique (asiento_id, movimiento_id)
);

create index cruces_movimiento_idx on public.cruces (movimiento_id);

alter table public.cruces enable row level security;
create policy "contabilidad: lectura" on public.cruces
  for select to authenticated using ((select public.ver_contabilidad()));
revoke insert, update, delete, truncate on public.cruces from anon, authenticated;
revoke all on public.cruces from anon;

create trigger auditoria_cruces
  after insert or update or delete on public.cruces
  for each row execute function public.registrar_auditoria();

-- Lo cruzado con una venta o una entrada por comprobantes vigentes
create or replace function public._cruzado(p_movimiento_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(x.valor), 0)
  from public.cruces x
  join public.asientos a on a.id = x.asiento_id
  join public.comprobantes c on c.id = a.comprobante_id
  where x.movimiento_id = p_movimiento_id and c.anulado_at is null;
$$;

revoke execute on function public._cruzado from public, anon;
grant execute on function public._cruzado to authenticated;

-- ---------------------------------------------------------------------
-- Cartera (0024): el saldo de cada venta descuenta lo cruzado
-- ---------------------------------------------------------------------
create or replace view public.cartera
with (security_invoker = true) as
select
  m.id,
  m.numero,
  m.fecha,
  m.vence,
  m.cliente_id,
  c.nombre as cliente_nombre,
  m.referencia,
  t.total,
  d.devuelto,
  p.pagado,
  (t.total - d.devuelto - p.pagado - p.retenido - n.credito + n.debito - x.cruzado)::numeric(14, 2) as saldo,
  greatest(current_date - m.vence, 0)                as dias_vencida,
  p.retenido,
  n.credito as notas_credito,
  n.debito as notas_debito,
  x.cruzado
from public.movimientos m
left join public.clientes c on c.id = m.cliente_id
cross join lateral (
  select coalesce(sum(mi.cantidad * coalesce(mi.precio_unitario, 0)), 0)::numeric(14, 2) as total
  from public.movimiento_items mi
  where mi.movimiento_id = m.id
) t
cross join lateral (
  select coalesce(sum(di.cantidad * coalesce((
    select sum(vi.cantidad * coalesce(vi.precio_unitario, 0)) / nullif(sum(vi.cantidad), 0)
    from public.movimiento_items vi
    where vi.movimiento_id = m.id and vi.producto_id = di.producto_id
  ), 0)), 0)::numeric(14, 2) as devuelto
  from public.movimientos dm
  join public.movimiento_items di on di.movimiento_id = dm.id
  where dm.movimiento_origen_id = m.id
) d
cross join lateral (
  select coalesce(sum(pg.valor), 0)::numeric(14, 2) as pagado,
         coalesce(sum(pg.retencion), 0)::numeric(14, 2) as retenido
  from public.pagos pg
  where pg.movimiento_id = m.id and pg.anulado_at is null
) p
cross join lateral (
  select coalesce(sum(nv.valor) filter (where nv.tipo = 'credito'), 0)::numeric(14, 2) as credito,
         coalesce(sum(nv.valor) filter (where nv.tipo = 'debito'), 0)::numeric(14, 2) as debito
  from public.notas_venta nv
  where nv.movimiento_id = m.id and nv.anulado_at is null
) n
cross join lateral (
  select public._cruzado(m.id) as cruzado
) x
where m.credito and m.anulado_at is null and (select public.ver_costos());

-- ---------------------------------------------------------------------
-- Lo que falta por cobrar de una venta o por pagar de una entrada (para cruzar)
-- ---------------------------------------------------------------------
create or replace function public._saldo_por_cruzar(p_mov public.movimientos)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case p_mov.tipo
    when 'salida' then (select saldo from public.cartera where id = p_mov.id)
    when 'entrada' then public._por_pagar_entrada(p_mov.id) - public._cruzado(p_mov.id) - coalesce((
      select sum(valor) from public.egresos where movimiento_id = p_mov.id and anulado_at is null
    ), 0)
  end;
$$;

revoke execute on function public._saldo_por_cruzar from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Aplica los cruces de las líneas de un comprobante ya insertadas
--   p_lineas[n].aplicaciones: [{"movimiento_id": uuid, "valor": n}, ...]
-- ---------------------------------------------------------------------
create or replace function public._aplicar_cruces(p_comprobante_id uuid, p_lineas jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_linea     jsonb;
  v_n         integer;
  v_app       jsonb;
  v_asiento   public.asientos;
  v_mov       public.movimientos;
  v_valor     numeric;
  v_total     numeric;
  v_saldo     numeric;
  v_etiqueta  text;
begin
  for v_linea, v_n in select e, n from jsonb_array_elements(p_lineas) with ordinality as x (e, n) loop
    continue when jsonb_typeof(v_linea -> 'aplicaciones') is distinct from 'array'
      or jsonb_array_length(v_linea -> 'aplicaciones') = 0;
    select * into v_asiento from public.asientos where comprobante_id = p_comprobante_id and linea = v_n;
    v_total := 0;

    for v_app in select * from jsonb_array_elements(v_linea -> 'aplicaciones') loop
      v_valor := round(coalesce((v_app ->> 'valor')::numeric, 0), 2);
      if v_valor <= 0 then
        raise exception 'Línea %: el valor que se cruza debe ser mayor que cero', v_n;
      end if;
      select * into v_mov from public.movimientos where id = (v_app ->> 'movimiento_id')::uuid for update;
      if not found or v_mov.anulado_at is not null then
        raise exception 'Línea %: la factura no existe o está anulada', v_n;
      end if;
      v_etiqueta := 'Net' || public.serie_movimiento(v_mov.tipo) || '-' || lpad(v_mov.numero::text, 6, '0');

      if v_mov.tipo = 'salida' then
        if not v_mov.credito then
          raise exception 'Línea %: la venta % es de contado: no tiene saldo por cobrar', v_n, v_etiqueta;
        end if;
        if v_asiento.cuenta not like '1305%' or v_asiento.credito = 0 then
          raise exception 'Línea %: una venta se cruza con una línea crédito a clientes (1305)', v_n;
        end if;
        if v_asiento.cliente_id is distinct from v_mov.cliente_id then
          raise exception 'Línea %: la venta % es de otro cliente', v_n, v_etiqueta;
        end if;
      elsif v_mov.tipo = 'entrada' then
        if v_asiento.cuenta not like '2205%' or v_asiento.debito = 0 then
          raise exception 'Línea %: una entrada se cruza con una línea débito a proveedores (2205)', v_n;
        end if;
        if v_asiento.proveedor_id is distinct from v_mov.proveedor_id then
          raise exception 'Línea %: la entrada % es de otro proveedor', v_n, v_etiqueta;
        end if;
      else
        raise exception 'Línea %: solo se cruzan ventas a crédito y entradas', v_n;
      end if;

      v_saldo := public._saldo_por_cruzar(v_mov);
      if v_valor > coalesce(v_saldo, 0) then
        raise exception 'Línea %: a % le quedan % por cruzar', v_n, v_etiqueta, to_char(coalesce(v_saldo, 0), 'FM999G999G999G990D00');
      end if;
      v_total := v_total + v_valor;
      if v_total > v_asiento.debito + v_asiento.credito then
        raise exception 'Línea %: lo cruzado supera el valor de la línea', v_n;
      end if;
      insert into public.cruces (asiento_id, movimiento_id, valor) values (v_asiento.id, v_mov.id, v_valor);
    end loop;
  end loop;
end;
$$;

revoke execute on function public._aplicar_cruces from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Comprobantes manuales: registrar (0022) y editar (0030) aplican los cruces
-- ---------------------------------------------------------------------
create or replace function public.registrar_comprobante(
  p_tipo        text,
  p_fecha       date,
  p_descripcion text,
  p_lineas      jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid;
  v_inicio date;
begin
  if not public.lleva_contabilidad() then
    raise exception 'Solo la contadora o un administrador registran comprobantes' using errcode = '42501';
  end if;
  if not exists (select 1 from public.tipos_comprobante where codigo = p_tipo and manual) then
    raise exception 'Tipo de comprobante inválido';
  end if;
  if char_length(btrim(coalesce(p_descripcion, ''))) < 3 then
    raise exception 'Describe el comprobante';
  end if;

  perform public._periodo_abierto(p_fecha);

  if p_tipo = 'SI' then
    select fecha_inicio into v_inicio from public.configuracion_contable;
    if p_fecha <> v_inicio then
      raise exception 'Los saldos iniciales van con la fecha de arranque (%)', to_char(v_inicio, 'DD/MM/YYYY');
    end if;
    perform pg_advisory_xact_lock(hashtext('comprobantes.numero.SI'));
    if exists (select 1 from public.comprobantes where tipo = 'SI' and anulado_at is null and anula_id is null) then
      raise exception 'Ya hay un comprobante de saldos iniciales: anúlalo para registrar otro';
    end if;
  end if;

  insert into public.comprobantes (tipo, numero, fecha, descripcion, usuario_id)
  values (p_tipo, public._siguiente_comprobante(p_tipo), p_fecha, btrim(p_descripcion), auth.uid())
  returning id into v_id;

  perform public._insertar_asientos(v_id, p_lineas);
  perform public._aplicar_cruces(v_id, p_lineas);
  return v_id;
end;
$$;

create or replace function public.editar_comprobante(
  p_id          uuid,
  p_fecha       date,
  p_descripcion text,
  p_lineas      jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_comp   public.comprobantes;
  v_inicio date;
begin
  if not public.lleva_contabilidad() then
    raise exception 'Solo la contadora o un administrador editan comprobantes' using errcode = '42501';
  end if;
  select * into v_comp from public.comprobantes where id = p_id for update;
  if not found then
    raise exception 'El comprobante no existe';
  end if;
  if not exists (select 1 from public.tipos_comprobante where codigo = v_comp.tipo and manual) then
    raise exception 'Este comprobante lo generó un documento: se corrige editando o anulando el documento';
  end if;
  if v_comp.anulado_at is not null or v_comp.anula_id is not null then
    raise exception 'Un comprobante anulado o de anulación no se edita';
  end if;
  if char_length(btrim(coalesce(p_descripcion, ''))) < 3 then
    raise exception 'Describe el comprobante';
  end if;
  perform public._periodo_abierto(v_comp.fecha);
  perform public._periodo_abierto(p_fecha);
  if v_comp.tipo = 'SI' then
    select fecha_inicio into v_inicio from public.configuracion_contable;
    if p_fecha <> v_inicio then
      raise exception 'Los saldos iniciales van con la fecha de arranque (%)', to_char(v_inicio, 'DD/MM/YYYY');
    end if;
  end if;
  if exists (
    select 1 from public.extracto_lineas l join public.asientos a on a.id = l.asiento_id where a.comprobante_id = p_id
  ) then
    raise exception 'El comprobante tiene líneas conciliadas con un extracto bancario: desconcílialas primero';
  end if;

  delete from public.asientos where comprobante_id = p_id;
  update public.comprobantes set fecha = p_fecha, descripcion = btrim(p_descripcion) where id = p_id;
  perform public._insertar_asientos(p_id, p_lineas);
  perform public._aplicar_cruces(p_id, p_lineas);
  return p_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Entradas: lo pendiente de pagar descuenta lo cruzado (0035)
-- ---------------------------------------------------------------------
create or replace function public.pagar_entrada(
  p_movimiento_id       uuid,
  p_cuenta_tesoreria_id uuid,
  p_metodo              public.metodo_pago,
  p_valor               numeric default null,
  p_fecha               date default null,
  p_referencia          text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mov       public.movimientos;
  v_etiqueta  text;
  v_pendiente numeric;
  v_valor     numeric;
  v_egreso    uuid;
begin
  if not public.lleva_contabilidad() then
    raise exception 'Solo un administrador o la contadora registran pagos' using errcode = '42501';
  end if;
  select * into v_mov from public.movimientos where id = p_movimiento_id for update;
  if not found or v_mov.tipo <> 'entrada' then
    raise exception 'La entrada no existe';
  end if;
  if v_mov.anulado_at is not null then
    raise exception 'La entrada está anulada';
  end if;
  if v_mov.proveedor_id is null then
    raise exception 'La entrada no tiene proveedor: el pago se registra a nombre del proveedor';
  end if;

  v_pendiente := public._por_pagar_entrada(p_movimiento_id) - public._cruzado(p_movimiento_id) - coalesce((
    select sum(valor) from public.egresos where movimiento_id = p_movimiento_id and anulado_at is null
  ), 0);
  if v_pendiente <= 0 then
    raise exception 'La entrada ya está pagada';
  end if;
  v_valor := coalesce(round(p_valor, 2), v_pendiente);
  if v_valor > v_pendiente then
    raise exception 'El pago supera lo pendiente de la entrada (%)', to_char(v_pendiente, 'FM999G999G999G990D00');
  end if;

  v_etiqueta := 'Net' || public.serie_movimiento(v_mov.tipo) || '-' || lpad(v_mov.numero::text, 6, '0');
  v_egreso := public.registrar_egreso(
    p_fecha               => coalesce(p_fecha, public.hoy_colombia()),
    p_clase               => 'proveedor',
    p_cuenta_tesoreria_id => p_cuenta_tesoreria_id,
    p_valor               => v_valor,
    p_metodo              => p_metodo,
    p_concepto            => 'Pago de la entrada ' || v_etiqueta || coalesce(' (factura ' || v_mov.referencia || ')', ''),
    p_proveedor_id        => v_mov.proveedor_id,
    p_referencia          => p_referencia
  );
  update public.egresos set movimiento_id = p_movimiento_id where id = v_egreso;
  return v_egreso;
end;
$$;

create or replace function public.editar_entrada(
  p_movimiento_id uuid,
  p_items         jsonb,
  p_proveedor_id  uuid default null,
  p_bodega_id     uuid default null,
  p_referencia    text default null,
  p_notas         text default null,
  p_fecha         timestamptz default null,
  p_descuento     numeric default 0,
  p_flete         jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mov       public.movimientos;
  v_nuevo     public.movimientos;
  v_orden     public.ordenes_compra;
  v_mi        public.comprobantes;
  v_temp_id   uuid;
  v_unidades  uuid[];
  v_productos uuid[];
  v_pagado    numeric;
  v_valor     numeric;
  v_fecha     date;
  v_exceso    record;
  v_etiqueta  text;
  v_final     public.movimientos;
begin
  if not public.es_admin() then
    raise exception 'Solo un administrador puede editar entradas' using errcode = '42501';
  end if;
  select * into v_mov from public.movimientos where id = p_movimiento_id for update;
  if not found or v_mov.tipo <> 'entrada' then
    raise exception 'La entrada no existe';
  end if;
  if v_mov.anulado_at is not null then
    raise exception 'La entrada está anulada: no se puede editar';
  end if;
  v_etiqueta := 'NetE-' || lpad(v_mov.numero::text, 6, '0');

  -- Nada de la entrada puede haber salido
  if exists (
    select 1 from public.consumos_capa cc
    join public.capas_costo c on c.id = cc.capa_id
    join public.movimiento_items mi on mi.id = c.movimiento_item_id
    where mi.movimiento_id = p_movimiento_id
  ) then
    raise exception 'De la entrada % ya salió mercancía (ventas o ajustes, aunque se hayan anulado): no se puede editar', v_etiqueta;
  end if;
  v_unidades := array(select unidad_id from public.movimiento_items where movimiento_id = p_movimiento_id and unidad_id is not null);
  if exists (
    select 1 from public.unidades u
    where u.id = any(v_unidades)
      and (u.estado <> 'disponible'
        or exists (select 1 from public.movimiento_items o where o.unidad_id = u.id and o.movimiento_id <> p_movimiento_id))
  ) then
    raise exception 'Un serial de la entrada % ya se movió: no se puede editar', v_etiqueta;
  end if;
  if exists (select 1 from public.toma_seriales where unidad_id = any(v_unidades)) then
    raise exception 'Un serial de la entrada % se contó en una toma de inventario: no se puede editar', v_etiqueta;
  end if;

  -- Orden de compra: el proveedor es el de la orden
  if v_mov.orden_compra_id is not null then
    select * into v_orden from public.ordenes_compra where id = v_mov.orden_compra_id for update;
    if exists (
      select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
      where not exists (
        select 1 from public.orden_compra_items where orden_id = v_orden.id and producto_id = (e ->> 'producto_id')::uuid
      )
    ) then
      raise exception 'Solo se pueden recibir productos de la orden';
    end if;
    p_proveedor_id := v_orden.proveedor_id;
  end if;

  select coalesce(sum(valor), 0) into v_pagado
  from public.egresos where movimiento_id = p_movimiento_id and anulado_at is null;
  if v_pagado > 0 and p_proveedor_id is distinct from v_mov.proveedor_id then
    raise exception 'La entrada tiene pagos: para cambiar el proveedor anúlalos primero';
  end if;

  -- Su comprobante: el mes debe estar abierto y las líneas sin conciliar
  select * into v_mi from public.comprobantes where movimiento_id = p_movimiento_id and tipo = 'MI';
  if found then
    perform public._periodo_abierto(v_mi.fecha);
    if exists (
      select 1 from public.extracto_lineas l join public.asientos a on a.id = l.asiento_id where a.comprobante_id = v_mi.id
    ) then
      raise exception 'El comprobante de la entrada está conciliado con un extracto bancario: desconcílialo primero';
    end if;
  end if;

  -- Se quita lo anterior...
  v_productos := array(select distinct producto_id from public.movimiento_items where movimiento_id = p_movimiento_id);
  delete from public.capas_costo
  where movimiento_item_id in (select id from public.movimiento_items where movimiento_id = p_movimiento_id);
  delete from public.movimiento_items where movimiento_id = p_movimiento_id;
  delete from public.unidades where id = any(v_unidades);
  delete from public.entrada_descuentos where movimiento_id = p_movimiento_id;

  -- ...y se registra lo nuevo con las mismas validaciones, en una entrada provisional cuyas
  -- líneas pasan a la original (su número era el último de la serie y queda libre al borrarla)
  perform set_config('netsec.diferir_contabilidad', 'on', true);
  v_temp_id := public.registrar_entrada(
    p_items => p_items, p_proveedor_id => p_proveedor_id, p_bodega_id => p_bodega_id,
    p_referencia => p_referencia, p_notas => p_notas, p_fecha => coalesce(p_fecha, v_mov.fecha),
    p_descuento => p_descuento, p_flete => p_flete
  );
  perform set_config('netsec.diferir_contabilidad', 'off', true);

  select * into v_nuevo from public.movimientos where id = v_temp_id;
  update public.movimiento_items set movimiento_id = p_movimiento_id where movimiento_id = v_temp_id;
  update public.entrada_descuentos set movimiento_id = p_movimiento_id where movimiento_id = v_temp_id;
  delete from public.movimientos where id = v_temp_id;
  update public.movimientos
  set proveedor_id = v_nuevo.proveedor_id, bodega_id = v_nuevo.bodega_id, referencia = v_nuevo.referencia,
      notas = v_nuevo.notas, fecha = v_nuevo.fecha, descuento = v_nuevo.descuento, flete = v_nuevo.flete,
      flete_proveedor_id = v_nuevo.flete_proveedor_id, flete_cuenta_tesoreria_id = v_nuevo.flete_cuenta_tesoreria_id
  where id = p_movimiento_id;

  perform public._actualizar_costo_producto(x)
  from unnest(v_productos || array(select producto_id from public.movimiento_items where movimiento_id = p_movimiento_id)) x
  group by x;

  v_valor := public._valor_movimiento(p_movimiento_id);
  v_pagado := v_pagado + public._cruzado(p_movimiento_id);
  if public._por_pagar_entrada(p_movimiento_id) < v_pagado then
    raise exception 'Lo que se le debe al proveedor (%) queda por debajo de lo ya pagado (%): anula primero algún pago',
      to_char(public._por_pagar_entrada(p_movimiento_id), 'FM999G999G999G990D00'), to_char(v_pagado, 'FM999G999G999G990D00');
  end if;

  -- La orden: nada por encima de lo pedido, y se cierra o se reabre según lo recibido
  if v_orden.id is not null then
    select p.nombre, e.cantidad, e.recibido into v_exceso
    from public.orden_compra_items_estado e
    join public.productos p on p.id = e.producto_id
    where e.orden_id = v_orden.id and e.recibido > e.cantidad
    limit 1;
    if found then
      raise exception 'De "%" se pidieron % y se recibirían %: no se puede recibir más de lo pedido',
        v_exceso.nombre, v_exceso.cantidad, v_exceso.recibido;
    end if;
    if v_orden.estado in ('abierta', 'recibida') then
      update public.ordenes_compra
      set estado = case when exists (
            select 1 from public.orden_compra_items_estado where orden_id = v_orden.id and recibido < cantidad
          ) then 'abierta'::public.estado_orden_compra else 'recibida'::public.estado_orden_compra end,
          cerrada_at = case when exists (
            select 1 from public.orden_compra_items_estado where orden_id = v_orden.id and recibido < cantidad
          ) then null else coalesce(cerrada_at, now()) end
      where id = v_orden.id;
    end if;
  end if;

  -- El comprobante MI se recalcula conservando su número
  v_fecha := (v_nuevo.fecha at time zone 'America/Bogota')::date;
  if v_mi.id is null then
    perform public._contabilizar_movimiento(p_movimiento_id);
  else
    if not public._validar_fecha_arranque(v_fecha, 'movimientos') then
      raise exception 'La contabilidad no ha arrancado';
    end if;
    perform public._periodo_abierto(v_fecha);
    if v_valor = 0 then
      raise exception 'La entrada quedaría en cero: indica el costo de los productos';
    end if;
    if v_nuevo.proveedor_id is null and exists (
      select 1 from public.cuentas where codigo = public._cuenta('compras_por_pagar') and exige_tercero
    ) then
      raise exception 'La entrada % no tiene proveedor: indícalo para poder contabilizarla', v_etiqueta;
    end if;
    delete from public.asientos where comprobante_id = v_mi.id;
    update public.comprobantes set fecha = v_fecha, descripcion = 'Entrada ' || v_etiqueta where id = v_mi.id;
    select * into v_final from public.movimientos where id = p_movimiento_id;
    perform public._insertar_asientos(v_mi.id, public._lineas_mi_entrada(v_final, v_valor));
  end if;

  return p_movimiento_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Una venta o una entrada con cruces vigentes no se anula
-- ---------------------------------------------------------------------
create or replace function public._no_anular_con_cruces()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.anulado_at is not null and old.anulado_at is null and public._cruzado(new.id) > 0 then
    raise exception 'Tiene cruces con comprobantes contables: anula primero esos comprobantes';
  end if;
  return new;
end;
$$;

revoke execute on function public._no_anular_con_cruces from public, anon, authenticated;

create trigger movimientos_no_anular_con_cruces
  before update of anulado_at on public.movimientos
  for each row execute function public._no_anular_con_cruces();

-- ---------------------------------------------------------------------
-- Facturas pendientes de un cliente (ventas a crédito) o de un proveedor
-- (entradas) para cruzarlas en un comprobante. Al editar uno, sus propios
-- cruces cuentan como disponibles.
-- ---------------------------------------------------------------------
create or replace function public.facturas_por_cruzar(
  p_clase              text,
  p_tercero_id         uuid,
  p_excluir_comprobante uuid default null
)
returns table (id uuid, tipo public.tipo_movimiento, numero bigint, fecha timestamptz, referencia text, total numeric, saldo numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.ver_contabilidad() then
    raise exception 'No tienes permisos para ver la contabilidad' using errcode = '42501';
  end if;
  return query
  select m.id, m.tipo, m.numero, m.fecha, m.referencia,
    case m.tipo when 'salida' then public._valor_venta(m.id) else public._por_pagar_entrada(m.id) end,
    public._saldo_por_cruzar(m) + coalesce((
      select sum(x.valor) from public.cruces x join public.asientos a on a.id = x.asiento_id
      where x.movimiento_id = m.id and a.comprobante_id = p_excluir_comprobante
    ), 0)
  from public.movimientos m
  where m.anulado_at is null
    and ((p_clase = 'cliente' and m.tipo = 'salida' and m.credito and m.cliente_id = p_tercero_id)
      or (p_clase = 'proveedor' and m.tipo = 'entrada' and m.proveedor_id = p_tercero_id))
    and public._saldo_por_cruzar(m) + coalesce((
      select sum(x.valor) from public.cruces x join public.asientos a on a.id = x.asiento_id
      where x.movimiento_id = m.id and a.comprobante_id = p_excluir_comprobante
    ), 0) > 0
  order by m.fecha, m.numero;
end;
$$;

revoke execute on function public.facturas_por_cruzar from public, anon;
grant execute on function public.facturas_por_cruzar to authenticated;
