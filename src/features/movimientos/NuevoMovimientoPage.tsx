import { ArrowLeft, FileText, PackageCheck, Plus, Save } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useCambiosPestana, useTituloPestana } from '@/app/pestanas'
import { Combobox } from '@/components/ui/Combobox'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { BotonEscanear, type ResultadoEscaneo } from '@/components/ui/Escaner'
import { FormField } from '@/components/ui/FormField'
import { LoadingBlock } from '@/components/ui/LoadingBlock'
import { SinPermiso } from '@/features/auth/ProtectedRoute'
import { usePermisos } from '@/features/auth/permisos'
import { ClienteFormModal } from '@/features/clientes/components/ClienteFormModal'
import { useClientes, type Cliente } from '@/features/clientes/api'
import { etiquetaDocumento } from '@/features/clientes/schema'
import { PLAZOS, metodosPago, type MetodoPago } from '@/features/cartera/api'
import { formatearOrden, useOrden } from '@/features/compras/api'
import { formatearCotizacion, useCotizacion } from '@/features/cotizaciones/api'
import { useProductos, type Producto } from '@/features/productos/api'
import { StockBadge } from '@/features/productos/components/badges'
import { ProveedorFormModal } from '@/features/proveedores/components/ProveedorFormModal'
import { useProveedores, type Proveedor } from '@/features/proveedores/api'
import { SelectorCaja } from '@/features/tesoreria/components/Comunes'
import { mensajeError } from '@/lib/errores'
import { fechaIso } from '@/lib/exportar'
import { formatearFecha, formatearPrecio } from '@/lib/format'
import { formatearFechaCorta } from '@/lib/garantia'
import {
  useBodegas,
  useEditarEntrada,
  useEntradaDescuentos,
  useMovimiento,
  useRegistrarEntrada,
  useRegistrarMovimiento,
  useCajasParaCobrar,
  useRegistrarVenta,
  useSalidasParaDevolucion,
  type MovimientoDetalle,
  type SalidaDevolucion,
} from './api'
import { LineaMovimiento } from './components/LineaMovimiento'
import { TipoMovimientoBadge } from './components/MovimientosTabla'
import {
  ahoraLocal,
  brutoLinea,
  construirItems,
  destinoPorMotivo,
  nuevaLinea,
  subtotalLinea,
  unidadesLinea,
  validarLineas,
  type Linea,
} from './lineas'
import {
  esAjuste,
  esTipoMovimiento,
  formatearNumero,
  motivosAjuste,
  motivosPara,
  tiposMovimiento,
  type MotivoAjuste,
  type TipoMovimiento,
} from './tipos'
import { InputNumero } from '@/components/ui/InputNumero'

export function NuevoMovimientoPage() {
  const { tipo } = useParams()
  const { esAdmin } = usePermisos()
  if (!esTipoMovimiento(tipo)) return <Navigate to="/movimientos" replace />
  // Entradas y salidas las protege la ruta (admin y bodega); los ajustes son solo de admin
  if (esAjuste(tipo) && !esAdmin) return <SinPermiso />
  // key: al cambiar de tipo el formulario empieza de cero
  return <NuevoMovimientoForm key={tipo} tipo={tipo} />
}

/** Editar una entrada sobre la misma entrada (conserva su número): el formulario de entrada con todo precargado */
export function EditarEntradaPage() {
  const { id = '' } = useParams()
  const { data: movimiento, isLoading, error } = useMovimiento(id)
  const descuentos = useEntradaDescuentos(id, Boolean(movimiento))

  if (isLoading) return <LoadingBlock />
  if (error || !movimiento) {
    return (
      <p className="p-10 text-center text-slate-400">
        {error ? `Error al cargar la entrada: ${mensajeError(error)}` : 'La entrada no existe.'}
      </p>
    )
  }
  if (movimiento.tipo !== 'entrada' || movimiento.anulado_at) return <Navigate to={`/movimientos/${id}`} replace />
  if (descuentos.isPending) return <LoadingBlock />
  return <NuevoMovimientoForm tipo="entrada" edicion={{ movimiento, detalle: descuentos.data ?? null }} />
}

interface Edicion {
  movimiento: MovimientoDetalle
  /** Costo de factura y descuento de cada producto, y el global (null si no tuvo descuentos) */
  detalle: { global: number; productos: Record<string, { costo_unitario: number; descuento: number }> } | null
}

