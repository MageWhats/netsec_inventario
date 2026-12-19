import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { traerTodo } from '@/lib/paginar'
import type { Database, Enums, Tables, TablesInsert, TablesUpdate } from '@/types/database'

// Contabilidad, fase 1 (migraciones 0021 y 0022): plan de cuentas, terceros, periodos, comprobantes
// manuales, balance de prueba y auxiliares. Admin y contador la llevan; lectura la consulta.

export type Cuenta = Tables<'cuentas'>
export type Tercero = Tables<'terceros'>
export type Periodo = Tables<'periodos'>
export type Parametro = Tables<'parametros_contables'>
export type ConfiguracionContable = Tables<'configuracion_contable'>
export type Naturaleza = Enums<'naturaleza_cuenta'>
export type FilaBalance = Database['public']['Functions']['balance_prueba']['Returns'][number]
export type FilaAuxiliar = Database['public']['Functions']['auxiliar_cuenta']['Returns'][number]
export type FilaBalanceTercero = Database['public']['Functions']['balance_terceros']['Returns'][number]
/** Tercero de un informe: cliente, proveedor, otro tercero o las líneas sin tercero */
export type TerceroInforme = { clase: FilaBalanceTercero['clase']; id: string | null }

/** «proveedor:uuid» ↔ { clase, id } (para llevar el tercero en la URL) */
export const terceroAParam = (t: TerceroInforme) => (t.clase === 'sin_tercero' ? 'sin_tercero' : `${t.clase}:${t.id}`)
export function terceroDeParam(valor: string | null): TerceroInforme | null {
  if (!valor) return null
  if (valor === 'sin_tercero') return { clase: 'sin_tercero', id: null }
  const [clase, id] = valor.split(':')
  return (clase === 'cliente' || clase === 'proveedor' || clase === 'tercero') && id ? { clase, id } : null
}
export type SaldoTercero = Database['public']['Functions']['saldos_por_tercero']['Returns'][number]

export const TIPOS_MANUALES = {
  CC: 'Comprobante contable',
  SI: 'Saldos iniciales',
} as const
export type TipoManual = keyof typeof TIPOS_MANUALES

/** Todos los tipos, incluidos los que generan los documentos (fase 2: movimientos de inventario) */
export const TIPOS_COMPROBANTE: Record<string, string> = {
  ...TIPOS_MANUALES,
  MI: 'Movimiento de inventario',
  RC: 'Recibo de caja',
  NC: 'Nota crédito',
  ND: 'Nota débito',
  CF: 'Cambio de forma de pago',
  CE: 'Comprobante de egreso',
  TR: 'Traslado de fondos',
  RA: 'Recibo de anticipo',
  GA: 'Gasto',
  DP: 'Depreciación',
  CI: 'Cierre del ejercicio',
}

/** Dónde se registra cada tipo automático: la app crea su comprobante al guardar el documento */
export const ORIGEN_TIPOS: Record<string, { donde: string; ruta: string }> = {
  MI: { donde: 'Movimientos: entradas, ventas y ajustes', ruta: '/movimientos' },
  RC: { donde: 'Cartera: abono a una venta a crédito', ruta: '/cartera' },
  NC: { donde: 'Cartera: abre la venta a crédito → Nota crédito', ruta: '/cartera' },
  ND: { donde: 'Cartera: abre la venta a crédito → Nota débito', ruta: '/cartera' },
  CF: { donde: 'Cartera: cambiar la forma de pago de una venta', ruta: '/cartera' },
  CE: { donde: 'Tesorería → Egresos', ruta: '/tesoreria?t=egresos' },
  TR: { donde: 'Tesorería → Traslados', ruta: '/tesoreria?t=traslados' },
  RA: { donde: 'Tesorería → Anticipos', ruta: '/tesoreria?t=anticipos' },
  GA: { donde: 'Tesorería → Gastos', ruta: '/tesoreria?t=gastos' },
  DP: { donde: 'Contabilidad → Activos fijos', ruta: '/contabilidad?t=activos' },
  CI: { donde: 'Contabilidad → Periodos: cierre del ejercicio', ruta: '/contabilidad?t=periodos' },
}

