// ═══════════════════════════════════════════════════════════════════════════
// F1 y F10 (escaneo Claude Security, 2-dic-2026) — los CUPOS de los formularios públicos que dan de alta
// prospectos: POST /api/lead (el de /getdemo) y POST /api/marketing/prospecto (el de la calculadora).
//
// EL PROBLEMA DE FONDO. Un tope GLOBAL diario (C33) frena el relleno del CRM, pero si cualquier petición
// anónima lo puede gastar, el tope es también la palanca de un ataque: una sola IP, con empresas
// inventadas, llena las 200 altas del día en ~20 minutos y NINGÚN visitante real vuelve a darse de alta
// en 24 horas (F1). Y sin tope en la calculadora, cada POST anónimo era una fila, un evento de
// conversión y un correo «urgente» al operador (F10/F55).
//
// LA REGLA (la misma para los dos formularios, por eso vive aquí y no en cada ruta):
//  1. El cupo GLOBAL solo lo cobra una petición que ya pasó TODO lo demás, en este orden: validación,
//     tope por IP por minuto, deduplicación (doble clic / misma llave natural) y el presupuesto DIARIO
//     por IP. Una IP (prefijo /56 en IPv6, ver `llaveDeIp`) no puede gastar más de `ALTAS_POR_IP_DIA`
//     del cupo global en un día: para vaciarlo hacen falta muchas redes, no una.
//  2. El presupuesto diario por IP se cobra ANTES de saber si el prospecto ya existe: así un prospecto
//     que existe y uno que no consumen igual y el 429 no distingue a uno de otro (sin oráculo de
//     «¿este correo ya está en el CRM?»).
//  3. El cupo global NO RECHAZA (24-dic-2026, F77/F78): un tope compartido que contesta 429 deja que quien lo llene deje fuera a los
//     visitantes reales. Pasado el cupo se sigue guardando, en una fila marcada `por_revisar` (visible en el CRM, fuera de la
//     redacción automática y sin aviso por fila); si la persona pasó Turnstile, entra como un alta normal. El freno que sí rechaza es
//     siempre POR ORIGEN: el tope por minuto y el presupuesto diario de cada red.
//  4. Un envío repetido (mismo contacto) tampoco se tira: se guarda aparte, marcado (F72, F81, F180).
//
// LAS CIFRAS NO SON NUEVAS. Se reutilizan las que ya tenía la ruta: el 10 por minuto por IP de
// /api/lead (ahora `LEADS_POR_IP_MIN`), el 5 por ventana de la calculadora y el tope diario de 200
// (C33). La conversión es siempre la misma: «en un día, una IP no hace más que lo que ya podía hacer en
// una ventana corta».
//
// LO QUE ESTO NO RESUELVE (y la ruta lo dice): con muchas redes distintas se pueden seguir creando filas
// por revisar. Cerrar eso exige verificar que el que envía es una persona (Turnstile en modo
// BLOQUEO en la landing y en la calculadora, con el widget en el sitio de marketing: decisión de Javier,
// ver `lib/seguridad/turnstile.ts`) o verificar el correo antes de crear el prospecto.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';

export const MINUTO_MS = 60_000;
export const DIA_MS = 24 * 60 * 60_000;

// ── POST /api/lead ─────────────────────────────────────────────────────────

/** Peticiones por IP por minuto (antes un literal en la ruta). */
export const LEADS_POR_IP_MIN = 10;

/**
 * C33 (auditoría 30-nov-2026, R10-05): tope GLOBAL de altas nuevas por día. El 10/min por IP no frena IPs rotativas, y cada
 * alta cae en `prospecto` y en el Cerebro de ventas. Muy por encima del volumen real de la landing; si se llega, es abuso y
 * se avisa.
 */
export const TOPE_ALTAS_LEAD_DIA = 200;
export const LLAVE_TOPE_ALTAS = 'lead:altas-global';

/**
 * F1: el presupuesto DIARIO de una IP en el formulario público (peticiones que llegan a la búsqueda de prospecto,
 * existan o no). Misma cifra que el tope por minuto: una IP no hace en un día más que lo que podía hacer en uno.
 */
export const ALTAS_POR_IP_DIA = LEADS_POR_IP_MIN;
export const llaveIpDiaLead = (ip: string): string => `lead:ip-dia:${ip}`;

/** El doble clic: el MISMO envío (cuerpo entero) desde la MISMA red en estos ms cuenta como uno. */
export const DOBLE_CLIC_MS = 10_000;
/**
 * F103: la llave lleva la red y el cuerpo, no solo el correo. Con el correo a secas, quien lo conociera la gastaba primero y el envío
 * verdadero recibía un «listo» sin haberse guardado. Va en huella: a Redis no llega ningún dato (R3-8).
 */
