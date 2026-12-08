"""Genera supabase/migrations/0032_puc_completo.sql desde la pestaña PUC del Excel.

Uso: python scripts/generar_puc.py "Plan Unico de Cuentas PUC Colombia.xlsx" supabase/migrations/0032_puc_completo.sql
"""
import json
import re
import sys

import openpyxl

origen, destino = sys.argv[1], sys.argv[2]
wb = openpyxl.load_workbook(origen, read_only=True, data_only=True)
filas = [r for r in wb['PUC'].iter_rows(min_row=5, values_only=True) if r[0]]

# Palabras que el archivo trae sin tilde
TILDES = {
    'satelites': 'satélites', 'acuatica': 'acuática', 'alcoholicas': 'alcohólicas', 'aromaticas': 'aromáticas', 'artistica': 'artística', 'botanicos': 'botánicos', 'calculo': 'cálculo', 'carnicos': 'cárnicos', 'cientificas': 'científicas', 'cientifico': 'científico', 'civicas': 'cívicas', 'domestica': 'doméstica', 'electricas': 'eléctricas', 'electrodomesticos': 'electrodomésticos', 'especifica': 'específica', 'espectaculos': 'espectáculos', 'etilico': 'etílico', 'fotografia': 'fotografía', 'hidraulica': 'hidráulica', 'mercancia': 'mercancía', 'odontologico': 'odontológico', 'optico': 'óptico', 'ortopedicos': 'ortopédicos', 'periodicos': 'periódicos', 'quirurgico': 'quirúrgico', 'quirurgicos': 'quirúrgicos', 'regalias': 'regalías', 'revisoria': 'revisoría', 'tejeduria': 'tejeduría', 'telefonia': 'telefonía', 'telefonos': 'teléfonos', 'termica': 'térmica', 'turistico': 'turístico', 'viaticos': 'viáticos', 'cria': 'cría', 
    'credito': 'crédito', 'articulos': 'artículos', 'articulo': 'artículo', 'maquinas': 'máquinas', 'maquina': 'máquina', 'fabrica': 'fábrica', 'fabricas': 'fábricas', 'politica': 'política', 'politicas': 'políticas', 'logistica': 'logística', 'ceramica': 'cerámica', 'ceramicas': 'cerámicas', 'practicas': 'prácticas', 'opticos': 'ópticos', 'optica': 'óptica', 'acustica': 'acústica', 'termico': 'térmico', 'publicitarios': 'publicitarios', 'domesticos': 'domésticos', 'domestico': 'doméstico', 'hidrocarburos': 'hidrocarburos', 'calzado': 'calzado', 'tabaco': 'tabaco', 'farmacos': 'fármacos', 'cosmeticos': 'cosméticos', 'pagina': 'página', 'textiles': 'textiles', 'lacteos': 'lácteos', 'carbon': 'carbón', 'organico': 'orgánico', 'sintetico': 'sintético', 'sinteticos': 'sintéticos', 'neumaticos': 'neumáticos', 'electricidad': 'electricidad', 'aeronauticas': 'aeronáuticas', 'aereas': 'aéreas', 'aeronaves': 'aeronaves', 'turistica': 'turística', 'informatica': 'informática', 'grafico': 'gráfico', 'raices': 'raíces', 'jabon': 'jabón', 'algodon': 'algodón', 'cuero': 'cuero', 'region': 'región', 'arbol': 'árbol', 'arboles': 'árboles', 'unicamente': 'únicamente', 'deposito': 'depósito', 'patentes': 'patentes', 'credito': 'crédito', 'creditos': 'créditos', 'debito': 'débito', 'debitos': 'débitos', 'deposito': 'depósito',
    'depositos': 'depósitos', 'titulos': 'títulos', 'titulo': 'título', 'maritimo': 'marítimo', 'maritimos': 'marítimos',
    'energeticos': 'energéticos', 'electricos': 'eléctricos', 'electrico': 'eléctrico', 'electrica': 'eléctrica',
    'tesoreria': 'tesorería', 'mercancias': 'mercancías', 'compañias': 'compañías', 'compania': 'compañía',
    'companias': 'compañías', 'garantias': 'garantías', 'garantia': 'garantía', 'telefono': 'teléfono',
    'vehiculos': 'vehículos', 'vehiculo': 'vehículo', 'aereo': 'aéreo', 'aerea': 'aérea', 'aereos': 'aéreos',
    'publicos': 'públicos', 'publico': 'público', 'publica': 'pública', 'publicas': 'públicas', 'economico': 'económico',
    'economicos': 'económicos', 'economica': 'económica', 'medico': 'médico', 'medicos': 'médicos',
    'tecnicos': 'técnicos', 'tecnico': 'técnico', 'tecnica': 'técnica', 'tecnicas': 'técnicas', 'categoria': 'categoría',
    'propositos': 'propósitos', 'proposito': 'propósito', 'maquinaria': 'maquinaria', 'metodo': 'método',
    'periodo': 'período', 'periodos': 'períodos', 'ultimo': 'último', 'minimo': 'mínimo', 'maximo': 'máximo',
    'unico': 'único', 'unica': 'única', 'basicos': 'básicos', 'basico': 'básico', 'quimicos': 'químicos',
    'quimica': 'química', 'quimicas': 'químicas', 'farmaceuticos': 'farmacéuticos', 'plasticos': 'plásticos',
    'plastico': 'plástico', 'metalicos': 'metálicos', 'metalicas': 'metálicas', 'agricolas': 'agrícolas',
    'agricola': 'agrícola', 'petroleo': 'petróleo', 'automoviles': 'automóviles', 'cafe': 'café', 'organos': 'órganos',
    'aridos': 'áridos', 'graficas': 'gráficas', 'grafica': 'gráfica', 'graficos': 'gráficos', 'musica': 'música',
    'artisticas': 'artísticas', 'turisticos': 'turísticos', 'deposito.': 'depósito.', 'computo': 'cómputo',
    'computacion': 'computación', 'telecomunicacion': 'telecomunicación', 'via': 'vía', 'vias': 'vías',
    'dias': 'días', 'acciones': 'acciones', 'interes': 'interés', 'intereses': 'intereses', 'ingles': 'inglés',
    'utiles': 'útiles', 'util': 'útil', 'pagina': 'página', 'paginas': 'páginas', 'regimen': 'régimen',
    'gravamenes': 'gravámenes', 'gravamen': 'gravamen', 'transito': 'tránsito', 'cesantias': 'cesantías',
    'mantenimiento': 'mantenimiento', 'sobretasas': 'sobretasas', 'patrimonio': 'patrimonio', 'perdida': 'pérdida',
    'perdidas': 'pérdidas', 'deficit': 'déficit', 'superavit': 'superávit', 'categorias': 'categorías',
    'tecnologia': 'tecnología', 'tecnologias': 'tecnologías', 'energia': 'energía', 'mineria': 'minería',
    'ganaderia': 'ganadería', 'pesqueria': 'pesquería', 'industria': 'industria', 'carpinteria': 'carpintería',
    'hoteleria': 'hotelería', 'auditoria': 'auditoría', 'asesoria': 'asesoría', 'asesorias': 'asesorías',
    'consultoria': 'consultoría', 'compraventa': 'compraventa', 'sociedades': 'sociedades', 'anonimas': 'anónimas',
    'garantia.': 'garantía.', 'credito.': 'crédito.', 'extraccion': 'extracción', 'mas': 'más', 'aun': 'aún',
    'envio': 'envío', 'envios': 'envíos', 'cargue': 'cargue', 'pais': 'país', 'paises': 'países',
    'exito': 'éxito', 'analisis': 'análisis', 'diseno': 'diseño', 'educacion': 'educación', 'lineas': 'líneas',
    'linea': 'línea', 'vehiculos.': 'vehículos.', 'tarifa': 'tarifa', 'ventas': 'ventas', 'credito,': 'crédito,',
    'fisica': 'física', 'fisicas': 'físicas', 'fisico': 'físico', 'fisicos': 'físicos', 'juridicas': 'jurídicas',
    'juridica': 'jurídica', 'juridicos': 'jurídicos', 'medicas': 'médicas', 'medica': 'médica', 'clinicas': 'clínicas',
    'clinica': 'clínica', 'odontologicos': 'odontológicos', 'cientificos': 'científicos', 'cientifica': 'científica',
    'academicos': 'académicos', 'deportivos': 'deportivos', 'organicos': 'orgánicos', 'geologicas': 'geológicas',
    'hidraulicas': 'hidráulicas', 'termicas': 'térmicas', 'telefonicas': 'telefónicas', 'telefonico': 'telefónico',
    'telegrafo': 'telégrafo', 'cinematograficas': 'cinematográficas', 'fotograficos': 'fotográficos',
    'fotografico': 'fotográfico', 'oleos': 'óleos', 'parafiscales': 'parafiscales', 'nomina': 'nómina',
    'catalogo': 'catálogo', 'catalogos': 'catálogos', 'automaticos': 'automáticos', 'electronicos': 'electrónicos',
    'electronico': 'electrónico', 'electronica': 'electrónica', 'mecanicos': 'mecánicos', 'mecanica': 'mecánica',
    'acueducto': 'acueducto', 'cuotas': 'cuotas', 'oficina': 'oficina', 'plantaciones': 'plantaciones',
    'semovientes': 'semovientes', 'tramite': 'trámite', 'tramites': 'trámites', 'deposito,': 'depósito,',
    'proposito.': 'propósito.', 'basica': 'básica', 'basicas': 'básicas', 'minimos': 'mínimos', 'cobertura': 'cobertura',
}


