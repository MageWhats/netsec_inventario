import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'
import { usePermisos } from '@/features/auth/permisos'
import { clientesKeys, useClientes } from '@/features/clientes/api'
import { contabilidadKeys, useTerceros } from '@/features/contabilidad/api'
import { proveedoresKeys, useProveedores } from '@/features/proveedores/api'
import { supabase } from '@/lib/supabase'
import type { TablesInsert } from '@/types/database'
import { agruparTerceros, type GrupoTercero } from './agrupar'

/** Clientes, proveedores y otros terceros en una sola lista (los otros solo para quien ve la contabilidad) */
export function useGruposTerceros() {
  const { verContabilidad } = usePermisos()
  const clientes = useClientes()
  const proveedores = useProveedores()
  const otros = useTerceros(verContabilidad)
  const grupos = useMemo(
    () => agruparTerceros(clientes.data ?? [], proveedores.data ?? [], otros.data ?? []),
    [clientes.data, proveedores.data, otros.data],
  )
  return {
    grupos,
    isLoading: clientes.isLoading || proveedores.isLoading || (verContabilidad && otros.isLoading),
    error: clientes.error ?? proveedores.error ?? otros.error,
  }
}

function useInvalidarTerceros() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: clientesKeys.all }),
      queryClient.invalidateQueries({ queryKey: proveedoresKeys.all }),
      queryClient.invalidateQueries({ queryKey: contabilidadKeys.all }),
    ])
}

/** Crea o edita un tercero que no es cliente ni proveedor; devuelve su id */
export function useGuardarOtroTercero() {
  const invalidar = useInvalidarTerceros()
  return useMutation({
    mutationFn: async ({ id, valores }: { id?: string; valores: Omit<TablesInsert<'terceros'>, 'id'> }) => {
      const query = id
        ? supabase.from('terceros').update(valores).eq('id', id)
        : supabase.from('terceros').insert(valores)
      const { data, error } = await query.select('id').single()
      if (error) throw error
      return data.id
    },
    onSuccess: invalidar,
  })
}

/** Activa o desactiva todos los roles del tercero a la vez */
export function useCambiarActivoTercero() {
  const invalidar = useInvalidarTerceros()
  return useMutation({
    mutationFn: async ({ grupo, activo }: { grupo: GrupoTercero; activo: boolean }) => {
      const cambios = [
        grupo.cliente && supabase.from('clientes').update({ activo }).eq('id', grupo.cliente.id),
        grupo.proveedor && supabase.from('proveedores').update({ activo }).eq('id', grupo.proveedor.id),
        grupo.otro && supabase.from('terceros').update({ activo }).eq('id', grupo.otro.id),
      ].filter((c) => c !== undefined)
      for (const { error } of await Promise.all(cambios)) if (error) throw error
    },
    onSuccess: invalidar,
  })
}

/** El tercero (con todos sus roles) al que pertenece una ficha de cliente o de proveedor */
export function useGrupoDe(rol: 'cliente' | 'proveedor', id: string): GrupoTercero | null {
  const { grupos } = useGruposTerceros()
  return useMemo(() => grupos.find((g) => g[rol]?.id === id) ?? null, [grupos, rol, id])
}
