import { Link2, Loader2 } from 'lucide-react'
import { InputNumero } from '@/components/ui/InputNumero'
import { formatearFechaCorta } from '@/lib/garantia'
import { mensajeError } from '@/lib/errores'
import { formatearValor, useFacturasPorCruzar } from '../api'

export interface Aplicacion {
  movimientoId: string
  valor: number
}

interface CruceFacturasProps {
  clase: 'cliente' | 'proveedor'
  terceroId: string
  /** Valor de la línea: lo cruzado no puede superarlo */
  valorLinea: number
  aplicaciones: Aplicacion[]
  onChange: (aplicaciones: Aplicacion[]) => void
  /** Al editar un comprobante, sus propios cruces cuentan como disponibles */
  comprobanteId?: string
}

const etiqueta = (tipo: string, numero: number) => `Net${tipo === 'salida' ? 'S' : 'E'}-${String(numero).padStart(6, '0')}`

/**
 * Facturas pendientes del tercero de una línea (ventas a crédito en la 1305, entradas en la 2205) para cruzarlas:
 * lo que se marca aquí baja su saldo al guardar el comprobante.
 */
export function CruceFacturas({ clase, terceroId, valorLinea, aplicaciones, onChange, comprobanteId }: CruceFacturasProps) {
  const { data: facturas = [], isLoading, error } = useFacturasPorCruzar(clase, terceroId, comprobanteId)
  const cruzado = aplicaciones.reduce((s, a) => s + (Number.isFinite(a.valor) ? a.valor : 0), 0)
  const disponible = Math.round((valorLinea - cruzado) * 100) / 100
  const de = (id: string) => aplicaciones.find((a) => a.movimientoId === id)

  function marcar(id: string, saldo: number, marcado: boolean) {
    if (!marcado) return onChange(aplicaciones.filter((a) => a.movimientoId !== id))
    // Se propone lo que falte de la línea, sin pasar del saldo de la factura
    onChange([...aplicaciones, { movimientoId: id, valor: Math.max(Math.min(saldo, disponible), 0) }])
  }

  return (
    <div className="rounded-xl border border-brand-accent/30 bg-brand-accent/5 p-3 lg:col-span-6">
      <p className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <Link2 className="size-4 text-brand-cyan" />
        <span className="font-medium">
          Cruzar con {clase === 'cliente' ? 'ventas por cobrar' : 'entradas por pagar'}
        </span>
        <span className="text-xs text-slate-400">
          {clase === 'cliente'
            ? 'Lo cruzado baja el saldo de la venta en la cartera.'
            : 'Lo cruzado baja lo pendiente de pagar de la entrada.'}
        </span>
      </p>
      {isLoading ? (
        <Loader2 className="size-4 animate-spin text-slate-500" />
      ) : error ? (
        <p className="text-sm text-red-400">{mensajeError(error)}</p>
      ) : facturas.length === 0 ? (
        <p className="text-sm text-slate-500">
          {clase === 'cliente' ? 'Este cliente no tiene ventas a crédito con saldo.' : 'Este proveedor no tiene entradas por pagar.'}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {facturas.map((f) => {
            const aplicada = de(f.id)
            const saldo = Number(f.saldo)
            return (
              <li key={f.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <label className="flex min-w-60 flex-1 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(aplicada)}
                    onChange={(e) => marcar(f.id, saldo, e.target.checked)}
                    className="size-4 accent-brand-accent"
                  />
                  <span className="font-mono">{etiqueta(f.tipo, f.numero)}</span>
                  <span className="text-slate-400">{formatearFechaCorta(f.fecha)}</span>
                  {f.referencia && <span className="text-slate-500">· {f.referencia}</span>}
                </label>
                <span className="text-xs text-slate-400">
                  Total {formatearValor(Number(f.total))} · <span className="text-amber-400">saldo {formatearValor(saldo)}</span>
                </span>
                {aplicada && (
                  <InputNumero
                    value={aplicada.valor}
                    onChange={(v) => onChange(aplicaciones.map((a) => (a.movimientoId === f.id ? { ...a, valor: v } : a)))}
                    className="input w-36 py-1"
                    aria-label={`Valor que se cruza con ${etiqueta(f.tipo, f.numero)}`}
                  />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {aplicaciones.length > 0 && (
        <p className={`mt-2 text-xs ${disponible < 0 ? 'text-red-400' : 'text-slate-400'}`}>
          Cruzado {formatearValor(cruzado)} de {formatearValor(valorLinea)}
          {disponible < 0 ? ': supera el valor de la línea' : disponible > 0 ? ` · quedan ${formatearValor(disponible)} sin cruzar` : ''}
        </p>
      )}
    </div>
  )
}
