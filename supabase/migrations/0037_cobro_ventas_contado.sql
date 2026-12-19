-- =====================================================================
-- 0037: dónde entra el dinero de una venta de contado y estado de pago
--
-- - Una venta de contado se registraba siempre en la caja general
--   (110505), aunque el cliente pagara por transferencia o Nequi: la caja
--   mostraba efectivo que no estaba y el banco menos de lo real. Ahora se
--   elige la caja o el banco donde entró el dinero (movimientos.
--   cuenta_tesoreria_id) y el comprobante va contra su cuenta:
--     D caja o banco / C 4135 ventas
--   Anularla, una devolución o pasarla a crédito usan esa misma cuenta. Sin
--   indicarla (y las ventas de antes) sigue siendo la caja general.
-- - El listado de movimientos (movimientos_resumen) trae la forma de pago,
--   la fecha límite y el saldo de cada venta a crédito, para ver de un
--   vistazo qué ventas están pagadas, pendientes o vencidas.
-- =====================================================================

alter table public.movimientos
  add column cuenta_tesoreria_id uuid references public.cuentas_tesoreria (id);

-- Cuenta del PUC donde entró el dinero de una venta de contado
create or replace function public._cuenta_contado(p_mov public.movimientos)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select cuenta from public.cuentas_tesoreria where id = p_mov.cuenta_tesoreria_id),
    public._cuenta('caja')
  );
$$;

revoke execute on function public._cuenta_contado from public, anon, authenticated;

