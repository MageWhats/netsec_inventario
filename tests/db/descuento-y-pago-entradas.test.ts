import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, costoPromedio, crearBase, crearProducto, crearProveedor, error, unaComo } from './base'

// Migración 0029: descuento del proveedor en la entrada y pago desde la entrada
let db: PGlite
let proveedor: string
let switchId: string
let camara: string
let banco: string

const lineasMI = (movimientoId: string) =>
  como<{ cuenta: string; debito: string; credito: string }>(
    db,
    'contador',
    `select a.cuenta, a.debito, a.credito from public.asientos a join public.comprobantes c on c.id = a.comprobante_id
     where c.movimiento_id = $1 and c.tipo = 'MI' order by a.linea`,
    [movimientoId],
  ).then((f) => f.map((l) => [l.cuenta, Number(l.debito), Number(l.credito)]))

const debeProveedor = () =>
  unaComo<{ s: string }>(
    db,
    'contador',
    `select coalesce(sum(a.credito - a.debito), 0) s from public.asientos a where a.cuenta like '2205%' and a.proveedor_id = $1`,
    [proveedor],
  ).then((r) => Number(r.s))

const pagosDe = (movimientoId: string) =>
  como<{ valor: string; anulado_at: string | null }>(
    db,
    'contador',
    'select valor, anulado_at from public.egresos where movimiento_id = $1 order by numero',
    [movimientoId],
  )

function entrada(args: Record<string, unknown>, usuario: 'admin' | 'bodega' = 'admin') {
  const nombres = Object.keys(args)
  const sql = `select public.registrar_entrada(${nombres
    .map((n, i) => `${n} => $${i + 1}${n === 'p_items' || n === 'p_pago' ? '::jsonb' : ''}`)
    .join(', ')}) as id`
  return unaComo<{ id: string }>(
    db,
    usuario,
    sql,
    nombres.map((n) => (n === 'p_items' || n === 'p_pago' ? JSON.stringify(args[n]) : args[n])),
  ).then((r) => r.id)
}

beforeAll(async () => {
  db = await crearBase()
  proveedor = await crearProveedor(db)
  switchId = await crearProducto(db, { nombre: 'Switch descuento' })
  camara = await crearProducto(db, { nombre: 'Cámara descuento', serializado: true })
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  banco = (await unaComo<{ id: string }>(db, 'contador', "select public.crear_cuenta_tesoreria('Banco pagos', 'banco') as id")).id
  await como(
    db,
    'contador',
    "select public.registrar_comprobante('SI', (select fecha_inicio from public.configuracion_contable), 'Apertura', $1::jsonb)",
    [JSON.stringify([{ cuenta: '11100501', debito: 10_000_000 }, { cuenta: '3105', credito: 10_000_000 }])],
  )
})

