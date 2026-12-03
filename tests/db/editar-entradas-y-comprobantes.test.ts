import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, costoPromedio, crearBase, crearProducto, crearProveedor, error, stock, unaComo } from './base'

// Migración 0030: editar entradas (sobre la misma entrada) y comprobantes manuales
let db: PGlite
let proveedor: string
let otroProveedor: string
let switchId: string
let router: string
let camara: string
let banco: string

const lineasMI = (movimientoId: string) =>
  como<{ numero: number; cuenta: string; debito: string; credito: string; proveedor_id: string | null }>(
    db,
    'contador',
    `select c.numero, a.cuenta, a.debito, a.credito, a.proveedor_id from public.asientos a
     join public.comprobantes c on c.id = a.comprobante_id
     where c.movimiento_id = $1 and c.tipo = 'MI' order by a.linea`,
    [movimientoId],
  )

function llamar(fn: string, usuario: 'admin' | 'bodega' | 'contador', args: Record<string, unknown>) {
  const nombres = Object.keys(args)
  const json = (n: string) => n === 'p_items' || n === 'p_lineas' || n === 'p_pago'
  return unaComo<{ id: string }>(
    db,
    usuario,
    `select public.${fn}(${nombres.map((n, i) => `${n} => $${i + 1}${json(n) ? '::jsonb' : ''}`).join(', ')}) as id`,
    nombres.map((n) => (json(n) ? JSON.stringify(args[n]) : args[n])),
  ).then((r) => r.id)
}

const entrada = (args: Record<string, unknown>) => llamar('registrar_entrada', 'admin', args)
const editar = (args: Record<string, unknown>, usuario: 'admin' | 'bodega' = 'admin') =>
  llamar('editar_entrada', usuario, args)

beforeAll(async () => {
  db = await crearBase()
  proveedor = await crearProveedor(db)
  otroProveedor = await crearProveedor(db, 'Otro proveedor')
  switchId = await crearProducto(db, { nombre: 'Switch editar' })
  router = await crearProducto(db, { nombre: 'Router editar' })
  camara = await crearProducto(db, { nombre: 'Cámara editar', serializado: true })
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  banco = (await unaComo<{ id: string }>(db, 'contador', "select public.crear_cuenta_tesoreria('Banco editar', 'banco') as id")).id
  await como(
    db,
    'contador',
    "select public.registrar_comprobante('SI', (select fecha_inicio from public.configuracion_contable), 'Apertura', $1::jsonb)",
    [JSON.stringify([{ cuenta: '11100501', debito: 5_000_000 }, { cuenta: '3105', credito: 5_000_000 }])],
  )
})

