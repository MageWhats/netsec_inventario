-- =====================================================================
-- 0035: flete de las compras
--
-- El flete para traer la mercancía hasta la bodega es parte del costo del
-- inventario (NIIF para Pymes, sección 13): se reparte entre los productos
-- de la entrada en proporción a su valor (ya con descuentos) y les sube el
-- costo. Quién lo cobra:
--   - el mismo proveedor, en su factura (por defecto):
--       D 1435 inventario / C 2205 proveedor (mercancía + flete)
--   - una transportadora (un proveedor): queda por pagarle a ella
--       D 1435 / C 2205 proveedor (mercancía) y C 2335 transportadora (flete)
--   - ya se pagó de una caja o banco:
--       D 1435 / C 2205 proveedor (mercancía) y C caja o banco (flete)
-- Lo que se le debe al proveedor de la mercancía (y lo que se le paga desde
-- la entrada) no incluye el flete de una transportadora o ya pagado.
-- Anular la entrada reversa también el flete. Editarla lo recalcula.
--
-- El flete de las ventas (despachar a un cliente) es un gasto de ventas: la
-- categoría de gasto «Transporte y fletes» pasa a la 523550 Transporte,
-- fletes y acarreos.
-- =====================================================================

alter table public.movimientos
  add column flete numeric(14, 2) not null default 0 check (flete >= 0),
  add column flete_proveedor_id uuid references public.proveedores (id),
  add column flete_cuenta_tesoreria_id uuid references public.cuentas_tesoreria (id),
  add constraint movimientos_flete_solo_entradas check (flete = 0 or tipo = 'entrada'),
  add constraint movimientos_flete_quien check (num_nonnulls(flete_proveedor_id, flete_cuenta_tesoreria_id) <= 1);

-- ---------------------------------------------------------------------
-- Líneas del comprobante MI de una entrada por un costo: lo de la mercancía
-- al proveedor y el flete que no cobra él a la transportadora o a la caja
-- ---------------------------------------------------------------------
create or replace function public._lineas_mi_entrada(p_mov public.movimientos, p_costo numeric)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_externo numeric := case
    when p_mov.flete > 0 and num_nonnulls(p_mov.flete_proveedor_id, p_mov.flete_cuenta_tesoreria_id) > 0
    then least(p_mov.flete, p_costo) else 0 end;
begin
  return public._par(
      public._cuenta('inventario'), public._cuenta('compras_por_pagar'), p_costo - v_externo,
      '{}', jsonb_build_object('proveedor_id', p_mov.proveedor_id)
    )
    || public._par(
      public._cuenta('inventario'),
      coalesce((select cuenta from public.cuentas_tesoreria where id = p_mov.flete_cuenta_tesoreria_id), public._cuenta('gastos_por_pagar')),
      v_externo,
      '{}', case when p_mov.flete_proveedor_id is not null then jsonb_build_object('proveedor_id', p_mov.flete_proveedor_id) else '{}' end
    );
end;
$$;

-- Lo que se le debe al proveedor de la mercancía por una entrada (sin el flete que cobra otro)
create or replace function public._por_pagar_entrada(p_movimiento_id uuid)
returns numeric
language sql
stable
set search_path = ''
as $$
  select public._valor_movimiento(m.id) - case
    when m.flete > 0 and num_nonnulls(m.flete_proveedor_id, m.flete_cuenta_tesoreria_id) > 0 then m.flete else 0 end
  from public.movimientos m where m.id = p_movimiento_id;
$$;

