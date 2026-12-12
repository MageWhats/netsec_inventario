import { ArrowLeft, Ban, CheckCircle2, FileDown, Loader2, Pencil, Printer, Undo2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Dato } from '@/components/ui/Dato'
import { LoadingBlock } from '@/components/ui/LoadingBlock'
import { LogoImpresion } from '@/components/ui/Logo'
import { usePermisos } from '@/features/auth/permisos'
import { PagosVenta } from '@/features/cartera/components/PagosVenta'
import { etiquetaDocumento } from '@/features/clientes/schema'
import { etiquetaComprobante, useComprobantesDeMovimiento } from '@/features/contabilidad/api'
import { useTrazabilidadMovimiento } from '@/features/productos/api'
import { Trazabilidad } from '@/features/productos/components/Trazabilidad'
import { useEmpresa } from '@/features/configuracion/api'
import { mensajeError } from '@/lib/errores'
import { imprimirPdf } from '@/lib/exportar'
import { formatearFecha, formatearPrecio } from '@/lib/format'
import { useMovimiento, useMovimientosEnlazados } from './api'
import { AnularMovimientoModal } from './components/AnularMovimientoModal'
import { CufeMovimiento } from './components/CufeMovimiento'
import { PagosEntrada } from './components/PagosEntrada'
import { TipoMovimientoBadge } from './components/MovimientosTabla'
import { agruparPorProducto, tituloDocumento } from './detalle'
import { describirMotivo, esAjuste, formatearNumero, tiposMovimiento } from './tipos'
import { useTituloPestana } from '@/app/pestanas'

