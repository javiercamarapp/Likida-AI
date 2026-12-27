// ═══════════════════════════════════════════════════════════════════════════
// DEJA EL CORREO DE ACCESO CONFIGURADO EN SUPABASE, POR API. Un solo comando.
//
//   SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/correr-ts.mjs scripts/correo/aplicar-auth-supabase.ts --ref=gngoqsvrxdguxvsizpbw
//   SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/correr-ts.mjs scripts/correo/aplicar-auth-supabase.ts --ref=gngoqsvrxdguxvsizpbw --con-hook
//   SUPABASE_ACCESS_TOKEN=sbp_xxx node scripts/correr-ts.mjs scripts/correo/aplicar-auth-supabase.ts --ref=gngoqsvrxdguxvsizpbw --afinar
//
// Sin bandera: sube las TRECE plantillas y sus asuntos (Authentication →
// Emails): las seis con liga o código, y los siete avisos de seguridad. Es
// reversible, no toca el camino de entrada, y arregla el correo aunque el
// hook nunca se encienda.
//
// Con `--con-hook`: además enciende el Send Email Hook, que le quita el envío
// a Supabase y lo pasa por Resend con el logo incrustado.
//
// ── LOS TRES CANDADOS, y por qué cada uno ────────────────────────────────
//
//  1. **No enciende el hook si el endpoint no está listo.** Antes de tocarlo
//     prueba `POST /api/auth/correo` SIN firma: 401 significa que el
//     deployment tiene el secreto y verifica; 500 significa que la variable
//     no llegó al build. Encender el hook con el endpoint en 500 deja a TODO
//     EL MUNDO sin poder entrar, y el error aparecería del lado de Supabase,
//     lejos de donde está la causa.
//  2. **Relee y compara.** Después de cada PATCH vuelve a leer la config y
//     verifica que lo escrito sea lo que quedó. Un 200 de una API no prueba
//     que el campo se haya guardado con el nombre que uno cree.
//  3. **Coteja la caducidad.** Lee `mailer_otp_exp` del proyecto y lo compara
//     con lo que el correo PROMETE. Si no cuadran, lo dice y da el valor
//     exacto de `AUTH_CORREO_CADUCIDAD_MIN`: un correo que promete una hora y
//     caduca a los quince minutos es peor que uno que no promete nada.
// ═══════════════════════════════════════════════════════════════════════════
process.env.NEXT_PUBLIC_APP_URL = process.env.PLANTILLAS_BASE ?? 'https://app.likida.ai';

import { readFileSync } from 'node:fs';
import { validarRef } from './ref-produccion';
import { armarHtml } from '../../src/lib/correo/plantilla';
import {
  correoDeAuth, correoDeAvisoAuth, minutosDeCaducidad,
  type AccionAuth, type AvisoAuth,
} from '../../src/lib/correo/auth';

const API = 'https://api.supabase.com/v1';
const ENDPOINT = `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/correo`;
const LIGA = 'https://sentinela.likida.ai/liga';
const CODIGO = '000000';

/** Lee una variable de `.env.local` sin cargar el archivo entero al entorno:
 *  este script no debe heredar por accidente la configuración de desarrollo. */
function deEnvLocal(nombre: string): string | undefined {
  try {
    const linea = readFileSync('.env.local', 'utf8')
      .split('\n')
      .find((l) => l.trim().startsWith(`${nombre}=`));
    return linea?.slice(linea.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '');
  } catch {
    return undefined;
  }
}

const token = process.env.SUPABASE_ACCESS_TOKEN;
if (!token) {
  console.error('Falta SUPABASE_ACCESS_TOKEN (sbp_…). Se genera en:');
  console.error('  https://supabase.com/dashboard/account/tokens');
  process.exit(1);
}

const urlSupabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? deEnvLocal('NEXT_PUBLIC_SUPABASE_URL');
const refDeducido = urlSupabase?.match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
// A37-S02-07: `--ref=<ref de producción>` explícito; .env.local solo se coteja, no decide.
const validacionRef = validarRef(process.argv, refDeducido);
if (!validacionRef.ok) {
  console.error(validacionRef.motivo);
  process.exit(1);
}
const ref = validacionRef.ref;

