import { describe, expect, it } from 'vitest'
import { parsearEtiquetaComprobante } from './api'

describe('parsearEtiquetaComprobante', () => {
  it('entiende el número con o sin tipo y ceros a la izquierda', () => {
    expect(parsearEtiquetaComprobante('CC-11')).toEqual({ tipo: 'CC', numero: 11 })
    expect(parsearEtiquetaComprobante('cc 000011')).toEqual({ tipo: 'CC', numero: 11 })
    expect(parsearEtiquetaComprobante('11')).toEqual({ tipo: null, numero: 11 })
    expect(parsearEtiquetaComprobante('MI-000003')).toEqual({ tipo: 'MI', numero: 3 })
  })

  it('un texto que no es número no se toma como tal', () => {
    expect(parsearEtiquetaComprobante('combustible')).toBeNull()
    expect(parsearEtiquetaComprobante('CC-')).toBeNull()
    expect(parsearEtiquetaComprobante('')).toBeNull()
  })
})