describe('editar entradas', () => {
  it('cambia productos, seriales, costos, descuento y proveedor conservando el número y el comprobante', async () => {
    const id = await entrada({
      p_proveedor_id: proveedor,
      p_items: [
        { producto_id: switchId, cantidad: 10, costo_unitario: 100_000 },
        { producto_id: camara, costo_unitario: 300_000, series: [{ numero_serie: 'ED-1' }, { numero_serie: 'ED-2' }] },
      ],
    })
    const [antes] = await lineasMI(id)
    const { numero } = await unaComo<{ numero: number }>(db, 'admin', 'select numero from public.movimientos where id = $1', [id])

    await editar({
      p_movimiento_id: id,
      p_proveedor_id: otroProveedor,
      p_referencia: 'FAC-99',
      p_items: [
        { producto_id: router, cantidad: 4, costo_unitario: 50_000, descuento: 20_000 },
        { producto_id: camara, costo_unitario: 300_000, series: [{ numero_serie: 'ED-1' }, { numero_serie: 'ED-3' }] },
      ],
      p_descuento: 18_000,
    })

    const mov = await unaComo<{ numero: number; proveedor_id: string; referencia: string; descuento: string }>(
      db,
      'admin',
      'select numero, proveedor_id, referencia, descuento from public.movimientos where id = $1',
      [id],
    )
    expect(mov).toMatchObject({ numero, proveedor_id: otroProveedor, referencia: 'FAC-99' })
    expect(Number(mov.descuento)).toBe(38_000)
    expect(await stock(db, switchId)).toBe(0)
    expect(await stock(db, router)).toBe(4)
    expect(await stock(db, camara)).toBe(2)
    expect((await como<{ numero_serie: string }>(db, 'admin', 'select numero_serie from public.unidades order by 1')).map((u) => u.numero_serie)).toEqual(
      ['ED-1', 'ED-3'],
    )
    // 4 × 50.000 − 20.000 = 180.000 + 600.000 = 780.000, menos 18.000 → 762.000
    const lineas = await lineasMI(id)
    expect(lineas.map((l) => [l.cuenta, Number(l.debito), Number(l.credito), l.proveedor_id])).toEqual([
      ['1435', 762_000, 0, null],
      ['2205', 0, 762_000, otroProveedor],
    ])
    expect(lineas[0]!.numero).toBe(antes!.numero)
    expect(await costoPromedio(db, router)).toBe(43_961.54)
    // Lo digitado queda para volver a editar
    const detalle = await unaComo<{ global: string; productos: Record<string, { costo_unitario: number; descuento: number }> }>(
      db,
      'admin',
      'select global, productos from public.entrada_descuentos where movimiento_id = $1',
      [id],
    )
    expect(Number(detalle.global)).toBe(18_000)
    expect(detalle.productos[router]).toEqual({ costo_unitario: 50_000, descuento: 20_000 })
    // La serie E sigue sin huecos
    const otra = await entrada({ p_proveedor_id: proveedor, p_items: [{ producto_id: switchId, cantidad: 1, costo_unitario: 1000 }] })
    expect((await unaComo<{ numero: number }>(db, 'admin', 'select numero from public.movimientos where id = $1', [otra])).numero).toBe(
      numero + 1,
    )
  })

  it('no se edita si ya salió mercancía, si es de bodega o si lo pagado supera el nuevo total', async () => {
    const id = await entrada({ p_proveedor_id: proveedor, p_items: [{ producto_id: switchId, cantidad: 5, costo_unitario: 10_000 }] })
    const items = [{ producto_id: switchId, cantidad: 5, costo_unitario: 9_000 }]
    expect(await error(editar({ p_movimiento_id: id, p_proveedor_id: proveedor, p_items: items }, 'bodega'))).toMatch(/administrador/)

    await como(db, 'contador', "select public.pagar_entrada($1, $2, 'transferencia', 48000)", [id, banco])
    expect(await error(editar({ p_movimiento_id: id, p_proveedor_id: proveedor, p_items: items }))).toMatch(/por debajo de lo ya pagado/)
    expect(
      await error(
        editar({ p_movimiento_id: id, p_proveedor_id: otroProveedor, p_items: [{ producto_id: switchId, cantidad: 5, costo_unitario: 10_000 }] }),
      ),
    ).toMatch(/cambiar el proveedor/)
    // Un error deja todo como estaba
    expect(await stock(db, switchId)).toBe(6)

    await unaComo(
      db,
      'admin',
      'select public.registrar_venta(p_items => $1::jsonb, p_credito => false) as id',
      [JSON.stringify([{ producto_id: switchId, cantidad: 6, precio_unitario: 20_000 }])],
    )
    expect(
      await error(editar({ p_movimiento_id: id, p_proveedor_id: proveedor, p_items: [{ producto_id: switchId, cantidad: 5, costo_unitario: 10_000 }] })),
    ).toMatch(/ya salió mercancía/)
  })

  it('recibiendo una orden: no pasa de lo pedido y la orden se reabre o se cierra', async () => {
    const { id: orden } = await unaComo<{ id: string }>(
      db,
      'admin',
      'select public.guardar_orden_compra(p_proveedor_id => $1, p_items => $2::jsonb) as id',
      [proveedor, JSON.stringify([{ producto_id: router, cantidad: 3, costo_unitario: 70_000 }])],
    )
    const estado = () =>
      unaComo<{ estado: string }>(db, 'admin', 'select estado from public.ordenes_compra where id = $1', [orden]).then((r) => r.estado)
    const id = await entrada({ p_orden_id: orden, p_items: [{ producto_id: router, cantidad: 3, costo_unitario: 70_000 }] })
    expect(await estado()).toBe('recibida')

    await editar({ p_movimiento_id: id, p_items: [{ producto_id: router, cantidad: 2, costo_unitario: 70_000 }] })
    expect(await estado()).toBe('abierta')
    expect(
      await error(editar({ p_movimiento_id: id, p_items: [{ producto_id: router, cantidad: 4, costo_unitario: 70_000 }] })),
    ).toMatch(/más de lo pedido/)
    expect(
      await error(editar({ p_movimiento_id: id, p_items: [{ producto_id: switchId, cantidad: 1, costo_unitario: 70_000 }] })),
    ).toMatch(/productos de la orden/)
    await editar({ p_movimiento_id: id, p_items: [{ producto_id: router, cantidad: 3, costo_unitario: 65_000 }] })
    expect(await estado()).toBe('recibida')
    const { proveedor_id } = await unaComo<{ proveedor_id: string }>(db, 'admin', 'select proveedor_id from public.movimientos where id = $1', [id])
    expect(proveedor_id).toBe(proveedor)
  })
})