export const NIVELES: Record<number, string> = {
  1: 'Clase',
  2: 'Grupo',
  3: 'Cuenta',
  4: 'Subcuenta',
  5: 'Auxiliar',
}

export const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
]

/** CC-000012 */
export const etiquetaComprobante = (c: { tipo: string; numero: number }) =>
  `${c.tipo}-${String(c.numero).padStart(6, '0')}`

const valorContable = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
})

/** Valores contables: con centavos solo cuando los hay */
export const formatearValor = (valor: number) => valorContable.format(valor)

/** Fecha sin hora (YYYY-MM-DD) en formato corto */
export const formatearDia = (iso: string) =>
  new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium' }).format(new Date(`${iso}T00:00:00`))

export const contabilidadKeys = {
  all: ['contabilidad'] as const,
  configuracion: () => [...contabilidadKeys.all, 'configuracion'] as const,
  tipos: () => [...contabilidadKeys.all, 'tipos'] as const,
  cuentas: () => [...contabilidadKeys.all, 'cuentas'] as const,
  terceros: () => [...contabilidadKeys.all, 'terceros'] as const,
  parametros: () => [...contabilidadKeys.all, 'parametros'] as const,
  periodos: () => [...contabilidadKeys.all, 'periodos'] as const,
  comprobantes: (filtro: FiltroComprobantes) => [...contabilidadKeys.all, 'comprobantes', filtro] as const,
  comprobante: (id: string) => [...contabilidadKeys.all, 'comprobante', id] as const,
  balance: (desde: string, hasta: string) => [...contabilidadKeys.all, 'balance', desde, hasta] as const,
  balanceTerceros: (desde: string, hasta: string) => [...contabilidadKeys.all, 'balance-terceros', desde, hasta] as const,
  auxiliar: (cuenta: string, desde: string, hasta: string, tercero: string | null = null) =>
    [...contabilidadKeys.all, 'auxiliar', cuenta, desde, hasta, tercero] as const,
  conciliacion: () => [...contabilidadKeys.all, 'conciliacion'] as const,
  deMovimiento: (movimientoId: string) => [...contabilidadKeys.all, 'movimiento', movimientoId] as const,
}

function useInvalidar() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: contabilidadKeys.all })
}

// ---------------------------------------------------------------------
// Inventario contable (fase 2): comprobante de cada movimiento y conciliación
// ---------------------------------------------------------------------

/** Comprobantes ligados a un movimiento: el suyo (MI) y los de sus abonos, notas y cambios de forma de pago */
export function useComprobantesDeMovimiento(movimientoId: string, enabled = true) {
  return useQuery({
    queryKey: contabilidadKeys.deMovimiento(movimientoId),
    enabled: enabled && Boolean(movimientoId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('comprobantes')
        .select('id, tipo, numero, anulado_at, anula_id')
        .eq('movimiento_id', movimientoId)
        .order('created_at')
      if (error) throw error
      return data
    },
  })
}

/** Saldo contable del inventario contra el valor de las capas PEPS */
export function useConciliacionInventario() {
  return useQuery({
    queryKey: contabilidadKeys.conciliacion(),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('conciliacion_inventario')
      if (error) throw error
      return data[0] ?? null
    },
  })
}

export function useContabilizarPendientes() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('contabilizar_movimientos_pendientes')
      if (error) throw error
      return data
    },
    onSuccess: invalidar,
  })
}

// ---------------------------------------------------------------------
// Configuración y parámetros
// ---------------------------------------------------------------------
export function useConfiguracionContable() {
  return useQuery({
    queryKey: contabilidadKeys.configuracion(),
    queryFn: async () => {
      const { data, error } = await supabase.from('configuracion_contable').select('*').maybeSingle()
      if (error) throw error
      return data
    },
  })
}

/** Los tipos de comprobante de la base: manuales (CC, SI) y los que generan los documentos */
export function useTiposComprobante() {
  return useQuery({
    queryKey: contabilidadKeys.tipos(),
    queryFn: async () => {
      const { data, error } = await supabase.from('tipos_comprobante').select('*').order('codigo')
      if (error) throw error
      return data
    },
    staleTime: Infinity,
  })
}

