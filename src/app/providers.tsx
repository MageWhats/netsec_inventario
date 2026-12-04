import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { AuthProvider } from '@/features/auth/AuthProvider'

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => {
    const cliente: QueryClient = new QueryClient({
      // Registrar, anular, devolver o editar cambia stock, costos, ventas y saldos a la vez: tras cualquier
      // cambio se refresca todo lo que esté en pantalla (inicio, reportes, fichas), no solo lo de ese módulo
      mutationCache: new MutationCache({ onSuccess: () => cliente.invalidateQueries() }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          refetchOnWindowFocus: false,
          retry: 1,
        },
      },
    })
    return cliente
  })

  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  )
}
