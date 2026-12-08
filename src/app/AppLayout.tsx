import {
  ArrowLeftRight,
  BookOpen,
  ClipboardCheck,
  Contact,
  FileText,
  FileBarChart,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Wallet,
  X,
  type LucideIcon,
} from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, useNavigation } from 'react-router-dom'
import { BusquedaGlobal } from '@/app/BusquedaGlobal'
import { BotonTema } from '@/components/ui/BotonTema'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { abrirBusqueda, atajoBusqueda } from '@/lib/busqueda'
import { LogoHorizontal } from '@/components/ui/Logo'
import { useAuth } from '@/features/auth/auth-context'
import { ROLES, usePerfil, usePermisos, type Permisos } from '@/features/auth/permisos'
import { usePestanas, type Pestana } from './pestanas'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
  end: boolean
  /** Sin este permiso la opción no aparece en el menú */
  permiso?: keyof Omit<Permisos, 'rol'>
}

const navItems: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/productos', label: 'Productos', icon: Package, end: false },
  { to: '/movimientos', label: 'Movimientos', icon: ArrowLeftRight, end: false },
  { to: '/cotizaciones', label: 'Cotizaciones', icon: FileText, end: false },
  { to: '/cartera', label: 'Cartera', icon: Wallet, end: false, permiso: 'verCostos' },
  { to: '/seriales', label: 'Seriales y garantías', icon: ShieldCheck, end: false },
  { to: '/compras', label: 'Órdenes de compra', icon: ShoppingCart, end: false, permiso: 'verCostos' },
  { to: '/terceros', label: 'Terceros', icon: Contact, end: false },
  { to: '/inventario', label: 'Toma de inventario', icon: ClipboardCheck, end: false },
  { to: '/reportes', label: 'Reportes', icon: FileBarChart, end: false, permiso: 'verCostos' },
  { to: '/tesoreria', label: 'Tesorería', icon: Landmark, end: false, permiso: 'verContabilidad' },
  { to: '/contabilidad', label: 'Contabilidad', icon: BookOpen, end: false, permiso: 'verContabilidad' },
  { to: '/configuracion', label: 'Configuración', icon: Settings, end: false, permiso: 'esAdmin' },
]

