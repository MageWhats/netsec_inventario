-- =====================================================================
-- 0034: todos los gastos (clase 5) en Tesorería → Gastos
--
-- gastos_del_periodo(): cada línea de una cuenta de gastos (clase 5) del
-- período, venga de donde venga: comprobantes contables (CC), gastos (GA),
-- ajustes de inventario (MI: faltantes, garantías, obsequios), depreciación
-- (DP), egresos (CE) a una cuenta de gasto... El valor es débito − crédito
-- (una línea crédito en la clase 5 resta). No cuentan lo anulado ni sus
-- comprobantes de anulación, ni el cierre del ejercicio (CI), que lleva los
-- gastos a cero.
-- Si la línea no dice el tercero, se toma el de otra línea del mismo
-- comprobante (el proveedor de la cuenta por pagar, el de la caja...).
-- Solo lectura; para quienes ven la contabilidad.
-- =====================================================================

create or replace function public.gastos_del_periodo(p_desde date, p_hasta date)
returns table (
  asiento_id     uuid,
  comprobante_id uuid,
  tipo           text,
  numero         integer,
  fecha          date,
  cuenta         text,
  cuenta_nombre  text,
  grupo          text,
  grupo_nombre   text,
  concepto       text,
  tercero        text,
  gasto_id       uuid,
  movimiento_id  uuid,
  valor          numeric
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
  select a.id, c.id, c.tipo, c.numero, c.fecha, a.cuenta, cu.nombre,
    left(a.cuenta, 2), g.nombre,
    coalesce(nullif(btrim(a.descripcion), ''), c.descripcion),
    coalesce(
      cl.nombre, pr.nombre, te.nombre,
      (select coalesce(cl2.nombre, pr2.nombre, te2.nombre)
       from public.asientos o
       left join public.clientes cl2 on cl2.id = o.cliente_id
       left join public.proveedores pr2 on pr2.id = o.proveedor_id
       left join public.terceros te2 on te2.id = o.tercero_id
       where o.comprobante_id = c.id and num_nonnulls(o.cliente_id, o.proveedor_id, o.tercero_id) > 0
       order by o.proveedor_id is null, o.tercero_id is null, o.linea
       limit 1)
    ),
    c.gasto_id, c.movimiento_id,
    a.debito - a.credito
  from public.asientos a
  join public.comprobantes c on c.id = a.comprobante_id
  join public.cuentas cu on cu.codigo = a.cuenta
  left join public.cuentas g on g.codigo = left(a.cuenta, 2)
  left join public.clientes cl on cl.id = a.cliente_id
  left join public.proveedores pr on pr.id = a.proveedor_id
  left join public.terceros te on te.id = a.tercero_id
  where a.cuenta like '5%'
    and c.fecha between p_desde and p_hasta
    and c.anulado_at is null and c.anula_id is null
    and c.tipo <> 'CI'
  order by c.fecha desc, c.created_at desc, a.linea;
end;
$$;

revoke execute on function public.gastos_del_periodo from public, anon;
grant execute on function public.gastos_del_periodo to authenticated;