const conHook = process.argv.includes('--con-hook');
const secretoHook = process.env.SUPABASE_AUTH_HOOK_SECRET ?? deEnvLocal('SUPABASE_AUTH_HOOK_SECRET');

async function api(metodo: 'GET' | 'PATCH', cuerpo?: unknown) {
  const r = await fetch(`${API}/projects/${ref}/config/auth`, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const texto = await r.text();
  if (!r.ok) {
    console.error(`✗ ${metodo} config/auth → HTTP ${r.status}: ${texto.slice(0, 300)}`);
    process.exit(1);
  }
  return JSON.parse(texto) as Record<string, unknown>;
}

/** El HTML de una acción, con las variables Go de Supabase ya puestas. */
function plantilla(accion: AccionAuth) {
  const correo = correoDeAuth({ accion, liga: LIGA, codigo: CODIGO, minutos: minutosDeCaducidad() });
  const html = armarHtml(correo, { logo: 'url' })
    .replaceAll(LIGA, '{{ .ConfirmationURL }}')
    .replaceAll(CODIGO, '{{ .Token }}');
  return { asunto: correo.asunto, html };
}

/** Cada acción con el par de campos que le toca en la Management API. */
const CAMPOS: Array<{ accion: AccionAuth; asunto: string; contenido: string; nombre: string }> = [
  { accion: 'magiclink', asunto: 'mailer_subjects_magic_link', contenido: 'mailer_templates_magic_link_content', nombre: 'Magic Link' },
  { accion: 'signup', asunto: 'mailer_subjects_confirmation', contenido: 'mailer_templates_confirmation_content', nombre: 'Confirm signup' },
  { accion: 'invite', asunto: 'mailer_subjects_invite', contenido: 'mailer_templates_invite_content', nombre: 'Invite user' },
  { accion: 'recovery', asunto: 'mailer_subjects_recovery', contenido: 'mailer_templates_recovery_content', nombre: 'Reset password' },
  { accion: 'email_change', asunto: 'mailer_subjects_email_change', contenido: 'mailer_templates_email_change_content', nombre: 'Change email' },
  { accion: 'reauthentication', asunto: 'mailer_subjects_reauthentication', contenido: 'mailer_templates_reauthentication_content', nombre: 'Reauthentication' },
];

/**
 * Los SIETE avisos de seguridad. No aparecen en la lista de plantillas que uno
 * espera —se descubrieron leyendo la config por API el 18-ago— y seguían en
 * inglés con el HTML de fábrica. No llevan liga ni código: sus variables las
 * rellena el motor de Supabase y pasan intactas por el escapado.
 */
const AVISOS: Array<{ tipo: AvisoAuth; asunto: string; contenido: string; nombre: string }> = [
  { tipo: 'email_changed', asunto: 'mailer_subjects_email_changed_notification', contenido: 'mailer_templates_email_changed_notification_content', nombre: 'Correo cambiado' },
  { tipo: 'password_changed', asunto: 'mailer_subjects_password_changed_notification', contenido: 'mailer_templates_password_changed_notification_content', nombre: 'Contraseña' },
  { tipo: 'phone_changed', asunto: 'mailer_subjects_phone_changed_notification', contenido: 'mailer_templates_phone_changed_notification_content', nombre: 'Teléfono cambiado' },
  { tipo: 'mfa_enrolled', asunto: 'mailer_subjects_mfa_factor_enrolled_notification', contenido: 'mailer_templates_mfa_factor_enrolled_notification_content', nombre: 'Segundo factor +' },
  { tipo: 'mfa_unenrolled', asunto: 'mailer_subjects_mfa_factor_unenrolled_notification', contenido: 'mailer_templates_mfa_factor_unenrolled_notification_content', nombre: 'Segundo factor −' },
  { tipo: 'identity_linked', asunto: 'mailer_subjects_identity_linked_notification', contenido: 'mailer_templates_identity_linked_notification_content', nombre: 'Identidad ligada' },
  { tipo: 'identity_unlinked', asunto: 'mailer_subjects_identity_unlinked_notification', contenido: 'mailer_templates_identity_unlinked_notification_content', nombre: 'Identidad quitada' },
];

// ═══════════════════════════════════════════════════════════════════════════
// `--afinar` — las dos cosas que encender el hook dejó rotas por debajo, y que
// no se ven hasta que duelen. Ambas medidas el 18-ago-2026 DESPUÉS de
// encenderlo.
//
//  1. **El límite de correos estaba en 2 POR HORA** para todo el proyecto —el
//     default de la infraestructura de correo de Supabase—. Con eso, dos
//     personas de la misma flota entrando la misma mañana dejan a la tercera
//     sin poder entrar, y el error que ve es "email rate limit exceeded", que
//     no le dice nada. Quien manda ahora es Resend por nuestro hook: el techo
//     real es nuestra cuota, no la suya. Se sube a 100/h, que le da aire a una
//     flota entera y sigue cortando un bucle desbocado. El freno fino sigue
//     siendo el de `/login`: 10 intentos por IP cada 5 minutos.
//
//  2. **Encender el hook BORRÓ la configuración SMTP.** Antes tenía
//     `smtp.resend.com`; después quedó vacía. Con el hook prendido da igual
//     —mandamos nosotros—, pero convierte el interruptor de pánico en una
//     trampa: apagarlo devuelve el envío a Supabase, que sin SMTP propio cae a
//     su servicio interno, limitado y solo para miembros del equipo. O sea que
//     el "rollback" dejaría a los clientes sin poder entrar. Se repone la
//     configuración para que apagar el hook vuelva a ser seguro.
//
//     OJO: repuesta no es lo mismo que probada. Mientras el hook esté
//     encendido, ese SMTP no se usa y no hay forma de verificarlo sin apagarlo.
// ═══════════════════════════════════════════════════════════════════════════
if (process.argv.includes('--afinar')) {
  const resend = process.env.RESEND_API_KEY ?? deEnvLocal('RESEND_API_KEY');
  if (!resend) {
    console.error('Falta RESEND_API_KEY (en el entorno o en .env.local): es la contraseña del SMTP.');
    process.exit(1);
  }
  const previo = await api('GET');
  console.log(`Antes: ${previo.rate_limit_email_sent} correos/hora · SMTP ${previo.smtp_host ?? '(vacío)'}`);

  await api('PATCH', {
    rate_limit_email_sent: 100,
    smtp_host: 'smtp.resend.com',
    // STRING, no número: la API contesta 400 «expected string, received
    // number». Medido el 18-ago contra el proyecto real.
    smtp_port: '465',
    smtp_user: 'resend',
    smtp_pass: resend,
    smtp_admin_email: 'acceso@mail.likida.ai',
    smtp_sender_name: 'Likida',
  });

  const ya = await api('GET');
  const okLimite = ya.rate_limit_email_sent === 100;
  const okSmtp = ya.smtp_host === 'smtp.resend.com' && ya.smtp_admin_email === 'acceso@mail.likida.ai';
  console.log(`  ${okLimite ? '✓' : '✗'} ${ya.rate_limit_email_sent} correos/hora`);
  console.log(`  ${okSmtp ? '✓' : '✗'} SMTP de respaldo: ${ya.smtp_sender_name} <${ya.smtp_admin_email}> por ${ya.smtp_host}`);
  console.log('\n(El SMTP no se usa mientras el hook esté encendido: es la red del interruptor de pánico.)');
  process.exit(okLimite && okSmtp ? 0 : 1);
}

// ── 0. Estado actual ──────────────────────────────────────────────────────
const antes = await api('GET');
const otpSeg = Number(antes.mailer_otp_exp ?? 0);
console.log(`Proyecto ${ref}`);
console.log(`  OTP expiration del proyecto : ${otpSeg} s (${Math.round(otpSeg / 60)} min)`);
console.log(`  El correo promete           : ${minutosDeCaducidad()} min`);
console.log(`  Hook de correo              : ${antes.hook_send_email_enabled ? 'ENCENDIDO' : 'apagado'} ${antes.hook_send_email_uri ?? ''}`);

if (otpSeg && Math.round(otpSeg / 60) !== minutosDeCaducidad()) {
  console.log(`\n⚠  NO CUADRAN. Pon AUTH_CORREO_CADUCIDAD_MIN=${Math.round(otpSeg / 60)} en Vercel,`);
  console.log('   redespliega y vuelve a correr esto: el correo dice el número en voz alta.\n');
}

// ── 1. Las seis plantillas ────────────────────────────────────────────────
const patch: Record<string, string | boolean> = {};
for (const c of CAMPOS) {
  const { asunto, html } = plantilla(c.accion);
  patch[c.asunto] = asunto;
  patch[c.contenido] = html;
}
for (const a of AVISOS) {
  const correo = correoDeAvisoAuth(a.tipo);
  patch[a.asunto] = correo.asunto;
  patch[a.contenido] = armarHtml(correo, { logo: 'url' });
}
await api('PATCH', patch);

const despues = await api('GET');
let fallas = 0;
for (const c of [...CAMPOS, ...AVISOS]) {
  const ok = despues[c.contenido] === patch[c.contenido] && despues[c.asunto] === patch[c.asunto];
  console.log(`  ${ok ? '✓' : '✗'} ${c.nombre.padEnd(18)} ${String(patch[c.asunto])}`);
  if (!ok) fallas++;
}
if (fallas) {
  console.error(`\n✗ ${fallas} plantilla(s) no quedaron como se mandaron. Revisar a mano.`);
  process.exit(1);
}

// ── 2. El hook, con su candado ────────────────────────────────────────────
if (!conHook) {
  console.log('\nPlantillas listas. Para encender el hook (correo por Resend, logo incrustado):');
  console.log('  SUPABASE_ACCESS_TOKEN=… node scripts/correr-ts.mjs scripts/correo/aplicar-auth-supabase.ts --con-hook');
  process.exit(0);
}

if (!secretoHook) {
  console.error('\n✗ Falta SUPABASE_AUTH_HOOK_SECRET (en el entorno o en .env.local).');
  process.exit(1);
}

// EL CANDADO (A37-S02-03): una sonda SIN firma recibe 401 tanto con el secreto correcto como con uno
// distinto, así que no prueba nada. Se manda una sonda FIRMADA con el secreto que se le va a dar a
// Supabase contra el modo dry-run del endpoint: solo un 200 {dry_run:true} demuestra que el deployment
// verifica con ESE secreto. 401 = el secreto no coincide (todo magic link fallaría); 500 = no llegó al build.
const { createHmac, randomUUID } = await import('node:crypto');
const cuerpoSonda = JSON.stringify({ likida_dry_run: true });
const idSonda = `sonda_${randomUUID()}`;
const tsSonda = String(Math.floor(Date.now() / 1000));
const llaveSonda = Buffer.from(secretoHook.replace(/^v1,/, '').replace(/^whsec_/, ''), 'base64');
const firmaSonda = createHmac('sha256', llaveSonda).update(`${idSonda}.${tsSonda}.${cuerpoSonda}`, 'utf8').digest('base64');
const sonda = await fetch(ENDPOINT, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'webhook-id': idSonda, 'webhook-timestamp': tsSonda, 'webhook-signature': `v1,${firmaSonda}`,
  },
  body: cuerpoSonda,
});
const respSonda = (await sonda.json().catch(() => null)) as { dry_run?: boolean } | null;
if (sonda.status !== 200 || respSonda?.dry_run !== true) {
  console.error(`\n✗ ${ENDPOINT} contestó ${sonda.status} a la sonda firmada, no 200 dry_run.`);
  console.error('  401 = el secreto del deployment NO coincide con SUPABASE_AUTH_HOOK_SECRET. 500 = falta la variable en el build.');
  console.error('  NO se enciende el hook: con el endpoint así, nadie podría entrar.');
  process.exit(1);
}
console.log(`\n✓ ${ENDPOINT} verificó la sonda firmada con este secreto: desplegado y coincide.`);

await api('PATCH', {
  hook_send_email_enabled: true,
  hook_send_email_uri: ENDPOINT,
  hook_send_email_secrets: secretoHook,
});
const conf = await api('GET');
const encendido = conf.hook_send_email_enabled === true && conf.hook_send_email_uri === ENDPOINT;
console.log(`  ${encendido ? '✓' : '✗'} Hook ${encendido ? 'ENCENDIDO' : 'NO quedó encendido'} → ${conf.hook_send_email_uri}`);
if (!encendido) process.exit(1);

console.log('\nListo. Pide un magic link en /login y míralo llegar desde acceso@.');
console.log('Interruptor de pánico: Authentication → Hooks → apagar. Vuelve a las plantillas de arriba.');