describe('editar comprobantes manuales', () => {
  it('cambia fecha, descripción y líneas conservando el número', async () => {
    const id = await llamar('registrar_comprobante', 'contador', {
      p_tipo: 'CC',
      p_fecha: new Date().toISOString().slice(0, 10),
      p_descripcion: 'Nota contable',
      p_lineas: [
        { cuenta: '5305', debito: 10_000 },
        { cuenta: '11100501', credito: 10_000 },
      ],
    })
    const { numero } = await unaComo<{ numero: number }>(db, 'contador', 'select numero from public.comprobantes where id = $1', [id])
    await llamar('editar_comprobante', 'contador', {
      p_id: id,
      p_fecha: new Date().toISOString().slice(0, 10),
      p_descripcion: 'Nota contable corregida',
      p_lineas: [
        { cuenta: '5305', debito: 12_000 },
        { cuenta: '5305', debito: 3_000 },
        { cuenta: '11100501', credito: 15_000 },
      ],
    })
    const comp = await unaComo<{ numero: number; descripcion: string }>(
      db,
      'contador',
      'select numero, descripcion from public.comprobantes where id = $1',
      [id],
    )
    expect(comp).toEqual({ numero, descripcion: 'Nota contable corregida' })
    const lineas = await como<{ debito: string; credito: string }>(
      db,
      'contador',
      'select debito, credito from public.asientos where comprobante_id = $1 order by linea',
      [id],
    )
    expect(lineas.map((l) => [Number(l.debito), Number(l.credito)])).toEqual([
      [12_000, 0],
      [3_000, 0],
      [0, 15_000],
    ])
    expect(
      await error(
        llamar('editar_comprobante', 'contador', {
          p_id: id,
          p_fecha: new Date().toISOString().slice(0, 10),
          p_descripcion: 'Descuadrado',
          p_lineas: [
            { cuenta: '5305', debito: 1 },
            { cuenta: '11100501', credito: 2 },
          ],
        }),
      ),
    ).toMatch(/no cuadra/)
    expect(await error(llamar('editar_comprobante', 'lectura' as 'contador', { p_id: id, p_fecha: null, p_descripcion: 'x', p_lineas: [] }))).toMatch(
      /contadora/,
    )
  })

  it('los automáticos no se editan a mano', async () => {
    const { id } = await unaComo<{ id: string }>(db, 'contador', "select id from public.comprobantes where tipo = 'MI' limit 1")
    expect(
      await error(
        llamar('editar_comprobante', 'contador', {
          p_id: id,
          p_fecha: new Date().toISOString().slice(0, 10),
          p_descripcion: 'Cambio',
          p_lineas: [
            { cuenta: '5305', debito: 1 },
            { cuenta: '11100501', credito: 1 },
          ],
        }),
      ),
    ).toMatch(/lo generó un documento/)
  })
})
