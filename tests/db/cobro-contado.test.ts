import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, error, registrar, unaComo } from './base'

// Migración 0037: dónde entra el dinero de una venta de contado y estado de pago en el listado
let db: PGlite
let producto: string
let cliente: string
let nequi: string

const lineasMI = (movimientoId: string) =>
  como<{ cuenta: string; debito: string; credito: string }>(
    db,
    'contador',
    `select a.cuenta, a.debito, a.credito from public.asientos a join public.comprobantes c on c.id = a.comprobante_id
     where c.movimiento_id = $1 order by c.created_at, a.linea`,
    [movimientoId],
  ).then((f) => f.filter((l) => !['1435', '6135'].includes(l.cuenta)).map((l) => [l.cuenta, Number(l.debito), Number(l.credito)]))

const vender = (args: Record<string, unknown>) =>
  unaComo<{ id: string }>(
    db,
    'admin',
    `select public.registrar_venta(p_items => $1::jsonb${args.cliente ? ', p_cliente_id => $2' : ', p_cliente_id => null'}${
      args.credito ? ', p_credito => true, p_vence => current_date + 30' : ''
    }${args.caja ? `, p_cuenta_tesoreria_id => $${args.cliente ? 3 : 2}` : ''}) as id`,
    [JSON.stringify([{ producto_id: producto, cantidad: 1, precio_unitario: 100_000 }]), ...(args.cliente ? [args.cliente] : []), ...(args.caja ? [args.caja] : [])],
  ).then((r) => r.id)

beforeAll(async () => {
  db = await crearBase()
  producto = await crearProducto(db, { nombre: 'Parlante cobro' })
  cliente = (
    await unaComo<{ id: string }>(db, 'admin', "insert into public.clientes (nombre, tipo_documento, documento) values ('Cliente cobro', 'CC', '1099887766') returning id")
  ).id
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  nequi = (await unaComo<{ id: string }>(db, 'contador', "select public.crear_cuenta_tesoreria('Nequi', 'banco') as id")).id
  await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 10, costo_unitario: 50_000 }], { proveedorId: await crearProveedor(db) })
})

describe('cobro de las ventas de contado', () => {
  it('el contado entra a la cuenta elegida; sin elegir, a la caja general', async () => {
    expect(await lineasMI(await vender({ caja: nequi }))).toEqual([
      ['11100501', 100_000, 0],
      ['4135', 0, 100_000],
    ])
    expect(await lineasMI(await vender({}))).toEqual([
      ['110505', 100_000, 0],
      ['4135', 0, 100_000],
    ])
    // Bodega elige dónde entró el dinero (ve los nombres, no los saldos)
    expect((await como<{ nombre: string }>(db, 'bodega', 'select nombre from public.cajas_para_cobrar()')).map((c) => c.nombre)).toEqual([
      'Caja general',
      'Nequi',
    ])
    expect(await error(vender({ cliente, credito: true, caja: nequi }))).toMatch(/crédito no entra a caja/)
  })

  it('la devolución, la anulación y pasarla a crédito usan la misma cuenta', async () => {
    const venta = await vender({ cliente, caja: nequi })
    const { id: devolucion } = await unaComo<{ id: string }>(
      db,
      'admin',
      "select public.registrar_movimiento(p_tipo => 'ajuste_entrada', p_motivo => 'devolucion_cliente', p_movimiento_origen_id => $1, p_items => $2::jsonb) as id",
      [venta, JSON.stringify([{ producto_id: producto, cantidad: 1 }])],
    )
    expect(await lineasMI(devolucion)).toEqual([
      ['4175', 100_000, 0],
      ['11100501', 0, 100_000],
    ])
    const otra = await vender({ cliente, caja: nequi })
    await como(db, 'admin', 'select public.cambiar_forma_pago($1, true, current_date + 30)', [otra])
    expect((await lineasMI(otra)).slice(-2)).toEqual([
      ['130505', 100_000, 0],
      ['11100501', 0, 100_000],
    ])
  })

  it('el listado trae la forma de pago, el vencimiento y el saldo de las ventas a crédito', async () => {
    const venta = await vender({ cliente, credito: true })
    await como(db, 'admin', "select public.registrar_pago($1, 40000, 'efectivo')", [venta])
    const [fila] = await como<{ credito: boolean; saldo_credito: string; vence: string | null }>(
      db,
      'admin',
      'select credito, saldo_credito, vence from public.movimientos_resumen where id = $1',
      [venta],
    )
    expect([fila!.credito, Number(fila!.saldo_credito), Boolean(fila!.vence)]).toEqual([true, 60_000, true])
    const [contado] = await como<{ credito: boolean; cuenta_cobro: string }>(
      db,
      'admin',
      'select credito, cuenta_cobro from public.movimientos_resumen where id = $1',
      [await vender({ caja: nequi })],
    )
    expect(contado).toEqual({ credito: false, cuenta_cobro: 'Nequi' })
  })
})
