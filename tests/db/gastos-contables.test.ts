import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, error, registrar, unaComo } from './base'

// Migración 0034: todos los gastos de la clase 5 en Tesorería → Gastos
let db: PGlite
let proveedor: string

const gastos = () =>
  como<{ tipo: string; cuenta: string; cuenta_nombre: string; grupo_nombre: string; concepto: string; tercero: string | null; valor: string }>(
    db,
    'contador',
    "select * from public.gastos_del_periodo(date_trunc('month', public.hoy_colombia())::date, public.hoy_colombia()) order by cuenta",
  ).then((f) => f.map((g) => [g.tipo, g.cuenta, g.concepto, g.tercero, Number(g.valor)]))

beforeAll(async () => {
  db = await crearBase()
  proveedor = await crearProveedor(db, 'Estación de servicio')
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  const producto = await crearProducto(db, { nombre: 'Cable gastos' })
  await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 3, costo_unitario: 5_000 }], { proveedorId: proveedor })
  await registrar(db, 'admin', 'ajuste_salida', [{ producto_id: producto, cantidad: 1 }], { motivo: 'obsequio' })
})

describe('gastos del período', () => {
  it('trae los gastos de comprobantes contables y de inventario; el tercero sale de otra línea si falta', async () => {
    // Combustible: el tercero va en la cuenta por pagar, no en la del gasto
    await como(
      db,
      'contador',
      "select public.registrar_comprobante('CC', public.hoy_colombia(), 'Combustible moto', $1::jsonb)",
      [JSON.stringify([{ cuenta: '519535', debito: 31_320 }, { cuenta: '2335', credito: 31_320, proveedor_id: proveedor }])],
    )
    const anulado = await unaComo<{ id: string }>(
      db,
      'contador',
      "select public.registrar_comprobante('CC', public.hoy_colombia(), 'Taxi duplicado', $1::jsonb) as id",
      [JSON.stringify([{ cuenta: '519545', debito: 12_000 }, { cuenta: '110505', credito: 12_000 }])],
    )
    await como(db, 'contador', "select public.anular_comprobante($1, 'Registrado dos veces')", [anulado.id])

    expect(await gastos()).toEqual([
      ['CC', '519535', 'Combustible moto', 'Estación de servicio', 31_320],
      ['MI', '52356001', 'Ajuste − (obsequio) NetA-000001', null, 5_000],
    ])
    expect(await error(como(db, 'bodega', 'select * from public.gastos_del_periodo(current_date, current_date)'))).toMatch(/permisos/)
  })
})
