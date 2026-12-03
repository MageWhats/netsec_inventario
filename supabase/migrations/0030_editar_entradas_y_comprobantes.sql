-- =====================================================================
-- 0030: editar entradas y comprobantes manuales
--
-- Entradas: se editan sobre la misma entrada, que conserva su número
-- (NetE-000012): productos, cantidades, seriales, costos, descuentos,
-- proveedor, bodega, fecha, referencia y notas. Sus líneas, capas de costo
-- y seriales se reemplazan por los nuevos, y su comprobante MI se recalcula
-- conservando su número. Solo admin, y solo si:
--   - no está anulada,
--   - nada de ella ha salido (ninguna capa suya se ha consumido, ni siquiera
--     en una venta anulada después) y sus seriales siguen sin moverse ni
--     contarse en una toma de inventario,
--   - su mes y el de la nueva fecha están abiertos,
--   - con pagos: no cambia de proveedor y el nuevo total no baja de lo pagado,
--   - recibiendo una orden de compra: solo productos de la orden y sin pasar
--     de lo pedido (la orden se reabre o se cierra según lo recibido).
--
-- Para poder precargar los descuentos al editar, registrar_entrada (0029)
-- guarda ahora lo digitado en entrada_descuentos: el costo de factura y el
-- descuento de cada producto, y el global. Las entradas registradas antes
-- se editan con su costo final y sin el desglose.
--
-- Comprobantes manuales (CC, SI y demás tipos manuales): se editan fecha,
-- descripción y todas sus líneas, conservando su número, mientras su mes y
-- el de la nueva fecha estén abiertos. Los automáticos se corrigen desde su
-- documento (la entrada, el pago...).
-- =====================================================================

-- Lo digitado en una entrada con descuentos:
--   productos: {producto_id: {"costo_unitario": costo de factura, "descuento": de la línea}}
create table public.entrada_descuentos (
  movimiento_id uuid primary key references public.movimientos (id) on delete cascade,
  global        numeric(14, 2) not null default 0 check (global >= 0),
  productos     jsonb not null default '{}'
);

alter table public.entrada_descuentos enable row level security;
create policy "costos: lectura" on public.entrada_descuentos
  for select to authenticated using ((select public.ver_costos()));
revoke insert, update, delete, truncate on public.entrada_descuentos from anon, authenticated;
revoke all on public.entrada_descuentos from anon;

