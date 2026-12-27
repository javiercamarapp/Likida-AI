#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// Siembra de las dos flotas demo («Demo transportes» y «Demo flota regional»).
//
//   node scripts/demo/flotas-demo/sembrar.mjs local [--flota A|B]
//       Aplica en la pila LOCAL (solo loopback). Crea los usuarios en Auth con la
//       API de administración local y corre el SQL con psql (ON_ERROR_STOP).
//       Variables: SUPABASE_SERVICE_ROLE_KEY (obligatoria), SUPABASE_URL
//       (def. http://127.0.0.1:65421), DEMO_DATABASE_URL (def. postgres local :65422).
//
//   node scripts/demo/flotas-demo/sembrar.mjs produccion --salida <carpeta>
//       NO toca ninguna base: escribe el respaldo, la siembra, la reversa y
//       aplicar-produccion.sh para que Javier lo corra a mano.
//
//   node scripts/demo/flotas-demo/sembrar.mjs resumen
//       Imprime los conteos por tabla de cada flota (sin base).
// ═══════════════════════════════════════════════════════════════════════════

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { flotasDelEntorno } from './flotas.mjs';
import { generarFlota } from './generador.mjs';
import { sqlSiembra, sqlRespaldo, sqlReversa, sqlReversaNueva } from './sql.mjs';

const COMUN = fileURLToPath(new URL('../../perfil/_comun-cinco-agentes.sh', import.meta.url));
const PROYECTO_PROD = 'gngoqsvrxdguxvsizpbw';

/** Política de gasto de las demos (tenant.config, solo al CREAR la flota; una existente conserva la suya). */
export const CONFIG_DEMO = {
  politica: [
    { concepto: 'diesel', topeMonto: 12000 }, { concepto: 'caseta', topeMonto: 2500 }, { concepto: 'alimentacion', topeMonto: 800 },
    { concepto: 'hospedaje', topeMonto: 2500 }, { concepto: 'transporte', topeMonto: 800 }, { concepto: 'flete' },
    { concepto: 'factura', requiereCfdi: true },
  ],
};

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };

/** Solo loopback: la siembra local nunca sale de esta máquina. */
export function exigirLoopback(url, nombre) {
  const host = new URL(url).hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) {
    console.error(`RECHAZADO: ${nombre} apunta a «${host}», no a loopback. La siembra local no corre contra bases remotas.`);
    process.exit(3);
  }
}

