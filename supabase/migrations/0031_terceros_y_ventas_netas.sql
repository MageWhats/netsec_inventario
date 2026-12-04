-- =====================================================================
-- 0031: balance de prueba por tercero, auxiliar por tercero y ventas netas
--
-- - balance_terceros(): para cada cuenta de último nivel, sus terceros con
--   saldo anterior, débitos, créditos y saldo final del período, en la
--   naturaleza de la cuenta. Incluye los terceros saldados que tuvieron
--   movimiento (a quién se le compró y pagó aunque ya no se le deba). Las
--   líneas sin tercero salen juntas como "Sin tercero": así los terceros de
--   una cuenta siempre suman lo que dice la cuenta.
-- - auxiliar_cuenta() admite un tercero: los movimientos de un proveedor o
--   cliente en una cuenta, con su saldo corrido (también es su estado de
--   cuenta). clase 'sin_tercero' muestra las líneas que no tienen tercero.
-- El auxiliar ordena por fecha y, dentro del día, en el orden en que se
-- registraron los comprobantes (antes: por tipo), para que el saldo corrido
-- siga la historia real: la compra antes que su pago.
-- - ventas_netas(): por mes, lo vendido, lo devuelto (al precio al que
--   salió) y las notas crédito y débito. Las devoluciones y las notas
--   bajan las ventas del mes en el inicio y en los reportes, igual que en
--   el estado de resultados (4135 − 4175).
-- Solo lectura.
-- =====================================================================

