import { Link } from 'react-router-dom'
import { formatearPrecio } from '@/lib/format'
import { formatearFechaCorta } from '@/lib/garantia'
import { etiquetaComprobante, type useCrucesDe } from '../api'

type Cruce = NonNullable<ReturnType<typeof useCrucesDe>['data']>[number]

/** Comprobantes contables cruzados con una venta o una entrada (abonos o pagos registrados por comprobante) */
export function CrucesDocumento({ cruces }: { cruces: Cruce[] }) {
  if (cruces.length === 0) return null
  return (
    <ul className="mt-3 divide-y divide-brand-border rounded-xl border border-brand-border">
      {cruces.map((c) => {
        const comp = c.asiento?.comprobante
        return (
          <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
            {comp && (
              <>
                <Link to={`/contabilidad/comprobantes/${comp.id}`} className="font-mono hover:text-brand-cyan">
                  {etiquetaComprobante(comp)}
                </Link>
                <span className="text-slate-400">{formatearFechaCorta(`${comp.fecha}T12:00:00`)}</span>
                <span className="text-slate-300">{comp.descripcion}</span>
              </>
            )}
            <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-xs text-sky-400">Cruce</span>
            <span className="ml-auto font-medium tabular-nums">{formatearPrecio(Number(c.valor))}</span>
          </li>
        )
      })}
    </ul>
  )
}