def con_tildes(palabra: str) -> str:
    base = palabra.lower()
    if base in TILDES:
        return TILDES[base]
    # -ería / -erías llevan tilde (joyería, ferretería), salvo materia, feria...
    if re.fullmatch(r'.+er[ií]as?', base) and base not in ('materia', 'materias', 'feria', 'ferias', 'arteria', 'arterias', 'bacteria', 'miseria'):
        return re.sub(r'er[ií]a(s?)$', r'ería\1', base)
    # Toda palabra terminada en -cion / -sion lleva tilde (las plurales -ciones no)
    for fin, nuevo in (('cion', 'ción'), ('sion', 'sión')):
        if base.endswith(fin) and len(base) > 4:
            return base[: -len(fin)] + nuevo
    return base


def nombre_normal(nombre: str) -> str:
    partes = re.split(r'(\([^)]*\))', nombre.strip())
    salida = []
    for p in partes:
        if p.startswith('('):
            dentro = p[1:-1]
            # Siglas (C.D.T., TIDIS, DB, CR) quedan en mayúsculas; palabras normales en minúscula
            salida.append(p if ('.' in dentro or len(dentro) <= 5) else '(' + con_tildes(dentro) + ')')
        else:
            salida.append(re.sub(r"[A-Za-zÁÉÍÓÚÑáéíóúñ]+", lambda m: con_tildes(m.group(0)), p))
    texto = re.sub(r'\s+', ' ', ''.join(salida)).strip()
    return texto[:1].upper() + texto[1:]


