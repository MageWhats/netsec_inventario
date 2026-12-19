import { BookOpen, ChevronDown, ChevronRight, Copy, ExternalLink, Pencil, Plus, Search, SearchX } from 'lucide-react'
import { Fragment, useDeferredValue, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { EstadoVacio } from '@/components/ui/EstadoVacio'
import { usePermisos } from '@/features/auth/permisos'
import { RangoFechas } from '@/features/reportes/components/RangoFechas'
import { Cifra, Reporte } from '@/features/reportes/components/TablaReporte'
import { describirRango, rangoEsteMes, type Rango } from '@/features/reportes/rangos'
import { tablaDesdeColumnas, type ColumnaExportable } from '@/lib/exportar'
import {
  TIPOS_COMPROBANTE,
  TIPOS_MANUALES,
  etiquetaComprobante,
  formatearDia,
  formatearValor,
  parsearEtiquetaComprobante,
  useComprobantes,
  useComprobantesPorNumero,
  useTiposComprobante,
  type ComprobanteConLineas,
} from '../api'
import { nombreTercero, type LineaAsiento } from './columnasLineas'
import { TablaLineas } from './TablaLineas'

type Comprobante = Omit<ComprobanteConLineas, 'anulacion' | 'original'>
type FilaDiario = LineaAsiento & { comprobante: Omit<Comprobante, 'asientos'> }
type Estado = 'vigentes' | 'anulados' | 'todos'

const columnasExportar: ColumnaExportable<FilaDiario>[] = [
  { titulo: 'Fecha', valor: (f) => f.comprobante.fecha },
  { titulo: 'Comprobante', valor: (f) => etiquetaComprobante(f.comprobante) },
  { titulo: 'Descripción', valor: (f) => f.comprobante.descripcion },
  { titulo: 'Cuenta', valor: (f) => f.cuenta },
  { titulo: 'Nombre de la cuenta', valor: (f) => f.cuenta_info?.nombre ?? '' },
  { titulo: 'Tercero', valor: nombreTercero },
  { titulo: 'Detalle', valor: (f) => f.descripcion },
  { titulo: 'Débito', valor: (f) => f.debito || null, numerica: true, total: formatearValor },
  { titulo: 'Crédito', valor: (f) => f.credito || null, numerica: true, total: formatearValor },
]

const totalDe = (c: Comprobante) => c.asientos.reduce((s, a) => s + Number(a.debito), 0)
const tercerosDe = (c: Comprobante) => [...new Set(c.asientos.map(nombreTercero).filter((n): n is string => Boolean(n)))]

/** ¿El comprobante coincide con lo buscado? Número, descripción, terceros, cuentas, detalles o valor */
function coincide(c: Comprobante, termino: string, numero: ReturnType<typeof parsearEtiquetaComprobante>) {
  if (numero && c.numero === numero.numero && (!numero.tipo || c.tipo === numero.tipo)) return true
  const cifras = termino.replace(/[.$\s]/g, '')
  if (/^\d{3,}$/.test(cifras) && c.asientos.some((a) => String(Number(a.debito) || Number(a.credito)) === cifras)) return true
  return [
    etiquetaComprobante(c),
    c.descripcion,
    ...tercerosDe(c),
    ...c.asientos.flatMap((a) => [a.cuenta, a.cuenta_info?.nombre, a.descripcion]),
  ].some((v) => v?.toLowerCase().includes(termino))
}

/**
 * Libro diario: una fila por comprobante (fecha, número, descripción, terceros, valor). Al hacer clic se
 * despliegan sus líneas. Se busca por número, descripción, tercero, cuenta o valor; un número se encuentra aunque
 * sea de otro período. La exportación sí lleva todas las líneas (el libro diario completo).
 */
export function TabDiario() {
  const { llevaContabilidad } = usePermisos()
  const [rango, setRango] = useState<Rango>(rangoEsteMes)
  const [tipo, setTipo] = useState('')
  const [estado, setEstado] = useState<Estado>('vigentes')
  const [busqueda, setBusqueda] = useState('')
  const [abiertos, setAbiertos] = useState<Set<string>>(() => new Set())
  const termino = useDeferredValue(busqueda.trim().toLowerCase())
  const numero = useMemo(() => parsearEtiquetaComprobante(termino), [termino])

  const { data: tipos } = useTiposComprobante()
  const nombresTipos = useMemo(
    () => (tipos ? Object.fromEntries(tipos.map((t) => [t.codigo, t.nombre])) : TIPOS_COMPROBANTE),
    [tipos],
  )
  const { data, isLoading, error } = useComprobantes({ ...rango, tipo })
  // Buscar por número encuentra el comprobante aunque no sea del período elegido
  const porNumero = useComprobantesPorNumero(numero)

  const comprobantes = useMemo(() => {
    const delPeriodo: Comprobante[] = data?.comprobantes ?? []
    const ids = new Set(delPeriodo.map((c) => c.id))
    const fuera = (porNumero.data ?? []).filter((c) => !ids.has(c.id) && (!tipo || c.tipo === tipo))
    return [...fuera, ...delPeriodo]
      .filter((c) => (estado === 'todos' ? true : estado === 'anulados' ? c.anulado_at || c.anula_id : !c.anulado_at && !c.anula_id))
      .filter((c) => !termino || coincide(c, termino, numero))
  }, [data, porNumero.data, tipo, estado, termino, numero])
  const fueraDelPeriodo = useMemo(() => new Set((porNumero.data ?? []).map((c) => c.id)), [porNumero.data])
  const filas = useMemo<FilaDiario[]>(
    () => comprobantes.flatMap(({ asientos, ...comprobante }) => asientos.map((a) => ({ ...a, comprobante }))),
    [comprobantes],
  )
  const total = comprobantes.reduce((s, c) => s + (c.anulado_at || c.anula_id ? 0 : totalDe(c)), 0)

  const alternar = (id: string) =>
    setAbiertos((a) => {
      const n = new Set(a)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <Reporte
      titulo="Libro diario"
      subtitulo={[describirRango(rango), tipo && (nombresTipos[tipo] ?? tipo), termino && `«${busqueda.trim()}»`].filter(Boolean).join(' · ')}
      cargando={isLoading}
      error={error}
      puedeExportar={filas.length > 0}
      exportar={() => ({
        archivo: `libro_diario_${rango.desde}_a_${rango.hasta}`,
        ...tablaDesdeColumnas(columnasExportar, filas),
      })}
      aviso={data?.truncado && 'Hay demasiados comprobantes para mostrarlos todos: acorta el período.'}
      filtros={
        <>
          <label className="relative w-full text-xs text-slate-400 sm:w-72">
            Buscar
            <Search className="pointer-events-none absolute bottom-3 left-3 size-4 text-slate-500" />
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="CC-11, descripción, tercero, cuenta o valor"
              className="input mt-1 pl-9"
            />
          </label>
          <RangoFechas valor={rango} onChange={setRango} />
          <label className="text-xs text-slate-400">
            Tipo
            <select value={tipo} onChange={(e) => setTipo(e.target.value)} className="input mt-1 w-48">
              <option value="">Todos</option>
              {Object.entries(nombresTipos).map(([id, label]) => (
                <option key={id} value={id}>
                  {id} · {label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Estado
            <select value={estado} onChange={(e) => setEstado(e.target.value as Estado)} className="input mt-1 w-36">
              <option value="vigentes">Vigentes</option>
              <option value="anulados">Anulados</option>
              <option value="todos">Todos</option>
            </select>
          </label>
          {llevaContabilidad && (
            <Link to="/contabilidad/comprobantes/nuevo" className="btn btn-primary self-end">
              <Plus className="size-4" />
              Nuevo comprobante
            </Link>
          )}
        </>
      }
      resumen={
        comprobantes.length > 0 && (
          <>
            <Cifra label="Comprobantes" valor={comprobantes.length.toLocaleString('es-CO')} icono={BookOpen} />
            <Cifra label="Movimiento (débitos)" valor={formatearValor(total)} detalle="Sin anulados ni anulaciones" />
          </>
        )
      }
    >
      {comprobantes.length === 0 ? (
        termino || estado !== 'vigentes' ? (
          <EstadoVacio icono={SearchX} titulo="Ningún comprobante coincide" descripcion="Prueba con otro texto, tipo o período." compacto />
        ) : (
          <EstadoVacio
            icono={BookOpen}
            titulo="No hay comprobantes en este período"
            descripcion="Los comprobantes manuales los registra la contadora. Las entradas, ventas y ajustes de inventario generan los suyos solos desde la fecha de arranque."
            compacto
          />
        )
      ) : (
        <div className="overflow-x-auto">
          <table className="tabla-tarjetas w-full text-sm">
            <thead className="border-b border-brand-border text-left text-xs tracking-wide text-slate-400 uppercase">
              <tr>
                <th className="w-8 px-2 py-3" />
                <th className="px-3 py-3 font-medium">Fecha</th>
                <th className="px-3 py-3 font-medium">Comprobante</th>
                <th className="px-3 py-3 font-medium">Descripción</th>
                <th className="px-3 py-3 font-medium">Tercero</th>
                <th className="px-3 py-3 text-right font-medium">Valor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border">
              {comprobantes.map((c) => {
                const abierto = abiertos.has(c.id)
                const terceros = tercerosDe(c)
                const manual = c.tipo in TIPOS_MANUALES
                return (
                  <Fragment key={c.id}>
                    <tr
                      onClick={() => alternar(c.id)}
                      className={`cursor-pointer transition hover:bg-tinte/[0.03] ${abierto ? 'bg-tinte/[0.03]' : ''} ${
                        c.anulado_at || c.anula_id ? 'opacity-60' : ''
                      }`}
                      aria-expanded={abierto}
                    >
                      <td className="px-2 py-3 text-slate-500">
                        {abierto ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                      </td>
                      <td data-label="Fecha" className="px-3 py-3 whitespace-nowrap text-slate-400">
                        {formatearDia(c.fecha)}
                      </td>
                      <td data-principal className="px-3 py-3 whitespace-nowrap">
                        <span className="font-mono font-medium">{etiquetaComprobante(c)}</span>
                        {c.anulado_at && <span className="ml-2 rounded-full bg-red-500/15 px-2 py-0.5 text-xs text-red-400">Anulado</span>}
                        {c.anula_id && (
                          <span className="ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-400">Anulación</span>
                        )}
                        {fueraDelPeriodo.has(c.id) && !data?.comprobantes.some((x) => x.id === c.id) && (
                          <span className="ml-2 rounded-full bg-sky-500/15 px-2 py-0.5 text-xs text-sky-400">Otro período</span>
                        )}
                      </td>
                      <td data-label="Descripción" className="max-w-md truncate px-3 py-3 text-slate-300" title={c.descripcion}>
                        {c.descripcion}
                      </td>
                      <td data-label="Tercero" className="max-w-48 truncate px-3 py-3 text-slate-400" title={terceros.join(', ')}>
                        {terceros[0] ?? '—'}
                        {terceros.length > 1 && <span className="text-slate-500"> +{terceros.length - 1}</span>}
                      </td>
                      <td data-label="Valor" className="px-3 py-3 text-right font-medium whitespace-nowrap tabular-nums">
                        {formatearValor(totalDe(c))}
                      </td>
                    </tr>
                    {abierto && (
                      <tr>
                        <td colSpan={6} className="bg-tinte/[0.02] px-3 pb-4">
                          <div className="flex flex-wrap items-center justify-end gap-2 py-2">
                            {llevaContabilidad && manual && !c.anula_id && (
                              <Link to={`/contabilidad/comprobantes/nuevo?copiar=${c.id}`} className="btn btn-secondary py-1.5">
                                <Copy className="size-4" />
                                Copiar
                              </Link>
                            )}
                            {llevaContabilidad && manual && !c.anulado_at && !c.anula_id && (
                              <Link to={`/contabilidad/comprobantes/${c.id}/editar`} className="btn btn-secondary py-1.5">
                                <Pencil className="size-4" />
                                Editar
                              </Link>
                            )}
                            <Link to={`/contabilidad/comprobantes/${c.id}`} className="btn btn-primary py-1.5">
                              <ExternalLink className="size-4" />
                              Ver comprobante
                            </Link>
                          </div>
                          <div className="overflow-hidden rounded-xl border border-brand-border">
                            <TablaLineas lineas={c.asientos} />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </Reporte>
  )
}
