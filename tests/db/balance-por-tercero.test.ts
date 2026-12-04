import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, error, unaComo } from './base'

// Migración 0031: balance de prueba por tercero y auxiliar por tercero
let db: PGlite
let ana: string
let beto: string
let banco: string

const hoy = () => unaComo<{ d: string }>(db, 'contador', 'select public.hoy_colombia()::text d').then((r) => r.d)

beforeAll(async () => {
  db = await crearBase()
  ana = await crearProveedor(db, 'Ana proveedora')
  beto = await crearProveedor(db, 'Beto proveedor')
  const producto = await crearProducto(db, { nombre: 'Switch balance' })
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  banco = (await unaComo<{ id: string }>(db, 'contador', "select public.crear_cuenta_tesoreria('Banco balance', 'banco') as id")).id
  await como(
    db,
    'contador',
    "select public.registrar_comprobante('SI', (select fecha_inicio from public.configuracion_contable), 'Apertura', $1::jsonb)",
    [JSON.stringify([{ cuenta: '11100501', debito: 10_000_000 }, { cuenta: '3105', credito: 10_000_000 }])],
  )
  // Ana: compra 650.000 y se le paga todo. Beto: compra 1.000.000 y se le pagan 400.000
  for (const [proveedor, costo, pago] of [
    [ana, 650_000, null],
    [beto, 1_000_000, 400_000],
  ] as const) {
    const { id } = await unaComo<{ id: string }>(
      db,
      'admin',
      'select public.registrar_entrada(p_proveedor_id => $1, p_items => $2::jsonb) as id',
      [proveedor, JSON.stringify([{ producto_id: producto, cantidad: 1, costo_unitario: costo }])],
    )
    await como(db, 'contador', "select public.pagar_entrada($1, $2, 'transferencia', $3)", [id, banco, pago])
  }
})

describe('balance de prueba por tercero', () => {
  it('cada proveedor con lo comprado, lo pagado y lo que se le debe; los saldados también salen', async () => {
    const d = await hoy()
    const filas = await como<{ cuenta: string; nombre: string; debitos: string; creditos: string; saldo_final: string }>(
      db,
      'contador',
      "select * from public.balance_terceros(date_trunc('month', $1::date)::date, $1::date) where cuenta = '2205'",
      [d],
    )
    expect(filas.map((f) => [f.nombre, Number(f.debitos), Number(f.creditos), Number(f.saldo_final)])).toEqual([
      ['Ana proveedora', 650_000, 650_000, 0],
      ['Beto proveedor', 400_000, 1_000_000, 600_000],
    ])
    // Los terceros suman lo que dice la cuenta en el balance
    const [cuenta] = await como<{ saldo_final: string }>(
      db,
      'contador',
      "select saldo_final from public.balance_prueba(date_trunc('month', $1::date)::date, $1::date) where codigo = '2205'",
      [d],
    )
    expect(Number(cuenta!.saldo_final)).toBe(600_000)
    // Las cuentas sin terceros salen como "Sin tercero"
    const caja = await como<{ clase: string }>(
      db,
      'contador',
      "select clase from public.balance_terceros(date_trunc('month', $1::date)::date, $1::date) where cuenta = '11100501'",
      [d],
    )
    expect(caja.map((f) => f.clase)).toEqual(['sin_tercero'])
    expect(await error(como(db, 'bodega', 'select * from public.balance_terceros(current_date, current_date)'))).toMatch(/permisos/)
  })

  it('el auxiliar filtrado por tercero es su estado de cuenta', async () => {
    const d = await hoy()
    const filas = await como<{ descripcion: string; debito: string | null; credito: string | null; saldo: string }>(
      db,
      'contador',
      "select * from public.auxiliar_cuenta('2205', date_trunc('month', $1::date)::date, $1::date, 'proveedor', $2)",
      [d, beto],
    )
    expect(filas.map((f) => [Number(f.debito ?? 0), Number(f.credito ?? 0), Number(f.saldo)])).toEqual([
      [0, 0, 0],
      [0, 1_000_000, 1_000_000],
      [400_000, 0, 600_000],
    ])
    const sinFiltro = await como(
      db,
      'contador',
      "select * from public.auxiliar_cuenta('2205', date_trunc('month', $1::date)::date, $1::date)",
      [d],
    )
    expect(sinFiltro).toHaveLength(5)
  })
})
