import { ArrowRight, CheckCircle2, Info, Loader2, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { FormField } from '@/components/ui/FormField'
import { LoadingBlock } from '@/components/ui/LoadingBlock'
import { PageHeader } from '@/components/ui/PageHeader'
import { mensajeError } from '@/lib/errores'
import { fechaIso } from '@/lib/exportar'
import {
  ORIGEN_TIPOS,
  TIPOS_COMPROBANTE,
  TIPOS_MANUALES,
  formatearDia,
  etiquetaComprobante,
  formatearValor,
  useComprobante,
  useConfiguracionContable,
  useCuentas,
  useEditarComprobante,
  useOpcionesTercero,
  useRegistrarComprobante,
  useTiposComprobante,
  type Cuenta,
  type LineaComprobante,
  type OpcionTercero,
  type TipoManual,
} from './api'
import { useCambiosPestana, useTituloPestana } from '@/app/pestanas'
import { TerceroFormModal } from '@/features/terceros/components/TerceroFormModal'
import { InputNumero } from '@/components/ui/InputNumero'
import { CruceFacturas, type Aplicacion } from './components/CruceFacturas'
import { SelectorCuenta, SelectorTercero } from './components/Selectores'

interface Linea {
  clave: number
  cuenta: string
  tercero: Pick<OpcionTercero, 'clase' | 'id'> | null
  descripcion: string
  debito: number
  credito: number
  /** Facturas con las que se cruza (líneas crédito a la 1305 o débito a la 2205) */
  aplicaciones: Aplicacion[]
}

let siguienteClave = 0
const lineaVacia = (): Linea => ({
  clave: siguienteClave++,
  cuenta: '',
  tercero: null,
  descripcion: '',
  debito: Number.NaN,
  credito: Number.NaN,
  aplicaciones: [],
})

const valor = (n: number) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : 0)

/** ¿La línea se puede cruzar con facturas? Crédito a clientes (1305) con un cliente, o débito a proveedores (2205) con un proveedor */
function cruceDe(l: Linea): 'cliente' | 'proveedor' | null {
  if (l.cuenta.startsWith('1305') && valor(l.credito) > 0 && l.tercero?.clase === 'cliente') return 'cliente'
  if (l.cuenta.startsWith('2205') && valor(l.debito) > 0 && l.tercero?.clase === 'proveedor') return 'proveedor'
  return null
}

function errorLinea(l: Linea, cuentas: Map<string, Cuenta>): string | undefined {
  if (!l.cuenta) return 'Elige la cuenta.'
  const d = valor(l.debito)
  const c = valor(l.credito)
  if (d < 0 || c < 0) return 'Los valores no pueden ser negativos.'
  if ((d > 0) === (c > 0)) return 'Escribe el valor en débito o en crédito (uno solo).'
  if (cuentas.get(l.cuenta)?.exige_tercero && !l.tercero) return 'Esta cuenta exige indicar el tercero.'
  if (cruceDe(l)) {
    const cruzado = l.aplicaciones.reduce((s, a) => s + valor(a.valor), 0)
    if (l.aplicaciones.some((a) => valor(a.valor) <= 0)) return 'Escribe el valor que se cruza con cada factura marcada.'
    if (Math.round((cruzado - d - c) * 100) > 0) return 'Lo cruzado con facturas supera el valor de la línea.'
  }
  return undefined
}

interface Edicion {
  id: string
  etiqueta: string
  tipo: TipoManual
  fecha: string
  descripcion: string
  lineas: Linea[]
}

/** Un comprobante como punto de partida de otro nuevo (Copiar): sus líneas, sin número ni cruces */
interface Copia {
  etiqueta: string
  tipo: TipoManual
  descripcion: string
  lineas: Linea[]
}

type AsientoComprobante = NonNullable<ReturnType<typeof useComprobante>['data']>['asientos'][number]

/** Las líneas del formulario a partir de las de un comprobante guardado */
function lineasDeAsientos(asientos: AsientoComprobante[], conCruces: boolean): Linea[] {
  return asientos.map((a) => ({
    clave: siguienteClave++,
    cuenta: a.cuenta,
    tercero: a.cliente_id
      ? { clase: 'cliente', id: a.cliente_id }
      : a.proveedor_id
        ? { clase: 'proveedor', id: a.proveedor_id }
        : a.tercero_id
          ? { clase: 'tercero', id: a.tercero_id }
          : null,
    descripcion: a.descripcion ?? '',
    debito: a.debito > 0 ? Number(a.debito) : Number.NaN,
    credito: a.credito > 0 ? Number(a.credito) : Number.NaN,
    aplicaciones: conCruces ? a.cruces.map((c) => ({ movimientoId: c.movimiento?.id ?? '', valor: Number(c.valor) })) : [],
  }))
}

