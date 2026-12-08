import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { FormField } from '@/components/ui/FormField'
import { Modal } from '@/components/ui/Modal'
import { usePermisos } from '@/features/auth/permisos'
import { useGuardarCliente } from '@/features/clientes/api'
import { TIPOS_DOCUMENTO } from '@/features/clientes/schema'
import { useGuardarProveedor } from '@/features/proveedores/api'
import { mensajeError } from '@/lib/errores'
import { useGuardarOtroTercero } from '../api'
import type { GrupoTercero } from '../agrupar'
import {
  formularioACliente,
  formularioAOtro,
  formularioAProveedor,
  grupoAFormulario,
  terceroSchema,
  terceroVacio,
  type TerceroForm,
} from '../schema'

interface TerceroFormModalProps {
  open: boolean
  onClose: () => void
  /** Si se pasa, edita ese tercero (y permite sumarle roles); si no, crea uno nuevo */
  grupo?: GrupoTercero | null
  /** Al crear: lo que ya se sabe (p. ej. el nombre o el documento escrito en un buscador) */
  inicial?: Partial<TerceroForm>
  /** El tercero guardado: su id y en qué tabla quedó (cliente, proveedor u otro tercero) */
  onSaved?: (id: string, clase: 'cliente' | 'proveedor' | 'tercero') => void
}

