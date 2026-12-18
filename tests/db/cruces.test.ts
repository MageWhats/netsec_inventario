import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, error, registrar, unaComo } from './base'

// Migración 0036: cruces de comprobantes contables con ventas y entradas
let db: PGlite
let cliente: string
let otroCliente: string
let proveedor: string
let producto: string
let banco: string

const hoy = 'public.hoy_colombia()'
const vender = (precio: number, quien = cliente) =>
  unaComo<{ id: string }>(
    db,
    'admin',
    'select public.registrar_venta(p_items => $1::jsonb, p_cliente_id => $2, p_credito => true, p_vence => current_date + 30) as id',
    [JSON.stringify([{ producto_id: producto, cantidad: 1, precio_unitario: precio }]), quien],
  ).then((r) => r.id)
const saldo = (venta: string) =>
  unaComo<{ saldo: string }>(db, 'contador', 'select saldo from public.cartera where id = $1', [venta]).then((r) => Number(r.saldo))
const comprobante = (lineas: unknown[], descripcion = 'Cruce') =>
  unaComo<{ id: string }>(db, 'contador', `select public.registrar_comprobante('CC', ${hoy}, $1, $2::jsonb) as id`, [
    descripcion,
    JSON.stringify(lineas),
  ]).then((r) => r.id)

beforeAll(async () => {
  db = await crearBase()
  const nuevoCliente = (nombre: string, doc: string) =>
    unaComo<{ id: string }>(db, 'admin', "insert into public.clientes (nombre, tipo_documento, documento) values ($1, 'CC', $2) returning id", [
      nombre,
      doc,
    ]).then((r) => r.id)
  cliente = await nuevoCliente('Adania Márquez', '1045678901')
  otroCliente = await nuevoCliente('Otro cliente', '1045678902')
  proveedor = await crearProveedor(db, 'Mayorista cruces')
  producto = await crearProducto(db, { nombre: 'Audífonos cruces' })
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  banco = (await unaComo<{ id: string }>(db, 'contador', "select public.crear_cuenta_tesoreria('Banco cruces', 'banco') as id")).id
  await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 10, costo_unitario: 50_000 }], { proveedorId: proveedor })
})

describe('cruces con ventas', () => {
  it('una línea a la 1305 se reparte entre dos ventas y baja su saldo; editar y anular lo recalculan', async () => {
    const v1 = await vender(90_000)
    const v2 = await vender(130_000)
    const id = await comprobante([
      { cuenta: '11100501', debito: 100_000 },
      {
        cuenta: '130505',
        credito: 100_000,
        cliente_id: cliente,
        aplicaciones: [
          { movimiento_id: v1, valor: 90_000 },
          { movimiento_id: v2, valor: 10_000 },
        ],
      },
    ])
    expect([await saldo(v1), await saldo(v2)]).toEqual([0, 120_000])

    // Facturas por cruzar: al editar este comprobante, lo suyo cuenta como disponible
    const pendientes = await como<{ numero: number; saldo: string }>(
      db,
      'contador',
      "select numero, saldo from public.facturas_por_cruzar('cliente', $1, $2)",
      [cliente, id],
    )
    expect(pendientes.map((f) => Number(f.saldo))).toEqual([90_000, 130_000])

    await como(db, 'contador', `select public.editar_comprobante($1, ${hoy}, 'Cruce corregido', $2::jsonb)`, [
      id,
      JSON.stringify([
        { cuenta: '11100501', debito: 45_000 },
        { cuenta: '130505', credito: 45_000, cliente_id: cliente, aplicaciones: [{ movimiento_id: v2, valor: 45_000 }] },
      ]),
    ])
    expect([await saldo(v1), await saldo(v2)]).toEqual([90_000, 85_000])

    // Con cruces vigentes la venta no se anula
    await como(db, 'admin', "select public.definir_clave_anulacion('4821')")
    expect(await error(como(db, 'admin', "select public.anular_movimiento($1, 'Registrada por error', '4821')", [v2]))).toMatch(
      /cruces/,
    )
    await como(db, 'contador', "select public.anular_comprobante($1, 'Cruce equivocado')", [id])
    expect(await saldo(v2)).toBe(130_000)
  })

  it('valida cliente, cuenta, saldo y valor de la línea', async () => {
    const v = await vender(50_000)
    const otra = await vender(50_000, otroCliente)
    const linea = (aplicaciones: unknown[], extra: Record<string, unknown> = {}) => [
      { cuenta: '11100501', debito: 60_000 },
      { cuenta: '130505', credito: 60_000, cliente_id: cliente, aplicaciones, ...extra },
    ]
    expect(await error(comprobante(linea([{ movimiento_id: otra, valor: 10_000 }])))).toMatch(/otro cliente/)
    expect(await error(comprobante(linea([{ movimiento_id: v, valor: 50_001 }])))).toMatch(/le quedan/)
    expect(
      await error(
        comprobante([
          { cuenta: '130505', debito: 10_000, cliente_id: cliente, aplicaciones: [{ movimiento_id: v, valor: 10_000 }] },
          { cuenta: '11100501', credito: 10_000 },
        ]),
      ),
    ).toMatch(/línea crédito a clientes/)
    const v2 = await vender(50_000)
    expect(
      await error(
        comprobante(
          linea([
            { movimiento_id: v, valor: 40_000 },
            { movimiento_id: v2, valor: 40_000 },
          ]),
        ),
      ),
    ).toMatch(/supera el valor de la línea/)
    expect(await saldo(v)).toBe(50_000)
  })
})

describe('cruces con entradas', () => {
  it('una línea débito a la 2205 baja lo pendiente de pagar de la entrada', async () => {
    const { id: entrada } = await unaComo<{ id: string }>(
      db,
      'admin',
      'select public.registrar_entrada(p_proveedor_id => $1, p_items => $2::jsonb) as id',
      [proveedor, JSON.stringify([{ producto_id: producto, cantidad: 2, costo_unitario: 50_000 }])],
    )
    await comprobante([
      { cuenta: '2205', debito: 30_000, proveedor_id: proveedor, aplicaciones: [{ movimiento_id: entrada, valor: 30_000 }] },
      { cuenta: '11100501', credito: 30_000 },
    ])
    expect(
      await error(como(db, 'contador', "select public.pagar_entrada($1, $2, 'transferencia', 70001)", [entrada, banco])),
    ).toMatch(/supera lo pendiente/)
    await como(db, 'contador', "select public.pagar_entrada($1, $2, 'transferencia', 70000)", [entrada, banco])
  })
})