export function AppLayout() {
  const { user, signOut } = useAuth()
  const { data: perfil } = usePerfil()
  const permisos = usePermisos()
  const [open, setOpen] = useState(false)
  const pestanas = usePestanas()
  // Cargando el código de otra página (rutas con carga diferida)
  const cargando = useNavigation().state === 'loading'

  return (
    <div className="flex min-h-screen">
      {cargando && (
        <div className="fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse bg-brand-accent print:hidden" role="progressbar" aria-label="Cargando" />
      )}
      {/* Fondo oscuro al abrir el menú en móvil */}
      {open && <div className="fixed inset-0 z-30 bg-black/50 lg:hidden" onClick={() => setOpen(false)} />}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col print:hidden border-r border-brand-border bg-brand-card transition-transform lg:static lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <Link to="/" onClick={() => setOpen(false)} aria-label="Ir al dashboard">
            <LogoHorizontal />
          </Link>
          <button className="text-slate-400 lg:hidden" onClick={() => setOpen(false)} aria-label="Cerrar menú">
            <X className="size-5" />
          </button>
        </div>

        <div className="px-3 pb-3">
          <button
            onClick={() => {
              setOpen(false)
              abrirBusqueda()
            }}
            className="flex w-full items-center gap-2 rounded-lg border border-brand-border px-3 py-2 text-sm text-slate-500 transition hover:border-slate-500 hover:text-slate-300"
          >
            <Search className="size-4" />
            <span className="flex-1 text-left">Buscar…</span>
            <kbd className="hidden rounded border border-brand-border px-1.5 text-xs lg:inline">{atajoBusqueda()}</kbd>
          </button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-3">
          {navItems
            .filter(({ permiso }) => !permiso || permisos[permiso])
            .map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                // Si la página ya está abierta en una pestaña, se vuelve a ella tal como quedó
                to={pestanas.enlace(to)}
                end={end}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${
                    isActive
                      ? 'bg-brand-accent/15 text-brand-accent'
                      : 'text-slate-400 hover:bg-tinte/5 hover:text-slate-200'
                  }`
                }
              >
                <Icon className="size-4" />
                {label}
              </NavLink>
            ))}
        </nav>

        <div className="border-t border-brand-border p-4">
          <p className="truncate text-sm text-slate-300" title={user?.email}>
            {perfil?.nombre ?? user?.email}
          </p>
          {perfil && <p className="text-xs text-slate-500">{ROLES[perfil.rol].label}</p>}
          <div className="mt-2 flex items-center justify-between gap-2">
            <button
              onClick={signOut}
              className="flex items-center gap-2 text-sm text-slate-400 transition hover:text-red-400"
            >
              <LogOut className="size-4" />
              Cerrar sesión
            </button>
            <BotonTema className="rounded-lg p-1.5 hover:bg-tinte/5" />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center border-b border-brand-border px-4 lg:hidden print:hidden">
          <button onClick={() => setOpen(true)} className="text-slate-300" aria-label="Abrir menú">
            <Menu className="size-6" />
          </button>
          <Link to="/" className="ml-4" aria-label="Ir al dashboard">
            <LogoHorizontal />
          </Link>
          <div className="ml-auto flex items-center gap-1">
            <button onClick={abrirBusqueda} className="rounded-lg p-2 text-slate-300" aria-label="Buscar">
              <Search className="size-5" />
            </button>
            <BotonTema className="rounded-lg p-2" />
          </div>
        </header>
        <BarraPestanas
          pestanas={pestanas.pestanas}
          activa={pestanas.activa}
          destino={pestanas.destino}
          onCerrar={pestanas.cerrar}
        />
        <main className="flex-1 p-4 lg:p-8 print:p-0">{pestanas.contenido}</main>
        <BusquedaGlobal />
      </div>
    </div>
  )
}

/** Singular de cada sección, para las pestañas de detalle («Movimiento», «Editar cotización»…) */
const SECCIONES: Record<string, { singular: string; femenino?: boolean; icon: LucideIcon }> = {
  productos: { singular: 'producto', icon: Package },
  movimientos: { singular: 'movimiento', icon: ArrowLeftRight },
  compras: { singular: 'orden de compra', femenino: true, icon: ShoppingCart },
  cotizaciones: { singular: 'cotización', femenino: true, icon: FileText },
  clientes: { singular: 'cliente', icon: Contact },
  proveedores: { singular: 'proveedor', icon: Contact },
  inventario: { singular: 'toma de inventario', femenino: true, icon: ClipboardCheck },
  comprobantes: { singular: 'comprobante', icon: BookOpen },
}

const TIPOS_NUEVOS: Record<string, string> = {
  entrada: 'Nueva entrada',
  salida: 'Nueva salida',
  ajuste_entrada: 'Nuevo ajuste +',
  ajuste_salida: 'Nuevo ajuste −',
}

const mayuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)

/** Nombre e ícono de una pestaña por su ruta (la página puede darle un título más preciso) */
function etiqueta(ruta: string): { label: string; icon: LucideIcon } {
  const menu = navItems.find((n) => n.to === ruta)
  if (menu) return { label: menu.label, icon: menu.icon }
  const partes = ruta.split('/').filter(Boolean)
  if (partes[0] === 'productos' && partes[1] === 'importar') return { label: 'Importar productos', icon: Package }
  if (partes[0] === 'movimientos' && partes[1] === 'nuevo') {
    return { label: TIPOS_NUEVOS[partes[2] ?? ''] ?? 'Nuevo movimiento', icon: ArrowLeftRight }
  }
  // /contabilidad/comprobantes/… se nombra por "comprobantes"
  const seccion = partes[0] === 'contabilidad' && partes[1] === 'comprobantes' ? 'comprobantes' : partes[0]
  const info = SECCIONES[seccion ?? '']
  const padre = navItems.find((n) => n.to === `/${partes[0]}`)
  const icon = info?.icon ?? padre?.icon ?? LayoutDashboard
  if (!info) return { label: padre?.label ?? 'Página', icon }
  const ultimo = partes.at(-1)
  if (ultimo === 'editar') return { label: `Editar ${info.singular}`, icon }
  if (ultimo === 'nueva' || ultimo === 'nuevo') return { label: `${info.femenino ? 'Nueva' : 'Nuevo'} ${info.singular}`, icon }
  return { label: mayuscula(info.singular), icon }
}

/** Las páginas abiertas: se pasa de una a otra sin perder lo que se estaba haciendo */
function BarraPestanas({
  pestanas,
  activa,
  destino,
  onCerrar,
}: {
  pestanas: Pestana[]
  activa: string
  destino: (l: Pestana['location']) => string
  onCerrar: (p: Pestana) => void
}) {
  // Cerrar una pestaña con cambios sin guardar pide confirmación
  const [porCerrar, setPorCerrar] = useState<Pestana | null>(null)
  if (pestanas.length < 2) return null
  return (
    <>
      <div
        role="tablist"
        aria-label="Páginas abiertas"
        className="flex gap-1 overflow-x-auto border-b border-brand-border px-2 pt-2 print:hidden lg:px-6"
      >
        {pestanas.map((p) => {
          const { label, icon: Icon } = etiqueta(p.clave)
          const nombre = p.titulo ?? label
          const esActiva = p.clave === activa
          return (
            <div
              key={p.clave}
              role="tab"
              aria-selected={esActiva}
              className={`group -mb-px flex shrink-0 items-center rounded-t-lg border border-b-0 text-sm ${
                esActiva ? 'border-brand-border bg-brand-card text-slate-100' : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Link to={destino(p.location)} className="flex max-w-56 items-center gap-2 py-1.5 pr-1 pl-3" title={nombre}>
                <Icon className="size-3.5 shrink-0" />
                <span className="truncate">{nombre}</span>
                {p.cambios && <span className="size-1.5 shrink-0 rounded-full bg-amber-400" title="Cambios sin guardar" />}
              </Link>
              <button
                type="button"
                onClick={() => (p.cambios ? setPorCerrar(p) : onCerrar(p))}
                className="mr-1 rounded p-1 text-slate-500 hover:bg-tinte/10 hover:text-slate-200"
                aria-label={`Cerrar ${nombre}`}
                title="Cerrar"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )
        })}
      </div>
      <ConfirmDialog
        open={porCerrar !== null}
        title="¿Descartar los cambios?"
        confirmLabel="Descartar"
        danger
        onConfirm={() => {
          if (porCerrar) onCerrar(porCerrar)
          setPorCerrar(null)
        }}
        onClose={() => setPorCerrar(null)}
      >
        {porCerrar && (
          <>
            <strong>{porCerrar.titulo ?? etiqueta(porCerrar.clave).label}</strong> tiene cambios sin guardar. Si la
            cierras, se pierden.
          </>
        )}
      </ConfirmDialog>
    </>
  )
}