export function TerceroFormModal({ open, onClose, grupo, inicial, onSaved }: TerceroFormModalProps) {
  const { esAdmin } = usePermisos()
  const guardarCliente = useGuardarCliente()
  const guardarProveedor = useGuardarProveedor()
  const guardarOtro = useGuardarOtroTercero()
  const error = guardarCliente.error ?? guardarProveedor.error ?? guardarOtro.error
  // Si un rol se guarda y el siguiente falla, el reintento edita lo ya creado en vez de duplicarlo
  const [creados, setCreados] = useState<{ cliente?: string; proveedor?: string; otro?: string }>({})
  const [abiertoAntes, setAbiertoAntes] = useState(open)
  if (open !== abiertoAntes) {
    setAbiertoAntes(open)
    if (open) setCreados({})
  }

  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors, isSubmitting },
  } = useForm<TerceroForm>({ resolver: zodResolver(terceroSchema), defaultValues: terceroVacio })

  useEffect(() => {
    if (!open) return
    // Clientes y proveedores son de admin; el contador solo crea otros terceros
    reset(
      grupo
        ? grupoAFormulario(grupo)
        : { ...terceroVacio, ...(esAdmin ? {} : { es_cliente: false }), ...inicial },
    )
    guardarCliente.reset()
    guardarProveedor.reset()
    guardarOtro.reset()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset de las mutaciones: solo al abrir
  }, [open, grupo, reset, esAdmin])

  const esCliente = useWatch({ control, name: 'es_cliente' })
  const esProveedor = useWatch({ control, name: 'es_proveedor' })
  const esOtro = !esCliente && !esProveedor

  async function onSubmit(f: TerceroForm) {
    const ids = { ...creados }
    let primero: { id: string; clase: 'cliente' | 'proveedor' | 'tercero' } | undefined
    try {
      if (f.es_cliente) {
        ids.cliente = await guardarCliente.mutateAsync({
          id: grupo?.cliente?.id ?? ids.cliente,
          valores: formularioACliente(f),
        })
        primero ??= { id: ids.cliente, clase: 'cliente' }
      }
      if (f.es_proveedor) {
        ids.proveedor = await guardarProveedor.mutateAsync({
          id: grupo?.proveedor?.id ?? ids.proveedor,
          valores: formularioAProveedor(f),
        })
        primero ??= { id: ids.proveedor, clase: 'proveedor' }
      }
      // Si ya era otro tercero y ahora suma un rol, su ficha contable se mantiene al día
      if ((!f.es_cliente && !f.es_proveedor) || grupo?.otro) {
        ids.otro = await guardarOtro.mutateAsync({ id: grupo?.otro?.id ?? ids.otro, valores: formularioAOtro(f) })
        primero ??= { id: ids.otro, clase: 'tercero' }
      }
      setCreados(ids)
      if (primero) onSaved?.(primero.id, primero.clase)
      onClose()
    } catch {
      // El error queda en la mutación y se muestra en el formulario
      setCreados(ids)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={grupo ? `Editar ${grupo.nombre}` : 'Nuevo tercero'} size="max-w-2xl">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5" noValidate>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-300">¿Qué es para Net&amp;Sec?</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <CasillaRol
              titulo="Cliente"
              detalle="Le vendes: aparece en ventas, cotizaciones y cartera"
              bloqueada={!esAdmin || Boolean(grupo?.cliente)}
              {...register('es_cliente')}
            />
            <CasillaRol
              titulo="Proveedor"
              detalle="Le compras: aparece en entradas, órdenes de compra y egresos"
              bloqueada={!esAdmin || Boolean(grupo?.proveedor)}
              {...register('es_proveedor')}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {esOtro
              ? 'Sin marcar ninguno queda como otro tercero de la contabilidad: DIAN, municipio, bancos, socios, empleados…'
              : grupo?.cliente || grupo?.proveedor
                ? 'Un rol que ya tiene no se quita, porque tiene historial: para dejar de usarlo, desactívalo.'
                : 'Puede ser cliente y proveedor a la vez.'}
          </p>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
          <FormField label="Tipo de documento" error={errors.tipo_documento?.message}>
            <select className="input" {...register('tipo_documento')}>
              {TIPOS_DOCUMENTO.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            label={esCliente || esOtro ? 'Número de documento *' : 'Número de documento (NIT)'}
            error={errors.documento?.message}
            hint="NIT con dígito de verificación: 900123456-7"
          >
            <input className="input" autoFocus={!grupo} {...register('documento')} />
          </FormField>
        </div>

        <FormField label="Nombre o razón social *" error={errors.nombre?.message}>
          <input className="input" {...register('nombre')} />
        </FormField>

        {!esOtro && (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Teléfono" error={errors.telefono?.message}>
              <input className="input" type="tel" {...register('telefono')} />
            </FormField>
            <FormField label="Email" error={errors.email?.message}>
              <input className="input" type="email" {...register('email')} />
            </FormField>
            <FormField label="Dirección" error={errors.direccion?.message}>
              <input className="input" {...register('direccion')} />
            </FormField>
            {esCliente && (
              <FormField label="Ciudad" error={errors.ciudad?.message}>
                <input className="input" {...register('ciudad')} />
              </FormField>
            )}
            {esProveedor && (
              <FormField label="Persona de contacto" error={errors.contacto?.message}>
                <input className="input" {...register('contacto')} />
              </FormField>
            )}
          </div>
        )}

        {esCliente && (
          <Seccion titulo="Como cliente">
            <FormField
              label="Plazo de pago (días)"
              error={errors.dias_credito_cliente?.message}
              hint="Se propone al venderle a crédito"
            >
              <input className="input" inputMode="numeric" placeholder="30" {...register('dias_credito_cliente')} />
            </FormField>
            <label className="flex items-center gap-2 self-center text-sm text-slate-300">
              <input type="checkbox" {...register('agente_retencion')} />
              Agente de retención (descuenta retención al pagar)
            </label>
          </Seccion>
        )}

        {esProveedor && (
          <Seccion titulo="Como proveedor">
            <FormField
              label="Plazo de pago (días)"
              error={errors.dias_credito_proveedor?.message}
              hint="El que te da para pagarle"
            >
              <input className="input" inputMode="numeric" placeholder="30" {...register('dias_credito_proveedor')} />
            </FormField>
            <label className="flex items-center gap-2 self-center text-sm text-slate-300">
              <input type="checkbox" {...register('responsable_iva')} />
              Responsable de IVA (sus facturas traen IVA)
            </label>
          </Seccion>
        )}

        <FormField label="Notas" error={errors.notas?.message}>
          <textarea className="input min-h-20" rows={3} {...register('notas')} />
        </FormField>

        {error && (
          <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-400">
            {mensajeError(error)}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn btn-secondary">
            Cancelar
          </button>
          <button type="submit" disabled={isSubmitting} className="btn btn-primary">
            {isSubmitting && <Loader2 className="size-4 animate-spin" />}
            {grupo ? 'Guardar cambios' : 'Crear tercero'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function CasillaRol({
  titulo,
  detalle,
  bloqueada,
  ...input
}: { titulo: string; detalle: string; bloqueada: boolean } & ComponentProps<'input'>) {
  return (
    <label
      className={`flex items-start gap-3 rounded-lg border border-brand-border p-4 ${
        bloqueada ? 'opacity-60' : 'cursor-pointer'
      }`}
    >
      {/* Sin «disabled»: react-hook-form no envía el valor de una casilla desactivada */}
      <input
        type="checkbox"
        className="mt-0.5 size-4 accent-brand-accent"
        aria-disabled={bloqueada}
        onClick={(e) => bloqueada && e.preventDefault()}
        {...input}
      />
      <span className="text-sm">
        <span className="font-medium">{titulo}</span>
        <span className="mt-0.5 block text-slate-400">{detalle}</span>
      </span>
    </label>
  )
}

function Seccion({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <fieldset className="rounded-lg border border-brand-border p-4">
      <legend className="px-1 text-sm font-medium text-slate-300">{titulo}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  )
}
