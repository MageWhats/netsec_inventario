import { describe, expect, it } from 'vitest'
import { deCuenta, detallarTerceros } from './balanceTerceros'
import type { FilaBalance, FilaBalanceTercero } from './api'

const cuenta = (codigo: string, nivel: number, saldo: number): FilaBalance => ({
  codigo,
  nombre: `Cuenta ${codigo}`,
  nivel,
  naturaleza: 'credito',
  saldo_inicial: 0,
  debitos: 0,
  creditos: saldo,
  saldo_final: saldo,
})

const tercero = (cuenta: string, nombre: string, saldo: number, clase: FilaBalanceTercero['clase'] = 'proveedor'): FilaBalanceTercero => ({
  cuenta,
  clase,
  tercero_id: clase === 'sin_tercero' ? null : nombre,
  nombre,
  documento: null,
  saldo_inicial: 0,
  debitos: 0,
  creditos: saldo,
  saldo_final: saldo,
})

describe('detallarTerceros', () => {
  const cuentas = [cuenta('22', 2, 500), cuenta('2205', 3, 500), cuenta('220505', 4, 500), cuenta('1105', 3, 100)]
  const terceros = [
    tercero('220505', 'Beto', 300),
    tercero('220505', 'Ana', 200),
    tercero('1105', 'Sin tercero', 100, 'sin_tercero'),
  ]

  it('pone los terceros debajo de la cuenta más profunda visible, ordenados, y no detalla las cuentas sin terceros', () => {
    const filas = detallarTerceros(cuentas.map(deCuenta), terceros)
    expect(filas.map((f) => (f.tercero ? `  ${f.nombre}` : f.codigo))).toEqual(['22', '2205', '220505', '  Ana', '  Beto', '1105'])
  })

  it('con menos detalle, los terceros suman en la cuenta visible', () => {
    const visibles = cuentas.filter((c) => c.nivel <= 3).map(deCuenta)
    const filas = detallarTerceros(visibles, [...terceros, tercero('220510', 'Ana', 50)])
    expect(filas.filter((f) => f.tercero).map((f) => [f.codigo, f.nombre, f.saldo_final])).toEqual([
      ['2205', 'Ana', 250],
      ['2205', 'Beto', 300],
    ])
  })

  it('la búsqueda deja solo las cuentas donde aparece el tercero', () => {
    const filas = detallarTerceros(cuentas.map(deCuenta), terceros, 'ana')
    expect(filas.map((f) => (f.tercero ? `  ${f.nombre}` : f.codigo))).toEqual(['220505', '  Ana'])
  })
})