describe('descuento en la entrada', () => {
  it('se reparte entre los costos: inventario y proveedor quedan por el neto', async () => {
    // Factura: 10 × 100.000 + 2 cámaras × 500.000 = 2.000.000, con 200.000 de descuento (10 %)
    const id = await entrada({
      p_proveedor_id: proveedor,
      p_items: [
        { producto_id: switchId, cantidad: 10, costo_unitario: 100_000 },
        { producto_id: camara, costo_unitario: 500_000, series: [{ numero_serie: 'CAM-D1' }, { numero_serie: 'CAM-D2' }] },
      ],
      p_descuento: 200_000,
    })
    expect(await lineasMI(id)).toEqual([
      ['1435', 1_800_000, 0],
      ['2205', 0, 1_800_000],
    ])
    expect(await costoPromedio(db, switchId)).toBe(90_000)
    expect(await costoPromedio(db, camara)).toBe(450_000)
    const { descuento } = await unaComo<{ descuento: string }>(db, 'admin', 'select descuento from public.movimientos where id = $1', [id])
    expect(Number(descuento)).toBe(200_000)
    expect(await debeProveedor()).toBe(1_800_000)
  })

  it('valida el descuento', async () => {
    const items = [{ producto_id: switchId, cantidad: 1, costo_unitario: 100_000 }]
    expect(await error(entrada({ p_proveedor_id: proveedor, p_items: items, p_descuento: 100_000 }))).toMatch(/menor que el valor/)
    expect(await error(entrada({ p_proveedor_id: proveedor, p_items: items, p_descuento: -5 }))).toMatch(/negativo/)
    expect(
      await error(entrada({ p_proveedor_id: proveedor, p_items: [{ producto_id: switchId, cantidad: 1 }], p_descuento: 10 })),
    ).toMatch(/costo de cada producto/)
  })

  it('descuento por producto y, sobre lo que queda, el global', async () => {
    // Switch: 4 × 50.000 − 20.000 = 180.000; cámara: 1 × 200.000 − 0 = 200.000 → 380.000, menos 38.000 (10 %)
    const id = await entrada({
      p_proveedor_id: proveedor,
      p_items: [
        { producto_id: switchId, cantidad: 4, costo_unitario: 50_000, descuento: 20_000 },
        { producto_id: camara, costo_unitario: 200_000, series: [{ numero_serie: 'CAM-L1' }] },
      ],
      p_descuento: 38_000,
    })
    expect(await lineasMI(id)).toEqual([
      ['1435', 342_000, 0],
      ['2205', 0, 342_000],
    ])
    const { rows: costos } = await db.query<{ costo_unitario: string }>(
      'select costo_unitario from public.movimiento_items where movimiento_id = $1 order by costo_unitario',
      [id],
    )
    expect(costos.map((c) => Number(c.costo_unitario))).toEqual([40_500, 180_000])
    const { descuento } = await unaComo<{ descuento: string }>(db, 'admin', 'select descuento from public.movimientos where id = $1', [id])
    expect(Number(descuento)).toBe(58_000)
    expect(
      await error(
        entrada({
          p_proveedor_id: proveedor,
          p_items: [{ producto_id: switchId, cantidad: 1, costo_unitario: 1000, descuento: 1500 }],
        }),
      ),
    ).toMatch(/supera su valor/)
  })

  it('también al recibir una orden de compra', async () => {
    const { id: orden } = await unaComo<{ id: string }>(
      db,
      'admin',
      'select public.guardar_orden_compra(p_proveedor_id => $1, p_items => $2::jsonb) as id',
      [proveedor, JSON.stringify([{ producto_id: switchId, cantidad: 4, costo_unitario: 100_000 }])],
    )
    const id = await entrada({
      p_orden_id: orden,
      p_items: [{ producto_id: switchId, cantidad: 4, costo_unitario: 100_000 }],
      p_descuento: 40_000,
    })
    expect(await lineasMI(id)).toEqual([
      ['1435', 360_000, 0],
      ['2205', 0, 360_000],
    ])
    const { orden_compra_id } = await unaComo<{ orden_compra_id: string }>(
      db,
      'admin',
      'select orden_compra_id from public.movimientos where id = $1',
      [id],
    )
    expect(orden_compra_id).toBe(orden)
  })
})

describe('pago de la entrada', () => {
  it('pagada al registrarla: el proveedor queda en cero por esa entrada', async () => {
    const antes = await debeProveedor()
    const id = await entrada({
      p_proveedor_id: proveedor,
      p_items: [{ producto_id: switchId, cantidad: 5, costo_unitario: 60_000 }],
      p_descuento: 30_000,
      p_pago: { cuenta_tesoreria_id: banco, metodo: 'transferencia', referencia: 'TRF-1' },
    })
    expect((await pagosDe(id)).map((p) => Number(p.valor))).toEqual([270_000])
    expect(await debeProveedor()).toBe(antes)
  })

  it('bodega registra entradas pero no paga', async () => {
    expect(
      await error(
        entrada(
          {
            p_proveedor_id: proveedor,
            p_items: [{ producto_id: switchId, cantidad: 1, costo_unitario: 1000 }],
            p_pago: { cuenta_tesoreria_id: banco, metodo: 'efectivo' },
          },
          'bodega',
        ),
      ),
    ).toMatch(/contadora/)
  })

  it('pagos parciales hasta lo pendiente; con pagos vigentes no se anula', async () => {
    const id = await entrada({ p_proveedor_id: proveedor, p_items: [{ producto_id: switchId, cantidad: 2, costo_unitario: 50_000 }] })
    const pagar = (valor: number | null) =>
      unaComo<{ id: string }>(
        db,
        'contador',
        "select public.pagar_entrada($1, $2, 'transferencia', $3) as id",
        [id, banco, valor],
      ).then((r) => r.id)

    const primero = await pagar(40_000)
    expect(await error(pagar(70_000))).toMatch(/supera lo pendiente/)
    await pagar(null)
    expect((await pagosDe(id)).map((p) => Number(p.valor))).toEqual([40_000, 60_000])
    expect(await error(pagar(1))).toMatch(/ya está pagada/)

    await como(db, 'admin', "select public.definir_clave_anulacion('4821')")
    expect(
      await error(como(db, 'admin', "select public.anular_movimiento($1, 'Error de digitación', '4821')", [id])),
    ).toMatch(/tiene pagos/)
    await como(db, 'contador', "select public.anular_tesoreria('egresos', $1, 'Pago duplicado')", [primero])
    await pagar(null)
    expect((await pagosDe(id)).filter((p) => !p.anulado_at).map((p) => Number(p.valor))).toEqual([60_000, 40_000])
  })
})