export function MovimientoDetallePage() {
  const { id = '' } = useParams()
  const location = useLocation()
  const estado = location.state as { creado?: boolean; editado?: boolean } | null
  const { data: movimiento, isLoading, error } = useMovimiento(id)
  const { data: enlazados } = useMovimientosEnlazados(movimiento)
  const { data: trazabilidad } = useTrazabilidadMovimiento(movimiento)
  const grupos = useMemo(() => (movimiento ? agruparPorProducto(movimiento) : []), [movimiento])
  const { esAdmin, verCostos, verContabilidad } = usePermisos()
  const { data: comprobantes = [] } = useComprobantesDeMovimiento(id, verContabilidad)
  const { data: empresa } = useEmpresa()
  const [generandoPdf, setGenerandoPdf] = useState<'descargar' | 'imprimir' | null>(null)
  const [errorPdf, setErrorPdf] = useState<string | null>(null)
  const [anulando, setAnulando] = useState(false)

  useTituloPestana(movimiento && `${tiposMovimiento[movimiento.tipo].label} ${formatearNumero(movimiento)}`)

  if (isLoading) return <LoadingBlock />

  if (error || !movimiento) {
    return (
      <div className="p-10 text-center">
        <p className="text-slate-400">
          {error ? `Error al cargar el movimiento: ${error.message}` : 'El movimiento no existe.'}
        </p>
        <Link to="/movimientos" className="mt-4 inline-block text-brand-cyan hover:underline">
          Volver a movimientos
        </Link>
      </div>
    )
  }

  const info = tiposMovimiento[movimiento.tipo]
  const anulado = movimiento.anulado_at !== null
  // Se anulan entradas y ventas vigentes (los ajustes se corrigen con el ajuste contrario)
  const puedeAnular =
    esAdmin && !anulado && !movimiento.anula_id && (movimiento.tipo === 'entrada' || movimiento.tipo === 'salida')
  // Las salidas muestran precios de venta; el resto, costos (no visibles para el rol bodega)
  const mostrarValores = movimiento.tipo === 'salida' || verCostos
  const total = grupos.reduce((s, g) => s + g.subtotal, 0)
  const totalUnidades = grupos.reduce((s, g) => s + g.cantidad, 0)
  // Entradas: lo que rebajó el proveedor, ya repartido en los costos de las líneas
  const descuento = movimiento.tipo === 'entrada' ? Number(movimiento.descuento ?? 0) : 0
  // Entradas: el flete también va repartido en los costos; si lo cobra otro, no se le debe al proveedor
  const flete = movimiento.tipo === 'entrada' ? Number(movimiento.flete ?? 0) : 0
  const fleteExterno = flete > 0 && (movimiento.flete_proveedor_id || movimiento.flete_cuenta_tesoreria_id) ? flete : 0
  const quienFlete = movimiento.transportadora
    ? `lo cobra ${movimiento.transportadora.nombre}`
    : movimiento.caja_flete
      ? `pagado de ${movimiento.caja_flete.nombre}`
      : 'en la factura del proveedor'
  // Margen de la venta con el costo guardado en cada línea (solo si todas lo tienen)
  const costoVenta =
    movimiento.tipo === 'salida' && movimiento.items.every((i) => i.costo_unitario !== null)
      ? movimiento.items.reduce((s, i) => s + i.cantidad * (i.costo_unitario ?? 0), 0)
      : null

  /** Imprimir y descargar usan el mismo PDF: lo impreso y el archivo son idénticos */
  async function usarPdf(accion: 'descargar' | 'imprimir') {
    if (!movimiento) return
    setGenerandoPdf(accion)
    setErrorPdf(null)
    const opciones = { movimiento, grupos, empresa, mostrarValores }
    try {
      // El generador (jsPDF) se descarga solo al pedir el primer PDF
      const remision = import('./remisionPdf')
      if (accion === 'imprimir') await imprimirPdf(async () => (await remision).generarRemision(opciones))
      else await (await remision).descargarRemision(opciones)
    } catch (e) {
      setErrorPdf(`No se pudo ${accion === 'imprimir' ? 'imprimir' : 'generar'} el PDF: ${mensajeError(e)}`)
    } finally {
      setGenerandoPdf(null)
    }
  }

  return (
    <div className="print:text-black">
      <Link
        to="/movimientos"
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-400 hover:text-slate-200 print:hidden"
      >
        <ArrowLeft className="size-4" />
        Movimientos
      </Link>

      {(estado?.creado || estado?.editado) && (
        <div className="mb-6 flex items-center gap-2 rounded-lg bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400 print:hidden">
          <CheckCircle2 className="size-4" />
          {estado.editado ? 'Entrada actualizada correctamente.' : 'Movimiento registrado correctamente.'}
        </div>
      )}

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <LogoImpresion className="mb-3" />
          <p className="hidden text-sm print:block">{tituloDocumento(movimiento.tipo)}</p>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold">
              {info.label} <span className="font-mono">{formatearNumero(movimiento)}</span>
            </h1>
            <span className="print:hidden">
              <TipoMovimientoBadge tipo={movimiento.tipo} />
            </span>
            {anulado && (
              <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-red-400">Anulado</span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-400 print:text-black">{formatearFecha(movimiento.fecha)}</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {movimiento.tipo === 'salida' && esAdmin && !anulado && (
            <Link
              to={`/movimientos/nuevo/ajuste_entrada?motivo=devolucion_cliente&origen=${movimiento.id}`}
              className="btn btn-secondary"
            >
              <Undo2 className="size-4" />
              Registrar devolución
            </Link>
          )}
          {esAdmin && movimiento.tipo === 'entrada' && !anulado && (
            <Link
              to={`/movimientos/${movimiento.id}/editar`}
              className="btn btn-secondary"
              title="Mientras no haya salido mercancía de ella"
            >
              <Pencil className="size-4" />
              Editar
            </Link>
          )}
          {puedeAnular && (
            <button onClick={() => setAnulando(true)} className="btn btn-secondary text-red-400">
              <Ban className="size-4" />
              Anular
            </button>
          )}
          <button onClick={() => usarPdf('imprimir')} disabled={generandoPdf !== null} className="btn btn-secondary">
            {generandoPdf === 'imprimir' ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Imprimir
          </button>
          <button onClick={() => usarPdf('descargar')} disabled={generandoPdf !== null} className="btn btn-primary">
            {generandoPdf === 'descargar' ? <Loader2 className="size-4 animate-spin" /> : <FileDown className="size-4" />}
            {movimiento.tipo === 'salida' ? 'Remisión PDF' : 'Comprobante PDF'}
          </button>
        </div>
      </div>

      {anulado && (
        <div className="mb-6 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300 print:hidden">
          <p className="font-medium text-red-400">
            Anulado el {formatearFecha(movimiento.anulado_at!)}
            {movimiento.anuladoPor && ` por ${movimiento.anuladoPor}`}
          </p>
          {movimiento.motivo_anulacion && <p className="mt-1">Motivo: {movimiento.motivo_anulacion}</p>}
          {enlazados?.anulacion && (
            <p className="mt-1">
              Lo revirtió el ajuste{' '}
              <Link
                to={`/movimientos/${enlazados.anulacion.id}`}
                className="font-mono underline-offset-2 hover:underline"
              >
                {formatearNumero(enlazados.anulacion)}
              </Link>
              . No cuenta en reportes, dashboard ni cartera.
            </p>
          )}
        </div>
      )}
      {movimiento.anula_id && (
        <div className="mb-6 rounded-lg bg-slate-500/10 px-4 py-3 text-sm text-slate-300 print:hidden">
          Este ajuste anula el movimiento{' '}
          <Link to={`/movimientos/${movimiento.anula_id}`} className="text-brand-cyan hover:underline">
            original
          </Link>
          : devuelve el stock, los seriales y el costo a como estaban antes.
        </div>
      )}

      {errorPdf && (
        <p role="alert" className="mb-6 rounded-lg bg-red-500/10 px-4 py-3 text-sm text-red-400 print:hidden">
          {errorPdf}
        </p>
      )}

      <section className="mb-6 rounded-2xl border border-brand-border bg-brand-card p-6 print:border-slate-300 print:bg-white">
        <dl className="grid gap-x-6 gap-y-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {movimiento.tipo === 'entrada' && (
            <Dato label="Proveedor">
              {movimiento.proveedor && (
                <Link to={`/proveedores/${movimiento.proveedor.id}`} className="hover:text-brand-cyan">
                  {movimiento.proveedor.nombre}
                  {movimiento.proveedor.nit && (
                    <span className="block text-xs text-slate-500">NIT {movimiento.proveedor.nit}</span>
                  )}
                </Link>
              )}
            </Dato>
          )}
          {movimiento.tipo === 'salida' && (
            <Dato label="Cliente">
              {movimiento.cliente ? (
                <Link to={`/clientes/${movimiento.cliente.id}`} className="hover:text-brand-cyan">
                  {movimiento.cliente.nombre}
                  <span className="block text-xs text-slate-500">{etiquetaDocumento(movimiento.cliente)}</span>
                </Link>
              ) : (
                'Consumidor final'
              )}
            </Dato>
          )}
          <Dato label={movimiento.tipo === 'salida' ? 'Factura electrónica' : 'Referencia'}>
            {movimiento.tipo === 'salida' ? (movimiento.referencia ?? 'Sin factura') : movimiento.referencia}
          </Dato>
          {(movimiento.tipo === 'salida' || movimiento.tipo === 'entrada') && !anulado && (
            <CufeMovimiento movimiento={movimiento} />
          )}
          <Dato label="Bodega">{movimiento.bodega?.nombre}</Dato>
          {movimiento.orden_compra_id && verCostos && (
            <Dato label="Orden de compra">
              <Link to={`/compras/${movimiento.orden_compra_id}`} className="hover:text-brand-cyan">
                Ver orden
              </Link>
            </Dato>
          )}
          {movimiento.cotizacion_id && (
            <Dato label="Cotización">
              <Link to={`/cotizaciones/${movimiento.cotizacion_id}`} className="hover:text-brand-cyan">
                Ver cotización
              </Link>
            </Dato>
          )}
          <Dato label="Registrado por">{movimiento.usuario}</Dato>
          {comprobantes.length > 0 && (
            <Dato label={comprobantes.length === 1 ? 'Comprobante contable' : 'Comprobantes contables'}>
              <span className="flex flex-wrap gap-x-3">
                {comprobantes.map((c) => (
                  <Link
                    key={c.id}
                    to={`/contabilidad/comprobantes/${c.id}`}
                    className={`font-mono hover:text-brand-cyan ${c.anulado_at ? 'line-through opacity-60' : ''}`}
                  >
                    {etiquetaComprobante(c)}
                  </Link>
                ))}
              </span>
            </Dato>
          )}
          {enlazados?.origen && (
            <Dato label="Devolución de la venta">
              <Link to={`/movimientos/${enlazados.origen.id}`} className="font-mono hover:text-brand-cyan">
                {formatearNumero(enlazados.origen)}
              </Link>
            </Dato>
          )}
          {movimiento.tipo === 'salida' && enlazados && enlazados.devoluciones.length > 0 && (
            <Dato label="Devoluciones">
              {enlazados.devoluciones.map((d, i) => (
                <span key={d.id}>
                  {i > 0 && ', '}
                  <Link to={`/movimientos/${d.id}`} className="font-mono hover:text-brand-cyan">
                    {formatearNumero(d)}
                  </Link>
                </span>
              ))}
            </Dato>
          )}
          <Dato label={esAjuste(movimiento.tipo) ? 'Motivo' : 'Notas'} className="sm:col-span-2 lg:col-span-4">
            {(esAjuste(movimiento.tipo) ? describirMotivo(movimiento) : movimiento.notas) && (
              <span className="whitespace-pre-line">
                {esAjuste(movimiento.tipo) ? describirMotivo(movimiento) : movimiento.notas}
              </span>
            )}
          </Dato>
        </dl>
      </section>

      {/* Cobro: dato interno (admin y lectura), no sale en el comprobante impreso */}
      {movimiento.tipo === 'salida' && verCostos && !anulado && <PagosVenta venta={movimiento} />}
      {movimiento.tipo === 'entrada' && verContabilidad && !anulado && <PagosEntrada entrada={movimiento} total={total - fleteExterno} />}

      <section className="overflow-hidden rounded-2xl border border-brand-border bg-brand-card print:border-slate-300 print:bg-white">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-brand-border text-left text-xs tracking-wide text-slate-400 uppercase print:text-black">
              <tr>
                <th className="px-4 py-3 font-medium">Producto</th>
                <th className="px-4 py-3 text-right font-medium">Cantidad</th>
                {mostrarValores && (
                  <>
                    <th className="px-4 py-3 text-right font-medium">
                      {movimiento.tipo === 'salida' ? 'Precio unit.' : 'Costo unit.'}
                    </th>
                    <th className="px-4 py-3 text-right font-medium">Subtotal</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-brand-border">
              {grupos.map((g) => (
                <tr key={g.producto.id} className="align-top">
                  <td className="px-4 py-3">
                    <Link to={`/productos/${g.producto.id}`} className="font-medium hover:text-brand-cyan">
                      {g.producto.nombre}
                    </Link>
                    <div className="font-mono text-xs text-slate-500">{g.producto.sku}</div>
                    {g.seriales.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-1.5">
                        {g.seriales.map((s) => (
                          <li
                            key={s.numero_serie}
                            className="rounded border border-brand-border px-1.5 py-0.5 font-mono text-xs text-slate-300 print:text-black"
                          >
                            {s.numero_serie}
                            {s.mac && <span className="ml-1 text-slate-500">{s.mac}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                    {/* Dato interno: no sale en el comprobante impreso */}
                    {trazabilidad?.get(g.producto.id) && (
                      <div className="mt-2 print:hidden">
                        <Trazabilidad {...trazabilidad.get(g.producto.id)!} detallado />
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">{g.cantidad}</td>
                  {mostrarValores && (
                    <>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {g.valorUnitario === null ? 'Varios' : formatearPrecio(g.valorUnitario)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">{formatearPrecio(g.subtotal)}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-brand-border font-semibold">
              {mostrarValores && (descuento > 0 || flete > 0) && (
                <>
                  <tr className="font-normal text-slate-400 print:text-black">
                    <td className="px-4 pt-3" colSpan={3}>
                      Valor de la mercancía en la factura{descuento > 0 ? ' antes del descuento' : ''}
                    </td>
                    <td className="px-4 pt-3 text-right whitespace-nowrap">{formatearPrecio(total + descuento - flete)}</td>
                  </tr>
                  {descuento > 0 && (
                    <tr className="font-normal text-slate-400 print:text-black">
                      <td className="px-4 pt-1" colSpan={3}>
                        Descuento del proveedor <span className="text-xs">(ya repartido en los costos de arriba)</span>
                      </td>
                      <td className="px-4 pt-1 text-right whitespace-nowrap text-emerald-400 print:text-black">
                        −{formatearPrecio(descuento)}
                      </td>
                    </tr>
                  )}
                  {flete > 0 && (
                    <tr className="font-normal text-slate-400 print:text-black">
                      <td className="px-4 pt-1" colSpan={3}>
                        Flete, {quienFlete} <span className="text-xs">(ya repartido en los costos de arriba)</span>
                      </td>
                      <td className="px-4 pt-1 text-right whitespace-nowrap">+{formatearPrecio(flete)}</td>
                    </tr>
                  )}
                </>
              )}
              <tr>
                <td className="px-4 py-3">Total</td>
                <td className="px-4 py-3 text-right">{totalUnidades}</td>
                {mostrarValores && (
                  <>
                    <td />
                    <td className="px-4 py-3 text-right whitespace-nowrap">{formatearPrecio(total)}</td>
                  </>
                )}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* Dato interno: no sale en el comprobante impreso que se le entrega al cliente */}
      {verCostos && costoVenta !== null && total > 0 && (
        <p className="mt-3 text-right text-sm text-slate-400 print:hidden">
          Costo de lo vendido {formatearPrecio(costoVenta)} · Margen{' '}
          <span className={total - costoVenta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
            {formatearPrecio(total - costoVenta)} ({(((total - costoVenta) / total) * 100).toFixed(1)} %)
          </span>
        </p>
      )}

      <AnularMovimientoModal open={anulando} movimiento={movimiento} onClose={() => setAnulando(false)} />
    </div>
  )
}
