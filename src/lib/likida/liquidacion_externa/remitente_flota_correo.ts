// ═══════════════════════════════════════════════════════════════════════════
// F27 (escaneo de seguridad del 2-dic-2026): LO QUE UNA FLOTA PUEDE ELEGIR DEL REMITENTE DE SU CORREO.
//
// Los desgloses de la flota salen desde el dominio de envío de Likida: SPF, DKIM y DMARC los firma Likida, y un correo que los pasa
// se lee como «de Likida». `enviarCorreo` acepta `remitenteCorreo` cuando su dominio es el de envío (o su dominio padre, mail.likida.ai
// ⇒ likida.ai) y de la parte local no pregunta nada. La flota guardaba su «correo emisor» y «nombre del remitente» tal cual, así que
// `seguridad@likida.ai` + «Likida Seguridad» salía como un correo de Likida con la nómina y los textos de esa flota, y la copia a la oficina
// (`[Copia] …`) llegaba al buzón de Likida que ella nombrara.
//
// La regla: la flota NO elige nada del dominio de Likida.
//   · Una dirección del dominio de Likida —la elija como correo emisor o la haya guardado antes— se sustituye por el remitente del
//     sistema (`ventas@likida.ai`, el de siempre cuando la flota no configuró ninguno). Una dirección de OTRO dominio sigue intacta: el
//     envío actual no la usa como remitente (solo el dominio de Likida pasa por `remitenteCompletoValido`), pero sí es la copia y la
//     dirección de respuesta de la flota, y es el punto de extensión del transporte propio del cliente (T-A1-27).
//   · R4-T7: LISTA BLANCA, no lista negra. Reconocer «es de Likida» sobre el texto crudo no alcanza: `x@likida.ai.` (punto final, que es el mismo
//     dominio), `x@ｌｉｋｉｄａ.ai` (ancho completo) o `x@likida.ai` + un carácter de ancho cero pasan la forma laxa del formulario y no se
//     reconocían, y la copia a la oficina y el aviso de la corrida (que salen AL correo emisor) iban a un buzón de Likida. Ahora el correo emisor
//     solo se usa si tiene la forma ASCII estricta que el envío real honra (`remitenteCompletoValido`, la misma comprobación); todo lo demás se
//     sustituye por el remitente del sistema, y el guardado de la configuración lo exige. Además el texto se lleva a su forma comparable (NFKC,
//     sin espacios ni caracteres de formato ni puntos finales) antes de reconocer el dominio.
//   · El nombre visible se limpia (control, formato/bidireccional, comillas, `<>` y `\`; ≤ 60) y se descarta si trae una dirección de
//     correo o una liga (una dirección dentro del nombre puede leerse como el remitente real), letras de otra escritura (homoglifos) o la
//     marca «Likida». Descartado, el correo sale con el nombre de siempre (`Likida`), que es el del propio sistema.
// El filtro del nombre es de mejor esfuerzo, no un detector de suplantación: lo que cierra el hallazgo es la dirección.
// RESIDUO ACEPTADO (decisión de producto, R4-T7): el nombre visible sigue siendo libre mientras pase el filtro. «SAT Notificaciones» (u otra
// institución que no sea Likida) sale tal cual, firmado por Likida desde `ventas@likida.ai`: no se filtran nombres de terceros.
// ═══════════════════════════════════════════════════════════════════════════

import { remitenteCompletoValido } from '@/lib/correo/enviar';

/** El remitente del sistema para los correos de la flota: lo que se usa cuando ella no configuró correo emisor (decisión del dueño, C10). */
export const REMITENTE_DE_SISTEMA = 'ventas@likida.ai';

const MAX_NOMBRE_REMITENTE = 60;

/**
 * El dominio de una dirección, en su forma comparable (R4-T7): NFKC (el ancho completo pasa a ASCII), minúsculas, sin espacios ni caracteres de
 * formato (cero-ancho) y sin puntos finales (`likida.ai.` es el mismo dominio que `likida.ai`).
 */
const dominioDe = (correo: string): string | null => {
  const t = correo.normalize('NFKC').toLowerCase().replace(/[\s\p{Cf}]+/gu, '');
  return /^[^@]+@([^@]+?)\.*$/.exec(t)?.[1] ?? null;
};
/** ¿`dominio` es `raiz` o cuelga de ella (`mail.likida.ai` de `likida.ai`)? */
const esDelDominio = (dominio: string, raiz: string): boolean => dominio === raiz || dominio.endsWith(`.${raiz}`);

