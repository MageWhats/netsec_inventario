import { terceroAParam, type FilaBalance, type FilaBalanceTercero, type TerceroInforme } from './api'

/** Una fila del balance: una cuenta o, al detallar, uno de sus terceros */
export interface Fila {
  clave: string
  /** La cuenta (en las filas de tercero, la cuenta a la que pertenece) */
  codigo: string
  nombre: string
  nivel: number
  tercero: TerceroInforme | null
  documento: string | null
  saldo_inicial: number
  debitos: number
  creditos: number
  saldo_final: number
}

export const deCuenta = (f: FilaBalance): Fila => ({
  clave: f.codigo,
  codigo: f.codigo,
  nombre: f.nombre,
  nivel: f.nivel,
  tercero: null,
  documento: null,
  saldo_inicial: Number(f.saldo_inicial),
  debitos: Number(f.debitos),
  creditos: Number(f.creditos),
  saldo_final: Number(f.saldo_final),
})

/**
 * Pone los terceros debajo de las cuentas visibles. Cada tercero va a la cuenta visible más profunda que
 * contiene su cuenta (con el detalle hasta "cuenta", los de la 220505 suman en la 2205). Las cuentas sin
 * ningún tercero no se detallan (sería una sola fila "Sin tercero" igual a la cuenta).
 */
export function detallarTerceros(cuentas: Fila[], terceros: FilaBalanceTercero[], busqueda = ''): Fila[] {
  const visibles = new Set(cuentas.map((c) => c.codigo))
  const porCuenta = new Map<string, Map<string, Fila>>()
  for (const t of terceros) {
    let destino: string | undefined
    for (let largo = t.cuenta.length; largo > 0 && !destino; largo--) {
      if (visibles.has(t.cuenta.slice(0, largo))) destino = t.cuenta.slice(0, largo)
    }
    if (!destino) continue
    const grupo = porCuenta.get(destino) ?? new Map<string, Fila>()
    porCuenta.set(destino, grupo)
    const tercero: TerceroInforme = { clase: t.clase, id: t.tercero_id }
    const clave = `${destino}|${terceroAParam(tercero)}`
    const fila = grupo.get(clave) ?? {
      clave,
      codigo: destino,
      nombre: t.nombre,
      nivel: 0,
      tercero,
      documento: t.documento,
      saldo_inicial: 0,
      debitos: 0,
      creditos: 0,
      saldo_final: 0,
    }
    fila.saldo_inicial += Number(t.saldo_inicial)
    fila.debitos += Number(t.debitos)
    fila.creditos += Number(t.creditos)
    fila.saldo_final += Number(t.saldo_final)
    grupo.set(clave, fila)
  }

  const termino = busqueda.trim().toLowerCase()
  const resultado: Fila[] = []
  for (const cuenta of cuentas) {
    const grupo = [...(porCuenta.get(cuenta.codigo)?.values() ?? [])]
    const conTerceros = grupo.some((f) => f.tercero?.clase !== 'sin_tercero')
    const mostrados = conTerceros
      ? grupo
          .filter((f) => !termino || [f.nombre, f.documento].some((v) => v?.toLowerCase().includes(termino)))
          .sort(
            (a, b) =>
              Number(a.tercero?.clase === 'sin_tercero') - Number(b.tercero?.clase === 'sin_tercero') ||
              a.nombre.localeCompare(b.nombre, 'es'),
          )
      : []
    // Al buscar un tercero solo quedan las cuentas donde aparece
    if (termino && mostrados.length === 0) continue
    resultado.push(cuenta, ...mostrados)
  }
  return resultado
}
