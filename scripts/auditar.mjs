#!/usr/bin/env node
/**
 * Consultas de auditoría contra la base de datos de producción, con un usuario de rol "Solo lectura":
 * ve todo (incluidos costos y contabilidad) y la base de datos no le deja modificar nada.
 *
 * Credenciales en .env.local (no se sube al repositorio). El inicio de sesión de Supabase tiene CAPTCHA, así que
 * se usa el token de una sesión iniciada en el navegador (la renovación no pide CAPTCHA):
 *   AUDITOR_REFRESH_TOKEN=...   ← "refresh_token" de la sesión del auditor (ver README)
 * Cada uso lo renueva y guarda el nuevo en .env.local (el anterior deja de servir).
 * Sin CAPTCHA también sirve AUDITOR_EMAIL y AUDITOR_PASSWORD.
 *
 * Uso:
 *   node scripts/auditar.mjs "cuentas?select=codigo,nombre&codigo=like.5195*"
 *   node scripts/auditar.mjs rpc/balance_prueba '{"p_desde":"2026-12-01","p_hasta":"2026-12-31"}'
 */
import { readFileSync, writeFileSync } from 'node:fs'

const archivoLocal = new URL('../.env.local', import.meta.url)
const env = Object.fromEntries(
  ['.env', '.env.local'].flatMap((archivo) => {
    try {
      return readFileSync(new URL(`../${archivo}`, import.meta.url), 'utf8')
        .split(/\r?\n/)
        .map((l) => l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/))
        .filter(Boolean)
        .map(([, k, v]) => [k, v.replace(/^["']|["']$/g, '')])
    } catch {
      return []
    }
  }),
)

const url = env.VITE_SUPABASE_URL
const anon = env.VITE_SUPABASE_ANON_KEY
if (!url || !anon) throw new Error('Faltan VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY')
if (!env.AUDITOR_REFRESH_TOKEN && !(env.AUDITOR_EMAIL && env.AUDITOR_PASSWORD)) {
  throw new Error('Falta AUDITOR_REFRESH_TOKEN (o AUDITOR_EMAIL y AUDITOR_PASSWORD) en .env.local')
}

const [ruta, cuerpo] = process.argv.slice(2)
if (!ruta) throw new Error('Indica la consulta: tabla?filtros o rpc/funcion')
// Solo consultas: las funciones que registran o cambian algo no se llaman (además, el rol no podría)
if (/^rpc\/(registrar|anular|editar|pagar|crear|cerrar|reabrir|guardar|recibir|cancelar|definir|aplicar|importar|conciliar|depreciar|confirmar|cambiar|convertir|agregar)/.test(ruta)) {
  throw new Error('Este script solo consulta: esa función modifica datos')
}

const conToken = Boolean(env.AUDITOR_REFRESH_TOKEN)
const sesion = await fetch(`${url}/auth/v1/token?grant_type=${conToken ? 'refresh_token' : 'password'}`, {
  method: 'POST',
  headers: { apikey: anon, 'Content-Type': 'application/json' },
  body: JSON.stringify(
    conToken ? { refresh_token: env.AUDITOR_REFRESH_TOKEN } : { email: env.AUDITOR_EMAIL, password: env.AUDITOR_PASSWORD },
  ),
}).then((r) => r.json())
if (!sesion.access_token) throw new Error(`No se pudo iniciar sesión: ${sesion.error_description ?? sesion.msg ?? JSON.stringify(sesion)}`)
// El token de renovación es de un solo uso: se guarda el nuevo para la próxima vez
if (conToken && sesion.refresh_token) {
  const local = readFileSync(archivoLocal, 'utf8')
  writeFileSync(archivoLocal, local.replace(/^AUDITOR_REFRESH_TOKEN=.*$/m, `AUDITOR_REFRESH_TOKEN=${sesion.refresh_token}`))
}
const rol = await fetch(`${url}/rest/v1/perfiles?select=rol&id=eq.${sesion.user.id}`, {
  headers: { apikey: anon, Authorization: `Bearer ${sesion.access_token}` },
}).then((r) => r.json())
// Salvaguarda: este script solo se usa con un usuario de solo lectura
if (rol[0]?.rol !== 'lectura') throw new Error(`El usuario de auditoría debe tener el rol Solo lectura (tiene: ${rol[0]?.rol ?? 'ninguno'})`)

const respuesta = await fetch(`${url}/rest/v1/${ruta}`, {
  method: ruta.startsWith('rpc/') ? 'POST' : 'GET',
  headers: { apikey: anon, Authorization: `Bearer ${sesion.access_token}`, 'Content-Type': 'application/json' },
  body: ruta.startsWith('rpc/') ? (cuerpo ?? '{}') : undefined,
})
const datos = await respuesta.json()
console.log(JSON.stringify(datos, null, 2))
if (!respuesta.ok) process.exit(1)
