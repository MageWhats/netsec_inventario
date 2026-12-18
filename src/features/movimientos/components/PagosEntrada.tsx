import { Ban, Loader2, Wallet } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { FormField } from '@/components/ui/FormField'
import { Modal } from '@/components/ui/Modal'
import { usePermisos } from '@/features/auth/permisos'
import { metodosPago, type MetodoPago } from '@/features/cartera/api'
import { etiquetaDocumento } from '@/features/tesoreria/api'
import { AnularDocumentoModal, SelectorCaja } from '@/features/tesoreria/components/Comunes'
import { useCrucesDe } from '@/features/contabilidad/api'
import { CrucesDocumento } from '@/features/contabilidad/components/CrucesDocumento'
import { mensajeError } from '@/lib/errores'
import { fechaIso } from '@/lib/exportar'
import { formatearPrecio } from '@/lib/format'
import { formatearFechaCorta } from '@/lib/garantia'
import { InputNumero } from '@/components/ui/InputNumero'
import { usePagarEntrada, usePagosEntrada, type PagoEntrada } from '../api'

/** Lo que se le ha pagado al proveedor por una entrada (comprobantes de egreso) y lo pendiente */
export function PagosEntrada({ entrada, total }: { entrada: { id: string; proveedor_id: string | null }; total: number }) {
  const { llevaContabilidad } = usePermisos()
  const { data: pagos = [], isLoading, error } = usePagosEntrada(entrada.id, true)
  const cruces = useCrucesDe(entrada.id).data ?? []
  const [pagando, setPagando] = useState(false)
  const [anulando, setAnulando] = useState<PagoEntrada | null>(null)

  // Pagos con egreso más lo cruzado con comprobantes contables
  const pagado =
    pagos.filter((p) => !p.anulado_at).reduce((s, p) => s + Number(p.valor), 0) +
    cruces.reduce((s, c) => s + Number(c.valor), 0)
  const pendiente = Math.max(Math.round((total - pagado) * 100) / 100, 0)
  const estado = pendiente === 0 ? 'Pagada' : pagado > 0 ? 'Pago parcial' : 'Por pagar'
  const colorEstado =
    pendiente === 0
      ? 'bg-emerald-500/15 text-emerald-400'
      : pagado > 0
        ? 'bg-amber-500/15 text-amber-400'
        : 'bg-slate-500/15 text-slate-300'

  return (
    <section className="mb-6 rounded-2xl border border-brand-border bg-brand-card p-6 print:hidden">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold">Pago al proveedor</h2>
          {!isLoading && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${colorEstado}`}>{estado}</span>}
        </div>
        {llevaContabilidad && entrada.proveedor_id && pendiente > 0 && !isLoading && (
          <button onClick={() => setPagando(true)} className="btn btn-primary">
            <Wallet className="size-4" />
            Registrar pago
          </button>
        )}
      </div>

      {isLoading ? (
        <Loader2 className="size-5 animate-spin text-slate-500" />
      ) : error ? (
        <p className="text-sm text-red-400">{mensajeError(error)}</p>
      ) : (
        <>
          <dl className="grid grid-cols-3 gap-4 text-sm">
            <Cifra label="Total" valor={total} />
            <Cifra label="Pagado" valor={pagado} />
            <Cifra label="Pendiente" valor={pendiente} clase={pendiente > 0 ? 'text-amber-400' : 'text-emerald-400'} />
          </dl>
          {!entrada.proveedor_id && (
            <p className="mt-3 text-xs text-slate-400">La entrada no tiene proveedor: no se le puede registrar un pago.</p>
          )}

          <CrucesDocumento cruces={cruces} />
          {pagos.length > 0 && (
            <ul className="mt-5 divide-y divide-brand-border rounded-xl border border-brand-border">
              {pagos.map((p) => (
                <li
                  key={p.id}
                  className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm ${p.anulado_at ? 'opacity-60' : ''}`}
                >
                  <span className="font-mono">{etiquetaDocumento('CE', p.numero)}</span>
                  <span className="text-slate-400">{formatearFechaCorta(`${p.fecha}T12:00:00`)}</span>
                  <span>
                    {metodosPago[p.metodo]}
                    {p.caja && <span className="text-slate-500"> · {p.caja.nombre}</span>}
                  </span>
                  {p.referencia && <span className="text-slate-500">Ref. {p.referencia}</span>}
                  <span className={`ml-auto font-medium tabular-nums ${p.anulado_at ? 'line-through' : ''}`}>
                    {formatearPrecio(Number(p.valor))}
                  </span>
                  {p.anulado_at ? (
                    <span className="basis-full text-xs text-red-400">Anulado: {p.motivo_anulacion}</span>
                  ) : (
                    llevaContabilidad && (
                      <button
                        onClick={() => setAnulando(p)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-tinte/5 hover:text-red-400"
                        title="Anular pago"
                        aria-label="Anular pago"
                      >
                        <Ban className="size-4" />
                      </button>
                    )
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <Modal open={pagando} onClose={() => setPagando(false)} title="Registrar pago al proveedor">
        {pagando && <FormularioPago entradaId={entrada.id} pendiente={pendiente} onClose={() => setPagando(false)} />}
      </Modal>
      <AnularDocumentoModal
        documento={anulando && { tabla: 'egresos', id: anulando.id, etiqueta: etiquetaDocumento('CE', anulando.numero) }}
        onClose={() => setAnulando(null)}
      />
    </section>
  )
}

function Cifra({ label, valor, clase = '' }: { label: string; valor: number; clase?: string }) {
  return (
    <div>
      <dt className="text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-base font-semibold ${clase}`}>{formatearPrecio(valor)}</dd>
    </div>
  )
}

function FormularioPago({ entradaId, pendiente, onClose }: { entradaId: string; pendiente: number; onClose: () => void }) {
  const pagar = usePagarEntrada()
  const [caja, setCaja] = useState('')
  const [metodo, setMetodo] = useState<MetodoPago>('transferencia')
  const [valor, setValor] = useState(pendiente)
  const [fecha, setFecha] = useState(() => fechaIso(new Date()))
  const [referencia, setReferencia] = useState('')
  const valorValido = Number.isFinite(valor) && valor > 0 && valor <= pendiente
  const valido = Boolean(caja) && valorValido && Boolean(fecha)

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!valido) return
    pagar.mutate(
      {
        p_movimiento_id: entradaId,
        p_cuenta_tesoreria_id: caja,
        p_metodo: metodo,
        p_valor: valor,
        p_fecha: fecha,
        p_referencia: referencia.trim() || null,
      },
      { onSuccess: onClose },
    )
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <p className="text-sm text-slate-400">
        Se registra un comprobante de egreso: sale el dinero de la caja o el banco y baja lo que se le debe al proveedor.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Sale de *">
          <SelectorCaja value={caja} onChange={setCaja} />
        </FormField>
        <FormField label="Método">
          <select value={metodo} onChange={(e) => setMetodo(e.target.value as MetodoPago)} className="input">
            {Object.entries(metodosPago).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
        <FormField
          label="Valor *"
          hint={`Pendiente: ${formatearPrecio(pendiente)}`}
          error={Number.isFinite(valor) && valor > pendiente ? 'No puede superar lo pendiente.' : undefined}
        >
          <InputNumero
            value={valor}
            onChange={(v) => setValor(v)}
            className="input"
          />
        </FormField>
        <FormField label="Fecha *">
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="input" />
        </FormField>
        <FormField label="Referencia" hint="Nº de transferencia o de cheque" className="sm:col-span-2">
          <input value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={100} className="input" />
        </FormField>
      </div>
      {pagar.error && (
        <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
          {mensajeError(pagar.error)}
        </p>
      )}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className="btn btn-secondary">
          Cancelar
        </button>
        <button type="submit" disabled={pagar.isPending || !valido} className="btn btn-primary">
          {pagar.isPending && <Loader2 className="size-4 animate-spin" />}
          Registrar pago
        </button>
      </div>
    </form>
  )
}
