#!/usr/bin/env node
// ════════════════════════════════════════════════════════════════════════════
// CONECTAR UNA LÍNEA DE WHATSAPP A UNA FLOTA (mig. 1006, tabla tenant_whatsapp_linea).
//
//   ! node scripts/conectar-linea-whatsapp.mjs --tenant <uuid> --phone-number-id <id> --waba-id <id> \
//       --numero "+52 55 1234 5678" --etiqueta "Servicio al cliente" --proposito servicio_cliente --principal [--activar] [--dry-run]
//
// UNA LÍNEA YA REGISTRADA (las dos se pueden juntar; con --dry-run validan todo y no escriben):
//   ! node scripts/conectar-linea-whatsapp.mjs --tenant <uuid> --phone-number-id <id> --renovar-token
//   ! node scripts/conectar-linea-whatsapp.mjs --tenant <uuid> --phone-number-id <id> --activar-existente [--principal] [--waba-id <id>]
//
// Entorno (NO se imprime): SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, LIKIDA_COFRE_LLAVE.
// El token permanente se pide en un diálogo OCULTO de macOS: nunca por argumentos ni por logs.
// Contra Meta solo lee (GET). Guarda la línea PENDIENTE; --activar la pasa a activa solo si el webhook está verificado.
// La lógica vive en src/lib/meta/linea_alta_cli.ts (el mismo cofre v2 que la app). Como es TypeScript, se carga con el `jiti` que ya
// instala el repo con su versión y su huella fijadas: nada se descarga aquí, porque este proceso tiene las llaves de producción.
// ════════════════════════════════════════════════════════════════════════════
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const raiz = resolve(dirname(fileURLToPath(import.meta.url)), '..');
let createJiti;
try {
  ({ createJiti } = createRequire(import.meta.url)('jiti'));
} catch {
  console.error('ERROR: faltan las dependencias del repo. Corre `npm ci` en la raíz (sin las llaves de producción en el entorno) y repite.');
  process.exit(1);
}
const jiti = createJiti(import.meta.url, { alias: { '@': join(raiz, 'src') }, moduleCache: false, fsCache: false });
const { parsearArgumentos, ejecutarAlta, USO } = await jiti.import(join(raiz, 'src/lib/meta/linea_alta_cli.ts'));

const parsed = parsearArgumentos(process.argv.slice(2));
if (!parsed.ok) {
  console.error(`ERROR: ${parsed.error}\n\n${USO}`);
  process.exit(1);
}

function leerToken() {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e',
      'text returned of (display dialog "Pega el token PERMANENTE de WhatsApp de la línea (no se muestra ni se guarda en claro)" default answer "" with hidden answer with title "Conectar línea de WhatsApp")',
    ], (err, stdout) => (err ? reject(new Error('cancelado')) : resolve(String(stdout).replace(/\r?\n$/, ''))));
  });
}

const r = await ejecutarAlta(parsed.args, {
  leerToken, fetch, env: process.env, escribir: (l) => console.log(l),
});
process.exit(r.codigo);