revoke execute on function public._lineas_mi_entrada, public._por_pagar_entrada from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Comprobante MI de un movimiento (0024): la entrada y su anulación separan el flete
-- ---------------------------------------------------------------------
create or replace function public._contabilizar_movimiento(p_movimiento_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_mov       public.movimientos;
  v_original  public.movimientos;
  v_origen    public.movimientos;
  v_fecha     date;
  v_costo     numeric;
  v_ingreso   numeric;
  v_debe      text;
  v_haber     text;
  v_proveedor uuid;
  v_etiqueta  text;
  v_concepto  text;
  v_lineas    jsonb := '[]';
  v_cliente   jsonb;
begin
  -- registrar_venta difiere el comprobante hasta guardar la forma de pago
  if coalesce(current_setting('netsec.diferir_contabilidad', true), '') = 'on' then
    return null;
  end if;
  select * into v_mov from public.movimientos where id = p_movimiento_id;
  v_fecha := (v_mov.fecha at time zone 'America/Bogota')::date;
  if exists (select 1 from public.comprobantes where movimiento_id = p_movimiento_id and tipo = 'MI') then
    return null;
  end if;
  if not public._validar_fecha_arranque(v_fecha, 'movimientos') then
    return null;
  end if;

  if v_mov.anula_id is not null then
    select * into v_original from public.movimientos where id = v_mov.anula_id;
  end if;
  if v_mov.movimiento_origen_id is not null then
    select * into v_origen from public.movimientos where id = v_mov.movimiento_origen_id;
  end if;

  v_costo := public._valor_movimiento(p_movimiento_id);

  if v_mov.tipo = 'entrada' then
    v_debe := public._cuenta('inventario');
    v_haber := public._cuenta('compras_por_pagar');
    v_proveedor := v_mov.proveedor_id;
    v_concepto := 'Entrada';
  elsif v_mov.tipo = 'salida' then
    v_debe := public._cuenta('costo_ventas');
    v_haber := public._cuenta('inventario');
    v_concepto := 'Venta';
    -- Ingreso: contra el cliente si es a crédito, contra la caja si es de contado
    v_ingreso := public._valor_venta(p_movimiento_id);
    v_lineas := v_lineas || case when v_mov.credito
      then public._par(public._cuenta('clientes'), public._cuenta('ventas'), v_ingreso, jsonb_build_object('cliente_id', v_mov.cliente_id))
      else public._par(public._cuenta('caja'), public._cuenta('ventas'), v_ingreso)
    end;
  elsif v_mov.tipo = 'ajuste_entrada' then
    v_debe := public._cuenta('inventario');
    v_haber := public._cuenta(case
      when v_original.tipo = 'salida' then 'costo_ventas'
      when v_mov.motivo = 'inventario_inicial' then 'inventario_inicial'
      when v_mov.motivo = 'devolucion_cliente' then 'costo_ventas'
      when v_mov.motivo = 'regreso_garantia' then 'garantias_clientes'
      else 'sobrantes_inventario'
    end);
    v_concepto := case when v_original.id is not null then 'Anulación de venta' else 'Ajuste +' end;

    if v_original.tipo = 'salida' then
      -- Anular la venta reversa su ingreso (contra 4175 si la venta no se contabilizó: es de antes del arranque)
      v_ingreso := public._valor_venta(v_original.id);
      v_cliente := case when v_original.credito then jsonb_build_object('cliente_id', v_original.cliente_id) else '{}' end;
      v_lineas := v_lineas || public._par(
        public._cuenta(case when exists (
          select 1 from public.comprobantes where movimiento_id = v_original.id and tipo = 'MI'
        ) then 'ventas' else 'devoluciones_ventas' end),
        public._cuenta(case when v_original.credito then 'clientes' else 'caja' end),
        v_ingreso, '{}', v_cliente);
    elsif v_mov.motivo = 'devolucion_cliente' and v_origen.id is not null then
      v_ingreso := public._valor_devolucion(p_movimiento_id);
      v_cliente := case when v_origen.credito then jsonb_build_object('cliente_id', v_origen.cliente_id) else '{}' end;
      v_lineas := v_lineas || public._par(
        public._cuenta('devoluciones_ventas'),
        public._cuenta(case when v_origen.credito then 'clientes' else 'caja' end),
        v_ingreso, '{}', v_cliente);
    end if;
  else
    v_debe := public._cuenta(case
      when v_original.tipo = 'entrada' then 'compras_por_pagar'
      when v_mov.motivo = 'obsequio' then 'obsequios'
      when v_mov.motivo = 'envio_garantia' then 'garantias_clientes'
      when v_mov.motivo = 'uso_interno' then 'uso_interno'
      else 'faltantes_inventario'
    end);
    v_haber := public._cuenta('inventario');
    v_proveedor := v_original.proveedor_id;
    v_concepto := case when v_original.id is not null then 'Anulación de entrada' else 'Ajuste −' end;
  end if;

  v_etiqueta := 'Net' || public.serie_movimiento(v_mov.tipo) || '-' || lpad(v_mov.numero::text, 6, '0');
  if v_mov.motivo is not null and v_original.id is null then
    v_concepto := v_concepto || ' (' || replace(v_mov.motivo::text, '_', ' ') || ')';
  end if;

  if v_proveedor is null and public._cuenta('compras_por_pagar') in (v_debe, v_haber)
     and exists (select 1 from public.cuentas where codigo = public._cuenta('compras_por_pagar') and exige_tercero) then
    raise exception 'La entrada % no tiene proveedor: indícalo para poder contabilizarla', v_etiqueta;
  end if;

  -- El costo va primero. La entrada (y su anulación) separa el flete que no cobra el proveedor
  if v_mov.tipo = 'entrada' then
    v_lineas := public._lineas_mi_entrada(v_mov, v_costo);
  elsif v_original.tipo = 'entrada' then
    select jsonb_agg(case
      when e ? 'debito' then (e - 'debito') || jsonb_build_object('credito', e -> 'debito')
      else (e - 'credito') || jsonb_build_object('debito', e -> 'credito')
    end order by n) into v_lineas
    from jsonb_array_elements(public._lineas_mi_entrada(v_original, v_costo)) with ordinality as x (e, n);
  else
    v_lineas := public._par(
      v_debe, v_haber, v_costo,
      case when v_debe = public._cuenta('compras_por_pagar') then jsonb_build_object('proveedor_id', v_proveedor) else '{}' end,
      case when v_haber = public._cuenta('compras_por_pagar') then jsonb_build_object('proveedor_id', v_proveedor) else '{}' end
    ) || v_lineas;
  end if;

  return public._comprobante_automatico('MI', v_fecha, v_concepto || ' ' || v_etiqueta, v_lineas, p_movimiento_id);
end;
$$;

revoke execute on function public._contabilizar_movimiento from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Pagar una entrada (0029): lo pendiente es lo que se le debe al proveedor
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

  v_pendiente := public._por_pagar_entrada(p_movimiento_id) - coalesce((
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

-- ---------------------------------------------------------------------
-- Registrar una entrada (0030) con su flete
--   p_flete: {"valor": n, "transportadora_id": uuid, "cuenta_tesoreria_id": uuid}
--     sin transportadora ni caja: lo cobra el mismo proveedor en su factura
-- (Se reemplaza: con otra firma quedarían dos funciones)
-- ---------------------------------------------------------------------
drop function public.registrar_entrada(jsonb, uuid, uuid, uuid, text, text, timestamptz, numeric, jsonb);

create function public.registrar_entrada(
  p_items        jsonb,
  p_proveedor_id uuid default null,
  p_orden_id     uuid default null,
  p_bodega_id    uuid default null,
  p_referencia   text default null,
  p_notas        text default null,
  p_fecha        timestamptz default null,
  p_descuento    numeric default 0,
  p_pago         jsonb default null,
  p_flete        jsonb default null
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
  v_flete     numeric := round(coalesce((p_flete ->> 'valor')::numeric, 0), 2);
  v_transp    uuid := nullif(p_flete ->> 'transportadora_id', '')::uuid;
  v_caja      uuid := nullif(p_flete ->> 'cuenta_tesoreria_id', '')::uuid;
  v_ajustar   boolean;
  v_diferido  boolean := coalesce(current_setting('netsec.diferir_contabilidad', true), '') = 'on';
begin
  -- Flete: lo cobra el mismo proveedor (por defecto), una transportadora o ya se pagó de una caja o banco
  if v_flete < 0 then
    raise exception 'El flete no puede ser negativo';
  end if;
  if v_flete > 0 and v_transp is not null and v_caja is not null then
    raise exception 'El flete lo cobra una transportadora o ya se pagó, no las dos';
  end if;
  if v_flete > 0 and v_transp is not null
     and not exists (select 1 from public.proveedores where id = v_transp and activo) then
    raise exception 'La transportadora no existe o está inactiva';
  end if;
  if v_flete > 0 and v_caja is not null then
    if not public.lleva_contabilidad() then
      raise exception 'Solo un administrador o la contadora registran el pago del flete' using errcode = '42501';
    end if;
    perform public._cuenta_tesoreria(v_caja);
  end if;
  if v_flete = 0 then
    v_transp := null;
    v_caja := null;
  end if;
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
  v_ajustar := v_con_desc or v_flete > 0;

  if v_ajustar then
    if exists (
      select 1 from jsonb_array_elements(p_items) e where jsonb_typeof(e -> 'costo_unitario') is distinct from 'number'
    ) then
      raise exception 'Para aplicar el descuento o el flete indica el costo de cada producto';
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
    if v_flete > 0 and v_neto - v_descuento <= 0 then
      raise exception 'El flete se reparte según el valor de los productos: indica su costo';
    end if;

    -- Costo de cada línea: su valor con su descuento, menos su parte del descuento global, más su parte del
    -- flete (proporcional a su valor ya descontado), entre sus unidades
    select jsonb_agg(
      (e - 'descuento') || case when u > 0 then jsonb_build_object('costo_unitario', round(
        (bruto - descuento) * (1 - case when v_descuento > 0 then v_descuento / v_neto else 0 end)
          * (1 + case when v_flete > 0 then v_flete / (v_neto - v_descuento) else 0 end) / u, 2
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

  -- El comprobante MI se genera al final, cuando la entrada ya sabe su flete
  if not v_diferido then
    perform set_config('netsec.diferir_contabilidad', 'on', true);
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
    update public.movimientos set descuento = greatest(v_bruto + v_flete - public._valor_movimiento(v_mov_id), 0)
    where id = v_mov_id;
    insert into public.entrada_descuentos (movimiento_id, global, productos) values (v_mov_id, v_descuento, v_detalle);
  end if;
  if v_flete > 0 then
    update public.movimientos set flete = v_flete, flete_proveedor_id = v_transp, flete_cuenta_tesoreria_id = v_caja
    where id = v_mov_id;
  end if;
  if not v_diferido then
    perform set_config('netsec.diferir_contabilidad', 'off', true);
    perform public._contabilizar_movimiento(v_mov_id);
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
-- Editar una entrada (0030) con su flete
-- ---------------------------------------------------------------------
drop function public.editar_entrada(uuid, jsonb, uuid, uuid, text, text, timestamptz, numeric);

create function public.editar_entrada(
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

revoke execute on function public.registrar_entrada, public.editar_entrada, public.pagar_entrada from public, anon;
grant execute on function public.registrar_entrada, public.editar_entrada, public.pagar_entrada to authenticated;

-- ---------------------------------------------------------------------
-- El flete de las ventas es gasto de ventas: 523550 Transporte, fletes y acarreos
-- ---------------------------------------------------------------------
update public.categorias_gasto set cuenta = '523550'
where nombre = 'Transporte y fletes' and cuenta = '519595'
  and exists (select 1 from public.cuentas where codigo = '523550' and activa)
  and public.cuenta_es_hoja('523550');
