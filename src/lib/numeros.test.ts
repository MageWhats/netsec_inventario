import { describe, expect, it } from 'vitest'
import { formatearEntrada, formatearPegado, numeroAEntrada, parsearNumero } from './numeros'

describe('formatearEntrada', () => {
  it('pone los puntos de miles mientras se escribe', () => {
    expect(formatearEntrada('1')).toBe('1')
    expect(formatearEntrada('1500')).toBe('1.500')
    expect(formatearEntrada('1500000')).toBe('1.500.000')
    expect(formatearEntrada('1.5000')).toBe('15.000')
  })

  it('la coma es el decimal y se respeta recién digitada', () => {
    expect(formatearEntrada('1500,')).toBe('1.500,')
    expect(formatearEntrada('1.500,5')).toBe('1.500,5')
    expect(formatearEntrada('1.500,567')).toBe('1.500,56')
    expect(formatearEntrada(',5')).toBe('0,5')
  })

  it('al escribir, los puntos son de miles (borrar una cifra de 1.500 deja 150)', () => {
    expect(formatearEntrada('1.50')).toBe('150')
    expect(formatearEntrada('1.500')).toBe('1.500')
    expect(formatearEntrada('1.500.000')).toBe('1.500.000')
  })

  it('en texto pegado, un punto con 1 o 2 cifras al final es decimal', () => {
    expect(formatearPegado('1500.50')).toBe('1.500,5')
    expect(formatearPegado('1.500')).toBe('1.500')
    expect(formatearPegado('1.500.000,25')).toBe('1.500.000,25')
    expect(formatearPegado('$ 2.300')).toBe('2.300')
  })

  it('cantidades sin decimales; negativos solo si se permiten', () => {
    expect(formatearEntrada('12,5', 0)).toBe('12')
    expect(formatearEntrada('-1500')).toBe('1.500')
    expect(formatearEntrada('-1500', 2, true)).toBe('-1.500')
    expect(formatearEntrada('$ 2.000')).toBe('2.000')
    expect(formatearEntrada('')).toBe('')
    expect(formatearEntrada('abc')).toBe('')
  })
})

describe('parsearNumero y numeroAEntrada', () => {
  it('ida y vuelta', () => {
    expect(parsearNumero('1.500.000,5')).toBe(1_500_000.5)
    expect(parsearNumero('1.500')).toBe(1500)
    expect(parsearNumero('')).toBeNaN()
    expect(parsearNumero('-2.000', 2, true)).toBe(-2000)
    expect(numeroAEntrada(1_500_000.5)).toBe('1.500.000,5')
    expect(numeroAEntrada(1_500_000)).toBe('1.500.000')
    expect(numeroAEntrada(0.966, 3)).toBe('0,966')
    expect(numeroAEntrada(Number.NaN)).toBe('')
    expect(numeroAEntrada(-2500)).toBe('-2.500')
  })
})