# Cuentas que exigen tercero: deudores, obligaciones financieras, proveedores, cuentas por pagar,
# obligaciones laborales y otros pasivos (anticipos). Las provisiones (1399) no.
def exige_tercero(codigo: str) -> bool:
    return len(codigo) >= 4 and codigo[:2] in ('13', '21', '22', '23', '25', '28') and not codigo.startswith('1399')


cuentas = []
omitidas = {'rango': 0, 'inflacion': 0}
for codigo, nombre, _nivel, _clase, _grupo, _cuenta, naturaleza, nota in filas:
    codigo = str(codigo).strip()
    if not re.fullmatch(r'[1-9]([0-9]|[0-9]{3}|[0-9]{5}|[0-9]{7}|[0-9]{9})?', codigo):
        omitidas['rango'] += 1
        continue
    if nota and 'inflaci' in str(nota).lower():
        omitidas['inflacion'] += 1
        continue
    nat = 'debito' if str(naturaleza).strip().lower().startswith('d') else 'credito'
    cuentas.append((codigo, nombre_normal(str(nombre)), nat, exige_tercero(codigo)))

cuentas.sort(key=lambda c: (len(c[0]), c[0]))
lit = lambda s: "'" + s.replace("'", "''") + "'"
valores = ',\n'.join(
    f"  ({lit(c)}, {lit(n)}, '{nat}', {'true' if t else 'false'})" for c, n, nat, t in cuentas
)

