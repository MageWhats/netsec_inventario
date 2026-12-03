import { Contact, Pencil, Plus, Power, PowerOff, Search, SearchX } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EstadoVacio } from '@/components/ui/EstadoVacio'
import { LoadingBlock } from '@/components/ui/LoadingBlock'
import { MenuExportar } from '@/components/ui/MenuExportar'
import { PageHeader } from '@/components/ui/PageHeader'
import { usePermisos } from '@/features/auth/permisos'
import { mensajeError } from '@/lib/errores'
import { ROLES, rolesDe, type GrupoTercero, type Rol } from './agrupar'
import { useCambiarActivoTercero, useGruposTerceros } from './api'
import { TerceroFormModal } from './components/TerceroFormModal'
import { documentoTerceros } from './exportar'

type FiltroEstado = 'activos' | 'inactivos' | 'todos'
type FiltroRol = Rol | ''

const ESTADOS: Record<FiltroEstado, string | null> = { activos: 'Solo activos', inactivos: 'Solo inactivos', todos: null }
const FILTROS_ROL: Record<Rol, string> = { cliente: 'Clientes', proveedor: 'Proveedores', otro: 'Otros terceros' }

const COLOR_ROL: Record<Rol, string> = {
  cliente: 'bg-emerald-500/15 text-emerald-400',
  proveedor: 'bg-sky-500/15 text-sky-400',
  otro: 'bg-slate-500/15 text-slate-300',
}

/** Ficha a la que lleva un rol: clientes y proveedores tienen la suya; los otros terceros se editan aquí */
const fichaDe = (g: GrupoTercero, rol: Rol) =>
  rol === 'cliente' && g.cliente
    ? `/clientes/${g.cliente.id}`
    : rol === 'proveedor' && g.proveedor
      ? `/proveedores/${g.proveedor.id}`
      : null