export const llaveEnvioLead = (ip: string, cuerpo: string): string => `lead:envio:${huellaDeContacto(`${ip}\n${cuerpo}`)}`;

// ── POST /api/marketing/prospecto (la calculadora) ─────────────────────────

/** F10: su propio cupo global (NO el de /api/lead: gastar uno no puede vaciar el otro), con el mismo tope diario. */
export const LLAVE_TOPE_ALTAS_CALCULADORA = 'marketing-prospecto:altas-global';
export const TOPE_ALTAS_CALCULADORA_DIA = TOPE_ALTAS_LEAD_DIA;

/** F10: presupuesto diario por IP en la calculadora (la cifra de /api/lead, ver arriba). */
export const llaveIpDiaCalculadora = (ip: string): string => `marketing-prospecto:ip-dia:${ip}`;

/**
 * F10: envíos por contacto (correo o teléfono) y día. Misma cifra que los intentos por ventana por IP (5) que ya tenía la ruta.
 * Pasado el tope, el envío se guarda como repetido POR REVISAR, sin aviso ni conversión: cualquiera puede gastar el tope de un
 * correo ajeno, y descartarlo tiraba el envío verdadero de su dueño (F81).
 */
export const ENVIOS_POR_CONTACTO_DIA = 5;

/**
 * R3-8: la llave de Redis NO lleva el correo ni el teléfono. Antes iban en claro (`marketing-prospecto:correo:ana@x.mx`) a Upstash,
 * un tercero, donde además se ven con un simple `KEYS` o en su consola: un dato personal que el formulario recibe para otro fin
 * viajaba a otro proveedor solo para contar envíos. Ahora va la huella: sha256 en hexadecimal, truncado a 32 caracteres (128 bits),
 * del valor YA normalizado —dos formas de escribir el mismo contacto comparten llave, y el tope por contacto sigue funcionando.
 *
 * LÍMITE CONOCIDO: la huella no lleva sal ni secreto, así que NO es irreversible: un teléfono de 10 dígitos (10^10 posibilidades) o un
 * correo de una lista conocida se recuperan probando candidatos. Quita el dato legible de la llave y de la consola del proveedor, no
 * lo anonimiza frente a quien pueda leer las llaves y se tome el trabajo. Hacerlo irreversible exige un HMAC con un secreto del
 * servidor (decisión de quien administra los secretos: otra variable de entorno y su rotación).
 */
export function huellaDeContacto(valorNormalizado: string): string {
  return createHash('sha256').update(valorNormalizado, 'utf8').digest('hex').slice(0, 32);
}

/** El correo como se compara: sin espacios en los extremos y en minúsculas (el mismo criterio de siempre). */
const normalizarCorreo = (correo: string): string => correo.trim().toLowerCase();

/**
 * El teléfono como se compara: solo dígitos y sin el prefijo de país de México, para que «+52 999 370 0779», «52 999…», el celular
 * antiguo «+52 1 999…» y «999 370 0779» sean UN mismo contacto. El prefijo solo se quita si sobran los 10 dígitos nacionales: un
 * número de 10 dígitos que empieza con 52 no pierde nada.
 */
function normalizarTelefono(telefono: string): string {
  const digitos = telefono.replace(/\D/g, '');
  const nacional = /^521?(\d{10})$/.exec(digitos);
  return nacional ? nacional[1] : digitos;
}

export const llaveCorreoCalculadora = (correo: string): string => `marketing-prospecto:correo:${huellaDeContacto(normalizarCorreo(correo))}`;
export const llaveTelefonoCalculadora = (telefono: string): string => `marketing-prospecto:tel:${huellaDeContacto(normalizarTelefono(telefono))}`;

/**
 * F55: los avisos al operador por prospecto de la calculadora se AGRUPAN por ventana (ver `aviso_prospecto_landing.ts`). La
 * ventana es el piso de `alertarOperador` (`PISO_ALERTA_MS`, una hora); no se importa de allá para que este módulo siga sin
 * dependencias de otros módulos de la app, y `aviso_prospecto_landing.test.ts` falla si dejan de coincidir.
 */
export const VENTANA_AVISOS_LANDING_MS = 60 * 60_000;
export const LLAVE_VENTANA_AVISOS_LANDING = 'marketing-prospecto:avisos-ventana';

// ── POST /api/marketing/evento (el pulso del sitio) ────────────────────────

/** F104: vistas que cuenta una red en un día, además de su tope por minuto. */
export const VISTAS_POR_IP_DIA = 300;
/** F104: vistas nuevas que se guardan en un día entre todos. Es analítica: pasado el tope se dejan de contar, el visitante no lo nota. */
export const TOPE_VISTAS_DIA = 5_000;
export const llaveIpDiaVistas = (ip: string): string => `marketing-evento:ip-dia:${ip}`;
export const LLAVE_TOPE_VISTAS = 'marketing-evento:global-dia';
