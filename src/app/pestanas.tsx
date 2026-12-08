/**
 * Pestañas de la app: cada página que se abre queda como una pestaña y, al pasar a otra, la anterior
 * no se desmonta (solo se oculta). Así no se pierde lo que se estaba haciendo: una entrada a medio
 * digitar, los filtros de un reporte, un comprobante con sus líneas…
 *
 * - Cada pestaña guarda su propia dirección (?desde=…&hasta=…): mientras está oculta ve la suya, no la de
 *   la página abierta.
 * - Al guardar o cancelar un formulario, la app va a otra página reemplazando la dirección: esa pestaña se
 *   cierra sola (si no, «Nueva entrada» volvería al formulario ya guardado).
 * - Las páginas pueden darle a su pestaña un título («Entrada NetE-000012») y avisar si tienen cambios sin
 *   guardar: al cerrarla se pide confirmación.
 */
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate, useNavigationType, useOutlet, type Location } from 'react-router-dom'
import { Congelada } from './Congelada'

/** Más pestañas abiertas que esto: se cierra la que hace más tiempo no se usa (si no tiene cambios) */
const MAXIMO = 8

export interface Pestana {
  /** La ruta (/movimientos, /productos/abc…) */
  clave: string
  location: Location
  /** La página tal como quedó (se sigue mostrando, oculta, mientras se ve otra pestaña) */
  elemento: ReactNode
  /** Orden en que se usaron por última vez */
  usada: number
  titulo?: string
  cambios?: boolean
}

interface Estado {
  lista: Pestana[]
  /** La pestaña abierta en el render anterior (para cerrarla si se la reemplaza) */
  activa: string | null
  /** Pestaña cerrada mientras era la abierta: se quita cuando la app termina de ir a otra */
  porCerrar: string | null
}

/** Solo cambia los datos que se pasan: el título y los cambios sin guardar se fijan por separado */
type Datos = Partial<Pick<Pestana, 'titulo' | 'cambios'>>

const PestanasContext = createContext<(clave: string, datos: Datos) => void>(() => {})

const destino = (l: Location) => `${l.pathname}${l.search}${l.hash}`

export function usePestanas() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const outlet = useOutlet()
  const navigate = useNavigate()
  const [estado, setEstado] = useState<Estado>({ lista: [], activa: null, porCerrar: null })
  const clave = location.pathname

  // Al navegar se abre (o actualiza) la pestaña de la ruta actual. Se ajusta durante el render para que
  // la página nueva nunca se pinte sin su pestaña.
  const actual = estado.lista.find((p) => p.clave === clave)
  const quitar = estado.porCerrar !== null && estado.porCerrar !== clave
  if (actual?.location !== location || quitar || estado.activa !== clave) {
    setEstado(({ lista, activa, porCerrar }) => {
      const usada = Math.max(0, ...lista.map((p) => p.usada)) + 1
      const previa = lista.find((p) => p.clave === clave)
      const nueva: Pestana = { ...previa, clave, location, elemento: outlet, usada }
      // Reemplazar la dirección (guardar o cancelar un formulario, redirecciones) cierra la pestaña de antes
      const reemplazada = navigationType === 'REPLACE' && activa !== clave ? activa : null
      let siguiente = lista.filter((p) => p.clave === clave || (p.clave !== porCerrar && p.clave !== reemplazada))
      siguiente = previa ? siguiente.map((p) => (p.clave === clave ? nueva : p)) : [...siguiente, nueva]
      if (siguiente.length > MAXIMO) {
        const vieja = siguiente.filter((p) => p.clave !== clave && !p.cambios).sort((a, b) => a.usada - b.usada)[0]
        if (vieja) siguiente = siguiente.filter((p) => p !== vieja)
      }
      return { lista: siguiente, activa: clave, porCerrar: null }
    })
  }

  // Cada pestaña recuerda hasta dónde se había bajado
  const scrolls = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const guardar = () => scrolls.current.set(clave, window.scrollY)
    window.scrollTo(0, scrolls.current.get(clave) ?? 0)
    window.addEventListener('scroll', guardar, { passive: true })
    return () => window.removeEventListener('scroll', guardar)
  }, [clave])

  function cerrar(p: Pestana) {
    scrolls.current.delete(p.clave)
    if (p.clave !== clave) {
      setEstado((e) => ({ ...e, lista: e.lista.filter((x) => x.clave !== p.clave) }))
      return
    }
    // La abierta: se va a la usada más recientemente (o al inicio) y se quita al llegar
    const otra = estado.lista.filter((x) => x.clave !== clave).sort((a, b) => b.usada - a.usada)[0]
    setEstado((e) => ({ ...e, porCerrar: clave }))
    navigate(otra ? destino(otra.location) : '/')
  }

  /** Para el menú: si la página ya está abierta, se vuelve a ella tal como quedó */
  const enlace = (to: string) => {
    const abierta = estado.lista.find((p) => p.clave === to)
    return abierta ? destino(abierta.location) : to
  }

  const definir = useCallback((claveDe: string, datos: Datos) => {
    setEstado((e) => {
      const p = e.lista.find((x) => x.clave === claveDe)
      if (!p || Object.entries(datos).every(([k, v]) => p[k as keyof Datos] === v)) return e
      return { ...e, lista: e.lista.map((x) => (x === p ? { ...x, ...datos } : x)) }
    })
  }, [])

  const contenido = (
    <PestanasContext.Provider value={definir}>
      {estado.lista.map((p) => {
        const activa = p.clave === clave
        return (
          <div key={p.clave} hidden={!activa}>
            <Congelada location={activa ? location : p.location} navigationType={navigationType}>
              {activa ? outlet : p.elemento}
            </Congelada>
          </div>
        )
      })}
    </PestanasContext.Provider>
  )

  return { pestanas: estado.lista, activa: clave, cerrar, enlace, destino, contenido }
}

/** Nombre de la pestaña de esta página («Entrada NetE-000012», «CC-000003»…) */
export function useTituloPestana(titulo: string | null | undefined) {
  const definir = useContext(PestanasContext)
  const { pathname } = useLocation()
  useEffect(() => definir(pathname, { titulo: titulo ?? undefined }), [definir, pathname, titulo])
}

/** La página tiene cambios sin guardar: al cerrar su pestaña se pide confirmación */
export function useCambiosPestana(cambios: boolean) {
  const definir = useContext(PestanasContext)
  const { pathname } = useLocation()
  useEffect(() => definir(pathname, { cambios }), [definir, pathname, cambios])
}
