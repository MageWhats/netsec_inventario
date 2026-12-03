import { tablaDesdeColumnas, type ColumnaExportable, type DocumentoExportable } from '@/lib/exportar'
import type { Proveedor } from './api'

/** Listado de proveedores tal como está filtrado en pantalla */
export function documentoProveedores(proveedores: Proveedor[], filtros: (string | null | false)[]): DocumentoExportable {
  const columnas: ColumnaExportable<Proveedor>[] = [
    { titulo: 'Proveedor', valor: (p) => p.nombre },
    { titulo: 'NIT', valor: (p) => p.nit },
    { titulo: 'Contacto', valor: (p) => p.contacto },
    { titulo: 'Teléfono', valor: (p) => p.telefono },
    { titulo: 'Email', valor: (p) => p.email },
    { titulo: 'Dirección', valor: (p) => p.direccion },
    { titulo: 'Días de crédito', valor: (p) => p.dias_credito, numerica: true },
    { titulo: 'Responsable de IVA', valor: (p) => (p.responsable_iva ? 'Sí' : 'No') },
    { titulo: 'Estado', valor: (p) => (p.activo ? 'Activo' : 'Inactivo') },
  ]
  return {
    archivo: 'proveedores',
    titulo: 'Listado de proveedores',
    subtitulo: [`${proveedores.length} proveedores`, ...filtros].filter(Boolean).join(' · '),
    ...tablaDesdeColumnas(columnas, proveedores),
  }
}
