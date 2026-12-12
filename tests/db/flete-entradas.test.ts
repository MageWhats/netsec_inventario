import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, costoPromedio, crearBase, crearProducto, crearProveedor, error, unaComo } from './base'

// Migración 0035: flete de las compras (parte del costo del inventario)
let db: PGlite
let proveedor: string
let transportadora: string
let cargador: string
let cable: string
let banco: string

const lineasMI = (movimientoId: string) =>
  como<{ cuenta: string; debito: string; credito: string; proveedor_id: string | null }>(
    db,
    'contador',
    `select a.cuenta, a.debito, a.credito, a.proveedor_id from public.asientos a join public.comprobantes c on c.id = a.comprobante_id
     where c.movimiento_id = $1 and c.tipo = 'MI' and c.anula_id is null order by c.created_at, a.linea`,
    [movimientoId],
  ).then((f) =>
    f.map((l) => [l.cuenta, Number(l.debito), Number(l.credito), l.proveedor_id === proveedor ? 'prov' : l.proveedor_id === transportadora ? 'transp' : null]),
  )

function entrada(args: Record<string, unknown>) {
  const nombres = Object.keys(args)
  const json = (n: string) => ['p_items', 'p_pago', 'p_flete'].includes(n)
  return unaComo<{ id: string }>(
    db,
    'admin',
    `select public.registrar_entrada(${nombres.map((n, i) => `${n} => $${i + 1}${json(n) ? '::jsonb' : ''}`).join(', ')}) as id`,
    nombres.map((n) => (json(n) ? JSON.stringify(args[n]) : args[n])),
  ).then((r) => r.id)
}

// 10 cargadores × 9.000 + 2 cables × 5.000 = 100.000; el flete de 10.000 sube cada costo un 10 %
const items = () => [
  { producto_id: cargador, cantidad: 10, costo_unitario: 9_000 },
  { producto_id: cable, cantidad: 2, costo_unitario: 5_000 },
]

beforeAll(async () => {
  db = await crearBase()
  proveedor = await crearProveedor(db, 'Mayorista')
  transportadora = await crearProveedor(db, 'Transportadora')
  cargador = await crearProducto(db, { nombre: 'Cargador flete' })
  cable = await crearProducto(db, { nombre: 'Cable flete' })
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  banco = (await unaComo<{ id: string }>(db, 'contador', "select public.crear_cuenta_tesoreria('Banco flete', 'banco') as id")).id
  await como(
    db,
    'contador',
    "select public.registrar_comprobante('SI', (select fecha_inicio from public.configuracion_contable), 'Apertura', $1::jsonb)",
    [JSON.stringify([{ cuenta: '11100501', debito: 1_000_000 }, { cuenta: '3105', credito: 1_000_000 }])],
  )
})

describe('flete de la entrada', () => {
  it('lo cobra el mismo proveedor: sube el costo y la deuda con él', async () => {
    const id = await entrada({ p_proveedor_id: proveedor, p_items: items(), p_flete: { valor: 10_000 } })
    expect(await costoPromedio(db, cargador)).toBe(9_900)
    expect(await costoPromedio(db, cable)).toBe(5_500)
    expect(await lineasMI(id)).toEqual([
      ['1435', 110_000, 0, null],
      ['2205', 0, 110_000, 'prov'],
    ])
  })

  it('lo cobra una transportadora: la deuda con el proveedor es solo la mercancía', async () => {
    const id = await entrada({
      p_proveedor_id: proveedor,
      p_items: items(),
      p_flete: { valor: 10_000, transportadora_id: transportadora },
    })
    expect(await lineasMI(id)).toEqual([
      ['1435', 100_000, 0, null],
      ['2205', 0, 100_000, 'prov'],
      ['1435', 10_000, 0, null],
      ['2335', 0, 10_000, 'transp'],
    ])
    // Pagarle al proveedor desde la entrada: solo los 100.000 de la mercancía
    expect(
      await error(como(db, 'contador', "select public.pagar_entrada($1, $2, 'transferencia', 100001)", [id, banco])),
    ).toMatch(/supera lo pendiente/)
    await como(db, 'contador', "select public.pagar_entrada($1, $2, 'transferencia')", [id, banco])
    const [{ valor }] = await como<{ valor: string }>(db, 'contador', 'select valor from public.egresos where movimiento_id = $1', [id])
    expect(Number(valor)).toBe(100_000)
  })

  it('ya pagado de un banco; anular la entrada lo reversa', async () => {
    const id = await entrada({
      p_proveedor_id: proveedor,
      p_items: items(),
      p_flete: { valor: 10_000, cuenta_tesoreria_id: banco },
    })
    expect(await lineasMI(id)).toEqual([
      ['1435', 100_000, 0, null],
      ['2205', 0, 100_000, 'prov'],
      ['1435', 10_000, 0, null],
      ['11100501', 0, 10_000, null],
    ])
    await como(db, 'admin', "select public.definir_clave_anulacion('4821')")
    await como(db, 'admin', "select public.anular_movimiento($1, 'Registrada por error', '4821')", [id])
    const { anulacion } = await unaComo<{ anulacion: string }>(db, 'admin', 'select id as anulacion from public.movimientos where anula_id = $1', [id])
    expect(await lineasMI(anulacion)).toEqual([
      ['1435', 0, 100_000, null],
      ['2205', 100_000, 0, 'prov'],
      ['1435', 0, 10_000, null],
      ['11100501', 10_000, 0, null],
    ])
  })

  it('editar la entrada recalcula el flete; validaciones', async () => {
    const id = await entrada({ p_proveedor_id: proveedor, p_items: items(), p_flete: { valor: 10_000 } })
    await unaComo(
      db,
      'admin',
      'select public.editar_entrada(p_movimiento_id => $1, p_proveedor_id => $2, p_items => $3::jsonb, p_flete => $4::jsonb) as id',
      [id, proveedor, JSON.stringify(items()), JSON.stringify({ valor: 20_000, transportadora_id: transportadora })],
    )
    expect(await lineasMI(id)).toEqual([
      ['1435', 100_000, 0, null],
      ['2205', 0, 100_000, 'prov'],
      ['1435', 20_000, 0, null],
      ['2335', 0, 20_000, 'transp'],
    ])
    expect(
      await error(entrada({ p_proveedor_id: proveedor, p_items: items(), p_flete: { valor: -1 } })),
    ).toMatch(/negativo/)
    expect(
      await error(
        entrada({ p_proveedor_id: proveedor, p_items: items(), p_flete: { valor: 1, transportadora_id: transportadora, cuenta_tesoreria_id: banco } }),
      ),
    ).toMatch(/no las dos/)
    expect(
      await error(
        unaComo(
          db,
          'bodega',
          'select public.registrar_entrada(p_proveedor_id => $1, p_items => $2::jsonb, p_flete => $3::jsonb) as id',
          [proveedor, JSON.stringify(items()), JSON.stringify({ valor: 1, cuenta_tesoreria_id: banco })],
        ),
      ),
    ).toMatch(/contadora/)
  })

  it('el flete de las ventas es gasto de ventas (523550)', async () => {
    const [cat] = await como<{ cuenta: string }>(db, 'contador', "select cuenta from public.categorias_gasto where nombre = 'Transporte y fletes'")
    expect(cat!.cuenta).toBe('523550')
  })
})