/**
 * Comprobante contable manual o de saldos iniciales: líneas libres que deben cuadrar. Con ?copiar=<id> empieza como
 * copia de otro comprobante (como en Siigo): mismas líneas, fecha de hoy y el siguiente número al guardar.
 */
export function ComprobanteFormPage() {
  const [params] = useSearchParams()
  const copiarId = params.get('copiar') ?? ''
  const { data: original, isLoading, error } = useComprobante(copiarId)

  if (!copiarId) return <ComprobanteForm />
  if (isLoading) return <LoadingBlock />
  if (error) return <p className="text-sm text-red-400">{mensajeError(error)}</p>
  if (!original) return <p className="text-sm text-slate-400">El comprobante que se quería copiar no existe.</p>
  return (
    <ComprobanteForm
      key={copiarId}
      copia={{
        etiqueta: etiquetaComprobante(original),
        // Solo hay un comprobante de saldos iniciales: su copia queda como comprobante contable
        tipo: original.tipo in TIPOS_MANUALES && original.tipo !== 'SI' ? (original.tipo as TipoManual) : 'CC',
        descripcion: original.descripcion,
        // Los cruces con facturas no se copian: el saldo de esas facturas ya bajó con el original
        lineas: lineasDeAsientos(original.asientos, false),
      }}
    />
  )
}

/** Editar un comprobante manual: se precarga y conserva su número */
export function EditarComprobantePage() {
  const { id = '' } = useParams()
  const { data: comprobante, isLoading, error } = useComprobante(id)

  if (isLoading) return <LoadingBlock />
  if (error) return <p className="text-sm text-red-400">{mensajeError(error)}</p>
  if (!comprobante) return <p className="text-sm text-slate-400">El comprobante no existe.</p>
  if (!(comprobante.tipo in TIPOS_MANUALES) || comprobante.anulado_at || comprobante.anula_id) {
    return <Navigate to={`/contabilidad/comprobantes/${id}`} replace />
  }
  return (
    <ComprobanteForm
      edicion={{
        id,
        etiqueta: etiquetaComprobante(comprobante),
        tipo: comprobante.tipo as TipoManual,
        fecha: comprobante.fecha,
        descripcion: comprobante.descripcion,
        lineas: lineasDeAsientos(comprobante.asientos, true),
      }}
    />
  )
}

