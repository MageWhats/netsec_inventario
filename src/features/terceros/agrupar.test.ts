import { describe, expect, it } from 'vitest'
import type { Cliente } from '@/features/clientes/api'
import type { Tercero } from '@/features/contabilidad/api'
import type { Proveedor } from '@/features/proveedores/api'
import { agruparTerceros, rolesDe } from './agrupar'

const base = { activo: true, created_at: '', updated_at: '', notas: null }

const cliente = (id: string, nombre: string, documento: string, extra: Partial<Cliente> = {}): Cliente => ({
  ...base,
  id,
  nombre,
  documento,
  tipo_documento: 'NIT',
  telefono: '300',
  email: null,
  direccion: null,
  ciudad: 'Cali',
  dias_credito: null,
  agente_retencion: false,
  ...extra,
})

const proveedor = (id: string, nombre: string, nit: string | null, extra: Partial<Proveedor> = {}): Proveedor => ({
  ...base,
  id,
  nombre,
  nit,
  contacto: null,
  telefono: '311',
  email: 'compras@x.co',
  direccion: null,
  dias_credito: null,
  responsable_iva: false,
  ...extra,
})

const otro = (id: string, nombre: string, documento: string): Tercero => ({
  ...base,
  id,
  nombre,
  documento,
  tipo_documento: 'NIT',
})

describe('agruparTerceros', () => {
  it('junta en un solo tercero los roles que comparten documento, aunque cambien guiones o puntos', () => {
    const grupos = agruparTerceros(
      [cliente('c1', 'Redes SAS', '900123456-7')],
      [proveedor('p1', 'REDES S.A.S.', '9001234567')],
      [],
    )
    expect(grupos).toHaveLength(1)
    expect(rolesDe(grupos[0]!)).toEqual(['cliente', 'proveedor'])
    // Los datos comunes salen del cliente; lo que le falte, del proveedor
    expect(grupos[0]).toMatchObject({ nombre: 'Redes SAS', telefono: '300', email: 'compras@x.co', ciudad: 'Cali' })
  })

  it('separa documentos distintos y proveedores sin NIT, y ordena por nombre', () => {
    const grupos = agruparTerceros(
      [cliente('c1', 'Zeta', '111')],
      [proveedor('p1', 'Alfa', null), proveedor('p2', 'Beta', null)],
      [otro('t1', 'DIAN', '800197268')],
    )
    expect(grupos.map((g) => [g.nombre, rolesDe(g)])).toEqual([
      ['Alfa', ['proveedor']],
      ['Beta', ['proveedor']],
      ['DIAN', ['otro']],
      ['Zeta', ['cliente']],
    ])
  })

  it('está activo si alguno de sus roles lo está', () => {
    const [g] = agruparTerceros([cliente('c1', 'X', '5', { activo: false })], [proveedor('p1', 'X', '5')], [])
    expect(g!.activo).toBe(true)
    const [h] = agruparTerceros([cliente('c2', 'Y', '6', { activo: false })], [], [])
    expect(h!.activo).toBe(false)
  })
})