sql = f"""-- =====================================================================
-- 0032: Plan Único de Cuentas completo (Decreto 2650 de 1993)
--
-- Carga las clases, grupos, cuentas y subcuentas del PUC para comerciantes
-- ({len(cuentas)} cuentas). No se cargan los rangos libres ("126001 a 126098":
-- cada empresa los crea si los necesita) ni las subcuentas 99 de ajustes por
-- inflación (eliminados desde 2007).
--
-- Reglas para no dañar lo que ya está contabilizado:
--   - Las cuentas que ya existen conservan su nombre, naturaleza y si
--     exigen tercero (algunos códigos los usa la app con otro nombre, p. ej.
--     519535 Faltantes de inventario, que en el PUC es Combustibles).
--   - No se crean subcuentas bajo una cuenta en uso: con movimientos, en los
--     parámetros de los asientos automáticos, en categorías de gasto, gastos,
--     activos fijos, cajas y bancos o egresos. Esa cuenta dejaría de ser de
--     último nivel y ya no podría recibir movimientos. Sus subcuentas del PUC
--     (y las que cuelgan de ellas) se omiten y se listan en un aviso.
--   - Las nuevas de deudores (13), obligaciones financieras (21), proveedores
--     (22), cuentas por pagar (23), obligaciones laborales (25) y otros
--     pasivos (28) exigen tercero.
--
-- Cajas nuevas: con el PUC la 110510 es "Cajas menores", así que cada caja
-- nueva es un auxiliar suyo (11051001, 11051002...), como los bancos bajo la
-- 111005. Si la 110510 ya la usa una caja, siguen yendo bajo la 1105.
-- =====================================================================

create temp table _puc (codigo text primary key, nombre text, naturaleza public.naturaleza_cuenta, exige_tercero boolean)
on commit drop;

insert into _puc (codigo, nombre, naturaleza, exige_tercero) values
{valores};

do $$
declare
  v_puc       record;
  v_padre     text;
  v_creadas   integer := 0;
  v_omitidas  text[] := '{{}}';
begin
  for v_puc in select * from _puc order by char_length(codigo), codigo loop
    continue when exists (select 1 from public.cuentas where codigo = v_puc.codigo);
    v_padre := public.padre_cuenta(v_puc.codigo);
    -- El padre no existe: se omitió (en uso o descendiente de una en uso)
    continue when v_padre is not null and not exists (select 1 from public.cuentas where codigo = v_padre);
    if v_padre is not null and (
         exists (select 1 from public.asientos where cuenta = v_padre)
      or exists (select 1 from public.parametros_contables where cuenta = v_padre)
      or exists (select 1 from public.categorias_gasto where cuenta = v_padre)
      or exists (select 1 from public.gastos where cuenta = v_padre)
      or exists (select 1 from public.activos_fijos where cuenta = v_padre)
      or exists (select 1 from public.cuentas_tesoreria where cuenta = v_padre)
      or exists (select 1 from public.egresos where cuenta_contrapartida = v_padre)
    ) then
      if not v_padre = any(v_omitidas) then
        v_omitidas := v_omitidas || v_padre;
      end if;
      continue;
    end if;
    insert into public.cuentas (codigo, nombre, naturaleza, exige_tercero)
    values (v_puc.codigo, v_puc.nombre, v_puc.naturaleza, v_puc.exige_tercero);
    v_creadas := v_creadas + 1;
  end loop;

  raise notice 'PUC: % cuentas nuevas', v_creadas;
  if array_length(v_omitidas, 1) > 0 then
    raise notice 'Sin subcuentas del PUC por estar en uso: %', array_to_string(v_omitidas, ', ');
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Crear una caja o una cuenta bancaria (cajas bajo 110510 Cajas menores)
-- ---------------------------------------------------------------------
create or replace function public.crear_cuenta_tesoreria(
  p_nombre        text,
  p_tipo          text,
  p_banco         text default null,
  p_numero_cuenta text default null,
  p_cuenta        text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_padre  text := case p_tipo when 'banco' then '111005' when 'caja' then '110510' end;
  v_cuenta text := nullif(btrim(p_cuenta), '');
  v_paso   integer := 1;
  v_sufijo integer;
  v_id     uuid;
begin
  if not public.lleva_contabilidad() then
    raise exception 'Solo un administrador o la contadora crean cajas y cuentas bancarias' using errcode = '42501';
  end if;
  if v_padre is null then
    raise exception 'Tipo inválido: caja o banco';
  end if;
  if char_length(btrim(coalesce(p_nombre, ''))) < 2 then
    raise exception 'Escribe el nombre';
  end if;
  -- Sin la 110510 libre (no existe, o ya la usa una caja o tiene movimientos), las cajas van bajo la 1105
  if p_tipo = 'caja' and (
       not exists (select 1 from public.cuentas where codigo = '110510')
    or exists (select 1 from public.cuentas_tesoreria where cuenta = '110510')
    or exists (select 1 from public.asientos where cuenta = '110510')
  ) then
    v_padre := '1105';
    v_paso := 5;
  end if;

  if v_cuenta is null then
    -- Auxiliar nuevo: el siguiente código libre bajo la cuenta padre
    select coalesce(max(right(codigo, 2)::integer), 0) + v_paso into v_sufijo
    from public.cuentas
    where padre = v_padre;
    if v_sufijo > 99 then
      raise exception 'No quedan códigos libres bajo la cuenta %', v_padre;
    end if;
    v_cuenta := v_padre || lpad(v_sufijo::text, 2, '0');
    insert into public.cuentas (codigo, nombre, naturaleza)
    values (v_cuenta, left(btrim(p_nombre), 120), 'debito');
  else
    if not exists (select 1 from public.cuentas where codigo = v_cuenta and activa) or not public.cuenta_es_hoja(v_cuenta) then
      raise exception 'La cuenta % no existe o no es de último nivel', v_cuenta;
    end if;
    if v_cuenta not like '11%' then
      raise exception 'Una caja o un banco va en una cuenta del grupo 11 (disponible)';
    end if;
  end if;

  insert into public.cuentas_tesoreria (nombre, tipo, cuenta, banco, numero_cuenta)
  values (btrim(p_nombre), p_tipo, v_cuenta, nullif(btrim(p_banco), ''), nullif(btrim(p_numero_cuenta), ''))
  returning id into v_id;
  return v_id;
end;
$$;
"""
open(destino, 'w', encoding='utf-8', newline='\n').write(sql)
print(len(cuentas), 'cuentas;', 'omitidas', omitidas)
