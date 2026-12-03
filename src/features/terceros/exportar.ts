import { tablaDesdeColumnas, type ColumnaExportable, type DocumentoExportable } from '@/lib/exportar'
import { ROLES, rolesDe, type GrupoTercero } from './agrupar'

const siNo = (v: boolean | undefined) => (v === undefined ? null : v ? 'Sí' : 'No')

/** Listado de terceros tal como está filtrado en pantalla */
export function documentoTerceros(grupos: GrupoTercero[], filtros: (string | null | false)[]): DocumentoExportable {
  const columnas: ColumnaExportable<GrupoTercero>[] = [
    { titulo: 'Tercero', valor: (g) => g.nombre },
    { titulo: 'Tipo de documento', valor: (g) => g.tipo_documento },
    { titulo: 'Documento', valor: (g) => g.documento },
    { titulo: 'Es', valor: (g) => rolesDe(g).map((r) => ROLES[r]).join(', ') },
    { titulo: 'Teléfono', valor: (g) => g.telefono },
    { titulo: 'Email', valor: (g) => g.email },
    { titulo: 'Dirección', valor: (g) => g.cliente?.direccion ?? g.proveedor?.direccion },
    { titulo: 'Ciudad', valor: (g) => g.ciudad },
    { titulo: 'Contacto', valor: (g) => g.proveedor?.contacto },
    { titulo: 'Plazo como cliente (días)', valor: (g) => g.cliente?.dias_credito, numerica: true },
    { titulo: 'Agente de retención', valor: (g) => siNo(g.cliente?.agente_retencion) },
    { titulo: 'Plazo como proveedor (días)', valor: (g) => g.proveedor?.dias_credito, numerica: true },
    { titulo: 'Responsable de IVA', valor: (g) => siNo(g.proveedor?.responsable_iva) },
    { titulo: 'Estado', valor: (g) => (g.activo ? 'Activo' : 'Inactivo') },
  ]
  return {
    archivo: 'terceros',
    titulo: 'Listado de terceros',
    subtitulo: [`${grupos.length} terceros`, ...filtros].filter(Boolean).join(' · '),
    ...tablaDesdeColumnas(columnas, grupos),
  }
}
