import { CheckCircle2, CornerDownRight, Scale, TriangleAlert } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { EstadoVacio } from '@/components/ui/EstadoVacio'
import { RangoFechas } from '@/features/reportes/components/RangoFechas'
import { Cifra, Reporte, TablaReporte, type Columna } from '@/features/reportes/components/TablaReporte'
import { describirRango, rangoEsteMes, type Rango } from '@/features/reportes/rangos'
import { tablaDesdeColumnas } from '@/lib/exportar'
import { NIVELES, formatearValor, terceroAParam, useBalancePrueba, useBalanceTerceros, type TerceroInforme } from '../api'
import { deCuenta, detallarTerceros, type Fila } from '../balanceTerceros'

const SANGRIA = ['', 'pl-0', 'pl-3', 'pl-6', 'pl-9', 'pl-12']

/** Balance de prueba: saldos de todas las cuentas; débitos y créditos deben ser iguales */
export function TabBalance() {
  const [, setParams] = useSearchParams()
  const [rango, setRango] = useState<Rango>(rangoEsteMes)
  const [nivel, setNivel] = useState(5)
  const [detallar, setDetallar] = useState(false)
  const [busqueda, setBusqueda] = useState('')
  const termino = useDeferredValue(busqueda)
  const { data = [], isLoading, error } = useBalancePrueba(rango.desde, rango.hasta)
  const terceros = useBalanceTerceros(rango.desde, rango.hasta, detallar)

  const filas = useMemo(() => {
    const cuentas = data.filter((f) => f.nivel <= nivel).map(deCuenta)
    return detallar ? detallarTerceros(cuentas, terceros.data ?? [], termino) : cuentas
  }, [data, nivel, detallar, terceros.data, termino])
  // Las clases suman todo: de ahí salen los totales (sumar todas las filas contaría doble)
  const clases = data.filter((f) => f.nivel === 1)
  const debitos = clases.reduce((s, f) => s + Number(f.debitos), 0)
  const creditos = clases.reduce((s, f) => s + Number(f.creditos), 0)
  const cuadra = Math.round((debitos - creditos) * 100) === 0

  const verAuxiliar = (codigo: string, tercero: TerceroInforme | null = null) =>
    setParams({
      t: 'auxiliar',
      cuenta: codigo,
      desde: rango.desde,
      hasta: rango.hasta,
      ...(tercero && { tercero: terceroAParam(tercero) }),
    })

  const columnas: Columna<Fila>[] = [
    {
      titulo: 'Código',
      valor: (f) => (f.tercero ? (f.documento ?? '') : f.codigo),
      mostrar: (f) =>
        f.tercero ? (
          <span className="text-xs text-slate-500">{f.documento}</span>
        ) : (
          <button onClick={() => verAuxiliar(f.codigo)} className="font-mono hover:text-brand-cyan" title="Ver auxiliar">
            {f.codigo}
          </button>
        ),
      className: 'whitespace-nowrap text-slate-200',
    },
    {
      titulo: 'Cuenta',
      valor: (f) => (f.tercero ? `    ${f.nombre}` : f.nombre),
      mostrar: (f) =>
        f.tercero ? (
          <button
            onClick={() => verAuxiliar(f.codigo, f.tercero)}
            className={`flex items-center gap-1.5 pl-6 text-left hover:text-brand-cyan ${
              f.tercero.clase === 'sin_tercero' ? 'text-amber-400' : 'text-slate-300'
            }`}
            title={`Movimientos de ${f.nombre} en la ${f.codigo}`}
          >
            <CornerDownRight className="size-3.5 shrink-0 text-slate-500" />
            {f.nombre}
          </button>
        ) : (
          <span className={`${SANGRIA[f.nivel]} block ${f.nivel <= 2 ? 'font-semibold text-slate-100' : ''}`}>
            {f.nombre}
          </span>
        ),
    },
    { titulo: 'Saldo anterior', valor: (f) => f.saldo_inicial, mostrar: (f) => formatearValor(f.saldo_inicial), numerica: true },
    { titulo: 'Débitos', valor: (f) => f.debitos, mostrar: (f) => formatearValor(f.debitos), numerica: true },
    { titulo: 'Créditos', valor: (f) => f.creditos, mostrar: (f) => formatearValor(f.creditos), numerica: true },
    {
      titulo: 'Saldo final',
      valor: (f) => f.saldo_final,
      mostrar: (f) => <span className={f.saldo_final < 0 ? 'text-amber-400' : ''}>{formatearValor(f.saldo_final)}</span>,
      numerica: true,
    },
  ]

  return (
    <Reporte
      titulo={detallar ? 'Balance de prueba por tercero' : 'Balance de prueba'}
      subtitulo={`${describirRango(rango)} · hasta ${NIVELES[nivel]?.toLowerCase()}`}
      cargando={isLoading || (detallar && terceros.isLoading)}
      error={error ?? terceros.error}
      puedeExportar={filas.length > 0}
      exportar={() => ({
        archivo: `balance_prueba${detallar ? '_terceros' : ''}_${rango.desde}_a_${rango.hasta}`,
        ...tablaDesdeColumnas(columnas, filas),
      })}
      filtros={
        <>
          <RangoFechas valor={rango} onChange={setRango} />
          <label className="text-xs text-slate-400">
            Detalle hasta
            <select value={nivel} onChange={(e) => setNivel(Number(e.target.value))} className="input mt-1 w-40">
              {Object.entries(NIVELES).map(([n, label]) => (
                <option key={n} value={n}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-300">
            <input
              type="checkbox"
              checked={detallar}
              onChange={(e) => setDetallar(e.target.checked)}
              className="size-4 accent-brand-accent"
            />
            Detallar terceros
          </label>
          {detallar && (
            <label className="text-xs text-slate-400">
              Buscar tercero
              <input
                type="search"
                value={busqueda}
                onChange={(e) => setBusqueda(e.target.value)}
                placeholder="Nombre o NIT"
                className="input mt-1 w-52"
              />
            </label>
          )}
        </>
      }
      resumen={
        data.length > 0 && (
          <>
            <Cifra label="Débitos del período" valor={formatearValor(debitos)} />
            <Cifra label="Créditos del período" valor={formatearValor(creditos)} />
            <Cifra
              label="Cuadre"
              valor={cuadra ? 'Cuadrado' : `Diferencia ${formatearValor(Math.abs(debitos - creditos))}`}
              icono={cuadra ? CheckCircle2 : TriangleAlert}
              tono={cuadra ? 'bg-emerald-500/15 text-emerald-400' : 'bg-red-500/15 text-red-400'}
            />
            <Cifra label="Cuentas con movimiento" valor={data.filter((f) => f.nivel === 5 || !data.some((h) => h.codigo !== f.codigo && h.codigo.startsWith(f.codigo))).length} />
          </>
        )
      }
    >
      {filas.length === 0 ? (
        <EstadoVacio
          icono={Scale}
          titulo={termino ? 'Ningún tercero coincide con la búsqueda' : 'Sin saldos ni movimientos en este período'}
          compacto
        />
      ) : (
        <TablaReporte columnas={columnas} filas={filas} clave={(f) => f.clave} vacio="" />
      )}
    </Reporte>
  )
}
