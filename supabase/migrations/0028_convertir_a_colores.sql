-- =====================================================================
-- 0028: convertir un producto sin colores en un producto con colores
--
-- El producto pasa a ser uno de los colores y conserva todo lo suyo:
-- SKU, stock, movimientos, kardex, capas de costo y seriales. Su SKU se
-- vuelve el SKU base, así los colores nuevos salen como NS-SW-0003-AZU
-- y las etiquetas ya impresas siguen sirviendo. Los colores nuevos
-- empiezan sin stock, con el costo y el stock mínimo del producto.
-- =====================================================================

-- Al convertir, la familia toma el SKU del producto en vez de un número nuevo
create or replace function public.asignar_sku()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'familias' then
    if coalesce(current_setting('netsec.sku_base_fijo', true), '') <> 'on' then
      new.sku_base := public._siguiente_sku(new.categoria_id);
    end if;
  elsif new.familia_id is null then
    new.sku := public._siguiente_sku(new.categoria_id);
  end if;
  return new;
end;
$$;

revoke execute on function public.asignar_sku from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- convertir_a_colores: p_color es el color del producto; p_colores, los
-- demás (pueden ir vacíos y agregarse después). Devuelve el id del producto.
-- ---------------------------------------------------------------------
create or replace function public.convertir_a_colores(
  p_producto_id uuid,
  p_color       text,
  p_colores     text[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_producto   public.productos;
  v_color      text := btrim(p_color);
  v_familia_id uuid;
  v_otro       text;
begin
  if not public.es_admin() then
    raise exception 'No tienes permisos para editar productos' using errcode = '42501';
  end if;
  select * into v_producto from public.productos where id = p_producto_id for update;
  if not found then
    raise exception 'El producto no existe';
  end if;
  if v_producto.familia_id is not null then
    raise exception '% ya tiene colores', v_producto.nombre;
  end if;
  if coalesce(v_color, '') = '' then
    raise exception 'Escribe el color de este producto';
  end if;

  perform set_config('netsec.sku_base_fijo', 'on', true);
  insert into public.familias (nombre, sku_base, categoria_id, marca, modelo, descripcion, es_serializado, precio_venta)
  values (
    v_producto.nombre, v_producto.sku, v_producto.categoria_id, v_producto.marca, v_producto.modelo,
    v_producto.descripcion, v_producto.es_serializado, v_producto.precio_venta
  )
  returning id into v_familia_id;
  perform set_config('netsec.sku_base_fijo', 'off', true);

  perform set_config('netsec.sincronizando_familia', 'on', true);
  update public.productos
  set familia_id = v_familia_id,
      color = v_color,
      nombre = v_producto.nombre || ' · ' || v_color
  where id = p_producto_id;
  perform set_config('netsec.sincronizando_familia', 'off', true);

  -- agregar_color rechaza un color repetido, también el del producto
  foreach v_otro in array coalesce(p_colores, '{}') loop
    perform public.agregar_color(v_familia_id, v_otro, v_producto.precio_costo, v_producto.stock_minimo);
  end loop;

  return p_producto_id;
end;
$$;

revoke execute on function public.convertir_a_colores from public, anon;
grant execute on function public.convertir_a_colores to authenticated;
