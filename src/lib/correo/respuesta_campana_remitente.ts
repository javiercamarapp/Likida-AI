// ═══════════════════════════════════════════════════════════════════════════
// ¿QUIÉN ESCRIBIÓ DE VERDAD LA RESPUESTA A LA CAMPAÑA? (F6 del escaneo de seguridad, 2-dic-2026)
//
// La firma Svix del webhook prueba que Resend nos reenvió el evento, NO quién escribió el correo: el `From`
// de un mensaje se falsifica con dos líneas. `procesarRespuestaCampana` toma ese `From` como la persona que
// pide la BAJA y, sin más, suprime la dirección PARA SIEMPRE y borra los datos de su prospecto (acciones sin
// vuelta atrás). Cualquiera que supiera el correo de un prospecto podía suprimirlo y borrarlo con un solo
// mensaje a avisos@.
//
// Regla de este módulo: una BAJA por respuesta solo actúa si el remitente quedó verificado por una de dos vías
// que un tercero no puede fabricar; si no, NO se suprime ni se borra nada y el caso queda en revisión humana
// (el historial detiene la cadencia del SDR —que es reversible— y el operador recibe un aviso propio):
//
//   1. 'autenticacion_del_proveedor' — `authentication.dmarc` es EXACTAMENTE la cadena 'pass'. Es el resultado
//      ESTRUCTURADO que calcula el servidor receptor de Resend (no sale de las cabeceras del mensaje, que escribe el
//      remitente) y que entrega la API de correos recibidos. Se ignora todo `Authentication-Results` que venga en
//      cabeceras o en el cuerpo: cualquiera puede escribir uno (R3-1) y nada fija quién lo antepuso.
//   2. 'enlace_firmado' — el cuerpo cita la liga de baja de uno solo clic de NUESTRO correo para esa misma
//      dirección (`urlBaja`: HMAC con LIKIDA_BAJA_SECRET). Solo quien recibió nuestro correo en esa dirección la
//      tiene, y poseerla es exactamente la autoridad que ya da la ruta /api/correo/baja. Sin secreto, no hay prueba.
//
// Lo que NO cambia: una respuesta que no pide la baja sigue entrando como siempre (historial + aviso al
// operador: «la conversación es tuya»); la liga firmada de /api/correo/baja sigue siendo la vía directa.
//
// LO QUE EL WEBHOOK TRAE DE VERDAD (documentación oficial de Resend, consultada el 3-dic-2026): `email.received` entrega
// SOLO metadatos —email_id, `from` como dirección pelada, `to`, `subject`, message_id y los metadatos de los adjuntos—.
// NO trae el cuerpo, ni las cabeceras, ni `authentication`: eso solo sale de GET https://api.resend.com/emails/receiving/{email_id},
// que este código TODAVÍA NO llama (decisión pendiente de Javier). Consecuencias HOY en producción:
//   · ninguna de las dos vías puede dispararse (la 1 necesita `authentication`; la 2, el cuerpo), así que toda BAJA
//     detectada cae en revisión manual: falla cerrado. La baja de un clic firmado (/api/correo/baja) sigue actuando sola.
//   · como el cuerpo tampoco llega, una BAJA solo se detecta por el ASUNTO; la palabra escrita solo en el cuerpo pasa
//     como una respuesta común.
// Si se decide consultar esa API, basta pasar a `planDeRespuesta` el `authentication`, el `text` y el `html` de la
// respuesta ya consultada: este módulo y `procesarRespuestaCampana` no cambian.
// ═══════════════════════════════════════════════════════════════════════════

import {
  esBaja, extraerCorreo, textoPlano, type OpcionesRespuestaCampana, type RespuestaCampanaEvento,
} from '@/lib/correo/respuesta_campana';
import { verificarBaja } from '@/lib/correo/baja';
import { direccionDeRemitente } from '@/lib/correo/remitente';

/**
 * Lo que se le entrega al circuito de campaña: los campos de siempre más el `authentication` del proveedor.
 * `text`, `html` y `authentication` NO vienen en el webhook `email.received` de hoy (ver la cabecera): solo de la API de correos recibidos.
 */
export interface RespuestaCampanaEntrante extends RespuestaCampanaEvento {
  /** `{ spf, dkim, dmarc }` calculado por el servidor receptor; cada uno 'pass' | 'fail' | 'gray' | 'processing_failed' | 'unknown'. */
  authentication?: unknown;
}

export type VerificacionRemitente =
  | { verificado: true; via: 'autenticacion_del_proveedor' | 'enlace_firmado' }
  | { verificado: false; motivo: 'sin_informacion' | 'rechazado' };

// ── Vía 1: la autenticación que calculó el proveedor ────────────────────────

const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** ¿`authentication` es un objeto cuyo `dmarc` es EXACTAMENTE 'pass'? 'gray', 'fail', 'PASS', ausente o cualquier otra cosa: no. */
const dmarcAprobado = (authentication: unknown): boolean => esObjeto(authentication) && authentication.dmarc === 'pass';