create or replace function public.balance_terceros(p_desde date, p_hasta date)
returns table (
  cuenta        text,
  clase         text,
  tercero_id    uuid,
  nombre        text,
  documento     text,
  saldo_inicial numeric,
  debitos       numeric,
  creditos      numeric,
  saldo_final   numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.ver_contabilidad() then
    raise exception 'No tienes permisos para ver la contabilidad' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then
    raise exception 'Rango de fechas inválido';
  end if;

  return query
  with x as (
    select a.cuenta,
      case when a.cliente_id is not null then 'cliente' when a.proveedor_id is not null then 'proveedor'
           when a.tercero_id is not null then 'tercero' else 'sin_tercero' end as clase,
      coalesce(a.cliente_id, a.proveedor_id, a.tercero_id) as tercero_id,
      coalesce(sum(a.debito - a.credito) filter (where c.fecha < p_desde), 0) as previo,
      coalesce(sum(a.debito) filter (where c.fecha >= p_desde), 0) as d,
      coalesce(sum(a.credito) filter (where c.fecha >= p_desde), 0) as cr
    from public.asientos a
    join public.comprobantes c on c.id = a.comprobante_id
    where c.fecha <= p_hasta
    group by 1, 2, 3
  )
  select x.cuenta, x.clase, x.tercero_id,
    coalesce(cl.nombre, pr.nombre, te.nombre, 'Sin tercero'),
    coalesce(cl.documento, pr.nit, te.documento),
    case cu.naturaleza when 'debito' then x.previo else -x.previo end,
    x.d, x.cr,
    case cu.naturaleza when 'debito' then x.previo + x.d - x.cr else -(x.previo + x.d - x.cr) end
  from x
  join public.cuentas cu on cu.codigo = x.cuenta
  left join public.clientes cl on x.clase = 'cliente' and cl.id = x.tercero_id
  left join public.proveedores pr on x.clase = 'proveedor' and pr.id = x.tercero_id
  left join public.terceros te on x.clase = 'tercero' and te.id = x.tercero_id
  where x.previo <> 0 or x.d <> 0 or x.cr <> 0
  order by x.cuenta, x.clase = 'sin_tercero', 4;
end;
$$;

-- El auxiliar gana el filtro por tercero (se reemplaza: con otra firma quedarían dos funciones)
drop function public.auxiliar_cuenta(text, date, date);

create function public.auxiliar_cuenta(
  p_cuenta     text,
  p_desde      date,
  p_hasta      date,
  p_clase      text default null,
  p_tercero_id uuid default null
)
returns table (
  comprobante_id uuid,
  fecha          date,
  tipo           text,
  numero         integer,
  linea          smallint,
  cuenta         text,
  descripcion    text,
  tercero        text,
  debito         numeric,
  credito        numeric,
  saldo          numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_naturaleza public.naturaleza_cuenta;
  v_signo      integer;
begin
  if not public.ver_contabilidad() then
    raise exception 'No tienes permisos para ver la contabilidad' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then
    raise exception 'Rango de fechas inválido';
  end if;
  if p_clase is not null and p_clase not in ('cliente', 'proveedor', 'tercero', 'sin_tercero') then
    raise exception 'Clase de tercero inválida';
  end if;
  select cu.naturaleza into v_naturaleza from public.cuentas cu where cu.codigo = p_cuenta;
  if not found then
    raise exception 'La cuenta % no existe', p_cuenta;
  end if;
  v_signo := case v_naturaleza when 'debito' then 1 else -1 end;

  return query
  with base as (
    select a.comprobante_id, a.linea, a.cuenta, a.descripcion, a.debito, a.credito,
      a.cliente_id, a.proveedor_id, a.tercero_id,
      c.fecha as c_fecha, c.created_at as c_creado, c.tipo as c_tipo, c.numero as c_numero, c.descripcion as c_descripcion
    from public.asientos a
    join public.comprobantes c on c.id = a.comprobante_id
    where a.cuenta like p_cuenta || '%' and c.fecha <= p_hasta
      and case p_clase
        when 'cliente' then a.cliente_id = p_tercero_id
        when 'proveedor' then a.proveedor_id = p_tercero_id
        when 'tercero' then a.tercero_id = p_tercero_id
        when 'sin_tercero' then num_nonnulls(a.cliente_id, a.proveedor_id, a.tercero_id) = 0
        else true
      end
  ),
  previo as (
    select coalesce(sum(b.debito - b.credito), 0) * v_signo as previo_saldo from base b where b.c_fecha < p_desde
  )
  select f.id, f.fecha, f.tipo, f.numero, f.linea, f.cuenta, f.descripcion, f.tercero, f.debito, f.credito, f.saldo
  from (
    select 0 as orden, null::timestamptz as creado, null::uuid as id, p_desde as fecha, null::text as tipo, null::integer as numero,
      null::smallint as linea, null::text as cuenta, 'Saldo anterior'::text as descripcion, null::text as tercero,
      null::numeric as debito, null::numeric as credito, (select p.previo_saldo from previo p) as saldo
    union all
    select 1, x.c_creado, x.comprobante_id, x.c_fecha, x.c_tipo, x.c_numero, x.linea, x.cuenta,
      coalesce(x.descripcion, x.c_descripcion),
      coalesce(cl.nombre, pr.nombre, te.nombre),
      x.debito, x.credito,
      (select p.previo_saldo from previo p) + sum((x.debito - x.credito) * v_signo)
        over (order by x.c_fecha, x.c_creado, x.linea rows unbounded preceding)
    from base x
    left join public.clientes cl on cl.id = x.cliente_id
    left join public.proveedores pr on pr.id = x.proveedor_id
    left join public.terceros te on te.id = x.tercero_id
    where x.c_fecha >= p_desde
  ) f
  order by f.orden, f.fecha, f.creado, f.linea;
end;
$$;

-- ---------------------------------------------------------------------
-- Ventas netas por mes (fechas de Colombia)
-- ---------------------------------------------------------------------
create or replace function public.ventas_netas(p_desde date, p_hasta date)
returns table (
  mes                date,
  ventas             integer,
  unidades           integer,
  bruto              numeric,
  devoluciones       integer,
  unidades_devueltas integer,
  devuelto           numeric,
  notas_credito      numeric,
  notas_debito       numeric,
  neto               numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.puede_ver() then
    raise exception 'No tienes permisos para ver las ventas' using errcode = '42501';
  end if;
  if p_desde is null or p_hasta is null or p_desde > p_hasta then
    raise exception 'Rango de fechas inválido';
  end if;

  return query
  with movs as (
    select m.id, m.tipo, date_trunc('month', (m.fecha at time zone 'America/Bogota'))::date as mes,
      (select coalesce(sum(i.cantidad), 0) from public.movimiento_items i where i.movimiento_id = m.id) as unidades
    from public.movimientos m
    where m.anulado_at is null and m.anula_id is null
      and (m.fecha at time zone 'America/Bogota')::date between p_desde and p_hasta
      and (m.tipo = 'salida' or (m.tipo = 'ajuste_entrada' and m.motivo = 'devolucion_cliente'))
  ),
  partes as (
    select x.mes, 1 as ventas, x.unidades, public._valor_venta(x.id) as bruto,
      0 as devoluciones, 0 as unidades_devueltas, 0::numeric as devuelto, 0::numeric as nc, 0::numeric as nd
    from movs x where x.tipo = 'salida'
    union all
    select x.mes, 0, 0, 0, 1, x.unidades, public._valor_devolucion(x.id), 0, 0
    from movs x where x.tipo = 'ajuste_entrada'
    union all
    select date_trunc('month', n.fecha)::date, 0, 0, 0, 0, 0, 0,
      case when n.tipo = 'credito' then n.valor else 0 end,
      case when n.tipo = 'debito' then n.valor else 0 end
    from public.notas_venta n
    where n.anulado_at is null and n.fecha between p_desde and p_hasta
  )
  select p.mes, sum(p.ventas)::integer, sum(p.unidades)::integer, sum(p.bruto),
    sum(p.devoluciones)::integer, sum(p.unidades_devueltas)::integer, sum(p.devuelto),
    sum(p.nc), sum(p.nd), sum(p.bruto) - sum(p.devuelto) - sum(p.nc) + sum(p.nd)
  from partes p
  group by p.mes
  order by p.mes;
end;
$$;

revoke execute on function public.balance_terceros, public.auxiliar_cuenta, public.ventas_netas from public, anon;
grant execute on function public.balance_terceros, public.auxiliar_cuenta, public.ventas_netas to authenticated;