export function useActualizarConfiguracion() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (cambios: TablesUpdate<'configuracion_contable'>) => {
      const { error } = await supabase.from('configuracion_contable').update(cambios).eq('id', true)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useParametros() {
  return useQuery({
    queryKey: contabilidadKeys.parametros(),
    queryFn: async () => {
      const { data, error } = await supabase.from('parametros_contables').select('*').order('cuenta')
      if (error) throw error
      return data
    },
  })
}

export function useActualizarParametro() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async ({ clave, cuenta }: { clave: string; cuenta: string }) => {
      const { error } = await supabase.from('parametros_contables').update({ cuenta }).eq('clave', clave)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

// ---------------------------------------------------------------------
// Plan de cuentas
// ---------------------------------------------------------------------
export function useCuentas() {
  return useQuery({
    queryKey: contabilidadKeys.cuentas(),
    staleTime: 60_000,
    queryFn: async () => {
      const { filas } = await traerTodo((desde, hasta) =>
        supabase.from('cuentas').select('*').order('codigo').range(desde, hasta),
      )
      return filas
    },
  })
}

/** Códigos de las cuentas que tienen subcuentas (no reciben movimientos) */
export function codigosConHijas(cuentas: Cuenta[]): Set<string> {
  return new Set(cuentas.map((c) => c.padre).filter((p): p is string => p !== null))
}

export function useCrearCuenta() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (cuenta: TablesInsert<'cuentas'>) => {
      const { error } = await supabase.from('cuentas').insert(cuenta)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useActualizarCuenta() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async ({ codigo, ...cambios }: TablesUpdate<'cuentas'> & { codigo: string }) => {
      const { error } = await supabase.from('cuentas').update(cambios).eq('codigo', codigo)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

// ---------------------------------------------------------------------
// Terceros: clientes, proveedores y otros (comerciantes, DIAN, bancos...)
// ---------------------------------------------------------------------
export function useTerceros(enabled = true) {
  return useQuery({
    queryKey: contabilidadKeys.terceros(),
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.from('terceros').select('*').order('nombre')
      if (error) throw error
      return data
    },
  })
}

export function useGuardarTercero() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async ({ id, ...datos }: TablesInsert<'terceros'>) => {
      const { error } = id
        ? await supabase.from('terceros').update(datos).eq('id', id)
        : await supabase.from('terceros').insert(datos)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export type ClaseTercero = 'cliente' | 'proveedor' | 'tercero'

/** Cualquiera de los tres tipos de tercero, para elegirlo en una línea del comprobante */
export interface OpcionTercero {
  clase: ClaseTercero
  id: string
  nombre: string
  documento: string | null
  activo: boolean
}

export const CLASES_TERCERO: Record<ClaseTercero, string> = {
  cliente: 'Cliente',
  proveedor: 'Proveedor',
  tercero: 'Otro tercero',
}

export function useOpcionesTercero(enabled = true) {
  return useQuery({
    queryKey: [...contabilidadKeys.terceros(), 'opciones'],
    enabled,
    queryFn: async (): Promise<OpcionTercero[]> => {
      const [clientes, proveedores, terceros] = await Promise.all([
        traerTodo((desde, hasta) =>
          supabase.from('clientes').select('id, nombre, documento, activo').order('nombre').order('id').range(desde, hasta),
        ),
        traerTodo((desde, hasta) =>
          supabase.from('proveedores').select('id, nombre, nit, activo').order('nombre').order('id').range(desde, hasta),
        ),
        traerTodo((desde, hasta) =>
          supabase.from('terceros').select('id, nombre, documento, activo').order('nombre').order('id').range(desde, hasta),
        ),
      ])
      return [
        ...clientes.filas.map((c) => ({ clase: 'cliente' as const, ...c })),
        ...proveedores.filas.map(({ nit, ...p }) => ({ clase: 'proveedor' as const, documento: nit, ...p })),
        ...terceros.filas.map((t) => ({ clase: 'tercero' as const, ...t })),
      ].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    },
  })
}

// ---------------------------------------------------------------------
// Periodos
// ---------------------------------------------------------------------
export function usePeriodos() {
  return useQuery({
    queryKey: contabilidadKeys.periodos(),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('periodos')
        .select('*')
        .order('anio', { ascending: false })
        .order('mes', { ascending: false })
      if (error) throw error
      return data
    },
  })
}

export function useCerrarPeriodo() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { p_anio: number; p_mes: number; p_forzar?: boolean }) => {
      const { error } = await supabase.rpc('cerrar_periodo', args)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useReabrirPeriodo() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { p_anio: number; p_mes: number; p_motivo: string }) => {
      const { error } = await supabase.rpc('reabrir_periodo', args)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

// ---------------------------------------------------------------------
// Comprobantes
// ---------------------------------------------------------------------
export interface FiltroComprobantes {
  desde: string
  hasta: string
  tipo: string
}

const SELECT_COMPROBANTE = `
  *,
  usuario:perfiles!comprobantes_usuario_id_fkey(nombre),
  movimiento:movimientos(id, numero, tipo),
  asientos(
    id, linea, cuenta, descripcion, debito, credito, cliente_id, proveedor_id, tercero_id,
    cuenta_info:cuentas(nombre),
    cliente:clientes(nombre, documento),
    proveedor:proveedores(nombre, nit),
    tercero:terceros(nombre, documento),
    cruces(id, valor, movimiento:movimientos(id, numero, tipo))
  )
` as const

/** Libro diario: los comprobantes de un período con sus líneas */
export function useComprobantes(filtro: FiltroComprobantes) {
  return useQuery({
    queryKey: contabilidadKeys.comprobantes(filtro),
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { filas, truncado } = await traerTodo((desde, hasta) => {
        let query = supabase
          .from('comprobantes')
          .select(SELECT_COMPROBANTE)
          .gte('fecha', filtro.desde)
          .lte('fecha', filtro.hasta)
          .order('fecha')
          .order('tipo')
          .order('numero')
          .order('linea', { referencedTable: 'asientos' })
        if (filtro.tipo) query = query.eq('tipo', filtro.tipo)
        return query.range(desde, hasta)
      }, 5_000)
      return { comprobantes: filas, truncado }
    },
  })
}

/** «CC-11», «cc 000011», «11» → tipo (si lo trae) y número de comprobante; null si no es un número */
export function parsearEtiquetaComprobante(texto: string): { tipo: string | null; numero: number } | null {
  const m = texto.trim().match(/^(?:([a-zA-Z]{2})[\s-]*)?0*(\d{1,9})$/)
  if (!m) return null
  return { tipo: m[1]?.toUpperCase() ?? null, numero: Number(m[2]) }
}

/** Comprobantes por su número, de cualquier fecha (para encontrarlos aunque no sean del período) */
export function useComprobantesPorNumero(busqueda: { tipo: string | null; numero: number } | null) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'por-numero', busqueda],
    enabled: Boolean(busqueda),
    queryFn: async () => {
      let query = supabase
        .from('comprobantes')
        .select(SELECT_COMPROBANTE)
        .eq('numero', busqueda!.numero)
        .order('fecha', { ascending: false })
        .order('linea', { referencedTable: 'asientos' })
        .limit(20)
      if (busqueda!.tipo) query = query.eq('tipo', busqueda!.tipo)
      const { data, error } = await query
      if (error) throw error
      return data
    },
  })
}