async function crearUsuarioAuth(api, llave, email) {
  const r = await fetch(`${api}/auth/v1/admin/users`, {
    method: 'POST',
    headers: { apikey: llave, authorization: `Bearer ${llave}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (r.ok) return 'creado';
  const cuerpo = await r.text();
  if (r.status === 422 || /already|registered|exists/i.test(cuerpo)) return 'ya existía';
  throw new Error(`Auth ${r.status} al crear ${email}: ${cuerpo.slice(0, 200)}`);
}

async function local() {
  const db = process.env.DEMO_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:65422/postgres';
  const api = process.env.SUPABASE_URL ?? 'http://127.0.0.1:65421';
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  exigirLoopback(db, 'DEMO_DATABASE_URL');
  exigirLoopback(api, 'SUPABASE_URL');
  if (!llave) { console.error('Falta SUPABASE_SERVICE_ROLE_KEY (la local: supabase status -o json --workdir <pila>).'); process.exit(2); }
  const pedida = arg('flota');
  const todas = flotasDelEntorno();
  const flotas = pedida ? todas.filter((f) => f.clave === pedida.toUpperCase()) : todas;
  for (const flota of flotas) {
    const gen = generarFlota(flota);
    for (const u of gen.usuarios) console.log(`  · ${u.email} (${u.rol}): ${await crearUsuarioAuth(api, llave, u.email)}`);
    const archivo = join(tmpdir(), `siembra-${flota.clave}-${process.pid}.sql`);
    writeFileSync(archivo, sqlSiembra(gen, { config: CONFIG_DEMO }));
    const t0 = Date.now();
    const r = spawnSync('psql', [db, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', archivo], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const notas = (r.stderr ?? '').split('\n').filter((l) => /sin envíos|ERROR|ERROR:|FATAL/i.test(l));
    if (r.status !== 0) { console.error(r.stderr.slice(-3000)); throw new Error(`psql falló sembrando ${flota.nombre}`); }
    console.log(`✓ ${flota.nombre} sembrada en ${((Date.now() - t0) / 1000).toFixed(1)} s · ${notas.length} comprobaciones de cero envíos en 0`);
  }
}

function produccion() {
  const salida = resolve(arg('salida') ?? join(process.cwd(), 'flotas-demo-produccion'));
  mkdirSync(salida, { recursive: true });
  const fecha = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const esquema = `respaldo_demo_9903_${fecha}`;
  const [FLOTA_A, FLOTA_B] = flotasDelEntorno();
  const genA = generarFlota(FLOTA_A);
  const genB = generarFlota(FLOTA_B);
  writeFileSync(join(salida, '01-respaldo-flota-B.sql'), sqlRespaldo(FLOTA_B.tenantId, esquema));
  writeFileSync(join(salida, '02-siembra-flota-A.sql'), sqlSiembra(genA, { config: CONFIG_DEMO }));
  writeFileSync(join(salida, '03-siembra-flota-B.sql'), sqlSiembra(genB, { config: CONFIG_DEMO }));
  writeFileSync(join(salida, 'reversa-flota-B.sql'), sqlReversa(FLOTA_B.tenantId, esquema));
  writeFileSync(join(salida, 'reversa-flota-A.sql'), sqlReversaNueva(FLOTA_A.tenantId));
  const usuarios = [...genA.usuarios, ...genB.usuarios].map((u) => u.email);
  writeFileSync(join(salida, 'usuarios.txt'), usuarios.join('\n') + '\n');
  const sh = `#!/usr/bin/env bash
# Aplica las flotas demo en PRODUCCIÓN (${PROYECTO_PROD}). Lo corre Javier a mano; se detiene al primer error.
#   PROD_DATABASE_URL='postgresql://postgres.${PROYECTO_PROD}:<clave>@<pooler>:5432/postgres' \\
#   SUPABASE_SERVICE_ROLE_KEY='<llave service_role de producción>' \\
#   CONFIRMO='SEMBRAR DEMOS ${PROYECTO_PROD}' ./aplicar-produccion.sh
# Orden: comprobaciones → respaldo de la flota B (esquema ${esquema}) → usuarios en Auth → siembra A → siembra B.
# Reversa: con las mismas variables, ./aplicar-produccion.sh reversa-flota-B.sql   (y reversa-flota-A.sql para quitar la A).
set -euo pipefail
cd "$(dirname "$0")"
: "\${PROD_DATABASE_URL:?falta PROD_DATABASE_URL}"
: "\${SUPABASE_SERVICE_ROLE_KEY:?falta SUPABASE_SERVICE_ROLE_KEY}"
[ "\${CONFIRMO:-}" = "SEMBRAR DEMOS ${PROYECTO_PROD}" ] || { echo "Falta CONFIRMO='SEMBRAR DEMOS ${PROYECTO_PROD}'"; exit 1; }
case "$PROD_DATABASE_URL" in *${PROYECTO_PROD}*) ;; *) echo "PROD_DATABASE_URL no es del proyecto ${PROYECTO_PROD}"; exit 1;; esac
API="https://${PROYECTO_PROD}.supabase.co"
# Ni la contraseña ni la llave van en argumentos (los ve cualquier proceso del equipo), y la base se verifica por TLS.
DB="$PROD_DATABASE_URL"
. '${COMUN.replace(/'/g, `'\\''`)}'
perfil_rechazar_url_ambigua
perfil_guardar_contrasena
perfil_exigir_tls
LLAVE="$SUPABASE_SERVICE_ROLE_KEY"
unset PROD_DATABASE_URL SUPABASE_SERVICE_ROLE_KEY
P() { psql "$DB" -X -v ON_ERROR_STOP=1 "$@"; }
case "\${1:-}" in
  '') ;;
  reversa-flota-A.sql|reversa-flota-B.sql) P -f "$1"; echo "✓ Reversa aplicada: $1"; exit 0 ;;
  *) echo "Argumento desconocido: $1"; exit 2 ;;
