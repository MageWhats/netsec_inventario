import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { aplicarMigracionesDesde, como, crearBase, crearProducto, crearProveedor, registrar, unaComo } from './base'

// Migración 0033: nombres del PUC; faltantes, garantías y obsequios salen de 519535/40/45
let db: PGlite
let producto: string

const cuentasDe = (sql: string, params: unknown[] = []) =>
  como<{ cuenta: string }>(db, 'contador', sql, params).then((f) => f.map((x) => x.cuenta))

beforeAll(async () => {
  db = await crearBase({ hasta: '0032' })
  producto = await crearProducto(db, { nombre: 'Cámara nombres' })
  await como(db, 'contador', "update public.configuracion_contable set fecha_inicio = date_trunc('month', public.hoy_colombia())")
  await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 5, costo_unitario: 10_000 }], {
    proveedorId: await crearProveedor(db),
  })
  // Un faltante (asiento automático a 519535) y un gasto de combustible registrado a mano en la 519535
  await registrar(db, 'admin', 'ajuste_salida', [{ producto_id: producto, cantidad: 1 }], { motivo: 'perdida' })
  await como(
    db,
    'contador',
    "select public.registrar_comprobante('CC', public.hoy_colombia(), 'Gasolina de la moto', $1::jsonb)",
    [JSON.stringify([{ cuenta: '519535', debito: 30_000 }, { cuenta: '110505', credito: 30_000 }])],
  )
  await aplicarMigracionesDesde(db, '0032')
})

describe('nombres del PUC', () => {
  it('los faltantes automáticos pasan al auxiliar de 531595; lo manual se queda', async () => {
    expect(
      await cuentasDe(
        `select a.cuenta from public.asientos a join public.comprobantes c on c.id = a.comprobante_id
         where a.debito > 0 and c.tipo in ('MI', 'CC') and a.cuenta like '5%' order by c.tipo`,
      ),
    ).toEqual(['519535', '53159501'])
    const parametros = await como<{ clave: string; cuenta: string }>(
      db,
      'contador',
      "select clave, cuenta from public.parametros_contables where clave in ('faltantes_inventario', 'garantias_clientes', 'obsequios') order by clave",
    )
    expect(parametros).toEqual([
      { clave: 'faltantes_inventario', cuenta: '53159501' },
      { clave: 'garantias_clientes', cuenta: '52959501' },
      { clave: 'obsequios', cuenta: '52356001' },
    ])
  })

  it('las cuentas del PUC toman su nombre oficial; las propias de la app conservan el suyo', async () => {
    const nombres = await como<{ codigo: string; nombre: string }>(
      db,
      'contador',
      `select codigo, nombre from public.cuentas
       where codigo in ('519535', '519540', '3105', '2205', '240801', '425095', '53159501') order by codigo`,
    )
    expect(nombres).toEqual([
      { codigo: '2205', nombre: 'Nacionales' },
      { codigo: '240801', nombre: 'IVA generado' },
      { codigo: '3105', nombre: 'Capital suscrito y pagado' },
      { codigo: '425095', nombre: 'Sobrantes de inventario' },
      { codigo: '519535', nombre: 'Combustibles y lubricantes' },
      { codigo: '519540', nombre: 'Envases y empaques' },
      { codigo: '53159501', nombre: 'Faltantes de inventario' },
    ])
  })

  it('un nuevo faltante va a la cuenta nueva y se puede volver a ejecutar', async () => {
    await db.exec(readFileSync(new URL('../../supabase/migrations/0033_nombres_puc.sql', import.meta.url), 'utf8'))
    const { id } = await unaComo<{ id: string }>(
      db,
      'admin',
      "select public.registrar_movimiento(p_tipo => 'ajuste_salida', p_motivo => 'perdida', p_items => $1::jsonb) as id",
      [JSON.stringify([{ producto_id: producto, cantidad: 1 }])],
    )
    expect(
      await cuentasDe(
        `select a.cuenta from public.asientos a join public.comprobantes c on c.id = a.comprobante_id
         where c.movimiento_id = $1 and a.debito > 0`,
        [id],
      ),
    ).toEqual(['53159501'])
  })
})