-- ---------------------------------------------------------------------
-- Registrar una entrada (suelta o recibiendo una orden de compra) con sus
-- descuentos y, si se quiere, pagada de una vez.
--   p_items: como en registrar_movimiento, más "descuento" (valor de la línea)
--   p_pago: {"cuenta_tesoreria_id": uuid, "metodo": metodo_pago, "referencia": text}
-- El pago lleva la fecha de la entrada y es por todo su valor.
-- ---------------------------------------------------------------------
create or replace function public.registrar_entrada(
  p_items        jsonb,
  p_proveedor_id uuid default null,
  p_orden_id     uuid default null,
  p_bodega_id    uuid default null,
  p_referencia   text default null,
  p_notas        text default null,
  p_fecha        timestamptz default null,
  p_descuento    numeric default 0,
  p_pago         jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_descuento numeric := round(coalesce(p_descuento, 0), 2);
  v_items     jsonb := p_items;
  v_bruto     numeric;
  v_neto      numeric;
  v_con_desc  boolean;
  v_linea     record;
  v_detalle   jsonb;
  v_mov_id    uuid;
begin
  if v_descuento < 0 then
    raise exception 'El descuento no puede ser negativo';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'El movimiento debe tener al menos un producto';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) e
    where e ? 'descuento' and (jsonb_typeof(e -> 'descuento') <> 'number' or (e ->> 'descuento')::numeric < 0)
  ) then
    raise exception 'El descuento de un producto no puede ser negativo';
  end if;
  v_con_desc := v_descuento > 0 or exists (
    select 1 from jsonb_array_elements(p_items) e where coalesce((e ->> 'descuento')::numeric, 0) > 0
  );

  if v_con_desc then
    if exists (
      select 1 from jsonb_array_elements(p_items) e where jsonb_typeof(e -> 'costo_unitario') is distinct from 'number'
    ) then
      raise exception 'Para aplicar el descuento indica el costo de cada producto';
    end if;

    -- Cada línea: unidades (los seriales cuentan uno por uno), valor antes y después de su descuento
    create temp table _lineas_entrada on commit drop as
    select n, e, u, (e ->> 'costo_unitario')::numeric * u as bruto,
      round(coalesce((e ->> 'descuento')::numeric, 0), 2) as descuento
    from (
      select e, n, case
        when jsonb_typeof(e -> 'series') = 'array' then jsonb_array_length(e -> 'series')
        else coalesce((e ->> 'cantidad')::integer, 0)
      end as u
      from jsonb_array_elements(p_items) with ordinality as x (e, n)
    ) l;

    select l.e ->> 'producto_id' as producto_id, l.bruto into v_linea
    from _lineas_entrada l where l.descuento > l.bruto limit 1;
    if found then
      raise exception 'El descuento de "%" supera su valor (%)',
        (select nombre from public.productos where id = v_linea.producto_id::uuid),
        to_char(v_linea.bruto, 'FM999G999G999G990D00');
    end if;

    select sum(bruto), sum(bruto - descuento) into v_bruto, v_neto from _lineas_entrada;
    if v_descuento > 0 and v_descuento >= v_neto then
      raise exception 'El descuento debe ser menor que el valor de la factura (%)',
        to_char(v_neto, 'FM999G999G999G990D00');
    end if;

    -- Costo de cada línea: su valor con su descuento, menos su parte del descuento global, entre sus unidades
    select jsonb_agg(
      (e - 'descuento') || case when u > 0 then jsonb_build_object('costo_unitario', round(
        (bruto - descuento) * (1 - case when v_descuento > 0 then v_descuento / v_neto else 0 end) / u, 2
      )) else '{}' end
      order by n
    ) into v_items
    from _lineas_entrada;
    select jsonb_object_agg(e ->> 'producto_id', jsonb_build_object(
      'costo_unitario', (e ->> 'costo_unitario')::numeric, 'descuento', descuento
    )) into v_detalle
    from _lineas_entrada;
    drop table _lineas_entrada;
  end if;

  if p_orden_id is not null then
    v_mov_id := public.recibir_orden_compra(
      p_orden_id => p_orden_id, p_items => v_items, p_referencia => p_referencia,
      p_notas => p_notas, p_fecha => p_fecha, p_bodega_id => p_bodega_id
    );
  else
    v_mov_id := public.registrar_movimiento(
      p_tipo => 'entrada', p_items => v_items, p_bodega_id => p_bodega_id, p_proveedor_id => p_proveedor_id,
      p_referencia => p_referencia, p_notas => p_notas, p_fecha => p_fecha
    );
  end if;

  -- Lo descontado de verdad: al redondear los costos puede diferir en centavos de lo digitado
  if v_con_desc then
    update public.movimientos set descuento = greatest(v_bruto - public._valor_movimiento(v_mov_id), 0)
    where id = v_mov_id;
    insert into public.entrada_descuentos (movimiento_id, global, productos) values (v_mov_id, v_descuento, v_detalle);
  end if;

  if p_pago is not null then
    perform public.pagar_entrada(
      p_movimiento_id       => v_mov_id,
      p_cuenta_tesoreria_id => (p_pago ->> 'cuenta_tesoreria_id')::uuid,
      p_metodo              => (p_pago ->> 'metodo')::public.metodo_pago,
      p_fecha               => (coalesce(p_fecha, now()) at time zone 'America/Bogota')::date,
      p_referencia          => p_pago ->> 'referencia'
    );
  end if;

  return v_mov_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Editar una entrada (mismos parámetros que registrar_entrada, sin el pago)
-- ---------------------------------------------------------------------
create or replace function public.editar_entrada(
  p_movimiento_id uuid,
  p_items         jsonb,
  p_proveedor_id  uuid default null,
  p_bodega_id     uuid default null,
  p_referencia    text default null,
  p_notas         text default null,
  p_fecha         timestamptz default null,
  p_descuento     numeric default 0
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
    p_descuento => p_descuento
  );
  perform set_config('netsec.diferir_contabilidad', 'off', true);

  select * into v_nuevo from public.movimientos where id = v_temp_id;
  update public.movimiento_items set movimiento_id = p_movimiento_id where movimiento_id = v_temp_id;
  update public.entrada_descuentos set movimiento_id = p_movimiento_id where movimiento_id = v_temp_id;
  delete from public.movimientos where id = v_temp_id;
  update public.movimientos
  set proveedor_id = v_nuevo.proveedor_id, bodega_id = v_nuevo.bodega_id, referencia = v_nuevo.referencia,
      notas = v_nuevo.notas, fecha = v_nuevo.fecha, descuento = v_nuevo.descuento
  where id = p_movimiento_id;

  perform public._actualizar_costo_producto(x)
  from unnest(v_productos || array(select producto_id from public.movimiento_items where movimiento_id = p_movimiento_id)) x
  group by x;

  v_valor := public._valor_movimiento(p_movimiento_id);
  if v_valor < v_pagado then
    raise exception 'El nuevo total de la entrada (%) queda por debajo de lo ya pagado (%): anula primero algún pago',
      to_char(v_valor, 'FM999G999G999G990D00'), to_char(v_pagado, 'FM999G999G999G990D00');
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
    perform public._insertar_asientos(v_mi.id, public._par(
      public._cuenta('inventario'), public._cuenta('compras_por_pagar'), v_valor,
      '{}', jsonb_build_object('proveedor_id', v_nuevo.proveedor_id)
    ));
  end if;

  return p_movimiento_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Editar un comprobante manual (conserva su número)
-- ---------------------------------------------------------------------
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
  return p_id;
end;
$$;

revoke execute on function public.editar_entrada, public.editar_comprobante from public, anon;
grant execute on function public.editar_entrada, public.editar_comprobante to authenticated;
