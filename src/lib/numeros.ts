/*
 * Números en las cajas de texto con el formato colombiano: punto de miles y coma decimal (1.500.000,50).
 * Mientras se escribe, los puntos de miles los pone la app; el usuario solo digita cifras y la coma.
 */

/**
 * Normaliza lo escrito o pegado a "1500000.5" (sin miles, punto decimal), o '' si no hay cifras.
 * - La coma es el decimal y los puntos son miles ("1.500,5").
 * - Solo en texto pegado (`pegado`), sin coma, un único punto seguido de 1 o 2 cifras es decimal ("1500.50", copiado
 *   de otro sistema). Mientras se escribe no: al borrar una cifra de "1.500" queda "1.50", que es 150.
 */
function normalizar(texto: string, decimales: number, negativos: boolean, pegado = false): string {
  const negativo = negativos && texto.trim().startsWith('-')
  let t = texto.replace(/[^\d.,]/g, '')
  if (t.includes(',')) {
    const [entero = '', ...resto] = t.split(',')
    t = `${entero.replace(/\./g, '')}.${resto.join('').replace(/\./g, '')}`
  } else if (pegado && decimales > 0 && /^\d*\.\d{1,2}$/.test(t)) {
    // un punto decimal en texto pegado: se deja
  } else {
    t = t.replace(/\./g, '')
  }
  if (decimales === 0) t = t.split('.')[0] ?? ''
  else if (t.includes('.')) {
    const [entero, decimal = ''] = t.split('.')
    t = `${entero}.${decimal.slice(0, decimales)}`
  }
  if (t === '' || t === '.') return negativo ? '-' : ''
  return (negativo ? '-' : '') + t
}

/** Agrupa la parte entera con puntos de miles: "1500000" → "1.500.000" */
const conMiles = (entero: string) => {
  const limpio = entero.replace(/^0+(?=\d)/, '')
  return limpio.replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}

/** Lo que se ve en la caja mientras se escribe: "1500000.5" → "1.500.000,5" (respeta la coma recién digitada) */
export function formatearEntrada(texto: string, decimales = 2, negativos = false): string {
  const n = normalizar(texto, decimales, negativos)
  if (n === '' || n === '-') return n
  const negativo = n.startsWith('-')
  const [entero = '', decimal] = n.replace('-', '').split('.')
  return `${negativo ? '-' : ''}${conMiles(entero || '0')}${decimal !== undefined ? `,${decimal}` : ''}`
}

/** Texto pegado en la caja, ya formateado ("1500.50" copiado de otro sistema → "1.500,50") */
export function formatearPegado(texto: string, decimales = 2, negativos = false): string {
  return numeroAEntrada(parsearNumero(texto, decimales, negativos, true), decimales)
}

/** El número de lo escrito ("1.500.000,5" → 1500000.5); NaN si está vacío */
export function parsearNumero(texto: string, decimales = 2, negativos = false, pegado = false): number {
  const n = normalizar(texto, decimales, negativos, pegado)
  if (n === '' || n === '-') return Number.NaN
  return Number(n)
}

/** Un número para mostrarlo en la caja: 1500000.5 → "1.500.000,5" ('' si es NaN) */
export function numeroAEntrada(valor: number, decimales = 2): string {
  if (!Number.isFinite(valor)) return ''
  const fijo = valor.toFixed(decimales)
  const [entero = '', decimal = ''] = fijo.replace('-', '').split('.')
  const sinCeros = decimal.replace(/0+$/, '')
  return `${valor < 0 ? '-' : ''}${conMiles(entero)}${sinCeros ? `,${sinCeros}` : ''}`
}
