import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'
import { como, crearBase } from './base'

// Migración 0032: Plan Único de Cuentas completo
let db: PGlite

const hoja = (codigo: string) =>
  como<{ hoja: boolean }>(db, 'contador', 'select public.cuenta_es_hoja($1) as hoja', [codigo]).then((r) => r[0]!.hoja)

beforeAll(async () => {
  db = await crearBase()
})

describe('PUC completo', () => {
  it('carga clases, grupos, cuentas y subcuentas, sin rangos ni ajustes por inflación', async () => {
    const [{ n }] = await como<{ n: number }>(db, 'contador', 'select count(*)::int n from public.cuentas')
    expect(n).toBeGreaterThan(2000)
    const nombres = await como<{ codigo: string; nombre: string }>(
      db,
      'contador',
      "select codigo, nombre from public.cuentas where codigo in ('110510', '152805', '7', '238005') order by codigo",
    )
    expect(nombres).toEqual([
      { codigo: '110510', nombre: 'Cajas menores' },
      { codigo: '152805', nombre: 'Equipos de procesamiento de datos' },
      { codigo: '238005', nombre: 'Depositarios' },
      { codigo: '7', nombre: 'Costos de producción o de operación' },
    ])
    expect(await como(db, 'contador', "select 1 from public.cuentas where codigo in ('120599', '1260')")).toHaveLength(1)
  })

  it('las cuentas en uso siguen recibiendo movimientos y las existentes conservan su nombre', async () => {
    // Parámetros de los asientos automáticos y categorías de gasto
    for (const codigo of ['1435', '2205', '2335', '4135', '4175', '6135', '5120', '5305', '1592', '5260']) {
      expect(await hoja(codigo), codigo).toBe(true)
    }
    expect(await hoja('1528')).toBe(false)
    const [faltantes] = await como<{ nombre: string }>(db, 'contador', "select nombre from public.cuentas where codigo = '519535'")
    expect(faltantes!.nombre).toBe('Faltantes de inventario')
    // Las nuevas de proveedores y cuentas por pagar exigen tercero
    const [acreedor] = await como<{ exige_tercero: boolean }>(
      db,
      'contador',
      "select exige_tercero from public.cuentas where codigo = '238005'",
    )
    expect(acreedor!.exige_tercero).toBe(true)
  })
})