export function TercerosPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { grupos, isLoading, error } = useGruposTerceros()
  const cambiarActivo = useCambiarActivoTercero()
  const { esAdmin, llevaContabilidad, verContabilidad } = usePermisos()

  const [busqueda, setBusqueda] = useState('')
  const [estado, setEstado] = useState<FiltroEstado>('activos')
  const rolParam = params.get('tipo')
  const rol: FiltroRol = rolParam === 'cliente' || rolParam === 'proveedor' || rolParam === 'otro' ? rolParam : ''
  const [formAbierto, setFormAbierto] = useState(false)
  const [editando, setEditando] = useState<GrupoTercero | null>(null)
  const [cambiandoActivo, setCambiandoActivo] = useState<GrupoTercero | null>(null)

  /** El contador solo maneja los otros terceros; clientes y proveedores son de admin */
  const puedeEditar = (g: GrupoTercero) => esAdmin || (llevaContabilidad && !g.cliente && !g.proveedor)

  const termino = useDeferredValue(busqueda.trim().toLowerCase())
  const filtrados = useMemo(
    () =>
      grupos.filter((g) => {
        if (estado === 'activos' && !g.activo) return false
        if (estado === 'inactivos' && g.activo) return false
        if (rol && !g[rol]) return false
        if (!termino) return true
        return [g.nombre, g.documento, g.telefono, g.email, g.ciudad, g.proveedor?.contacto].some((v) =>
          v?.toLowerCase().includes(termino),
        )
      }),
    [grupos, estado, rol, termino],
  )

  function abrirFormulario(grupo: GrupoTercero | null) {
    setEditando(grupo)
    setFormAbierto(true)
  }

  function abrir(g: GrupoTercero) {
    const ficha = fichaDe(g, g.cliente ? 'cliente' : 'proveedor')
    if (ficha) navigate(ficha)
    else if (puedeEditar(g)) abrirFormulario(g)
  }

  function cerrarConfirmacion() {
    cambiarActivo.reset()
    setCambiandoActivo(null)
  }

  return (
    <>
      <PageHeader
        title="Terceros"
        description="Clientes, proveedores y demás terceros: una sola ficha aunque cumpla varios roles"
        actions={
          <div className="flex flex-wrap gap-2">
            <MenuExportar
              disabled={filtrados.length === 0}
              documento={() =>
                documentoTerceros(filtrados, [
                  rol && FILTROS_ROL[rol],
                  ESTADOS[estado],
                  busqueda.trim() && `Búsqueda: «${busqueda.trim()}»`,
                ])
              }
            />
            {(esAdmin || llevaContabilidad) && (
              <button onClick={() => abrirFormulario(null)} className="btn btn-primary">
                <Plus className="size-4" />
                Nuevo tercero
              </button>
            )}
          </div>
        }
      />

      <div className="mb-4 grid gap-3 md:grid-cols-[1fr_auto_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-500" />
          <input
            type="search"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por nombre, documento, teléfono, email, ciudad o contacto…"
            className="input pl-9"
          />
        </div>
        <select
          value={rol}
          onChange={(e) => setParams(e.target.value ? { tipo: e.target.value } : {}, { replace: true })}
          className="input md:w-44"
          aria-label="Tipo de tercero"
        >
          <option value="">Todos los tipos</option>
          <option value="cliente">{FILTROS_ROL.cliente}</option>
          <option value="proveedor">{FILTROS_ROL.proveedor}</option>
          {verContabilidad && <option value="otro">{FILTROS_ROL.otro}</option>}
        </select>
        <select
          value={estado}
          onChange={(e) => setEstado(e.target.value as FiltroEstado)}
          className="input md:w-36"
          aria-label="Estado"
        >
          <option value="activos">Activos</option>
          <option value="inactivos">Inactivos</option>
          <option value="todos">Todos</option>
        </select>
      </div>

      <div className="overflow-hidden rounded-2xl border border-brand-border bg-brand-card">
        {isLoading ? (
          <LoadingBlock />
        ) : error ? (
          <p className="p-6 text-sm text-red-400">No se pudieron cargar los terceros: {mensajeError(error)}</p>
        ) : filtrados.length === 0 ? (
          grupos.length === 0 ? (
            <EstadoVacio
              icono={Contact}
              titulo="Aún no hay terceros"
              descripcion="Registra a tus clientes y proveedores. Si una empresa te compra y también te vende, créala una sola vez marcando los dos roles."
              accion={
                (esAdmin || llevaContabilidad) && (
                  <button onClick={() => abrirFormulario(null)} className="btn btn-primary">
                    <Plus className="size-4" />
                    Crear el primero
                  </button>
                )
              }
            />
          ) : (
            <EstadoVacio icono={SearchX} titulo="Sin resultados" descripcion="Ningún tercero coincide con la búsqueda o los filtros." />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="tabla-tarjetas w-full text-sm">
              <thead className="border-b border-brand-border text-left text-xs tracking-wide text-slate-400 uppercase">
                <tr>
                  <th className="px-4 py-3 font-medium">Tercero</th>
                  <th className="px-4 py-3 font-medium">Es</th>
                  <th className="px-4 py-3 font-medium">Teléfono</th>
                  <th className="px-4 py-3 font-medium">Email</th>
                  <th className="px-4 py-3 font-medium">Ciudad</th>
                  <th className="px-4 py-3">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-border">
                {filtrados.map((g) => (
                  <tr
                    key={g.clave}
                    onClick={() => abrir(g)}
                    className={`cursor-pointer transition hover:bg-tinte/[0.03] ${g.activo ? '' : 'opacity-50'}`}
                  >
                    <td data-principal className="px-4 py-3">
                      <span className="font-medium">{g.nombre}</span>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {g.documento ? `${g.tipo_documento ?? ''} ${g.documento}`.trim() : 'Sin documento'}
                        {!g.activo && <span className="text-amber-400"> · Inactivo</span>}
                      </div>
                    </td>
                    <td data-label="Es" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap gap-1">
                        {rolesDe(g).map((r) => {
                          const ficha = fichaDe(g, r)
                          const clase = `rounded-full px-2 py-0.5 text-xs font-medium ${COLOR_ROL[r]}`
                          return ficha ? (
                            <Link key={r} to={ficha} className={`${clase} hover:underline`} title={`Ver la ficha de ${ROLES[r].toLowerCase()}`}>
                              {ROLES[r]}
                            </Link>
                          ) : (
                            <span key={r} className={clase}>
                              {ROLES[r]}
                            </span>
                          )
                        })}
                      </div>
                    </td>
                    <td data-label="Teléfono" className="px-4 py-3 text-slate-300">
                      {g.telefono ?? '—'}
                    </td>
                    <td data-label="Email" className="px-4 py-3 text-slate-300">
                      {g.email ?? '—'}
                    </td>
                    <td data-label="Ciudad" className="px-4 py-3 text-slate-300">
                      {g.ciudad ?? '—'}
                    </td>
                    <td data-acciones className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      {puedeEditar(g) && (
                        <div className="flex justify-end gap-1">
                          <button
                            onClick={() => abrirFormulario(g)}
                            className="rounded-lg p-2 text-slate-400 hover:bg-tinte/5 hover:text-slate-200"
                            title="Editar"
                            aria-label={`Editar ${g.nombre}`}
                          >
                            <Pencil className="size-4" />
                          </button>
                          <button
                            onClick={() => setCambiandoActivo(g)}
                            className={`rounded-lg p-2 text-slate-400 hover:bg-tinte/5 ${
                              g.activo ? 'hover:text-red-400' : 'hover:text-emerald-400'
                            }`}
                            title={g.activo ? 'Desactivar' : 'Reactivar'}
                            aria-label={`${g.activo ? 'Desactivar' : 'Reactivar'} ${g.nombre}`}
                          >
                            {g.activo ? <PowerOff className="size-4" /> : <Power className="size-4" />}
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {!isLoading && grupos.length > 0 && (
        <p className="mt-3 text-xs text-slate-500">
          Mostrando {filtrados.length} de {grupos.length} terceros
        </p>
      )}

      <TerceroFormModal open={formAbierto} onClose={() => setFormAbierto(false)} grupo={editando} />
      <ConfirmDialog
        open={Boolean(cambiandoActivo)}
        title={cambiandoActivo?.activo ? 'Desactivar tercero' : 'Reactivar tercero'}
        confirmLabel={cambiandoActivo?.activo ? 'Desactivar' : 'Reactivar'}
        danger={cambiandoActivo?.activo}
        pending={cambiarActivo.isPending}
        error={cambiarActivo.error && mensajeError(cambiarActivo.error)}
        onClose={cerrarConfirmacion}
        onConfirm={() =>
          cambiandoActivo &&
          cambiarActivo.mutate({ grupo: cambiandoActivo, activo: !cambiandoActivo.activo }, { onSuccess: cerrarConfirmacion })
        }
      >
        {cambiandoActivo?.activo ? (
          <>
            <strong>{cambiandoActivo.nombre}</strong> no aparecerá al registrar ventas, entradas ni comprobantes nuevos, en
            ninguno de sus roles. Su historial se conserva.
          </>
        ) : (
          <>
            <strong>{cambiandoActivo?.nombre}</strong> volverá a estar disponible en todos sus roles.
          </>
        )}
      </ConfirmDialog>
    </>
  )
}
