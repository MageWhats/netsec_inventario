import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, registrar, unaComo } from './base'

// Migración 0031: ventas netas (lo vendido menos devoluciones y notas crédito, más notas débito)
let db: PGlite
let producto: string
let cliente: string

const vender = (cantidad: number, precio: number) =>
  unaComo<{ id: string }>(
    db,
    'admin',
    'select public.registrar_venta(p_items => $1::jsonb, p_cliente_id => $2, p_credito => true, p_vence => current_date + 30) as id',
    [JSON.stringify([{ producto_id: producto, cantidad, precio_unitario: precio }]), cliente],
  ).then((r) => r.id)

const netas = () =>
  como<Record<string, string | number>>(
    db,
    'admin',
    "select * from public.ventas_netas(date_trunc('month', public.hoy_colombia())::date, public.hoy_colombia())",
  )

beforeAll(async () => {
  db = await crearBase()
  producto = await crearProducto(db, { nombre: 'AirPods netas' })
  cliente = (
    await unaComo<{ id: string }>(
      db,
      'admin',
      "insert into public.clientes (nombre, tipo_documento, documento) values ('Cliente netas', 'CC', '1098765432') returning id",
    )
  ).id
  await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 10, costo_unitario: 50_000 }], {
    proveedorId: await crearProveedor(db),
  })
})

describe('ventas netas', () => {
  it('resta las devoluciones (al precio de la venta) y las notas crédito; suma las débito; ignora lo anulado', async () => {
    const venta = await vender(2, 100_000)
    await vender(1, 30_000)
    // Devuelven un producto de la primera venta
    await unaComo(
      db,
      'admin',
      "select public.registrar_movimiento(p_tipo => 'ajuste_entrada', p_motivo => 'devolucion_cliente', p_movimiento_origen_id => $1, p_items => $2::jsonb) as id",
      [venta, JSON.stringify([{ producto_id: producto, cantidad: 1 }])],
    )
    await como(db, 'admin', "select public.registrar_nota_venta($1, 'credito', 10000, 'Descuento por pronto pago')", [venta])
    await como(db, 'admin', "select public.registrar_nota_venta($1, 'debito', 5000, 'Cobro de envío adicional')", [venta])
    const anulada = (
      await unaComo<{ id: string }>(db, 'admin', "select public.registrar_nota_venta($1, 'credito', 1000, 'Nota que se anula') as id", [venta])
    ).id
    await como(db, 'admin', "select public.anular_nota_venta($1, 'Registrada por error')", [anulada])

    const [mes] = await netas()
    expect({
      ventas: mes!.ventas,
      unidades: mes!.unidades,
      bruto: Number(mes!.bruto),
      devoluciones: mes!.devoluciones,
      unidades_devueltas: mes!.unidades_devueltas,
      devuelto: Number(mes!.devuelto),
      notas_credito: Number(mes!.notas_credito),
      notas_debito: Number(mes!.notas_debito),
      neto: Number(mes!.neto),
    }).toEqual({
      ventas: 2,
      unidades: 3,
      bruto: 230_000,
      devoluciones: 1,
      unidades_devueltas: 1,
      devuelto: 100_000,
      notas_credito: 10_000,
      notas_debito: 5_000,
      neto: 125_000,
    })
  })
})