export type ComprobanteConLineas = NonNullable<ReturnType<typeof useComprobante>['data']>

export function useComprobante(id: string) {
  return useQuery({
    queryKey: contabilidadKeys.comprobante(id),
    enabled: Boolean(id),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('comprobantes')
        .select(SELECT_COMPROBANTE)
        .eq('id', id)
        .order('linea', { referencedTable: 'asientos' })
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      // El comprobante que lo anula, o el que este anula
      const [anulacion, original] = await Promise.all([
        supabase.from('comprobantes').select('id, tipo, numero').eq('anula_id', id).maybeSingle(),
        data.anula_id
          ? supabase.from('comprobantes').select('id, tipo, numero').eq('id', data.anula_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ])
      if (anulacion.error) throw anulacion.error
      if (original.error) throw original.error
      return { ...data, anulacion: anulacion.data, original: original.data }
    },
  })
}

export interface LineaComprobante {
  cuenta: string
  debito: number
  credito: number
  descripcion?: string
  cliente_id?: string
  proveedor_id?: string
  tercero_id?: string
  /** Ventas (1305) o entradas (2205) con las que se cruza la línea (migración 0036) */
  aplicaciones?: { movimiento_id: string; valor: number }[]
}

/** Ventas a crédito con saldo de un cliente, o entradas por pagar de un proveedor, para cruzarlas en un comprobante */
export function useFacturasPorCruzar(clase: 'cliente' | 'proveedor', terceroId: string, excluirComprobante?: string) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'por-cruzar', clase, terceroId, excluirComprobante ?? null],
    enabled: Boolean(terceroId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('facturas_por_cruzar', {
        p_clase: clase,
        p_tercero_id: terceroId,
        p_excluir_comprobante: excluirComprobante ?? null,
      })
      if (error) throw error
      return data
    },
  })
}