/** Fecha guardada (ISO) en el formato de <input type="datetime-local"> */
function fechaLocal(iso: string): string {
  const d = new Date(iso)
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

/** Las líneas de una entrada registrada, una por producto (los seriales juntos) */
function lineasDeEntrada({ movimiento, detalle }: Edicion, productos: Producto[], verCostos: boolean): Linea[] {
  const porProducto = new Map<string, Linea>()
  for (const i of movimiento.items) {
    const p = productos.find((x) => x.id === i.producto.id)
    if (!p) continue
    let l = porProducto.get(p.id)
    if (!l) {
      const digitado = detalle?.productos[p.id]
      l = {
        ...nuevaLinea(p, 'entrada', verCostos),
        cantidad: 0,
        valorUnitario: digitado?.costo_unitario ?? i.costo_unitario ?? Number.NaN,
        descuento: digitado?.descuento || Number.NaN,
      }
      porProducto.set(p.id, l)
    }
    if (i.unidad) l.series.push({ numero_serie: i.unidad.numero_serie, mac: i.unidad.mac ?? '' })
    else l.cantidad += i.cantidad
  }
  return [...porProducto.values()]
}

type QuienCobraFlete = 'proveedor' | 'transportadora' | 'pagado'
/** Quién cobra el flete de una compra (pagarlo en el momento solo lo registra quien lleva la contabilidad) */
const QUIEN_COBRA_FLETE: { valor: QuienCobraFlete; label: string }[] = [
  { valor: 'proveedor', label: 'En la factura del proveedor' },
  { valor: 'transportadora', label: 'Una transportadora' },
  { valor: 'pagado', label: 'Ya lo pagué' },
]

const buscarProducto = (p: Producto, t: string) =>
  [p.sku, p.nombre, p.marca, p.modelo, p.codigo_barras].some((v) => v?.toLowerCase().includes(t))
const productoExacto = (items: Producto[], texto: string) =>
  items.find((p) => p.codigo_barras === texto || p.sku.toLowerCase() === texto.toLowerCase())
const buscarCliente = (c: Cliente, t: string) =>
  [c.nombre, c.documento, c.telefono].some((v) => v?.toLowerCase().includes(t))
const buscarProveedor = (p: Proveedor, t: string) =>
  [p.nombre, p.nit, p.contacto].some((v) => v?.toLowerCase().includes(t))
const buscarSalida = (s: SalidaDevolucion, t: string) =>
  [formatearNumero(s), s.cliente_nombre, s.referencia].some((v) => v?.toLowerCase().includes(t))

function NuevoMovimientoForm({ tipo, edicion }: { tipo: TipoMovimiento; edicion?: Edicion }) {
  const info = tiposMovimiento[tipo]
  const navigate = useNavigate()
  const [params] = useSearchParams()

  const { data: productos = [] } = useProductos()
  const { data: clientes = [] } = useClientes()
  const { data: proveedores = [] } = useProveedores()
  const { data: bodegas = [] } = useBodegas()
  const registrarMovimiento = useRegistrarMovimiento()
  const registrarEntrada = useRegistrarEntrada()
  const editarEntrada = useEditarEntrada()
  const editando = edicion?.movimiento
  const { esAdmin, verCostos, llevaContabilidad } = usePermisos()

  // Recepción de una orden de compra (?orden=): proveedor fijo y solo los productos pendientes de la orden
  const ordenId = editando ? editando.orden_compra_id : tipo === 'entrada' ? params.get('orden') : null
  const { data: orden } = useOrden(ordenId ?? '')
  // Al editar, lo que recibió esta misma entrada vuelve a estar disponible
  const recibidoAqui = new Map<string, number>()
  for (const i of editando?.items ?? []) recibidoAqui.set(i.producto.id, (recibidoAqui.get(i.producto.id) ?? 0) + i.cantidad)
  const pendientesOrden = new Map(
    (ordenId ? (orden?.items ?? []) : [])
      .map((i) => ({ ...i, pendiente: i.cantidad - i.recibido + (recibidoAqui.get(i.producto_id) ?? 0) }))
      .filter((i) => i.pendiente > 0)
      .map((i) => [i.producto_id, { pendiente: i.pendiente, costo: i.costo_unitario }]),
  )
  const registrarVenta = useRegistrarVenta()
  const registrar = editando
    ? editarEntrada
    : tipo === 'entrada'
      ? registrarEntrada
      : tipo === 'salida'
        ? registrarVenta
        : registrarMovimiento

  // Venta desde una cotización (?cotizacion=): se precargan el cliente, los productos y los precios cotizados
  const cotizacionId = tipo === 'salida' ? params.get('cotizacion') : null
  const { data: cotizacion } = useCotizacion(cotizacionId ?? '')

  const [fecha, setFecha] = useState(() => (editando ? fechaLocal(editando.fecha) : ahoraLocal()))
  // Salidas: forma de pago. A crédito, la fecha límite es la de la venta más el plazo
  const [credito, setCredito] = useState(false)
  const [plazo, setPlazo] = useState(30)
  // Contado: la caja o el banco donde entró el dinero (por defecto, la primera: la caja general)
  const cajas = useCajasParaCobrar(tipo === 'salida').data ?? []
  const [cajaCobro, setCajaCobro] = useState('')
  const cajaVenta = cajaCobro || cajas[0]?.id || ''
  const [bodegaId, setBodegaId] = useState(editando?.bodega_id ?? '')
  const [clienteId, setClienteId] = useState(params.get('cliente') ?? '')
  const [proveedorId, setProveedorId] = useState(editando ? (editando.proveedor_id ?? '') : (params.get('proveedor') ?? ''))
  const [referencia, setReferencia] = useState(editando?.referencia ?? '')
  /** Salidas: la referencia solo se usa para el número de la factura electrónica, si la hay */
  const [conFactura, setConFactura] = useState(false)
  const [notas, setNotas] = useState(editando?.notas ?? '')
  // Entradas: descuento que hizo el proveedor en la factura y, opcionalmente, el pago en el mismo paso
  const [descuento, setDescuento] = useState(edicion?.detalle?.global || Number.NaN)
  // Flete de la compra: sube el costo de los productos. Lo cobra el proveedor, una transportadora o ya se pagó
  const [flete, setFlete] = useState(editando?.flete || Number.NaN)
  const [fleteQuien, setFleteQuien] = useState<QuienCobraFlete>(
    editando?.flete_proveedor_id ? 'transportadora' : editando?.flete_cuenta_tesoreria_id ? 'pagado' : 'proveedor',
  )
  const [transportadoraId, setTransportadoraId] = useState(editando?.flete_proveedor_id ?? '')
  const [cajaFlete, setCajaFlete] = useState(editando?.flete_cuenta_tesoreria_id ?? '')
  const [modalTransportadora, setModalTransportadora] = useState(false)
  const [pagarAhora, setPagarAhora] = useState(false)
  const [cajaPago, setCajaPago] = useState('')
  const [metodoPago, setMetodoPago] = useState<MetodoPago>('transferencia')
  const [referenciaPago, setReferenciaPago] = useState('')
  // Ajustes: motivo de la lista y, en una devolución, la venta de origen (se pueden precargar con ?motivo=&origen=)
  const [motivo, setMotivo] = useState<MotivoAjuste | ''>(() => {
    const m = params.get('motivo')
    return motivosPara(tipo).find((x) => x === m) ?? ''
  })
  const [origenId, setOrigenId] = useState(params.get('origen') ?? '')
  const [lineas, setLineas] = useState<Linea[]>([])

  const esDevolucion = tipo === 'ajuste_entrada' && motivo === 'devolucion_cliente'
  const salidas = useSalidasParaDevolucion(esDevolucion)
  const { data: venta } = useMovimiento(origenId, esDevolucion)
  const ventaOrigen = esDevolucion && origenId ? venta : null
  const productosVenta = new Set(ventaOrigen?.items.map((i) => i.producto.id))
  const unidadesVenta = new Set(ventaOrigen?.items.flatMap((i) => (i.unidad ? [i.unidad.id] : [])))

  const [intentoGuardar, setIntentoGuardar] = useState(false)
  const [fechaFutura, setFechaFutura] = useState(false)
  const [confirmando, setConfirmando] = useState(false)
  const [modalTercero, setModalTercero] = useState(false)

  // Orden de compra: se precargan el proveedor y lo pendiente, al costo pactado (una sola vez)
  const [ordenPrecargada, setOrdenPrecargada] = useState(Boolean(editando))
  if (ordenId && orden && productos.length > 0 && !ordenPrecargada) {
    setOrdenPrecargada(true)
    setProveedorId(orden.proveedor_id)
    setLineas(
      productos
        .filter((p) => p.activo && pendientesOrden.has(p.id))
        .map((p) => {
          const { pendiente, costo } = pendientesOrden.get(p.id)!
          return { ...nuevaLinea(p, tipo, verCostos), cantidad: pendiente, valorUnitario: costo }
        }),
    )
  }

  // Edición: las líneas de la entrada tal como se registraron (una sola vez)
  const [edicionPrecargada, setEdicionPrecargada] = useState(false)
  if (edicion && productos.length > 0 && !edicionPrecargada) {
    setEdicionPrecargada(true)
    setLineas(lineasDeEntrada(edicion, productos, verCostos))
  }

  const [cotizacionPrecargada, setCotizacionPrecargada] = useState(false)
  if (cotizacionId && cotizacion && productos.length > 0 && !cotizacionPrecargada) {
    setCotizacionPrecargada(true)
    if (cotizacion.cliente_id) setClienteId(cotizacion.cliente_id)
    const cotizados = new Map(cotizacion.items.map((i) => [i.producto_id, i]))
    setLineas(
      productos
        .filter((p) => p.activo && cotizados.has(p.id))
        .map((p) => {
          const i = cotizados.get(p.id)!
          return { ...nuevaLinea(p, tipo, verCostos), cantidad: i.cantidad, valorUnitario: i.precio_unitario }
        }),
    )
  }
  const cotizadoDe = new Map(cotizacion?.items.map((i) => [i.producto_id, i.cantidad]))

  // Producto precargado desde ?producto= (p. ej. desde el detalle de un producto)
  const [productoInicial, setProductoInicial] = useState(params.get('producto'))
  if (productoInicial && productos.length > 0) {
    const p = productos.find((x) => x.id === productoInicial && x.activo)
    setProductoInicial(null)
    if (p) setLineas([nuevaLinea(p, tipo, verCostos)])
  }

  // ---- Cambios sin guardar. Ir a otra página no los pierde (queda en su pestaña): se avisa al cerrar la
  // pestaña, al cancelar y al cerrar o recargar el navegador
  const hayCambios = lineas.length > 0
  const [cancelando, setCancelando] = useState(false)
  const salir = () => navigate(editando ? `/movimientos/${editando.id}` : '/movimientos', { replace: true })
  useCambiosPestana(hayCambios)
  useTituloPestana(editando ? `Editar ${formatearNumero(editando)}` : null)
  useEffect(() => {
    if (!hayCambios) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hayCambios])

  // ---- Líneas
  const idsEnUso = new Set(lineas.map((l) => l.producto.id))
  // En una devolución solo se pueden agregar productos de la venta de origen
  const productosSeleccionables = productos.filter(
    (p) =>
      p.activo &&
      !idsEnUso.has(p.id) &&
      (!esDevolucion || productosVenta.has(p.id)) &&
      (!ordenId || pendientesOrden.has(p.id)),
  )

  function agregarProducto(p: Producto | null) {
    if (!p) return
    const linea = nuevaLinea(p, tipo, verCostos)
    if (tipo === 'ajuste_salida') linea.estadoDestino = destinoPorMotivo(motivo)
    setLineas((ls) => [...ls, linea])
  }
  function cambiarMotivo(nuevo: MotivoAjuste | '') {
    // Entrar o salir de "devolución" cambia qué productos se pueden agregar: la lista empieza de cero
    if ((nuevo === 'devolucion_cliente') !== (motivo === 'devolucion_cliente')) {
      setLineas([])
      setOrigenId('')
    }
    if (tipo === 'ajuste_salida') setLineas((ls) => ls.map((l) => ({ ...l, estadoDestino: destinoPorMotivo(nuevo) })))
    setMotivo(nuevo)
  }
  function cambiarOrigen(id: string) {
    setOrigenId(id)
    setLineas([])
  }
  /** Cámara: agrega el producto cuyo código de barras o SKU coincide exactamente */
  function onProductoEscaneado(codigo: string): ResultadoEscaneo {
    const p = productoExacto(productos, codigo)
    if (!p) return { ok: false, mensaje: 'Ningún producto tiene ese código de barras o SKU.' }
    if (!p.activo) return { ok: false, mensaje: `${p.nombre} está inactivo.` }
    if (idsEnUso.has(p.id)) return { ok: false, mensaje: `${p.nombre} ya está en la lista.` }
    if (esDevolucion && !productosVenta.has(p.id)) return { ok: false, mensaje: `${p.nombre} no salió en esa venta.` }
    if (ordenId && !pendientesOrden.has(p.id))
      return { ok: false, mensaje: `${p.nombre} no está pendiente en la orden.` }
    if (!info.esEntrada && p.stock <= 0) return { ok: false, mensaje: `${p.nombre} no tiene stock.` }
    agregarProducto(p)
    return { ok: true, mensaje: p.nombre }
  }
  function actualizarLinea(key: string, cambios: Partial<Linea>) {
    setLineas((ls) => ls.map((l) => (l.key === key ? { ...l, ...cambios } : l)))
  }
  function quitarLinea(key: string) {
    setLineas((ls) => ls.filter((l) => l.key !== key))
  }

  // ---- Validación (se muestra después del primer intento de guardar)
  const erroresLineas = validarLineas(tipo, lineas)
  // Una orden no se puede recibir por encima de lo pedido
  for (const l of lineas) {
    const pendiente = pendientesOrden.get(l.producto.id)?.pendiente
    if (pendiente !== undefined && !erroresLineas.has(l.key) && unidadesLinea(l) > pendiente) {
      erroresLineas.set(l.key, `De la orden faltan por recibir ${pendiente}: no se puede recibir más.`)
    }
  }
  const erroresCabecera: Record<string, string> = {}
  if (!fecha) erroresCabecera.fecha = 'La fecha es obligatoria.'
  else if (fechaFutura) erroresCabecera.fecha = 'La fecha no puede ser futura.'
  if (esAjuste(tipo) && !motivo) erroresCabecera.motivo = 'Elige el motivo del ajuste.'
  if (motivo === 'otro' && !notas.trim()) erroresCabecera.notas = 'Describe el motivo del ajuste.'
  if (esDevolucion && !origenId) erroresCabecera.origen = 'Elige la venta que el cliente devuelve.'
  // La entrada se contabiliza a nombre del proveedor (cuenta 2205)
  if (tipo === 'entrada' && !ordenId && !proveedorId) erroresCabecera.proveedor = 'Elige el proveedor de la mercancía.'
  if (tipo === 'salida' && conFactura && !referencia.trim()) {
    erroresCabecera.referencia = 'Escribe el número de la factura electrónica o desmarca la casilla.'
  }
  if (tipo === 'salida' && credito && !clienteId) {
    erroresCabecera.credito = 'Una venta a crédito requiere el cliente: elígelo arriba o paga de contado.'
  }
  if (lineas.length === 0) erroresCabecera.lineas = 'Agrega al menos un producto.'

  const totalUnidades = lineas.reduce((s, l) => s + unidadesLinea(l), 0)
  const totalValor = lineas.reduce((s, l) => s + subtotalLinea(l), 0)
  const valorDescuento = tipo === 'entrada' && Number.isFinite(descuento) ? descuento : 0
  const totalNeto = totalValor - valorDescuento
  // Descuentos por producto más el global, frente al valor de la factura sin descuentos
  const totalBruto = lineas.reduce((s, l) => s + brutoLinea(l), 0)
  const descuentoTotal = totalBruto - totalNeto
  const valorFlete = tipo === 'entrada' && Number.isFinite(flete) ? flete : 0
  // Lo que vale la entrada (costo del inventario) y lo que se le debe al proveedor de la mercancía
  const totalEntrada = totalNeto + valorFlete
  const fleteExterno = valorFlete > 0 && fleteQuien !== 'proveedor' ? valorFlete : 0
  const totalProveedor = totalEntrada - fleteExterno
  if (valorFlete < 0) erroresCabecera.flete = 'El flete no puede ser negativo.'
  else if (valorFlete > 0 && fleteQuien === 'transportadora' && !transportadoraId) {
    erroresCabecera.flete = 'Elige la transportadora que cobra el flete.'
  } else if (valorFlete > 0 && fleteQuien === 'pagado' && !cajaFlete) {
    erroresCabecera.flete = 'Elige de qué caja o banco se pagó el flete.'
  }
  if (valorDescuento < 0) erroresCabecera.descuento = 'El descuento no puede ser negativo.'
  else if (valorDescuento > 0 && valorDescuento >= totalValor) {
    erroresCabecera.descuento = 'El descuento debe ser menor que el valor de los productos (ya con sus descuentos).'
  }
  if (tipo === 'entrada' && pagarAhora && !cajaPago) erroresCabecera.pago = 'Elige de qué caja o banco sale el pago.'
  const esValido = erroresLineas.size === 0 && Object.keys(erroresCabecera).length === 0
  const mostrarErrores = intentoGuardar

  const vence = (() => {
    const d = fecha ? new Date(fecha) : new Date()
    d.setDate(d.getDate() + plazo)
    return fechaIso(d)
  })()

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setIntentoGuardar(true)
    const esFutura = new Date(fecha).getTime() > Date.now() + 5 * 60_000
    setFechaFutura(esFutura)
    if (esValido && !esFutura) setConfirmando(true)
  }

  function guardar() {
    const alGuardar = {
      onSuccess: (id: string) => {
        navigate(`/movimientos/${id}`, { replace: true, state: { creado: true } })
      },
    }
    if (editando) {
      editarEntrada.mutate(
        {
          p_movimiento_id: editando.id,
          p_items: construirItems(tipo, lineas),
          p_proveedor_id: ordenId ? null : proveedorId || null,
          p_bodega_id: bodegaId || null,
          p_referencia: referencia,
          p_notas: notas,
          p_fecha: new Date(fecha).toISOString(),
          p_descuento: valorDescuento,
          p_flete:
            valorFlete > 0
              ? {
                  valor: valorFlete,
                  ...(fleteQuien === 'transportadora' && { transportadora_id: transportadoraId }),
                  ...(fleteQuien === 'pagado' && { cuenta_tesoreria_id: cajaFlete }),
                }
              : null,
        },
        {
          onSuccess: () => {
            navigate(`/movimientos/${editando.id}`, { replace: true, state: { editado: true } })
          },
        },
      )
      return
    }
    if (tipo === 'entrada') {
      registrarEntrada.mutate(
        {
          p_items: construirItems(tipo, lineas),
          p_orden_id: ordenId,
          p_proveedor_id: ordenId ? null : proveedorId || null,
          p_bodega_id: bodegaId || null,
          p_referencia: referencia,
          p_notas: notas,
          p_fecha: new Date(fecha).toISOString(),
          p_descuento: valorDescuento,
          p_flete:
            valorFlete > 0
              ? {
                  valor: valorFlete,
                  ...(fleteQuien === 'transportadora' && { transportadora_id: transportadoraId }),
                  ...(fleteQuien === 'pagado' && { cuenta_tesoreria_id: cajaFlete }),
                }
              : null,
          p_pago: pagarAhora
            ? { cuenta_tesoreria_id: cajaPago, metodo: metodoPago, referencia: referenciaPago.trim() || null }
            : null,
        },
        alGuardar,
      )
      return
    }
    if (tipo === 'salida') {
      registrarVenta.mutate(
        {
          p_items: construirItems(tipo, lineas),
          p_bodega_id: bodegaId || null,
          p_cliente_id: clienteId || null,
          p_referencia: conFactura ? referencia : null,
          p_notas: notas,
          p_fecha: new Date(fecha).toISOString(),
          p_credito: credito,
          p_vence: credito ? vence : null,
          p_cuenta_tesoreria_id: credito ? null : cajaVenta || null,
          p_cotizacion_id: cotizacionId,
        },
        alGuardar,
      )
      return
    }
    registrarMovimiento.mutate(
      {
        p_tipo: tipo,
        p_items: construirItems(tipo, lineas),
        p_bodega_id: bodegaId || null,
        // Devolución: la base de datos toma la factura electrónica de la venta de origen
        p_referencia: esDevolucion ? null : referencia,
        p_notas: notas,
        // Solo se envían cuando aplican (undefined no viaja): entradas y salidas no dependen de la migración 0010
        p_motivo: esAjuste(tipo) ? motivo || null : undefined,
        p_movimiento_origen_id: esDevolucion ? origenId || null : undefined,
        p_fecha: new Date(fecha).toISOString(),
      },
      alGuardar,
    )
  }

  const clientesActivos = clientes.filter((c) => c.activo)
  const proveedoresActivos = proveedores.filter((p) => p.activo)

  return (
    <>
      <Link
        to={editando ? `/movimientos/${editando.id}` : '/movimientos'}
        className="mb-4 inline-flex items-center gap-1 text-sm text-slate-400 hover:text-slate-200"
      >
        <ArrowLeft className="size-4" />
        {editando ? `Entrada ${formatearNumero(editando)}` : 'Movimientos'}
      </Link>

      <div className="mb-6">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold">
            {editando ? (
              <>
                Editar entrada <span className="font-mono">{formatearNumero(editando)}</span>
              </>
            ) : (
              'Nuevo movimiento'
            )}
          </h1>
          <TipoMovimientoBadge tipo={tipo} />
        </div>
        <p className="mt-1 text-sm text-slate-400">
          {editando
            ? 'Cambia lo que necesites: la entrada conserva su número y su comprobante contable se recalcula.'
            : info.descripcion}
        </p>
      </div>

      {ordenId && (
        <div className="mb-6 flex items-center gap-2 rounded-lg bg-brand-accent/10 px-4 py-3 text-sm text-brand-cyan">
          <PackageCheck className="size-4 shrink-0" />
          {orden ? (
            <span>
              Recepción de la orden de compra{' '}
              <Link to={`/compras/${orden.id}`} className="font-mono font-medium underline-offset-2 hover:underline">
                {formatearOrden(orden)}
              </Link>
              {editando
                ? ': solo productos de la orden y sin pasar de lo pedido.'
                : ': se precargó lo que falta por recibir, al costo pactado. Ajusta las cantidades a lo que llegó.'}
            </span>
          ) : (
            'Cargando la orden de compra…'
          )}
        </div>
      )}

      {cotizacionId && (
        <div className="mb-6 flex items-start gap-2 rounded-lg bg-brand-accent/10 px-4 py-3 text-sm text-brand-cyan">
          <FileText className="mt-0.5 size-4 shrink-0" />
          {cotizacion ? (
            <div>
              <p>
                Venta de la cotización{' '}
                <Link
                  to={`/cotizaciones/${cotizacion.id}`}
                  className="font-mono font-medium underline-offset-2 hover:underline"
                >
                  {formatearCotizacion(cotizacion)}
                </Link>
                : se precargaron los productos y los precios cotizados. Al registrarla, la cotización queda aceptada.
              </p>
              {!cotizacion.cliente_id && (
                <p className="mt-1">
                  Es para <strong>{cotizacion.cliente_nombre}</strong>, que no está registrado: elige o crea el cliente
                  (o déjalo vacío si es consumidor final).
                </p>
              )}
              {lineas.some((l) => l.producto.es_serializado && unidadesLinea(l) !== cotizadoDe.get(l.producto.id)) && (
                <p className="mt-1">
                  En los productos con serial, selecciona las unidades que se entregan (se cotizaron{' '}
                  {lineas
                    .filter((l) => l.producto.es_serializado)
                    .map((l) => `${cotizadoDe.get(l.producto.id) ?? 0} de ${l.producto.nombre}`)
                    .join(', ')}
                  ).
                </p>
              )}
              {cotizacion.estado !== 'abierta' && (
                <p className="mt-1 text-amber-400">Esta cotización ya está cerrada: no se puede convertir en venta.</p>
              )}
            </div>
          ) : (
            'Cargando la cotización…'
          )}
        </div>
      )}

      <form onSubmit={onSubmit} noValidate className="space-y-6">
        {/* ---------- Datos generales ---------- */}
        <section className="rounded-2xl border border-brand-border bg-brand-card p-6">
          <h2 className="mb-4 font-semibold">Datos generales</h2>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <FormField label="Fecha y hora *" error={mostrarErrores ? erroresCabecera.fecha : undefined}>
              <input
                type="datetime-local"
                value={fecha}
                onChange={(e) => {
                  setFecha(e.target.value)
                  setFechaFutura(false)
                }}
                className="input"
              />
            </FormField>

            {esAjuste(tipo) && (
              <FormField label="Motivo *" error={mostrarErrores ? erroresCabecera.motivo : undefined}>
                <select
                  value={motivo}
                  onChange={(e) => cambiarMotivo(e.target.value as MotivoAjuste | '')}
                  className="input"
                >
                  <option value="">Elige el motivo…</option>
                  {motivosPara(tipo).map((m) => (
                    <option key={m} value={m}>
                      {motivosAjuste[m].label}
                    </option>
                  ))}
                </select>
              </FormField>
            )}

            {esDevolucion && (
              <FormField
                label="Venta que se devuelve *"
                error={mostrarErrores ? erroresCabecera.origen : undefined}
                hint={
                  ventaOrigen
                    ? ventaOrigen.referencia
                      ? `Factura electrónica ${ventaOrigen.referencia}: queda como referencia de la devolución`
                      : 'Esa venta no tiene factura electrónica'
                    : 'Solo se pueden devolver productos de esa venta'
                }
              >
                <Combobox
                  items={salidas.data ?? []}
                  getKey={(s) => s.id}
                  getLabel={(s) => `${formatearNumero(s)} · ${s.cliente_nombre ?? 'Consumidor final'}`}
                  matches={buscarSalida}
                  renderItem={(s) => (
                    <div className="min-w-0">
                      <div className="truncate">
                        <span className="font-mono">{formatearNumero(s)}</span> · {s.cliente_nombre ?? 'Consumidor final'}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatearFecha(s.fecha)} · {s.unidades} und.{s.referencia && ` · Factura ${s.referencia}`}
                      </div>
                    </div>
                  )}
                  value={(salidas.data ?? []).find((s) => s.id === origenId) ?? null}
                  onChange={(s) => cambiarOrigen(s?.id ?? '')}
                  placeholder="Buscar por número, cliente o factura…"
                  emptyText={salidas.isLoading ? 'Cargando ventas…' : 'Ninguna venta coincide'}
                />
              </FormField>
            )}

            {tipo === 'entrada' && ordenId && (
              <FormField label="Proveedor" hint="El de la orden de compra">
                <p className="input cursor-not-allowed opacity-80">{orden?.proveedor_nombre ?? '…'}</p>
              </FormField>
            )}
            {tipo === 'entrada' && !ordenId && (
              <FormField
                label="Proveedor *"
                error={mostrarErrores ? erroresCabecera.proveedor : undefined}
                hint="El costo de cada producto va con el IVA incluido"
              >
                <div className="flex gap-2">
                  <div className="flex-1">
                    <Combobox
                      items={proveedoresActivos}
                      getKey={(p) => p.id}
                      getLabel={(p) => p.nombre}
                      matches={buscarProveedor}
                      renderItem={(p) => (
                        <>
                          {p.nombre}
                          {p.nit && <span className="ml-2 text-xs text-slate-500">NIT {p.nit}</span>}
                        </>
                      )}
                      value={proveedoresActivos.find((p) => p.id === proveedorId) ?? null}
                      onChange={(p) => setProveedorId(p?.id ?? '')}
                      placeholder="Buscar proveedor…"
                      emptyText="No hay proveedores que coincidan"
                    />
                  </div>
                  {esAdmin && (
                    <button type="button" onClick={() => setModalTercero(true)} className="btn btn-secondary" title="Nuevo proveedor">
                      <Plus className="size-4" />
                    </button>
                  )}
                </div>
              </FormField>
            )}

            {tipo === 'salida' && (
              <FormField label="Cliente" hint="Déjalo vacío para una venta a consumidor final">
                <div className="flex gap-2">
                  <div className="flex-1">
                    <Combobox
                      items={clientesActivos}
                      getKey={(c) => c.id}
                      getLabel={(c) => `${c.nombre} (${etiquetaDocumento(c)})`}
                      matches={buscarCliente}
                      renderItem={(c) => (
                        <>
                          {c.nombre}
                          <span className="ml-2 text-xs text-slate-500">{etiquetaDocumento(c)}</span>
                        </>
                      )}
                      value={clientesActivos.find((c) => c.id === clienteId) ?? null}
                      onChange={(c) => {
                        setClienteId(c?.id ?? '')
                        // El plazo habitual del cliente se propone para la venta a crédito
                        if (c?.dias_credito) setPlazo(c.dias_credito)
                      }}
                      placeholder="Buscar por nombre o documento…"
                      emptyText="No hay clientes que coincidan"
                    />
                  </div>
                  {esAdmin && (
                    <button type="button" onClick={() => setModalTercero(true)} className="btn btn-secondary" title="Nuevo cliente">
                      <Plus className="size-4" />
                    </button>
                  )}
                </div>
              </FormField>
            )}

            {tipo === 'salida' ? (
              <FormField
                label="Factura electrónica"
                error={mostrarErrores ? erroresCabecera.referencia : undefined}
                hint="El número de la salida (NetS-…) lo pone la app"
              >
                <label className="flex items-center gap-2 py-2 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={conFactura}
                    onChange={(e) => setConFactura(e.target.checked)}
                    className="size-4 accent-brand-accent"
                  />
                  Esta venta tiene factura electrónica
                </label>
                {conFactura && (
                  <input
                    value={referencia}
                    onChange={(e) => setReferencia(e.target.value)}
                    maxLength={100}
                    placeholder="N.º de factura, p. ej. FE-1024"
                    className="input"
                    autoFocus
                  />
                )}
              </FormField>
            ) : (
              !esDevolucion && (
                <FormField
                  label="Referencia"
                  hint={tipo === 'entrada' ? 'Nº de factura o remisión del proveedor' : 'Nº de documento de soporte, si lo hay'}
                >
                  <input value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={100} className="input" />
                </FormField>
              )
            )}

            {tipo === 'entrada' && (
              <FormField
                label="Descuento del proveedor"
                error={mostrarErrores ? erroresCabecera.descuento : undefined}
                hint="Sobre el total de la factura: se reparte entre los productos. El de un solo producto va en su línea"
              >
                <InputNumero
                  value={descuento}
                  onChange={(v) => setDescuento(v)}
                  placeholder="0"
                  className="input"
                />
              </FormField>
            )}

            {tipo === 'entrada' && (
              // No es un FormField (<label>): tiene varios controles
              <div className="md:col-span-2">
                <span className="mb-1 block text-sm text-slate-300">Flete de la compra</span>
                <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                  <InputNumero
                    value={flete}
                    onChange={(v) => setFlete(v)}
                    placeholder="0"
                    className="input"
                    aria-label="Valor del flete"
                  />
                  {valorFlete > 0 && (
                    <div className="flex flex-wrap rounded-lg border border-brand-border p-0.5" role="radiogroup" aria-label="Quién cobra el flete">
                      {QUIEN_COBRA_FLETE.filter((o) => o.valor !== 'pagado' || llevaContabilidad).map((o) => (
                        <button
                          key={o.valor}
                          type="button"
                          role="radio"
                          aria-checked={fleteQuien === o.valor}
                          onClick={() => setFleteQuien(o.valor)}
                          className={`flex-1 rounded-md px-3 py-1.5 text-sm whitespace-nowrap transition ${
                            fleteQuien === o.valor ? 'bg-brand-accent text-white' : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {valorFlete > 0 && fleteQuien === 'transportadora' && (
                  <div className="mt-2 flex gap-2">
                    <div className="flex-1">
                      <Combobox
                        items={proveedoresActivos}
                        getKey={(p) => p.id}
                        getLabel={(p) => p.nombre}
                        matches={buscarProveedor}
                        value={proveedoresActivos.find((p) => p.id === transportadoraId) ?? null}
                        onChange={(p) => setTransportadoraId(p?.id ?? '')}
                        placeholder="Transportadora (Servientrega, Coordinadora…)"
                        emptyText="No hay proveedores que coincidan"
                      />
                    </div>
                    {esAdmin && (
                      <button
                        type="button"
                        onClick={() => setModalTransportadora(true)}
                        className="btn btn-secondary"
                        title="Nueva transportadora"
                      >
                        <Plus className="size-4" />
                      </button>
                    )}
                  </div>
                )}
                {valorFlete > 0 && fleteQuien === 'pagado' && (
                  <div className="mt-2">
                    <SelectorCaja value={cajaFlete} onChange={setCajaFlete} vacio="¿De qué caja o banco se pagó?" />
                  </div>
                )}
                {mostrarErrores && erroresCabecera.flete ? (
                  <span className="mt-1 block text-xs text-red-400">{erroresCabecera.flete}</span>
                ) : (
                  <span className="mt-1 block text-xs text-slate-500">
                    {valorFlete <= 0
                      ? 'Lo que costó traer la mercancía: se suma al costo de los productos, repartido según su valor.'
                      : fleteQuien === 'proveedor'
                        ? 'Viene en la factura del proveedor: se le debe la mercancía más el flete.'
                        : fleteQuien === 'transportadora'
                          ? 'Queda por pagar a la transportadora (cuenta 2335); al proveedor solo se le debe la mercancía.'
                          : 'Sale de esa caja o banco con la fecha de la entrada; al proveedor solo se le debe la mercancía.'}
                  </span>
                )}
              </div>
            )}

            {tipo === 'entrada' && llevaContabilidad && !editando && (
              // No es un FormField (<label>): tiene varios controles
              <div className="md:col-span-2">
                <label className="flex items-center gap-2 py-1 text-sm text-slate-300">
                  <input
                    type="checkbox"
                    checked={pagarAhora}
                    onChange={(e) => setPagarAhora(e.target.checked)}
                    className="size-4 accent-brand-accent"
                  />
                  Registrar también el pago al proveedor
                </label>
                {pagarAhora && (
                  <div className="mt-1 grid gap-2 sm:grid-cols-3">
                    <SelectorCaja value={cajaPago} onChange={setCajaPago} vacio="¿De qué caja o banco sale?" />
                    <select
                      value={metodoPago}
                      onChange={(e) => setMetodoPago(e.target.value as MetodoPago)}
                      className="input"
                      aria-label="Método de pago"
                    >
                      {Object.entries(metodosPago).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <input
                      value={referenciaPago}
                      onChange={(e) => setReferenciaPago(e.target.value)}
                      maxLength={100}
                      placeholder="Nº de transferencia (opcional)"
                      className="input"
                      aria-label="Referencia del pago"
                    />
                  </div>
                )}
                {mostrarErrores && erroresCabecera.pago ? (
                  <span className="mt-1 block text-xs text-red-400">{erroresCabecera.pago}</span>
                ) : (
                  <span className="mt-1 block text-xs text-slate-500">
                    {pagarAhora
                      ? `Se paga todo lo del proveedor (${formatearPrecio(totalProveedor)}) con la fecha de la entrada: la deuda con él queda en cero.`
                      : 'Si no, queda por pagar al proveedor y lo pagas después desde la entrada.'}
                  </span>
                )}
              </div>
            )}

            {tipo === 'salida' && (
              // No es un FormField (<label>): tiene botones y un clic en el título los activaría
              <div>
                <span className="mb-1 block text-sm text-slate-300">Forma de pago</span>
                <div className="flex gap-2">
                  <div className="flex rounded-lg border border-brand-border p-0.5" role="radiogroup">
                    {[
                      { valor: false, label: 'Contado' },
                      { valor: true, label: 'Crédito' },
                    ].map((o) => (
                      <button
                        key={o.label}
                        type="button"
                        role="radio"
                        aria-checked={credito === o.valor}
                        onClick={() => setCredito(o.valor)}
                        className={`rounded-md px-3 py-1.5 text-sm transition ${
                          credito === o.valor ? 'bg-brand-accent text-white' : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  {!credito && cajas.length > 0 && (
                    <select
                      value={cajaVenta}
                      onChange={(e) => setCajaCobro(e.target.value)}
                      className="input flex-1"
                      aria-label="Dónde entró el dinero"
                    >
                      {cajas.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.tipo === 'caja' ? 'Efectivo · ' : ''}
                          {c.nombre}
                        </option>
                      ))}
                    </select>
                  )}
                  {credito && (
                    <select
                      value={plazo}
                      onChange={(e) => setPlazo(Number(e.target.value))}
                      className="input flex-1"
                      aria-label="Plazo de pago"
                    >
                      {[...new Set([...PLAZOS, plazo])].sort((x, y) => x - y).map((d) => (
                        <option key={d} value={d}>
                          {d} días
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {mostrarErrores && erroresCabecera.credito ? (
                  <span className="mt-1 block text-xs text-red-400">{erroresCabecera.credito}</span>
                ) : (
                  <span className="mt-1 block text-xs text-slate-500">
                    {credito
                      ? `Fecha límite de pago: ${formatearFechaCorta(`${vence}T12:00:00`)}. La venta queda en la cartera hasta que se pague.`
                      : 'El cliente paga al recibir la mercancía: elige si fue en efectivo o a qué cuenta entró'}
                  </span>
                )}
              </div>
            )}

            {bodegas.length > 1 && (
              <FormField label="Bodega">
                <select
                  value={bodegaId || bodegas[0]?.id}
                  onChange={(e) => setBodegaId(e.target.value)}
                  className="input"
                >
                  {bodegas.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.nombre}
                    </option>
                  ))}
                </select>
              </FormField>
            )}

            <FormField
              label={motivo === 'otro' ? 'Describe el motivo *' : esAjuste(tipo) ? 'Notas (opcional)' : 'Notas'}
              error={mostrarErrores ? erroresCabecera.notas : undefined}
              className="md:col-span-2 lg:col-span-3"
            >
              <textarea
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
                rows={2}
                maxLength={1000}
                className="input"
              />
            </FormField>
          </div>
        </section>

        {/* ---------- Productos ---------- */}
        <section className="rounded-2xl border border-brand-border bg-brand-card p-6">
          <h2 className="mb-4 font-semibold">Productos</h2>

          <div className="flex gap-2">
            <div className="min-w-0 flex-1">
              <Combobox
                items={productosSeleccionables}
                getKey={(p) => p.id}
                getLabel={(p) => p.nombre}
                matches={buscarProducto}
                exactMatch={productoExacto}
                isDisabled={(p) => !info.esEntrada && p.stock <= 0}
                renderItem={(p) => (
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate">{p.nombre}</div>
                      <div className="text-xs text-slate-500">
                        <span className="font-mono">{p.sku}</span>
                        {p.es_serializado && ' · con serial'}
                      </div>
                    </div>
                    <StockBadge stock={p.stock} minimo={p.stock_minimo} />
                  </div>
                )}
                onChange={agregarProducto}
                clearOnSelect
                autoFocus={!params.get('producto')}
                placeholder="Agregar producto: busca por nombre, SKU o escanea el código de barras…"
                emptyText={
                  esDevolucion && !origenId
                    ? 'Primero elige la venta que se devuelve'
                    : productos.length === 0
                      ? 'No hay productos creados'
                      : 'Ningún producto coincide'
                }
              />
            </div>
            <BotonEscanear titulo="Escanear productos" continuo onDetectado={onProductoEscaneado} />
          </div>

          {lineas.length === 0 ? (
            <p
              className={`mt-4 rounded-xl border border-dashed p-8 text-center text-sm ${
                mostrarErrores && erroresCabecera.lineas
                  ? 'border-red-500/60 text-red-400'
                  : 'border-brand-border text-slate-500'
              }`}
            >
              Aún no has agregado productos.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {lineas.map((l) => (
                <LineaMovimiento
                  key={l.key}
                  tipo={tipo}
                  linea={l}
                  error={mostrarErrores ? erroresLineas.get(l.key) : undefined}
                  onChange={(cambios) => actualizarLinea(l.key, cambios)}
                  onRemove={() => quitarLinea(l.key)}
                  devolucion={esDevolucion ? { unidadIds: unidadesVenta } : undefined}
                />
              ))}
            </ul>
          )}
        </section>

        {/* ---------- Totales y guardar ---------- */}
        <div className="sticky bottom-0 z-20 -mx-4 flex flex-wrap items-center justify-between gap-4 border-t border-brand-border bg-brand-bg/95 px-4 py-4 backdrop-blur lg:-mx-8 lg:px-8">
          <div className="flex gap-8 text-sm">
            <div>
              <span className="block text-xs text-slate-400">Unidades</span>
              <span className="text-lg font-semibold">{totalUnidades}</span>
            </div>
            {descuentoTotal > 0 && (
              <>
                <div>
                  <span className="block text-xs text-slate-400">Subtotal</span>
                  <span className="text-lg font-semibold">{formatearPrecio(totalBruto)}</span>
                </div>
                <div>
                  <span className="block text-xs text-slate-400">Descuentos</span>
                  <span className="text-lg font-semibold text-emerald-400">−{formatearPrecio(descuentoTotal)}</span>
                </div>
              </>
            )}
            {valorFlete > 0 && (
              <div>
                <span className="block text-xs text-slate-400">Flete</span>
                <span className="text-lg font-semibold">+{formatearPrecio(valorFlete)}</span>
              </div>
            )}
            <div>
              <span className="block text-xs text-slate-400">
                {tipo === 'salida' ? 'Total venta' : tipo === 'entrada' && fleteExterno === 0 ? 'Total a pagar' : 'Total costo'}
              </span>
              <span className="text-lg font-semibold">{formatearPrecio(totalEntrada)}</span>
            </div>
            {fleteExterno > 0 && (
              <div>
                <span className="block text-xs text-slate-400">Al proveedor</span>
                <span className="text-lg font-semibold">{formatearPrecio(totalProveedor)}</span>
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            {mostrarErrores && !esValido && (
              <span className="text-sm text-red-400">Revisa los campos marcados.</span>
            )}
            {/* Reemplaza la dirección: la pestaña del formulario se cierra */}
            <button type="button" onClick={() => (hayCambios ? setCancelando(true) : salir())} className="btn btn-secondary">
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary">
              <Save className="size-4" />
              {editando ? 'Guardar cambios' : `Registrar ${info.label.toLowerCase()}`}
            </button>
          </div>
        </div>
      </form>

      {/* Confirmación: los movimientos no se pueden editar ni borrar */}
      <ConfirmDialog
        open={confirmando}
        title={editando ? `Guardar cambios de ${formatearNumero(editando)}` : `Registrar ${info.label.toLowerCase()}`}
        confirmLabel={editando ? 'Guardar cambios' : 'Confirmar y registrar'}
        pending={registrar.isPending}
        error={registrar.error && mensajeError(registrar.error)}
        onConfirm={guardar}
        onClose={() => {
          registrar.reset()
          setConfirmando(false)
        }}
      >
        <p>
          {editando ? 'La entrada quedará con' : 'Se registrarán'} <strong>{totalUnidades}</strong> unidad(es) de <strong>{lineas.length}</strong> producto(s) por{' '}
          <strong>{formatearPrecio(totalEntrada)}</strong>
          {descuentoTotal > 0 && <> (con {formatearPrecio(descuentoTotal)} de descuentos ya aplicados a los costos)</>}
          {valorFlete > 0 && <>, incluido un flete de {formatearPrecio(valorFlete)} repartido en los costos</>}.
        </p>
        {tipo === 'entrada' && !editando && (
          <p className="mt-3">
            {pagarAhora
              ? 'Queda pagada: se registra el comprobante de egreso y la deuda con el proveedor queda en cero.'
              : 'Queda por pagar al proveedor (cuenta por pagar).'}
          </p>
        )}
        {tipo === 'salida' && (
          <p className="mt-3">
            Forma de pago:{' '}
            <strong>
              {credito ? `crédito a ${plazo} días (hasta el ${formatearFechaCorta(`${vence}T12:00:00`)})` : 'contado'}
            </strong>
            .
          </p>
        )}
        <p className="mt-3 text-slate-400">
          {editando
            ? 'Se reemplazan sus productos, seriales y costos, y se recalcula su comprobante contable conservando el número.'
            : tipo === 'entrada'
              ? 'Mientras no salga mercancía de ella, un administrador puede editarla después.'
              : 'Los movimientos no se pueden editar ni eliminar. Si te equivocas, deberás corregirlo con un ajuste.'}
        </p>
      </ConfirmDialog>

      {/* Cancelar con cambios sin guardar */}
      <ConfirmDialog
        open={cancelando}
        title="¿Descartar el movimiento?"
        confirmLabel="Descartar"
        danger
        onConfirm={salir}
        onClose={() => setCancelando(false)}
      >
        Tienes productos agregados que no se han registrado. Si sales, se perderán.
      </ConfirmDialog>

      {tipo === 'salida' && (
        <ClienteFormModal open={modalTercero} onClose={() => setModalTercero(false)} onSaved={setClienteId} />
      )}
      {tipo === 'entrada' && (
        <>
          <ProveedorFormModal open={modalTercero} onClose={() => setModalTercero(false)} onSaved={setProveedorId} />
          <ProveedorFormModal
            open={modalTransportadora}
            onClose={() => setModalTransportadora(false)}
            onSaved={setTransportadoraId}
          />
        </>
      )}
    </>
  )
}
