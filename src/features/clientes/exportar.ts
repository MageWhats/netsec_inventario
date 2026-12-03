import { tablaDesdeColumnas, type ColumnaExportable, type DocumentoExportable } from '@/lib/exportar'
import type { Cliente } from './api'

/** Listado de clientes tal como está filtrado en pantalla */
export function documentoClientes(clientes: Cliente[], filtros: (string | null | false)[]): DocumentoExportable {
  const columnas: ColumnaExportable<Cliente>[] = [
    { titulo: 'Tipo de documento', valor: (c) => c.tipo_documento },
    { titulo: 'Documento', valor: (c) => c.documento },
    { titulo: 'Cliente', valor: (c) => c.nombre },
    { titulo: 'Teléfono', valor: (c) => c.telefono },
    { titulo: 'Email', valor: (c) => c.email },
    { titulo: 'Dirección', valor: (c) => c.direccion },
    { titulo: 'Ciudad', valor: (c) => c.ciudad },
    { titulo: 'Días de crédito', valor: (c) => c.dias_credito, numerica: true },
    { titulo: 'Agente de retención', valor: (c) => (c.agente_retencion ? 'Sí' : 'No') },
    { titulo: 'Estado', valor: (c) => (c.activo ? 'Activo' : 'Inactivo') },
  ]
  return {
    archivo: 'clientes',
    titulo: 'Listado de clientes',
    subtitulo: [`${clientes.length} clientes`, ...filtros].filter(Boolean).join(' · '),
    ...tablaDesdeColumnas(columnas, clientes),
  }
}