function ComprobanteForm({ edicion, copia }: { edicion?: Edicion; copia?: Copia }) {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const config = useConfiguracionContable()
  const cuentas = useCuentas()
  const terceros = useOpcionesTercero()
  const registrarNuevo = useRegistrarComprobante()
  const editar = useEditarComprobante()
  const registrar = edicion ? editar : registrarNuevo
  const tipos = useTiposComprobante()

  const [tipo, setTipo] = useState<TipoManual>(edicion?.tipo ?? copia?.tipo ?? (params.get('tipo') === 'SI' ? 'SI' : 'CC'))
  /** Un tipo que genera la app: en vez del formulario se muestra dónde se registra */
  const [automatico, setAutomatico] = useState<string | null>(null)
  // Mientras carga (o si falla) se usa la lista conocida, para no dejar el selector vacío
  const listaTipos =
    tipos.data ??
    Object.entries(TIPOS_COMPROBANTE).map(([codigo, nombre]) => ({ codigo, nombre, manual: codigo in TIPOS_MANUALES }))
  const [fecha, setFecha] = useState(() => edicion?.fecha ?? fechaIso(new Date()))
  const [descripcion, setDescripcion] = useState(
    edicion?.descripcion ?? copia?.descripcion ?? (tipo === 'SI' ? 'Saldos iniciales de la contabilidad' : ''),
  )
  const [lineas, setLineas] = useState<Linea[]>(() => edicion?.lineas ?? copia?.lineas ?? [lineaVacia(), lineaVacia()])
  const [intento, setIntento] = useState(false)
  useCambiosPestana(
    !edicion && (Boolean(descripcion.trim() && descripcion !== 'Saldos iniciales de la contabilidad') || lineas.some((l) => l.cuenta)),
  )
  useTituloPestana(edicion ? `Editar ${edicion.etiqueta}` : copia && `Copia de ${copia.etiqueta}`)
  /** Tercero nuevo desde el buscador de una línea: lo escrito (nombre o documento) y a qué línea va */
  const [creandoTercero, setCreandoTercero] = useState<{ clave: number; texto: string } | null>(null)

  const porCodigo = useMemo(() => new Map((cuentas.data ?? []).map((c) => [c.codigo, c])), [cuentas.data])
  const inicio = config.data?.fecha_inicio ?? null
  // Los saldos iniciales van siempre con la fecha de arranque
  const fechaEfectiva = tipo === 'SI' && inicio ? inicio : fecha

  const totalDebito = lineas.reduce((s, l) => s + valor(l.debito), 0)
  const totalCredito = lineas.reduce((s, l) => s + valor(l.credito), 0)
  const diferencia = Math.round((totalDebito - totalCredito) * 100) / 100
  const cuadra = diferencia === 0 && totalDebito > 0

  const errores = lineas.map((l) => errorLinea(l, porCodigo))
  const errorDescripcion = descripcion.trim().length < 3 ? 'Describe el comprobante.' : undefined
  const errorFecha = !fechaEfectiva
    ? 'La fecha es obligatoria.'
    : inicio && fechaEfectiva < inicio
      ? `La contabilidad arranca el ${formatearDia(inicio)}.`
      : undefined
  const hayErrores = Boolean(errorDescripcion || errorFecha || errores.some(Boolean) || !cuadra)

  const actualizar = (clave: number, cambios: Partial<Linea>) =>
    setLineas((ls) => ls.map((l) => (l.clave === clave ? { ...l, ...cambios } : l)))

  /** Completa la línea con lo que falta para cuadrar */
  function cuadrarCon(l: Linea) {
    const resto = Math.round((totalDebito - valor(l.debito) - (totalCredito - valor(l.credito))) * 100) / 100
    if (resto === 0) return
    actualizar(l.clave, resto > 0 ? { credito: resto, debito: Number.NaN } : { debito: -resto, credito: Number.NaN })
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setIntento(true)
    if (hayErrores) return
    const datos: LineaComprobante[] = lineas.map((l) => ({
      cuenta: l.cuenta,
      debito: valor(l.debito),
      credito: valor(l.credito),
      descripcion: l.descripcion.trim() || undefined,
      ...(l.tercero && { [`${l.tercero.clase}_id`]: l.tercero.id }),
      ...(cruceDe(l) &&
        l.aplicaciones.length > 0 && {
          aplicaciones: l.aplicaciones.map((a) => ({ movimiento_id: a.movimientoId, valor: valor(a.valor) })),
        }),
    }))
    const alGuardar = { onSuccess: (id: string) => navigate(`/contabilidad/comprobantes/${id}`, { replace: true }) }
    if (edicion) {
      editar.mutate({ id: edicion.id, fecha: fechaEfectiva, descripcion: descripcion.trim(), lineas: datos }, alGuardar)
    } else {
      registrarNuevo.mutate({ tipo, fecha: fechaEfectiva, descripcion: descripcion.trim(), lineas: datos }, alGuardar)
    }
  }

  if (config.isLoading || cuentas.isLoading) return <LoadingBlock />
  if (!inicio) {
    return (
      <>
        <PageHeader title="Nuevo comprobante" />
        <p className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-400">
          Antes de registrar comprobantes hay que definir la fecha de arranque de la contabilidad en{' '}
          <Link to="/contabilidad?t=configuracion" className="underline">
            Contabilidad → Configuración
          </Link>
          .
        </p>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title={edicion ? `Editar ${edicion.etiqueta}` : copia ? `Nuevo comprobante · copia de ${copia.etiqueta}` : 'Nuevo comprobante'}
        description={
          edicion
            ? 'Conserva su número. Cada línea va a una cuenta de último nivel, en débito o en crédito. Solo se guarda si cuadra.'
            : copia
              ? `Trae las líneas de ${copia.etiqueta} con la fecha de hoy: cambia lo que necesites. Al guardarlo toma el siguiente número; el original no cambia.`
              : 'Cada línea va a una cuenta de último nivel, en débito o en crédito. Solo se guarda si cuadra.'
        }
      />

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <div className="grid gap-4 rounded-2xl border border-brand-border bg-brand-card p-4 sm:grid-cols-3">
          <FormField label="Tipo *">
            <select
              value={automatico ?? tipo}
              disabled={Boolean(edicion)}
              onChange={(e) => {
                const nuevo = e.target.value
                if (!(nuevo in TIPOS_MANUALES)) {
                  setAutomatico(nuevo)
                  return
                }
                setAutomatico(null)
                setTipo(nuevo as TipoManual)
                if (nuevo === 'SI' && !descripcion) setDescripcion('Saldos iniciales de la contabilidad')
              }}
              className="input"
            >
              <optgroup label="Se registran aquí">
                {listaTipos
                  .filter((t) => t.manual)
                  .map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.codigo} · {t.nombre}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Los genera la app desde su módulo">
                {listaTipos
                  .filter((t) => !t.manual)
                  .map((t) => (
                    <option key={t.codigo} value={t.codigo}>
                      {t.codigo} · {t.nombre}
                    </option>
                  ))}
              </optgroup>
            </select>
          </FormField>
          {automatico ? (
            <TipoAutomatico codigo={automatico} nombre={listaTipos.find((t) => t.codigo === automatico)?.nombre} />
          ) : (
            <>
              <FormField
                label="Fecha *"
                error={intento ? errorFecha : undefined}
                hint={tipo === 'SI' ? 'Los saldos iniciales van con la fecha de arranque' : undefined}
              >
                <input
                  type="date"
                  value={fechaEfectiva}
                  min={inicio}
                  disabled={tipo === 'SI'}
                  onChange={(e) => setFecha(e.target.value)}
                  className="input"
                />
              </FormField>
              <FormField label="Descripción *" error={intento ? errorDescripcion : undefined}>
                <input
                  value={descripcion}
                  onChange={(e) => setDescripcion(e.target.value)}
                  maxLength={300}
                  placeholder="Depreciación de septiembre, causación del arriendo…"
                  className="input"
                />
              </FormField>
            </>
          )}
        </div>

        <div hidden={Boolean(automatico)} className="space-y-3">
          {lineas.map((l, i) => {
            const cuenta = porCodigo.get(l.cuenta)
            const error = intento ? errores[i] : undefined
            return (
              <div
                key={l.clave}
                className={`grid gap-3 rounded-2xl border bg-brand-card p-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_8rem_8rem_auto] ${
                  error ? 'border-red-500/40' : 'border-brand-border'
                }`}
              >
                <FormField label={`Cuenta · línea ${i + 1}`}>
                  <SelectorCuenta
                    cuentas={cuentas.data ?? []}
                    soloMovimiento
                    value={l.cuenta}
                    onChange={(codigo) => actualizar(l.clave, { cuenta: codigo, aplicaciones: [] })}
                  />
                </FormField>
                <FormField label={cuenta?.exige_tercero ? 'Tercero *' : 'Tercero'}>
                  <SelectorTercero
                    opciones={terceros.data ?? []}
                    value={l.tercero}
                    onChange={(t) => actualizar(l.clave, { tercero: t && { clase: t.clase, id: t.id }, aplicaciones: [] })}
                    onCrear={(texto) => setCreandoTercero({ clave: l.clave, texto })}
                  />
                </FormField>
                <FormField label="Detalle">
                  <input
                    value={l.descripcion}
                    onChange={(e) => actualizar(l.clave, { descripcion: e.target.value })}
                    maxLength={200}
                    className="input"
                  />
                </FormField>
                <FormField label="Débito">
                  <InputNumero
                    value={l.debito}
                    onChange={(v) => actualizar(l.clave, { debito: v })}
                    onDoubleClick={() => cuadrarCon(l)}
                    className="input text-right tabular-nums"
                  />
                </FormField>
                <FormField label="Crédito">
                  <InputNumero
                    value={l.credito}
                    onChange={(v) => actualizar(l.clave, { credito: v })}
                    onDoubleClick={() => cuadrarCon(l)}
                    className="input text-right tabular-nums"
                  />
                </FormField>
                <div className="flex items-end gap-1">
                  <button
                    type="button"
                    onClick={() => cuadrarCon(l)}
                    className="btn btn-secondary"
                    title="Poner aquí lo que falta para cuadrar"
                  >
                    Cuadrar
                  </button>
                  <button
                    type="button"
                    onClick={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}
                    disabled={lineas.length <= 2}
                    className="btn btn-secondary"
                    aria-label={`Quitar la línea ${i + 1}`}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </div>
                {cruceDe(l) && (
                  <CruceFacturas
                    clase={cruceDe(l)!}
                    terceroId={l.tercero!.id}
                    valorLinea={valor(l.debito) + valor(l.credito)}
                    aplicaciones={l.aplicaciones}
                    onChange={(aplicaciones) => actualizar(l.clave, { aplicaciones })}
                    comprobanteId={edicion?.id}
                  />
                )}
                {error && <p className="text-sm text-red-400 lg:col-span-6">{error}</p>}
              </div>
            )
          })}
          <button type="button" onClick={() => setLineas((ls) => [...ls, lineaVacia()])} className="btn btn-secondary">
            <Plus className="size-4" />
            Agregar línea
          </button>
        </div>

        <div hidden={Boolean(automatico)} className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-brand-border bg-brand-card p-4">
          <div className="flex flex-wrap gap-6 text-sm">
            <p>
              <span className="text-slate-400">Débitos </span>
              <strong className="tabular-nums">{formatearValor(totalDebito)}</strong>
            </p>
            <p>
              <span className="text-slate-400">Créditos </span>
              <strong className="tabular-nums">{formatearValor(totalCredito)}</strong>
            </p>
            {cuadra ? (
              <p className="flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="size-4" />
                Cuadra
              </p>
            ) : (
              <p className="flex items-center gap-1 text-amber-400">
                <TriangleAlert className="size-4" />
                {totalDebito === 0 && totalCredito === 0
                  ? 'Sin valores'
                  : `Diferencia ${formatearValor(Math.abs(diferencia))}`}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Link
              to={edicion ? `/contabilidad/comprobantes/${edicion.id}` : '/contabilidad'}
              replace
              className="btn btn-secondary"
            >
              Cancelar
            </Link>
            <button type="submit" disabled={registrar.isPending} className="btn btn-primary">
              {registrar.isPending && <Loader2 className="size-4 animate-spin" />}
              {edicion ? 'Guardar cambios' : 'Guardar comprobante'}
            </button>
          </div>
          {registrar.error && (
            <p role="alert" className="w-full text-sm text-red-400">
              {mensajeError(registrar.error)}
            </p>
          )}
        </div>
      </form>

      <TerceroFormModal
        open={creandoTercero !== null}
        onClose={() => setCreandoTercero(null)}
        // Lo escrito en el buscador: si son números es el documento; si no, el nombre. Por defecto, otro tercero
        inicial={
          creandoTercero
            ? {
                es_cliente: false,
                es_proveedor: false,
                ...(/^[\d.\-\s]+$/.test(creandoTercero.texto)
                  ? { documento: creandoTercero.texto.replace(/[.\s]/g, '') }
                  : { nombre: creandoTercero.texto }),
              }
            : undefined
        }
        onSaved={(id, clase) => {
          if (creandoTercero) actualizar(creandoTercero.clave, { tercero: { clase, id }, aplicaciones: [] })
        }}
      />
    </>
  )
}

/** Un tipo automático no se registra a mano: se explica dónde nace y se enlaza a ese módulo */
function TipoAutomatico({ codigo, nombre }: { codigo: string; nombre?: string }) {
  const origen = ORIGEN_TIPOS[codigo]
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-brand-accent/30 bg-brand-accent/10 p-4 text-sm sm:col-span-2">
      <p className="flex gap-2">
        <Info className="mt-0.5 size-4 shrink-0 text-brand-cyan" />
        <span>
          <strong>
            {codigo} · {nombre ?? codigo}
          </strong>{' '}
          lo genera la app sola al registrar el documento, para que la contabilidad cuadre con cartera, tesorería e
          inventario.{origen && <> Se hace en <strong>{origen.donde}</strong>.</>}
        </span>
      </p>
      {origen && (
        <Link to={origen.ruta} className="btn btn-secondary self-start">
          Ir a registrarlo
          <ArrowRight className="size-4" />
        </Link>
      )}
    </div>
  )
}
