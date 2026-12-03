import { Link } from 'react-router-dom'
import { ROLES, rolesDe, type GrupoTercero, type Rol } from '../agrupar'

/** En la ficha de un rol, los demás roles del mismo tercero con enlace a su ficha */
export function OtrosRoles({ grupo, actual }: { grupo: GrupoTercero | null; actual: Rol }) {
  const otros = grupo ? rolesDe(grupo).filter((r) => r !== actual) : []
  if (!grupo || otros.length === 0) return null
  return (
    <p className="mt-1 text-sm text-slate-400">
      También es{' '}
      {otros.map((r, i) => {
        const ruta =
          r === 'cliente' && grupo.cliente
            ? `/clientes/${grupo.cliente.id}`
            : r === 'proveedor' && grupo.proveedor
              ? `/proveedores/${grupo.proveedor.id}`
              : null
        const nombre = ROLES[r].toLowerCase()
        return (
          <span key={r}>
            {i > 0 && ' y '}
            {ruta ? (
              <Link to={ruta} className="text-brand-cyan hover:underline">
                {nombre}
              </Link>
            ) : (
              nombre
            )}
          </span>
        )
      })}
    </p>
  )
}
