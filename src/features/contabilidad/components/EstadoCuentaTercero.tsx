import { ExternalLink, Loader2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { MenuExportar } from '@/components/ui/MenuExportar'
import { RangoFechas } from '@/features/reportes/components/RangoFechas'
import { PRESETS, describirRango, type Rango } from '@/features/reportes/rangos'
import { mensajeError } from '@/lib/errores'
import { tablaDesdeColumnas, type ColumnaExportable } from '@/lib/exportar'
import { etiquetaComprobante, formatearDia, formatearValor, terceroAParam, useAuxiliar, type FilaAuxiliar } from '../api'

const rangoEsteAnio = () => PRESETS.find((p) => p.label === 'Este año')!.rango()

interface EstadoCuentaTerceroProps {
  clase: 'cliente' | 'proveedor'
  id: string
  nombre: string
}

/**
 * Estado de cuenta de un cliente (1305) o de un proveedor (2205): el auxiliar de su cuenta filtrado por él.
 * Al proveedor: créditos = lo que se le compró, débitos = lo que se le pagó. Al cliente, al revés.
 */
export function EstadoCuentaTercero({ clase, id, nombre }: EstadoCuentaTerceroProps) {
  const cuenta = clase === 'proveedor' ? '2205' : '1305'
  const [rango, setRango] = useState<Rango>(rangoEsteAnio)
  const { data, isLoading, error } = useAuxiliar(cuenta, rango.desde, rango.hasta, { clase, id })
  const filas = data?.filas ?? []
  const movimientos = filas.filter((f) => f.comprobante_id)
  const suma = (campo: 'debito' | 'credito') => movimientos.reduce((s, f) => s + Number(f[campo] ?? 0), 0)
  // En la 2205 lo que aumenta la deuda es crédito; en la 1305, débito
  const cargos = clase === 'proveedor' ? suma('credito') : suma('debito')
  const abonos = clase === 'proveedor' ? suma('debito') : suma('credito')
  const etiquetas =
    clase === 'proveedor'
      ? { cargo: 'Compras', abono: 'Pagos', saldo: 'Se le debe' }
      : { cargo: 'Ventas a crédito', abono: 'Pagos y notas', saldo: 'Debe' }

  const columnas: ColumnaExportable<FilaAuxiliar>[] = [
    { titulo: 'Fecha', valor: (f) => formatearDia(f.fecha) },
    { titulo: 'Comprobante', valor: (f) => (f.tipo && f.numero ? etiquetaComprobante({ tipo: f.tipo, numero: f.numero }) : '') },
    { titulo: 'Descripción', valor: (f) => f.descripcion },
    { titulo: etiquetas.cargo, valor: (f) => (clase === 'proveedor' ? f.credito : f.debito), numerica: true },
    { titulo: etiquetas.abono, valor: (f) => (clase === 'proveedor' ? f.debito : f.credito), numerica: true },
    { titulo: 'Saldo', valor: (f) => f.saldo, numerica: true },
  ]

  return (
    <section className="mb-6 rounded-2xl border border-brand-border bg-brand-card p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-semibold">Estado de cuenta</h2>
          <p className="mt-1 text-xs text-slate-400">
            Cuenta {cuenta} · {describirRango(rango)}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <RangoFechas valor={rango} onChange={setRango} />
          <MenuExportar
            disabled={filas.length === 0}
            documento={() => ({
              archivo: `estado_cuenta_${nombre}_${rango.desde}_a_${rango.hasta}`,
              titulo: `Estado de cuenta · ${nombre}`,
              subtitulo: `Cuenta ${cuenta} · ${describirRango(rango)}`,
              ...tablaDesdeColumnas(columnas, filas),
            })}
          />
          <Link
            to={`/contabilidad?${new URLSearchParams({ t: 'auxiliar', cuenta, desde: rango.desde, hasta: rango.hasta, tercero: terceroAParam({ clase, id }) })}`}
            className="btn btn-secondary"
            title="Abrir en el auxiliar de contabilidad"
          >
            <ExternalLink className="size-4" />
          </Link>
        </div>
      </div>

      {isLoading ? (
        <Loader2 className="size-5 animate-spin text-slate-500" />
      ) : error ? (
        <p className="text-sm text-red-400">{mensajeError(error)}</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <Cifra label="Saldo anterior" valor={Number(filas[0]?.saldo ?? 0)} />
            <Cifra label={etiquetas.cargo} valor={cargos} />
            <Cifra label={etiquetas.abono} valor={abonos} />
            <Cifra label={etiquetas.saldo} valor={Number(filas.at(-1)?.saldo ?? 0)} resaltar />
          </dl>
          {movimientos.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">Sin movimientos en este período.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-brand-border text-left text-xs tracking-wide text-slate-400 uppercase">
                  <tr>
                    <th className="px-3 py-2 font-medium">Fecha</th>
                    <th className="px-3 py-2 font-medium">Comprobante</th>
                    <th className="px-3 py-2 font-medium">Descripción</th>
                    <th className="px-3 py-2 text-right font-medium">{etiquetas.cargo}</th>
                    <th className="px-3 py-2 text-right font-medium">{etiquetas.abono}</th>
                    <th className="px-3 py-2 text-right font-medium">Saldo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-brand-border">
                  {movimientos.map((f) => {
                    const cargo = clase === 'proveedor' ? f.credito : f.debito
                    const abono = clase === 'proveedor' ? f.debito : f.credito
                    return (
                      <tr key={`${f.comprobante_id}-${f.linea}`}>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-400">{formatearDia(f.fecha)}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <Link to={`/contabilidad/comprobantes/${f.comprobante_id}`} className="font-mono hover:text-brand-cyan">
                            {f.tipo && f.numero ? etiquetaComprobante({ tipo: f.tipo, numero: f.numero }) : ''}
                          </Link>
                        </td>
                        <td className="px-3 py-2 text-slate-300">{f.descripcion}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{cargo ? formatearValor(cargo) : ''}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{abono ? formatearValor(abono) : ''}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{formatearValor(f.saldo)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function Cifra({ label, valor, resaltar = false }: { label: string; valor: number; resaltar?: boolean }) {
  return (
    <div>
      <dt className="text-slate-400">{label}</dt>
      <dd className={`mt-0.5 text-base font-semibold ${resaltar && valor > 0 ? 'text-amber-400' : ''}`}>
        {formatearValor(valor)}
      </dd>
    </div>
  )
}
