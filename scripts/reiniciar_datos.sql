-- =====================================================================
-- Net&Sec Inventario - Reiniciar TODOS los datos (empezar desde 0)
-- Ejecutar en Supabase → SQL Editor. NO es una migración: es un borrado
-- manual e IRREVERSIBLE. Hacer un backup antes si hay algo que conservar.
-- Cubre hasta la migración 0028; tests/db/reiniciar-datos.test.ts lo prueba.
--
-- Borra:
--   - Productos, familias/colores y unidades/seriales
--   - Clientes, proveedores y terceros
--   - Movimientos (entradas, ventas, ajustes), capas de costo PEPS
--   - Cotizaciones, órdenes de compra, cartera (abonos y notas crédito/débito)
--   - Tomas de inventario (conteos y seriales contados)
--   - Contabilidad: comprobantes y asientos (incluidos los saldos iniciales),
--     periodos y sus cierres
--   - Tesorería: egresos, traslados, anticipos y conciliaciones bancarias
--   - Gastos, gastos recurrentes, activos fijos y depreciaciones
--   - Historial de cambios (auditoría) e intentos de clave de anulación
--   → La app queda vacía: stock en 0, saldos en 0 y reportes sin datos.
--
-- Conserva:
--   - Usuarios y roles (perfiles) → para poder seguir entrando
--   - Datos de la empresa y clave de anulación
--   - Categorías y bodegas
--   - Configuración contable: plan de cuentas, parámetros, fecha de
--     arranque, tipos de comprobante y categorías de gasto
--   - Cajas y bancos (con saldo 0: el saldo sale de los asientos)
--
-- Los consecutivos vuelven a empezar: E-/S-/A-000001, OC-000001,
-- COT-000001, cada comprobante contable en 1, tomas #1 y los SKU de cada
-- categoría en NS-XX-0001. Los periodos contables se crean solos al usarse.
--
-- Las fotos de productos NO se borran con SQL (Supabase no lo permite):
-- ir a Storage → bucket "productos" → seleccionar todo → Delete.
-- =====================================================================

begin;

-- Consecutivo de SKU de cada categoría (migración 0014). Va antes del
-- truncate para que tampoco quede en el historial de cambios.
update public.categorias set ultimo_sku = 0;

-- Sin CASCADE a propósito: si alguna otra tabla dependiera de estas,
-- el script falla en lugar de borrar algo que no está en la lista.
truncate table
  -- Contabilidad, tesorería y gastos
  public.extracto_lineas,
  public.extractos,
  public.depreciaciones,
  public.activos_fijos,
  public.cruces,
  public.asientos,
  public.comprobantes,
  public.periodos,
  public.gastos,
  public.gastos_recurrentes,
  public.egresos,
  public.traslados,
  public.anticipos,
  -- Cartera y cotizaciones
  public.notas_venta,
  public.pagos,
  public.cotizacion_items,
  public.cotizaciones,
  -- Inventario
  public.consumos_capa,
  public.capas_costo,
  public.toma_seriales,
  public.toma_productos,
  public.tomas_inventario,
  public.movimiento_items,
  public.entrada_descuentos,
  public.movimientos,
  public.orden_compra_items,
  public.ordenes_compra,
  public.unidades,
  public.productos,
  public.familias,
  -- Terceros
  public.clientes,
  public.proveedores,
  public.terceros,
  -- Historial
  public.auditoria,
  public.intentos_clave
restart identity;

commit;

-- Verificación: todo debe dar 0
select 'productos' as tabla, count(*) from public.productos
union all select 'unidades', count(*) from public.unidades
union all select 'clientes', count(*) from public.clientes
union all select 'proveedores', count(*) from public.proveedores
union all select 'terceros', count(*) from public.terceros
union all select 'movimientos', count(*) from public.movimientos
union all select 'cotizaciones', count(*) from public.cotizaciones
union all select 'ordenes_compra', count(*) from public.ordenes_compra
union all select 'pagos', count(*) from public.pagos
union all select 'comprobantes', count(*) from public.comprobantes
union all select 'gastos', count(*) from public.gastos
union all select 'tomas_inventario', count(*) from public.tomas_inventario
union all select 'auditoria', count(*) from public.auditoria;
