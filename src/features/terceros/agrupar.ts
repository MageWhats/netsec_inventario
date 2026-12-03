import type { Cliente } from '@/features/clientes/api'
import type { Tercero } from '@/features/contabilidad/api'
import type { Proveedor } from '@/features/proveedores/api'
import type { Enums } from '@/types/database'

export type Rol = 'cliente' | 'proveedor' | 'otro'

export const ROLES: Record<Rol, string> = {
  cliente: 'Cliente',
  proveedor: 'Proveedor',
  otro: 'Otro tercero',
}

/**
 * Un tercero tal como se ve en la pantalla de Terceros. Por dentro sigue guardado en su tabla
 * (clientes, proveedores o terceros contables); si el mismo documento está en varias, es una
 * sola persona o empresa con varios roles.
 */
export interface GrupoTercero {
  clave: string
  nombre: string
  tipo_documento: Enums<'tipo_documento'> | null
  documento: string | null
  telefono: string | null
  email: string | null
  ciudad: string | null
  /** Activo si alguno de sus roles lo está */
  activo: boolean
  cliente?: Cliente
  proveedor?: Proveedor
  otro?: Tercero
}

/** El documento sin puntos, guiones ni espacios y en mayúsculas: "900.123-4" y "9001234" se toman como el mismo */
export const normalizarDocumento = (documento: string | null | undefined) =>
  (documento ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

export const rolesDe = (g: GrupoTercero): Rol[] =>
  (['cliente', 'proveedor', 'otro'] as const).filter((r) => g[r])

export function agruparTerceros(clientes: Cliente[], proveedores: Proveedor[], otros: Tercero[]): GrupoTercero[] {
  const grupos = new Map<string, GrupoTercero>()
  // Sin documento (proveedores sin NIT) no hay con qué cruzar: cada uno es su propio tercero
  const grupo = (documento: string | null, idPropio: string) => {
    const doc = normalizarDocumento(documento)
    const clave = doc ? `doc:${doc}` : `id:${idPropio}`
    let g = grupos.get(clave)
    if (!g) {
      g = {
        clave,
        nombre: '',
        tipo_documento: null,
        documento: null,
        telefono: null,
        email: null,
        ciudad: null,
        activo: false,
      }
      grupos.set(clave, g)
    }
    return g
  }

  // El cliente manda en los datos comunes (es la ficha más completa), luego el proveedor
  for (const c of clientes) {
    const g = grupo(c.documento, c.id)
    g.cliente = c
    Object.assign(g, {
      nombre: c.nombre,
      tipo_documento: c.tipo_documento,
      documento: c.documento,
      telefono: c.telefono,
      email: c.email,
      ciudad: c.ciudad,
    })
    g.activo ||= c.activo
  }
  for (const p of proveedores) {
    const g = grupo(p.nit, p.id)
    g.proveedor = p
    g.nombre ||= p.nombre
    g.documento ??= p.nit
    g.tipo_documento ??= p.nit ? 'NIT' : null
    g.telefono ??= p.telefono
    g.email ??= p.email
    g.activo ||= p.activo
  }
  for (const t of otros) {
    const g = grupo(t.documento, t.id)
    g.otro = t
    g.nombre ||= t.nombre
    g.documento ??= t.documento
    g.tipo_documento ??= t.tipo_documento
    g.activo ||= t.activo
  }

  return [...grupos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
}
