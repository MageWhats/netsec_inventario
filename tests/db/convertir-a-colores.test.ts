import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase, crearProducto, crearProveedor, error, registrar, stock, unaComo } from './base'

let db: PGlite
let proveedor: string

beforeAll(async () => {
  db = await crearBase()
  proveedor = await crearProveedor(db)
})

const convertir = (productoId: string, color: string, colores: string[] = [], usuario: 'admin' | 'bodega' = 'admin') =>
  unaComo<{ id: string }>(db, usuario, 'select public.convertir_a_colores($1, $2, $3) as id', [
    productoId,
    color,
    colores,
  ])

const producto = (id: string) =>
  unaComo<{ sku: string; nombre: string; color: string | null; familia_id: string | null }>(
    db,
    'admin',
    'select sku, nombre, color, familia_id from public.productos where id = $1',
    [id],
  )

const ultimoSku = async (productoId: string) =>
  (
    await db.query<{ n: number }>(
      'select c.ultimo_sku n from public.categorias c join public.productos p on p.categoria_id = c.id where p.id = $1',
      [productoId],
    )
  ).rows[0]!.n

describe('convertir a varios colores (0028)', () => {
  it('el producto pasa a ser un color, conserva SKU y stock, y los colores nuevos usan su SKU como base', async () => {
    const id = await crearProducto(db, { nombre: 'Reloj inteligente', precioVenta: 200 })
    await registrar(db, 'admin', 'entrada', [{ producto_id: id, cantidad: 4, costo_unitario: 100 }], { proveedorId: proveedor })
    const antes = await producto(id)
    const consecutivo = await ultimoSku(id)

    await convertir(id, 'Negro', ['Azul', 'Rojo'])

    const despues = await producto(id)
    expect(despues).toMatchObject({ sku: antes.sku, nombre: 'Reloj inteligente · Negro', color: 'Negro' })
    expect(await stock(db, id)).toBe(4)
    // No gasta un número del consecutivo de la categoría
    expect(await ultimoSku(id)).toBe(consecutivo)

    const familia = await unaComo<{ nombre: string; sku_base: string; precio_venta: string }>(
      db,
      'admin',
      'select nombre, sku_base, precio_venta from public.familias where id = $1',
      [despues.familia_id],
    )
    expect(familia).toEqual({ nombre: 'Reloj inteligente', sku_base: antes.sku, precio_venta: '200.00' })

    const colores = await como<{ sku: string; nombre: string }>(
      db,
      'admin',
      'select sku, nombre from public.productos where familia_id = $1 and id <> $2 order by sku',
      [despues.familia_id, id],
    )
    expect(colores).toEqual([
      { sku: `${antes.sku}-AZU`, nombre: 'Reloj inteligente · Azul' },
      { sku: `${antes.sku}-ROJ`, nombre: 'Reloj inteligente · Rojo' },
    ])
    for (const c of await como<{ id: string }>(db, 'admin', 'select id from public.productos where familia_id = $1', [
      despues.familia_id,
    ])) {
      if (c.id !== id) expect(await stock(db, c.id)).toBe(0)
    }

    // Desde ahí, los datos comunes se editan en la familia y llegan a todos
    await como(db, 'admin', 'update public.familias set precio_venta = 250 where id = $1', [despues.familia_id])
    const precios = await como<{ p: string }>(
      db,
      'admin',
      'select distinct precio_venta p from public.productos where familia_id = $1',
      [despues.familia_id],
    )
    expect(precios).toEqual([{ p: '250.00' }])
  })

  it('sin otros colores solo le pone el color al producto', async () => {
    const id = await crearProducto(db, { nombre: 'Cable HDMI' })
    await convertir(id, 'Blanco')
    expect(await producto(id)).toMatchObject({ nombre: 'Cable HDMI · Blanco', color: 'Blanco' })
  })

  it('rechaza un color repetido sin dejar nada a medias', async () => {
    const id = await crearProducto(db, { nombre: 'Mouse inalámbrico' })
    expect(await error(convertir(id, 'Negro', ['negro']))).toMatch(/ya existe/)
    expect(await producto(id)).toMatchObject({ color: null, familia_id: null })
  })

  it('no convierte dos veces, ni sin color, ni si no es admin', async () => {
    const id = await crearProducto(db, { nombre: 'Teclado USB' })
    expect(await error(convertir(id, '  '))).toMatch(/Escribe el color/)
    expect(await error(convertir(id, 'Gris', [], 'bodega'))).toMatch(/No tienes permisos/)
    await convertir(id, 'Gris')
    expect(await error(convertir(id, 'Negro'))).toMatch(/ya tiene colores/)
  })
})