/** Comprobantes contables cruzados con una venta o una entrada */
export function useCrucesDe(movimientoId: string, enabled = true) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'cruces', movimientoId],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cruces')
        .select('id, valor, asiento:asientos(comprobante:comprobantes(id, tipo, numero, fecha, descripcion, anulado_at))')
        .eq('movimiento_id', movimientoId)
      if (error) throw error
      return data.filter((c) => c.asiento && !c.asiento.comprobante?.anulado_at)
    },
  })
}

export function useRegistrarComprobante() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { tipo: TipoManual; fecha: string; descripcion: string; lineas: LineaComprobante[] }) => {
      const { data, error } = await supabase.rpc('registrar_comprobante', {
        p_tipo: args.tipo,
        p_fecha: args.fecha,
        p_descripcion: args.descripcion,
        p_lineas: args.lineas as unknown as Database['public']['Functions']['registrar_comprobante']['Args']['p_lineas'],
      })
      if (error) throw error
      return data
    },
    onSuccess: invalidar,
  })
}

/** Edita un comprobante manual: fecha, descripción y líneas, conservando su número (migración 0030) */
export function useEditarComprobante() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { id: string; fecha: string; descripcion: string; lineas: LineaComprobante[] }) => {
      const { data, error } = await supabase.rpc('editar_comprobante', {
        p_id: args.id,
        p_fecha: args.fecha,
        p_descripcion: args.descripcion,
        p_lineas: args.lineas as unknown as Database['public']['Functions']['editar_comprobante']['Args']['p_lineas'],
      })
      if (error) throw error
      return data
    },
    onSuccess: invalidar,
  })
}

export function useAnularComprobante() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { p_id: string; p_motivo: string }) => {
      const { data, error } = await supabase.rpc('anular_comprobante', args)
      if (error) throw error
      return data
    },
    onSuccess: invalidar,
  })
}

// ---------------------------------------------------------------------
// Informes
// ---------------------------------------------------------------------
export function useBalancePrueba(desde: string, hasta: string) {
  return useQuery({
    queryKey: contabilidadKeys.balance(desde, hasta),
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { filas } = await traerTodo((d, h) =>
        supabase.rpc('balance_prueba', { p_desde: desde, p_hasta: hasta }).range(d, h),
      )
      return filas
    },
  })
}

/** Cada tercero de cada cuenta de último nivel, con sus saldos del período (migración 0031) */
export function useBalanceTerceros(desde: string, hasta: string, enabled: boolean) {
  return useQuery({
    queryKey: contabilidadKeys.balanceTerceros(desde, hasta),
    enabled,
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { filas } = await traerTodo((d, h) =>
        supabase.rpc('balance_terceros', { p_desde: desde, p_hasta: hasta }).range(d, h),
      )
      return filas
    },
  })
}

/** Movimientos de una cuenta con su saldo corrido; con un tercero, solo los suyos (su estado de cuenta) */
export function useAuxiliar(cuenta: string, desde: string, hasta: string, tercero: TerceroInforme | null = null) {
  return useQuery({
    queryKey: contabilidadKeys.auxiliar(cuenta, desde, hasta, tercero && terceroAParam(tercero)),
    enabled: Boolean(cuenta),
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { filas, truncado } = await traerTodo(
        (d, h) =>
          supabase
            .rpc('auxiliar_cuenta', {
              p_cuenta: cuenta,
              p_desde: desde,
              p_hasta: hasta,
              ...(tercero && { p_clase: tercero.clase, p_tercero_id: tercero.id }),
            })
            .range(d, h),
        10_000,
      )
      return { filas, truncado }
    },
  })
}

