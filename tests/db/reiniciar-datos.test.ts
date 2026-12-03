import type { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, registrar, unaComo } from './base'

const SCRIPT = readFileSync(new URL('../../scripts/reiniciar_datos.sql', import.meta.url), 'utf8')

/** Lo que el script conserva a propósito; todo lo demás debe quedar vacío */
const CONSERVADAS = [
  'perfiles',
  'empresa',
  'seguridad',
  'categorias',
  'bodegas',
  'configuracion_contable',
  'cuentas',
  'parametros_contables',
  'tipos_comprobante',
  'categorias_gasto',
  'cuentas_tesoreria',
]

let db: PGlite

const tablas = async () =>
  (
    await db.query<{ t: string }>(
      "select table_name t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'",
    )
  ).rows.map((r) => r.t)

const filas = async (tabla: string) =>
  (await db.query<{ n: number }>(`select count(*)::int n from public.${tabla}`)).rows[0]!.n

beforeAll(async () => {
  db = await crearBase()
  const proveedor = await crearProveedor(db)
  const producto = await crearProducto(db, { nombre: 'Cámara IP' })
  await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 3, costo_unitario: 50 }], {
    proveedorId: proveedor,
  })
  await como(db, 'admin', "insert into public.clientes (tipo_documento, documento, nombre) values ('CC', '123456', 'Cliente uno')")
  await como(db, 'admin', "select public.convertir_a_colores($1, 'Negro', array['Blanco'])", [
    await crearProducto(db, { nombre: 'Reloj' }),
  ])
})

describe('scripts/reiniciar_datos.sql', () => {
  it('cada tabla de la base está en el script o en la lista de las que se conservan', async () => {
    const enScript = new Set([...SCRIPT.matchAll(/public\.([a-z_]+),?\s*$/gm)].map((m) => m[1]))
    const sinClasificar = (await tablas()).filter((t) => !enScript.has(t) && !CONSERVADAS.includes(t))
    expect(sinClasificar).toEqual([])
  })

  it('deja vacío lo operativo, conserva la configuración y reinicia los consecutivos', async () => {
    const antes = Object.fromEntries(await Promise.all(CONSERVADAS.map(async (t) => [t, await filas(t)])))
    expect(await filas('productos')).toBeGreaterThan(0)

    await db.exec(SCRIPT)

    for (const t of await tablas()) {
      if (CONSERVADAS.includes(t)) expect(await filas(t), t).toBe(antes[t])
      else expect(await filas(t), t).toBe(0)
    }

    // Se puede seguir trabajando y todo vuelve a empezar en 1
    const producto = await crearProducto(db, { nombre: 'Switch nuevo' })
    const { sku } = await unaComo<{ sku: string }>(db, 'admin', 'select sku from public.productos where id = $1', [producto])
    expect(sku).toMatch(/-0001$/)
    const entrada = await registrar(db, 'admin', 'entrada', [{ producto_id: producto, cantidad: 1, costo_unitario: 10 }], {
      proveedorId: await crearProveedor(db),
    })
    const { numero } = await unaComo<{ numero: number }>(db, 'admin', 'select numero from public.movimientos where id = $1', [
      entrada,
    ])
    expect(numero).toBe(1)
  })
})
