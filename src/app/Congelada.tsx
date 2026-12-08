import { useMemo, type ReactNode } from 'react'
import { UNSAFE_LocationContext, type Location, type NavigationType } from 'react-router-dom'

/** La página ve la dirección de su pestaña, no la de la que está abierta */
export function Congelada({ location, navigationType, children }: { location: Location; navigationType: NavigationType; children: ReactNode }) {
  const valor = useMemo(() => ({ location, navigationType }), [location, navigationType])
  return <UNSAFE_LocationContext.Provider value={valor}>{children}</UNSAFE_LocationContext.Provider>
}