/** Saldo de cada tercero en una cuenta (y sus subcuentas) a una fecha: cuentas por cobrar, por pagar... */
export function useSaldosPorTercero(cuenta: string, hasta: string) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'saldos-tercero', cuenta, hasta],
    enabled: Boolean(cuenta && hasta),
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { filas } = await traerTodo((d, h) =>
        supabase.rpc('saldos_por_tercero', { p_cuenta: cuenta, p_hasta: hasta }).range(d, h),
      )
      return filas
    },
  })
}

// ---------------------------------------------------------------------
// Fase 5: estados financieros, activos fijos y cierres (migración 0026)
// ---------------------------------------------------------------------
export type FilaEstado = Database['public']['Functions']['estado_resultados']['Returns'][number]
export type ActivoFijo = Tables<'activos_fijos'>
export type ItemChecklist = Database['public']['Functions']['checklist_cierre']['Returns'][number]

export function useEstadoResultados(desde: string, hasta: string) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'resultados', desde, hasta],
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('estado_resultados', { p_desde: desde, p_hasta: hasta })
      if (error) throw error
      return data
    },
  })
}

export function useSituacionFinanciera(hasta: string) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'situacion', hasta],
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('situacion_financiera', { p_hasta: hasta })
      if (error) throw error
      return data
    },
  })
}

/** Activos fijos con lo depreciado (antes del arranque + en la aplicación) */
export function useActivosFijos() {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'activos'],
    queryFn: async () => {
      const [activos, deps] = await Promise.all([
        supabase.from('activos_fijos').select('*').order('fecha_compra'),
        supabase.from('depreciaciones').select('activo_id, valor'),
      ])
      if (activos.error) throw activos.error
      if (deps.error) throw deps.error
      const depreciado = new Map<string, number>()
      for (const d of deps.data) depreciado.set(d.activo_id, (depreciado.get(d.activo_id) ?? 0) + d.valor)
      return activos.data.map((a) => ({ ...a, depreciado: a.depreciacion_inicial + (depreciado.get(a.id) ?? 0) }))
    },
  })
}

export type ActivoConDepreciacion = NonNullable<ReturnType<typeof useActivosFijos>['data']>[number]

export function useGuardarActivo() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async ({ id, ...datos }: TablesInsert<'activos_fijos'>) => {
      const { error } = id
        ? await supabase.from('activos_fijos').update(datos).eq('id', id)
        : await supabase.from('activos_fijos').insert(datos)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

export function useDepreciarMes() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { p_anio: number; p_mes: number }) => {
      const { data, error } = await supabase.rpc('depreciar_mes', args)
      if (error) throw error
      return data
    },
    onSuccess: invalidar,
  })
}

export function useChecklistCierre(anio: number, mes: number, enabled = true) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'checklist', anio, mes],
    enabled,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('checklist_cierre', { p_anio: anio, p_mes: mes })
      if (error) throw error
      return data
    },
  })
}

export function useCierreAnual() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { p_anio: number }) => {
      const { data, error } = await supabase.rpc('cierre_anual', args)
      if (error) throw error
      return data
    },
    onSuccess: invalidar,
  })
}

export function useAnularCierreAnual() {
  const invalidar = useInvalidar()
  return useMutation({
    mutationFn: async (args: { p_anio: number; p_motivo: string }) => {
      const { error } = await supabase.rpc('anular_cierre_anual', args)
      if (error) throw error
    },
    onSuccess: invalidar,
  })
}

// ---------------------------------------------------------------------
// Fase 6: auxiliares de impuestos (migración 0027)
// ---------------------------------------------------------------------
export type BimestreIca = Database['public']['Functions']['base_ica']['Returns'][number]
export type RetencionAFavor = Database['public']['Functions']['retenciones_a_favor']['Returns'][number]

export function useBaseIca(anio: number) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'ica', anio],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('base_ica', { p_anio: anio })
      if (error) throw error
      return data
    },
  })
}

export function useRetencionesAFavor(desde: string, hasta: string) {
  return useQuery({
    queryKey: [...contabilidadKeys.all, 'retenciones', desde, hasta],
    placeholderData: (previo) => previo,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('retenciones_a_favor', { p_desde: desde, p_hasta: hasta })
      if (error) throw error
      return data
    },
  })
}
