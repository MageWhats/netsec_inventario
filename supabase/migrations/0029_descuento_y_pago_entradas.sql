-- =====================================================================
-- 0029: descuento del proveedor y pago desde la entrada
--
-- Descuento: lo que el proveedor rebaja en la factura (frente a la orden
-- de compra o a la lista de precios). Es un descuento comercial, así que
-- baja el costo de la mercancía. Puede venir por producto (cada línea con
-- su "descuento", en valor) y sobre el total (p_descuento), que se reparte
-- entre las líneas en proporción a lo que valen ya descontadas. El
-- inventario y la deuda quedan por lo que de verdad se paga:
--   D 1435 inventario (neto) / C 2205 proveedor (neto).
-- movimientos.descuento guarda todo lo descontado (el bruto es el costo de
-- las líneas más el descuento).
--
-- Pago: un comprobante de egreso (CE) a nombre del proveedor enlazado a la
-- entrada: D 2205 proveedor / C caja o banco. Se puede pagar al registrarla
-- o después desde su ficha, en uno o varios pagos, hasta lo pendiente.
-- Una entrada con pagos vigentes no se anula: se anulan primero los pagos.
-- =====================================================================

alter table public.movimientos
  add column descuento numeric(14, 2) not null default 0 check (descuento >= 0),
  add constraint movimientos_descuento_solo_entradas check (descuento = 0 or tipo = 'entrada');

alter table public.egresos
  add column movimiento_id uuid references public.movimientos (id) on delete restrict,
  add constraint egresos_movimiento_proveedor check (movimiento_id is null or clase = 'proveedor');

create index egresos_movimiento_idx on public.egresos (movimiento_id) where movimiento_id is not null;

-- ---------------------------------------------------------------------
-- Una entrada con pagos vigentes no se anula
-- ---------------------------------------------------------------------
create or replace function public._no_anular_con_pagos()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.anulado_at is not null and old.anulado_at is null
     and exists (select 1 from public.egresos where movimiento_id = new.id and anulado_at is null) then
    raise exception 'La entrada tiene pagos registrados: anúlalos primero';
  end if;
  return new;
end;
$$;

revoke execute on function public._no_anular_con_pagos from public, anon, authenticated;

create trigger movimientos_no_anular_con_pagos
  before update of anulado_at on public.movimientos
  for each row execute function public._no_anular_con_pagos();

-- ---------------------------------------------------------------------
-- Pagar una entrada (todo lo pendiente si no se indica el valor)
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

  v_pendiente := public._valor_movimiento(p_movimiento_id) - coalesce((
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

revoke execute on function public.pagar_entrada, public.registrar_entrada from public, anon;
grant execute on function public.pagar_entrada, public.registrar_entrada to authenticated;