// ── Vía 2: la liga de baja firmada que viaja citada en la respuesta ─────────

/** La liga de baja tal como la arma `urlBaja` (con `&` o `&amp;` si el cuerpo es HTML). */
const LIGA_DE_BAJA = /\/api\/correo\/baja\?e=([^&\s"'<>]{3,320})&(?:amp;)?t=([A-Za-z0-9_-]{16,128})/gi;
const MAX_LIGAS_POR_VARIANTE = 5;
const MAX_CARACTERES_REVISADOS = 300_000;

/** Deshace los `%XX` de todo el texto, sin lanzar nunca: los reescritores de ligas (p. ej. Safe Links de Microsoft) la llevan codificada dentro de otra URL. */
const sinPorcentajes = (t: string): string => t.replace(/%[0-9a-f]{2}/gi, (m) => String.fromCharCode(parseInt(m.slice(1), 16)));

/** ¿El cuerpo trae la liga de baja FIRMADA para esta dirección? (HMAC en tiempo constante; ver `verificarBaja`). */
function traeLigaFirmadaDe(correo: string, d: RespuestaCampanaEntrante): boolean {
  const crudo = `${d.text ?? ''}\n${d.html ?? ''}`.slice(0, MAX_CARACTERES_REVISADOS);
  for (const texto of [crudo, sinPorcentajes(crudo)]) {
    let revisadas = 0;
    for (const m of texto.matchAll(LIGA_DE_BAJA)) {
      if (++revisadas > MAX_LIGAS_POR_VARIANTE) break;
      let e: string;
      try { e = decodeURIComponent(m[1]); } catch { continue; }
      if (e.trim().toLowerCase() !== correo) continue;
      if (verificarBaja(correo, m[2])) return true;
    }
  }
  return false;
}

/** ¿Hay con qué creerle al remitente? Falla cerrado: sin información o ante cualquier duda, NO verificado. */
export function verificarRemitenteDeRespuesta(d: RespuestaCampanaEntrante): VerificacionRemitente {
  // N-2: AUTORIZAR lee el `From` con la dirección ESTRICTA (`direccionDeRemitente`, que no adivina): «<victima@empresa.mx@evil.com>» no es
  // ninguna para ella, y la tolerante (`extraerCorreo`, hecha para enrutar) daba «victima@empresa.mx». Y lo verificado tiene que ser lo MISMO
  // que luego suprime `procesarRespuestaCampana`, que lee el `From` con la tolerante: si las dos no coinciden («<victima@empresa.mx>
  // <atacante@evil.mx>»: la estricta lee la última dirección y la tolerante la primera) no se le cree a nadie.
  const correo = direccionDeRemitente(d.from);
  if (!correo || correo !== extraerCorreo(d.from)) return { verificado: false, motivo: 'sin_informacion' };

  if (dmarcAprobado(d.authentication)) return { verificado: true, via: 'autenticacion_del_proveedor' };
  if (traeLigaFirmadaDe(correo, d)) return { verificado: true, via: 'enlace_firmado' };
  // Con `authentication` presente y sin `pass`, el proveedor SÍ dijo algo (no autenticó): eso es «rechazado», no «sin información».
  return { verificado: false, motivo: esObjeto(d.authentication) ? 'rechazado' : 'sin_informacion' };
}

export interface PlanDeRespuesta {
  /** Lo que se le entrega a `procesarRespuestaCampana`. */
  evento: RespuestaCampanaEvento;
  /** Cómo procesarlo: el texto plano YA calculado, o `bajaSinVerificar` (no suprimir ni borrar nada). */
  opciones: OpcionesRespuestaCampana;
  /** `true` = es una BAJA que no se pudo verificar: entra como respuesta común y queda para revisión humana. */
  revisionManual: boolean;
  verificacion: VerificacionRemitente;
}

/**
 * Decide QUÉ se le entrega a `procesarRespuestaCampana` y CÓMO. Una respuesta que no pide la baja pasa tal cual; una BAJA
 * con remitente verificado también (el comportamiento de siempre, completo); una BAJA que no se pudo verificar viaja con
 * `bajaSinVerificar` y SIN el asunto ni el cuerpo del remitente, para que no suprima ni borre y quede a la vista de una
 * persona. El texto plano se calcula UNA sola vez aquí y viaja ya hecho (antes se repetía en las dos funciones).
 */
export function planDeRespuesta(d: RespuestaCampanaEntrante): PlanDeRespuesta {
  const verificacion = verificarRemitenteDeRespuesta(d);
  const cuerpo = textoPlano(d.text, d.html);
  // Mismo criterio exacto que `procesarRespuestaCampana`: asunto a 200 caracteres y cuerpo en texto plano.
  const pideBaja = esBaja((d.subject ?? '').slice(0, 200), cuerpo);
  if (pideBaja && !verificacion.verificado) {
    return { evento: { from: d.from }, opciones: { bajaSinVerificar: true }, revisionManual: true, verificacion };
  }
  return { evento: { from: d.from, subject: d.subject }, opciones: { cuerpo }, revisionManual: false, verificacion };
}
