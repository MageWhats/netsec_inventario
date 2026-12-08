import { forwardRef, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { formatearEntrada, formatearPegado, numeroAEntrada, parsearNumero } from '@/lib/numeros'

interface InputNumeroProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'min' | 'max' | 'step'> {
  /** El número (NaN = vacío) */
  value: number
  onChange: (valor: number) => void
  /** Cifras decimales permitidas: 2 para dinero, 0 para cantidades */
  decimales?: number
  negativos?: boolean
}

/** Cifras (y coma) antes de una posición del texto: sirven para devolver el cursor a su sitio al reformatear */
const cifrasAntes = (texto: string, posicion: number) => texto.slice(0, posicion).replace(/[^\d,]/g, '').length

function posicionTras(texto: string, cifras: number) {
  if (cifras === 0) return texto.startsWith('-') ? 1 : 0
  let vistas = 0
  for (let i = 0; i < texto.length; i++) {
    if (/[\d,]/.test(texto[i]!)) vistas++
    if (vistas === cifras) return i + 1
  }
  return texto.length
}

/**
 * Caja para números con el formato colombiano mientras se escribe: 1.500.000,50. Los puntos de miles los pone la
 * app; la coma (o el punto del teclado numérico) marca los decimales. Entrega el número limpio.
 */
export const InputNumero = forwardRef<HTMLInputElement, InputNumeroProps>(function InputNumero(
  { value, onChange, decimales = 2, negativos = false, onPaste, ...props },
  ref,
) {
  const [texto, setTexto] = useState(() => numeroAEntrada(value, decimales))
  // Si el número cambia desde afuera (precargar, cuadrar, limpiar), la caja lo muestra
  const [valorPrevio, setValorPrevio] = useState(value)
  if (!Object.is(value, valorPrevio)) {
    setValorPrevio(value)
    if (!Object.is(parsearNumero(texto, decimales, negativos), value)) setTexto(numeroAEntrada(value, decimales))
  }

  const interno = useRef<HTMLInputElement | null>(null)
  const cursor = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (cursor.current !== null && interno.current && document.activeElement === interno.current) {
      interno.current.setSelectionRange(cursor.current, cursor.current)
    }
    cursor.current = null
  })

  function aplicar(nuevo: string, cifras: number | null) {
    setTexto(nuevo)
    setValorPrevio(parsearNumero(nuevo, decimales, negativos))
    cursor.current = cifras === null ? nuevo.length : posicionTras(nuevo, cifras)
    onChange(parsearNumero(nuevo, decimales, negativos))
  }

  return (
    <input
      {...props}
      ref={(el) => {
        interno.current = el
        if (typeof ref === 'function') ref(el)
        else if (ref) ref.current = el
      }}
      type="text"
      inputMode={decimales > 0 ? 'decimal' : 'numeric'}
      autoComplete="off"
      value={texto}
      onChange={(e) => {
        let crudo = e.target.value
        const posicion = e.target.selectionStart ?? crudo.length
        // El punto recién digitado (teclado numérico) es la coma decimal, si aún no hay una
        if (decimales > 0 && crudo.length === texto.length + 1 && crudo[posicion - 1] === '.' && !texto.includes(',')) {
          crudo = `${crudo.slice(0, posicion - 1)},${crudo.slice(posicion)}`
        }
        aplicar(formatearEntrada(crudo, decimales, negativos), cifrasAntes(crudo, posicion))
      }}
      onPaste={(e) => {
        onPaste?.(e)
        if (e.defaultPrevented) return
        e.preventDefault()
        aplicar(formatearPegado(e.clipboardData.getData('text'), decimales, negativos), null)
      }}
    />
  )
})