esac
RESPUESTA="$(mktemp)"
trap 'rm -rf "$RESPUESTA" "\${PERFIL_DIR_SECRETO:-/nonexistent}"' EXIT

echo "▸ Comprobaciones previas"
P -Atc "select 'migración 1037 (roles por agente): ' || case when pg_get_constraintdef(oid) like '%captura_cp%' then 'ok' else 'FALTA' end from pg_constraint where conname = 'app_user_rol_dominio'" | tee /dev/stderr | grep -q ': ok$' || { echo "Aplica primero la migración 1037."; exit 1; }
P -Atc "select coalesce(to_regclass('public.tenant_agente_proximamente')::text, 'FALTA 1038')" | grep -q tenant_agente_proximamente || { echo "Aplica primero la migración 1038."; exit 1; }
P -Atc "select coalesce((select nombre from tenant where id = '${FLOTA_B.tenantId}'), '(no existe)')" | grep -Eq '^(DEMO .+|Demo flota regional)$' || { echo "La flota B no tiene el nombre esperado; no se toca."; exit 1; }
P -Atc "select count(*) from tenant where id = '${FLOTA_A.tenantId}' and nombre <> 'Demo transportes'" | grep -qx 0 || { echo "El id de la flota A ya lo usa otra flota."; exit 1; }
P -Atc "select to_regnamespace('${esquema}') is null" | grep -qx t || { echo "Ya existe el respaldo ${esquema}: no se sobrescribe."; exit 1; }

echo "▸ 1/4 Respaldo de la flota B en el esquema ${esquema}"
P -f 01-respaldo-flota-B.sql

echo "▸ 2/4 Usuarios demo en Auth (@likida.test, sin contraseña)"
while read -r correo; do
  [ -n "$correo" ] || continue
  codigo=$(curl -sS -o "$RESPUESTA" -w '%{http_code}' -X POST "$API/auth/v1/admin/users" \\
    -H @- -H 'Content-Type: application/json' \\
    -d "{\\"email\\":\\"$correo\\",\\"email_confirm\\":true}" <<<"apikey: $LLAVE"$'\\n'"Authorization: Bearer $LLAVE")
  case "$codigo" in
    200|201) echo "  · $correo creado";;
    422) grep -qiE 'already|registered|exists' "$RESPUESTA" && echo "  · $correo ya existía" || { cat "$RESPUESTA"; exit 1; };;
    *) echo "Auth respondió $codigo para $correo"; cat "$RESPUESTA"; exit 1;;
  esac
done < usuarios.txt

echo "▸ 3/4 Siembra de la flota A (Demo transportes)"
P -f 02-siembra-flota-A.sql
echo "▸ 4/4 Siembra de la flota B (Demo flota regional)"
P -f 03-siembra-flota-B.sql
echo "✓ Listo. Respaldo en ${esquema}; reversa: reversa-flota-B.sql y reversa-flota-A.sql."
`;
  writeFileSync(join(salida, 'aplicar-produccion.sh'), sh);
  chmodSync(join(salida, 'aplicar-produccion.sh'), 0o755);
  console.log(`Archivos de producción en ${salida} (nada se aplicó).`);
}

function resumen() {
  for (const f of flotasDelEntorno()) {
    const g = generarFlota(f);
    console.log(`${f.nombre} (${f.tenantId})`);
    console.log(JSON.stringify(g.resumen));
  }
}

const modo = process.argv[2];
if (modo === 'local') await local();
else if (modo === 'produccion') produccion();
else if (modo === 'resumen') resumen();
else { console.error('Uso: sembrar.mjs local [--flota A|B] | produccion --salida <carpeta> | resumen'); process.exit(2); }
