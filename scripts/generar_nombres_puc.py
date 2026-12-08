"""Genera supabase/migrations/0033_nombres_puc.sql: los nombres oficiales del PUC para las cuentas que ya existían.

Uso: python scripts/generar_nombres_puc.py "Plan Unico de Cuentas PUC Colombia.xlsx" supabase/migrations/0033_nombres_puc.sql

Lee el Excel con el mismo código que generar_puc.py (nombres normalizados y con tildes).
"""
import os
import runpy
import sys
import tempfile

origen, destino = sys.argv[1], sys.argv[2]
with tempfile.TemporaryDirectory() as carpeta:
    sys.argv = ['generar_puc.py', origen, os.path.join(carpeta, 'descartar.sql')]
    cuentas = runpy.run_path(os.path.join(os.path.dirname(__file__), 'generar_puc.py'))['cuentas']

lit = lambda s: "'" + s.replace("'", "''") + "'"
valores = ',\n'.join(f'  ({lit(c)}, {lit(n)})' for c, n, _nat, _t in cuentas)

sql = f"""-- =====================================================================
-- 0033: nombres oficiales del PUC y cuentas propias de la app
--
-- 1. La app usaba tres subcuentas de 5195 Diversos con otro significado:
--      519535 Faltantes de inventario   (PUC: Combustibles y lubricantes)
--      519540 Garantías a clientes      (PUC: Envases y empaques)
--      519545 Obsequios y muestras      (PUC: Taxis y buses)
--    Esos conceptos pasan a auxiliares de las subcuentas del PUC que les
--    corresponden:
--      faltantes de inventario  → 53159501 (5315 Gastos extraordinarios, 531595 Otros)
--      garantías a clientes     → 52959501 (5295 Diversos de ventas, 529595 Otros)
--      obsequios y muestras     → 52356001 (5235 Servicios, 523560 Propaganda y publicidad)
--    Los asientos automáticos (comprobantes MI de los ajustes de inventario)
--    se trasladan a la cuenta nueva; lo registrado a mano en esas cuentas se
--    queda donde está, porque ahí se registró a propósito. Si la subcuenta
--    del PUC ya tiene movimientos, se usa ella misma en vez del auxiliar.
-- 2. Toda cuenta cuyo código está en el PUC toma su nombre oficial. Las que
--    no están (240801 IVA generado, 240802 IVA descontable, 425095 Sobrantes
--    de inventario, auxiliares de cajas y bancos, los auxiliares de arriba)
--    conservan el suyo.
-- Se puede ejecutar más de una vez.
-- =====================================================================

create temp table _puc (codigo text primary key, nombre text) on commit drop;

insert into _puc (codigo, nombre) values
{valores};

do $$
declare
  v_cuenta record;
  v_nueva  text;
begin
  for v_cuenta in
    select * from (values
      ('519535', 'faltantes_inventario', '531595', 'Faltantes de inventario'),
      ('519540', 'garantias_clientes', '529595', 'Garantías a clientes'),
      ('519545', 'obsequios', '523560', 'Obsequios y muestras gratis')
    ) as x (vieja, clave, padre, nombre)
  loop
    if not exists (select 1 from public.cuentas where codigo = v_cuenta.padre) then
      raise exception 'Falta la cuenta % del PUC: ejecuta antes la migración 0032', v_cuenta.padre;
    end if;
    v_nueva := v_cuenta.padre || '01';
    if not exists (select 1 from public.cuentas where codigo = v_nueva) then
      if exists (select 1 from public.asientos where cuenta = v_cuenta.padre) then
        v_nueva := v_cuenta.padre;
      else
        insert into public.cuentas (codigo, nombre, naturaleza) values (v_nueva, v_cuenta.nombre, 'debito');
      end if;
    end if;

    update public.parametros_contables set cuenta = v_nueva where clave = v_cuenta.clave and cuenta = v_cuenta.vieja;
    update public.asientos a set cuenta = v_nueva
    from public.comprobantes c
    where c.id = a.comprobante_id and a.cuenta = v_cuenta.vieja and c.tipo = 'MI';
  end loop;

  update public.cuentas c set nombre = p.nombre
  from _puc p
  where p.codigo = c.codigo and c.nombre <> p.nombre;
end;
$$;
"""
open(destino, 'w', encoding='utf-8', newline='\n').write(sql)
print(len(cuentas), 'nombres del PUC')
