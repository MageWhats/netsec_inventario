import { tablaDesdeColumnas, type ColumnaExportable, type DocumentoExportable } from '@/lib/exportar'
import { formatearPrecio } from '@/lib/format'
import type { Producto } from './api'

const precio = (valor: (p: Producto) => number): Pick<ColumnaExportable<Producto>, 'valor' | 'mostrar' | 'numerica'> => ({
  valor,
  mostrar: (p) => formatearPrecio(valor(p)),
  numerica: true,
})

/** Listado de productos tal como está filtrado en pantalla; el costo solo para quien puede verlo */
export function documentoProductos(productos: Producto[], verCostos: boolean, filtros: (string | null | false)[]): DocumentoExportable {
  const columnas: ColumnaExportable<Producto>[] = [
    { titulo: 'SKU', valor: (p) => p.sku },
    { titulo: 'Producto', valor: (p) => p.nombre },
    { titulo: 'Categoría', valor: (p) => p.categoria?.nombre ?? 'Sin categoría' },
    { titulo: 'Marca', valor: (p) => p.marca },
    { titulo: 'Modelo', valor: (p) => p.modelo },
    { titulo: 'Código de barras', valor: (p) => p.codigo_barras },
    { titulo: 'Control', valor: (p) => (p.es_serializado ? 'Serial' : 'Cantidad') },
    { titulo: 'Stock', valor: (p) => p.stock, numerica: true, total: (s) => s.toLocaleString('es-CO') },
    { titulo: 'Stock mínimo', valor: (p) => p.stock_minimo, numerica: true },
    ...(verCostos ? [{ titulo: 'Costo', ...precio((p) => p.precio_costo) }] : []),
    { titulo: 'Precio de venta', ...precio((p) => p.precio_venta) },
    { titulo: 'Estado', valor: (p) => (p.activo ? 'Activo' : 'Inactivo') },
  ]
  return {
    archivo: 'productos',
    titulo: 'Listado de productos',
    subtitulo: [`${productos.length} productos`, ...filtros].filter(Boolean).join(' · '),
    ...tablaDesdeColumnas(columnas, productos),
  }
}