/**
 * ¿La dirección es del dominio de envío de Likida? Sí si su dominio es, o cuelga de, el del remitente del sistema, el de envío
 * (`RESEND_EMAIL_DOMAIN`) o el dedicado de los desgloses; y también si es un dominio PADRE del de envío (`likida.ai` para `mail.likida.ai`),
 * que es justo lo que `enviarCorreo` honra como remitente completo (`remitenteCompletoValido`). El dominio se calcula aquí (la FORMA de la
 * dirección sí se le pide a `remitenteCompletoValido`: ver `correoEmisorEnFormaValida`); una prueba compara ambas reglas.
 */
export function esDireccionDeLikida(correo: string): boolean {
  const dominio = dominioDe(correo);
  if (!dominio || !dominio.includes('.')) return false;
  const limpio = (v: string | undefined): string => (v ?? '').trim().toLowerCase();
  const envio = limpio(process.env.RESEND_EMAIL_DOMAIN);
  const raices = [limpio(dominioDe(REMITENTE_DE_SISTEMA) ?? undefined), envio, limpio(process.env.RESEND_EMAIL_DOMAIN_LIQUIDACIONES)].filter((r) => r !== '');
  return raices.some((raiz) => esDelDominio(dominio, raiz)) || (envio !== '' && esDelDominio(envio, dominio));
}

/**
 * R4-T7: la dirección ya normalizada (minúsculas, sin espacios) si tiene la FORMA ASCII estricta que el envío real honra como remitente, o `null`.
 * Es la comprobación de forma de `remitenteCompletoValido` (enviar.ts), la misma y no una copia: se le da como dominio de envío el de la propia
 * dirección para que solo opine de la forma (la relación con el dominio de Likida la decide `esDireccionDeLikida`).
 */
export function correoEmisorEnFormaValida(correo: string | null | undefined): string | null {
  const c = (correo ?? '').trim();
  const dominio = dominioDe(c);
  return dominio === null ? null : remitenteCompletoValido(c, dominio);
}

/**
 * El correo emisor que se usa de verdad: `null` si la flota no configuró ninguno; el remitente del sistema si el configurado es una dirección de
 * Likida o NO tiene la forma ASCII estricta (R4-T7: lista blanca); el configurado, normalizado, en cualquier otro caso.
 */
export function correoEmisorDeFlota(configurado: string | null | undefined): string | null {
  const c = (configurado ?? '').trim();
  if (c === '') return null;
  const valido = correoEmisorEnFormaValida(c);
  if (valido === null) return REMITENTE_DE_SISTEMA;
  return esDireccionDeLikida(valido) ? REMITENTE_DE_SISTEMA : valido;
}

/** Control (CR/LF incluidos), formato (cero-ancho, marcas y controles bidireccionales), separadores de línea y los signos que arman otra cabecera. */
const RE_SIN_USO = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>"\\]/gu;
/** Todo lo que no sea letra latina, número, puntuación, símbolo o espacio: otra escritura (homoglifos), marcas sueltas. */
const RE_OTRA_ESCRITURA = /[^\p{Script=Latin}\p{N}\p{P}\p{S}\p{Zs}]/u;
const LECTURA_DE_LETRAS: Record<string, string> = { '1': 'i', '!': 'i', '|': 'l', 'ı': 'i', 'ł': 'l', '0': 'o', '3': 'e', '4': 'a', '5': 's', '$': 's', '7': 't' };

/** El nombre leído como letras («L1k!da», «l.i.k.i.d.a», «Líkida» ⇒ «likida»), para buscar la marca. */
const comoLetras = (texto: string): string =>
  texto.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[1!|ıł03457$]/g, (c) => LECTURA_DE_LETRAS[c] ?? c)
    .replace(/[^a-z]/g, '');

/**
 * El nombre visible del remitente ya limpio, o `undefined` si no hay nombre o no es seguro (el correo sale con el nombre de siempre).
 * Un nombre legítimo («Nómina Prueba», «Transportes Pérez, S.A. de C.V.») pasa tal cual, salvo espacios repetidos y el tope de 60.
 */
export function nombreRemitenteSeguro(nombre: string | null | undefined): string | undefined {
  if (!nombre) return undefined;
  const limpio = nombre.normalize('NFC').replace(RE_SIN_USO, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NOMBRE_REMITENTE).trim();
  if (limpio === '') return undefined;
  if (/@|:\/\/|www\./i.test(limpio)) return undefined;
  if (RE_OTRA_ESCRITURA.test(limpio)) return undefined;
  if (comoLetras(limpio).includes('likida')) return undefined;
  return limpio;
}