-- Cajas y bancos activos para elegir dónde entró el dinero de una venta (también para bodega: sin saldos)
create or replace function public.cajas_para_cobrar()
returns table (id uuid, nombre text, tipo text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.puede_operar() then
    raise exception 'No tienes permisos para registrar ventas' using errcode = '42501';
  end if;
  return query
  select t.id, t.nombre, t.tipo from public.cuentas_tesoreria t where t.activa
  order by t.tipo = 'banco', t.created_at;
end;
$$;

revoke execute on function public.cajas_para_cobrar from public, anon;
grant execute on function public.cajas_para_cobrar to authenticated;

-- ---------------------------------------------------------------------
-- Comprobante MI (0035): el contado contra la caja o el banco elegido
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
      else public._par(public._cuenta_contado(v_mov), public._cuenta('ventas'), v_ingreso)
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
        case when v_original.credito then public._cuenta('clientes') else public._cuenta_contado(v_original) end,
        v_ingreso, '{}', v_cliente);
    elsif v_mov.motivo = 'devolucion_cliente' and v_origen.id is not null then
      v_ingreso := public._valor_devolucion(p_movimiento_id);
      v_cliente := case when v_origen.credito then jsonb_build_object('cliente_id', v_origen.cliente_id) else '{}' end;
      v_lineas := v_lineas || public._par(
        public._cuenta('devoluciones_ventas'),
        case when v_origen.credito then public._cuenta('clientes') else public._cuenta_contado(v_origen) end,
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
-- Cambiar la forma de pago (0024) contra la cuenta del contado
-- ---------------------------------------------------------------------
create or replace function public.cambiar_forma_pago(
  p_movimiento_id uuid,
  p_credito       boolean,
  p_vence         date default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mov   public.movimientos;
  v_valor numeric;
begin
  if not public.es_admin() then
    raise exception 'Solo un administrador puede cambiar la forma de pago' using errcode = '42501';
  end if;
  select * into v_mov from public.movimientos where id = p_movimiento_id for update;
  if not found or v_mov.tipo <> 'salida' then
    raise exception 'La venta no existe';
  end if;
  if v_mov.anulado_at is not null then
    raise exception 'La venta está anulada';
  end if;
  if p_credito then
    if v_mov.cliente_id is null then
      raise exception 'Una venta a consumidor final no puede quedar a crédito';
    end if;
    if p_vence is null then
      raise exception 'Indica la fecha límite de pago';
    end if;
    if p_vence < v_mov.fecha::date - 1 then
      raise exception 'La fecha límite de pago no puede ser anterior a la venta';
    end if;
  else
    if exists (select 1 from public.pagos where movimiento_id = p_movimiento_id and anulado_at is null) then
      raise exception 'La venta tiene abonos: anúlalos antes de pasarla a contado';
    end if;
    if exists (select 1 from public.notas_venta where movimiento_id = p_movimiento_id and anulado_at is null) then
      raise exception 'La venta tiene notas crédito o débito: anúlalas antes de pasarla a contado';
    end if;
  end if;

  update public.movimientos
  set credito = p_credito, vence = case when p_credito then p_vence end
  where id = p_movimiento_id;

  -- Reclasificación contable (solo si la venta se contabilizó y la forma de pago cambió)
  if p_credito <> v_mov.credito
     and exists (select 1 from public.comprobantes where movimiento_id = p_movimiento_id and tipo = 'MI') then
    select public._valor_venta(p_movimiento_id) - coalesce(sum(public._valor_devolucion(d.id)), 0) into v_valor
    from public.movimientos d
    where d.movimiento_origen_id = p_movimiento_id;

    perform public._comprobante_automatico(
      'CF', public.hoy_colombia(),
      'Venta NetS-' || lpad(v_mov.numero::text, 6, '0') || case when p_credito then ' pasa a crédito' else ' pasa a contado' end,
      case when p_credito
        then public._par(public._cuenta('clientes'), public._cuenta_contado(v_mov), v_valor, jsonb_build_object('cliente_id', v_mov.cliente_id))
        else public._par(public._cuenta_contado(v_mov), public._cuenta('clientes'), v_valor, '{}', jsonb_build_object('cliente_id', v_mov.cliente_id))
      end,
      p_movimiento_id
    );
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Registrar una venta (0024) con la caja o el banco del contado
-- (Se reemplaza: con otra firma quedarían dos funciones)
-- ---------------------------------------------------------------------
drop function public.registrar_venta(jsonb, uuid, text, text, timestamptz, uuid, boolean, date, uuid);

create function public.registrar_venta(
  p_items         jsonb,
  p_cliente_id    uuid default null,
  p_referencia    text default null,
  p_notas         text default null,
  p_fecha         timestamptz default null,
  p_bodega_id     uuid default null,
  p_credito       boolean default false,
  p_vence         date default null,
  p_cotizacion_id uuid default null,
  p_cuenta_tesoreria_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mov_id     uuid;
  v_cotizacion public.cotizaciones;
  v_fecha      timestamptz := coalesce(p_fecha, now());
begin
  if not public.puede_operar() then
    raise exception 'No tienes permisos para registrar movimientos' using errcode = '42501';
  end if;
  if coalesce(p_credito, false) then
    if p_cliente_id is null then
      raise exception 'Una venta a crédito requiere el cliente';
    end if;
    if p_vence is null then
      raise exception 'Indica la fecha límite de pago de la venta a crédito';
    end if;
    -- Un día de tolerancia: la fecha de la venta está en UTC y la app en hora de Colombia
    if p_vence < v_fecha::date - 1 then
      raise exception 'La fecha límite de pago no puede ser anterior a la venta';
    end if;
  end if;

  -- Contado: la caja o el banco donde entró el dinero (sin indicarlo, la caja general)
  if p_cuenta_tesoreria_id is not null then
    if coalesce(p_credito, false) then
      raise exception 'Una venta a crédito no entra a caja: el dinero llega con cada abono';
    end if;
    perform public._cuenta_tesoreria(p_cuenta_tesoreria_id);
  end if;

  if p_cotizacion_id is not null then
    select * into v_cotizacion from public.cotizaciones where id = p_cotizacion_id for update;
    if not found then
      raise exception 'La cotización no existe';
    end if;
    if v_cotizacion.estado <> 'abierta' then
      raise exception 'La cotización COT-% ya está cerrada', lpad(v_cotizacion.numero::text, 6, '0');
    end if;
  end if;

  perform set_config('netsec.diferir_contabilidad', 'on', true);
  v_mov_id := public.registrar_movimiento(
    p_tipo       => 'salida',
    p_items      => p_items,
    p_bodega_id  => p_bodega_id,
    p_cliente_id => p_cliente_id,
    p_referencia => p_referencia,
    p_notas      => p_notas,
    p_fecha      => p_fecha
  );
  perform set_config('netsec.diferir_contabilidad', 'off', true);

  update public.movimientos
  set credito = coalesce(p_credito, false),
      vence = case when coalesce(p_credito, false) then p_vence end,
      cotizacion_id = p_cotizacion_id,
      cuenta_tesoreria_id = case when not coalesce(p_credito, false) then p_cuenta_tesoreria_id end
  where id = v_mov_id;

  if p_cotizacion_id is not null then
    update public.cotizaciones set estado = 'aceptada', cerrada_at = now() where id = p_cotizacion_id;
  end if;

  perform public._contabilizar_movimiento(v_mov_id);
  return v_mov_id;
end;
$$;

revoke execute on function public.registrar_venta, public.cambiar_forma_pago from public, anon;
grant execute on function public.registrar_venta, public.cambiar_forma_pago to authenticated;

-- ---------------------------------------------------------------------
-- Listado de movimientos (0020) con la forma de pago y el saldo de las ventas
-- ---------------------------------------------------------------------
create or replace view public.movimientos_resumen
with (security_invoker = true) as
select
  m.id,
  m.numero,
  m.tipo,
  m.fecha,
  m.bodega_id,
  m.proveedor_id,
  p.nombre as proveedor_nombre,
  m.cliente_id,
  c.nombre as cliente_nombre,
  m.referencia,
  m.notas,
  m.usuario_id,
  m.created_at,
  count(mi.id)::integer                                      as lineas,
  coalesce(sum(mi.cantidad), 0)::integer                     as unidades,
  public._total_costo_movimiento(m.id)::numeric(14, 2)       as total_costo,
  coalesce(sum(mi.cantidad * mi.precio_unitario), 0)::numeric(14, 2) as total_venta,
  m.motivo,
  m.movimiento_origen_id,
  m.anulado_at,
  m.anula_id,
  m.credito,
  m.vence,
  -- Lo que falta por cobrar de una venta a crédito (solo para quien ve la cartera)
  (select ca.saldo from public.cartera ca where ca.id = m.id) as saldo_credito,
  -- Dónde entró el dinero de una venta de contado (solo para quien ve la contabilidad)
  (select t.nombre from public.cuentas_tesoreria t where t.id = m.cuenta_tesoreria_id) as cuenta_cobro
from public.movimientos m
left join public.proveedores p on p.id = m.proveedor_id
left join public.clientes c on c.id = m.cliente_id
left join public.movimiento_items mi on mi.movimiento_id = m.id
group by m.id, p.nombre, c.nombre;
