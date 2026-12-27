#!/usr/bin/env node
// La conexión del respaldo de la base (backup-base.yml): convierte la cadena del secreto en un archivo de servicio de libpq, solo del
// dueño, con TLS verificado contra el certificado raíz del repo.
//
//   DB_URL=… node scripts/ci/respaldo-base-conexion.mjs <archivo-de-salida>     →  PGSERVICEFILE=<archivo> pg_dump --dbname=service=respaldo
//
// Por qué un archivo: la cadena trae la contraseña y no debe ir en los argumentos de pg_dump; y en libpq los parámetros de la URL mandan
// sobre las variables PGSSL*, así que un `sslmode` débil en el secreto apagaría la verificación en silencio.
// Nunca imprime la cadena ni sus partes. Salida: 0 = escrito · 1 = la cadena no sirve (dice por qué, sin repetirla).
import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CA = resolve(dirname(fileURLToPath(import.meta.url)), 'certs/supabase-root-2021.crt');
/** Parámetros de la URL que no cambian el destino ni la seguridad: se conservan. */
const PASAN = new Set(['application_name', 'connect_timeout', 'options', 'keepalives', 'keepalives_idle', 'keepalives_interval', 'keepalives_count', 'channel_binding', 'gssencmode', 'target_session_attrs']);

export function servicioDeRespaldo(cruda, ca = CA) {
  let u;
  try { u = new URL(String(cruda ?? '').trim()); } catch { throw new Error('SUPABASE_DB_URL no es una URL de Postgres válida.'); }
  if (!['postgres:', 'postgresql:'].includes(u.protocol)) throw new Error('SUPABASE_DB_URL debe empezar con postgres:// o postgresql://.');
  let usuario; let clave; let base;
  try {
    usuario = decodeURIComponent(u.username); clave = decodeURIComponent(u.password); base = decodeURIComponent(u.pathname.slice(1));
  } catch { throw new Error('SUPABASE_DB_URL trae un % mal codificado.'); }
  if (!u.hostname || !usuario || !clave || !base) throw new Error('A SUPABASE_DB_URL le falta el host, el usuario, la contraseña o la base.');
  const campos = [['host', u.hostname], ['port', u.port || '5432'], ['dbname', base], ['user', usuario], ['password', clave]];
  for (const [k, v] of u.searchParams) {
    if (/^ssl/i.test(k)) continue; // la seguridad la fija este archivo, abajo
    if (!PASAN.has(k)) throw new Error(`SUPABASE_DB_URL trae el parámetro ${k.replace(/[^\w]/g, '').slice(0, 30)}, que no se admite en el respaldo.`);
    campos.push([k, v]);
  }
  campos.push(['sslmode', 'verify-full'], ['sslrootcert', ca]);
  // Cada campo ocupa una línea y libpq recorta los espacios de las orillas: lo que no quepa así se rechaza.
  if (campos.some(([, v]) => /[\x00-\x1f\x7f]/.test(v) || v !== v.trim())) throw new Error('SUPABASE_DB_URL trae espacios en las orillas o caracteres de control.');
  return `[respaldo]\n${campos.map(([k, v]) => `${k}=${v}`).join('\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const salida = process.argv[2];
    if (!salida) throw new Error('Falta la ruta del archivo de salida.');
    writeFileSync(salida, servicioDeRespaldo(process.env.DB_URL), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    console.error(`::error::${e instanceof Error ? e.message : 'No se pudo preparar la conexión del respaldo.'}`);
    process.exit(1);
  }
}
