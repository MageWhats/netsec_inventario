import { z } from 'zod'
import { clienteSchema } from '@/features/clientes/schema'
import { proveedorSchema } from '@/features/proveedores/schema'
import type { TablesInsert } from '@/types/database'
import type { GrupoTercero } from './agrupar'

const c = clienteSchema.shape
const p = proveedorSchema.shape

/**
 * Formulario de Terceros: los datos comunes una sola vez y los propios de cada rol aparte (el plazo
 * que se le da a un cliente no es el mismo que da un proveedor). Sin rol de cliente ni de proveedor,
 * es un «otro tercero» de la contabilidad (DIAN, bancos, socios…).
 */
export const terceroSchema = z
  .object({
    es_cliente: z.boolean(),
    es_proveedor: z.boolean(),
    tipo_documento: c.tipo_documento,
    documento: p.nit,
    nombre: c.nombre,
    telefono: c.telefono,
    email: c.email,
    direccion: c.direccion,
    ciudad: c.ciudad,
    contacto: p.contacto,
    notas: c.notas,
    dias_credito_cliente: c.dias_credito,
    agente_retencion: c.agente_retencion,
    dias_credito_proveedor: p.dias_credito,
    responsable_iva: p.responsable_iva,
  })
  .superRefine((f, ctx) => {
    // El proveedor puede no tener NIT (compras informales); el cliente y el otro tercero, siempre
    if ((f.es_cliente || !f.es_proveedor) && f.documento.length < 3) {
      ctx.addIssue({ code: 'custom', path: ['documento'], message: 'El documento es obligatorio' })
    }
    if (!f.es_cliente && !f.es_proveedor && f.notas.length > 500) {
      ctx.addIssue({ code: 'custom', path: ['notas'], message: 'Máximo 500 caracteres' })
    }
  })

export type TerceroForm = z.infer<typeof terceroSchema>

export const terceroVacio: TerceroForm = {
  es_cliente: true,
  es_proveedor: false,
  tipo_documento: 'CC',
  documento: '',
  nombre: '',
  telefono: '',
  email: '',
  direccion: '',
  ciudad: '',
  contacto: '',
  notas: '',
  dias_credito_cliente: '',
  agente_retencion: false,
  dias_credito_proveedor: '',
  responsable_iva: false,
}

const texto = (v: string | null | undefined) => v ?? ''
const dias = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v))

export function grupoAFormulario(g: GrupoTercero): TerceroForm {
  const { cliente, proveedor, otro } = g
  return {
    es_cliente: Boolean(cliente),
    es_proveedor: Boolean(proveedor),
    tipo_documento: g.tipo_documento ?? 'NIT',
    documento: texto(g.documento),
    nombre: g.nombre,
    telefono: texto(g.telefono),
    email: texto(g.email),
    direccion: texto(cliente?.direccion ?? proveedor?.direccion),
    ciudad: texto(cliente?.ciudad),
    contacto: texto(proveedor?.contacto),
    notas: texto(cliente?.notas ?? proveedor?.notas ?? otro?.notas),
    dias_credito_cliente: dias(cliente?.dias_credito),
    agente_retencion: cliente?.agente_retencion ?? false,
    dias_credito_proveedor: dias(proveedor?.dias_credito),
    responsable_iva: proveedor?.responsable_iva ?? false,
  }
}

const nulo = (valor: string) => valor || null
const numero = (valor: string) => (valor === '' ? null : Number(valor))

export function formularioACliente(f: TerceroForm): TablesInsert<'clientes'> {
  return {
    tipo_documento: f.tipo_documento,
    documento: f.documento.toUpperCase(),
    nombre: f.nombre,
    telefono: nulo(f.telefono),
    email: nulo(f.email.toLowerCase()),
    direccion: nulo(f.direccion),
    ciudad: nulo(f.ciudad),
    notas: nulo(f.notas),
    dias_credito: numero(f.dias_credito_cliente),
    agente_retencion: f.agente_retencion,
  }
}

export function formularioAProveedor(f: TerceroForm): TablesInsert<'proveedores'> {
  return {
    nombre: f.nombre,
    nit: nulo(f.documento.toUpperCase()),
    contacto: nulo(f.contacto),
    telefono: nulo(f.telefono),
    email: nulo(f.email.toLowerCase()),
    direccion: nulo(f.direccion),
    notas: nulo(f.notas),
    dias_credito: numero(f.dias_credito_proveedor),
    responsable_iva: f.responsable_iva,
  }
}

export function formularioAOtro(f: TerceroForm): TablesInsert<'terceros'> {
  return {
    tipo_documento: f.tipo_documento,
    documento: f.documento.toUpperCase(),
    nombre: f.nombre,
    notas: nulo(f.notas.slice(0, 500)),
  }
}
