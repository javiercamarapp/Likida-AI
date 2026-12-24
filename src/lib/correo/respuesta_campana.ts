// ═══════════════════════════════════════════════════════════════════════════
// LA RESPUESTA A UN CORREO DE CAMPAÑA (c5-2) — la promesa del pie, cumplida.
//
// Todo correo de campaña sale de `avisos@<dominio>` con el pie «responde con
// la palabra BAJA y no volveremos a escribirte». Hasta este módulo, esa
// promesa era MENTIRA: el webhook de correo entrante descartaba como
// `sin_buzon` cualquier respuesta (solo entendía los buzones-token de las
// flotas), nadie escribía `direccion:'respuesta'` en el historial — así que
// el freno del SDR era código muerto — y la BAJA no suprimía nada: quien la
// pedía recibía los seguimientos +3/+7 igual.
//
// Qué hace, en orden:
//   1. Detecta la BAJA en asunto o en el texto NUEVO del cuerpo (palabra
//      completa, sin importar mayúsculas; A37-S25-01: nunca en lo citado) y suprime la dirección PARA SIEMPRE — incluso si el
//      remitente no matchea ningún prospecto: la baja es de la persona, no
//      de nuestra contabilidad.
//   2. Si matchea un prospecto, BORRA de inmediato los datos de esa persona
//      (AUDITORÍA 25, ALTO — ver `borrarDatosPersonaPorBaja`): el aviso
//      promete "se borran tus datos de persona" y, hasta esta migración de
//      código, no se borraba nada.
//   3. Registra `direccion:'respuesta'` en el historial del prospecto (0118)
//      — eso detiene la cadencia del SDR, que ya la miraba. Esta fila SÍ
//      cuenta como "toque reciente" para el filtro de frialdad de
//      `purgar_prospecto_persona` (0258), pero para ENTONCES la persona que
//      pidió la baja ya no tiene datos que purgar — el paso 2 la adelantó.
//   4. Avisa al operador: el cierre es humano; la máquina jamás contesta una
//      respuesta.
//
// Una BAJA cuyo remitente NO se pudo verificar (`respuesta_campana_remitente.ts`: el `From` de un correo lo
// falsifica cualquiera) entra con `{ bajaSinVerificar: true }` y es el caso inverso: NO suprime ni borra nada. Queda en
// `correo_respuesta_pendiente` (1060) —que pausa los envíos a esa dirección— con un aviso PROPIO por prospecto (R3-3)
// para que una persona decida. Una respuesta común sin verificar (`sinVerificar`) también espera ahí: no entra al historial,
// así que no detiene los seguimientos de nadie. Nada de lo que escribió el remitente se guarda ni se avisa.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { suprimirCorreoConfirmado } from '@/lib/likida/agentes/enviador';
import { borrarRespuestasPendientes, guardarRespuestaPendiente, type VerificacionPendiente } from '@/lib/correo/respuesta_pendiente';
import { alertarOperador, type TextoInformativo } from '@/lib/observability/alerta';
import { rateLimit } from '@/lib/ratelimit';
import { logger } from '@/lib/logger';
import { direccionDeEncabezado } from '@/lib/correo/remitente';

/** El buzón del que sale la campaña (enviar.ts, remitente local 'avisos'). */
export function direccionDeCampana(): string | null {
  const dominio = process.env.RESEND_EMAIL_DOMAIN;
  return dominio ? `avisos@${dominio}`.toLowerCase() : null;
}

/**
 * A37-S25-02: `ilike` trata `_` y `%` como comodines y el regex de extracción
 * admite ambos en la parte local. Sin escapar, `juan_perez@x.com` casa también
 * `juanXperez@x.com`, y un remitente `%@dominio.com` casaría todo el dominio:
 * la baja de uno anonimizaría a otro. `\\` se escapa primero.
 */
export function escaparLike(valor: string): string {
  return valor.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** El correo pelón de un encabezado From/To ("Nombre <a@b>" o "a@b"). */
export function extraerCorreo(encabezado: string | undefined | null): string | null {
  return direccionDeEncabezado(encabezado);
}

/** ¿Alguno de los destinatarios es el buzón de campaña? Exportada para su
 *  prueba: es la llave que separa «respuesta a la campaña» de «correo de
 *  facturas de una flota» en el mismo webhook. */
export function esRespuestaACampana(destinatarios: readonly string[], buzonCampana: string): boolean {
  return destinatarios.some((d) => extraerCorreo(d) === buzonCampana);
}

/**
 * Lo que NO es el texto nuevo de quien contestó: el encabezado de cita («El … escribió:»,
 * «On … wrote:», «-----Original Message-----», «De:/From:») y todo lo que sigue.
 */
const INICIO_DE_CITA =
  /^\s*(?:-{2,}\s*(?:original message|mensaje original|forwarded message|mensaje reenviado)|_{5,}|on\s.{0,200}wrote:\s*$|el\s.{0,200}escribi[óo]:\s*$|(?:de|from|enviado el|sent)\s*:)/i;

/** El pie que nosotros mismos ponemos en cada correo de campaña, por si el cliente lo pega sin marcarlo como cita. */
const PIE_DE_CAMPANA: readonly RegExp[] = [
  /si\s+prefieres\s+no\s+recibir\s+estos\s+correos,?/gi,
  /responde\s+con\s+la\s+palabra\s+[«"“]?baja[»"”]?/gi,
  /responde\s+[«"“]?baja[»"”]?/gi,
  /no\s+volveremos\s+a\s+escribirte/gi,
  /darte\s+de\s+baja:\s*\S+/gi,
  /darme\s+de\s+baja\s+de\s+estos\s+correos/gi,
];
const sinPieDeCampana = (t: string): string => PIE_DE_CAMPANA.reduce((acc, re) => acc.replace(re, ' '), t);

/** «Estoy de baja médica», «de baja por maternidad»: incapacidad de quien contesta, no una petición. */
const BAJA_LABORAL =
  /\b(?:(?:estoy|est[aá]|se\s+encuentra|me\s+encuentro|permanezco|sigo|continuo|contin[uú]o)\s+(?:de|en)\s+baja|de\s+baja\s+(?:m[eé]dica|laboral|por\s+(?:maternidad|paternidad|enfermedad|incapacidad)))\b/gi;

/** En un cuerpo largo la palabra suelta no basta: tiene que ser una petición explícita. */
const PETICION_EXPLICITA =
  /(?:^|\n)\s*baja[\s.!]*(?:\n|$)|\b(?:darme|d[eé]nme|dar(?:nos)?|d[eé]nnos|me\s+den|nos\s+den|me\s+des|quiero|solicito|solicitamos|pido|pedimos|favor\s+de|por\s+favor)\s+(?:de\s+baja|la\s+baja|baja)\b|\bunsubscribe\b|\bremove\s+me\b/i;
const CUERPO_NUEVO_CORTO = 300;

/** El texto que el remitente ESCRIBIÓ ahora: sin citas («>»), sin el hilo de abajo y sin nuestro pie. */
export function textoNuevo(cuerpo: string | null): string {
  const nuevas: string[] = [];
  for (const linea of (cuerpo ?? '').slice(0, 4_000).split(/\r?\n/)) {
    if (INICIO_DE_CITA.test(linea)) break;
    if (/^\s*>/.test(linea)) continue;
    nuevas.push(linea);
  }
  return sinPieDeCampana(nuevas.join('\n')).replace(BAJA_LABORAL, ' ').trim();
}

/** ¿El texto pide la BAJA? Palabra COMPLETA en el asunto o en el texto NUEVO del
 *  cuerpo — «necesito darme de baja» cuenta; «trabaja» no. A37-S25-01: lo CITADO
 *  (incluido nuestro propio pie «responde BAJA»), la incapacidad laboral de un
 *  autorespondedor y, en un cuerpo largo, la palabra suelta, NO cuentan: borrar
 *  a quien solo contestó «sí, llámame» destruye el lead más caliente. */
export function esBaja(asunto: string | null, cuerpo: string | null): boolean {
  const reAsunto = sinPieDeCampana(asunto ?? '').replace(BAJA_LABORAL, ' ');
  if (/\bbaja\b/i.test(reAsunto) || /\bunsubscribe\b/i.test(reAsunto)) return true;
  const nuevo = textoNuevo(cuerpo);
  if (nuevo.length > CUERPO_NUEVO_CORTO) return PETICION_EXPLICITA.test(nuevo);
  return /\bbaja\b/i.test(nuevo) || /\bunsubscribe\b/i.test(nuevo);
}

/**
 * Cuántos caracteres de `text` y de `html` se leen (R3-2). El buzón de campaña (avisos@) está abierto a cualquiera, así que
 * el cuerpo es una entrada hostil posible; el criterio de BAJA solo mira los primeros 4,000 caracteres del texto NUEVO
 * (`textoNuevo`), que en una respuesta real van al inicio: procesar más no cambia el veredicto y sí el costo.
 */
export const MAX_CARACTERES_CUERPO = 50_000;

/**
 * Quita de `html` cada bloque que abre con `apertura` y cierra con el PRIMER `cierre` posterior (lo mismo que
 * `.replace(/<x[\s\S]*?<\/x>/gi, ' ')`), pero en tiempo LINEAL: aquella expresión, con muchas aperturas y ningún cierre,
 * recorre hasta el final desde CADA apertura (cuadrática). Aquí, si ya no hay cierre, tampoco lo habrá para las aperturas
 * siguientes y se corta. Sin cierre no hay bloque: el texto queda como está.
 */
function quitarBloques(html: string, apertura: RegExp, cierre: RegExp, largoApertura: number): string {
  let salida = '';
  let desde = 0;
  for (;;) {
    apertura.lastIndex = desde;
    const a = apertura.exec(html);
    if (!a) break;
    cierre.lastIndex = a.index + largoApertura;
    const c = cierre.exec(html);
    if (!c) break;
    salida += `${html.slice(desde, a.index)} `;
    desde = c.index + c[0].length;
  }
  return salida + html.slice(desde);
}

/**
 * Corta desde el primer `<div …class="…gmail_quote|yahoo_quoted|moz-cite…">` hasta el final (el hilo citado de Gmail, Yahoo
 * y Thunderbird). Equivale a `.replace(/<div[^>]*class=["'][^"']*(?:…)[^"']*["'][\s\S]*$/i, ' ')`, que es cuadrática con muchos
 * `<div` sin `>`; esta recorre cada etiqueta una sola vez. Un `class=` solo cuenta DENTRO de la etiqueta (antes de su primer
 * `>`), pero su valor llega hasta la siguiente comilla, aunque cruce el `>`.
 */
function sinHiloCitadoDeDiv(html: string): string {
  const abre = /<div/gi;
  const clase = /class=["']/gi;
  const comilla = /["']/g;
  let desde = 0;
  for (;;) {
    abre.lastIndex = desde;
    const a = abre.exec(html);
    if (!a) return html;
    const inicio = a.index + 4;
    const fin = html.indexOf('>', inicio);
    const limite = fin === -1 ? html.length : fin;
    // Solo se busca `class=` dentro de ESTA etiqueta: así cada carácter se examina una vez en todo el recorrido.
    const etiqueta = html.slice(inicio, limite);
    clase.lastIndex = 0;
    for (let c = clase.exec(etiqueta); c; c = clase.exec(etiqueta)) {
      const valorDesde = inicio + c.index + c[0].length;
      comilla.lastIndex = valorDesde;
      const cierra = comilla.exec(html);
      // Sin comilla de cierre no hay valor completo, ni aquí ni en ninguna etiqueta posterior (todas necesitan su comilla).
      if (!cierra) return html;
      if (/gmail_quote|yahoo_quoted|moz-cite/i.test(html.slice(valorDesde, cierra.index))) return `${html.slice(0, a.index)} `;
    }
    if (fin === -1) return html;
    desde = fin + 1;
  }
}

/** Lo mismo que `.replace(/<[^>]+>/g, ' ')` (cada `<` hasta el primer `>` posterior, con al menos un carácter en medio), en tiempo lineal. */
function sinEtiquetas(html: string): string {
  let salida = '';
  let desde = 0;
  for (;;) {
    const abre = html.indexOf('<', desde);
    if (abre === -1) break;
    const cierra = html.indexOf('>', abre + 1);
    // Sin más `>` ninguna `<` posterior cierra una etiqueta: el resto es texto.
    if (cierra === -1) break;
    if (cierra === abre + 1) {
      // `<>`: sin nombre no es una etiqueta; se queda como texto.
      salida += html.slice(desde, abre + 1);
      desde = abre + 1;
      continue;
    }
    salida += `${html.slice(desde, abre)} `;
    desde = cierra + 1;
  }
  return salida + html.slice(desde);
}

/**
 * El texto visible de un cuerpo que puede venir en HTML (sin lo citado: blockquote / gmail_quote). R3-2: la entrada se acota
 * (`MAX_CARACTERES_CUERPO`) y todo el recorrido es lineal; con expresiones perezosas un `'<style'` repetido tardaba segundos.
 */
export function textoPlano(texto: string | undefined, html: string | undefined): string {
  const plano = typeof texto === 'string' ? texto.slice(0, MAX_CARACTERES_CUERPO) : '';
  if (plano.trim()) return plano;
  // Límite conocido (N-4): en un correo solo HTML con más de 50,000 caracteres de estilos antes del texto, la palabra BAJA queda fuera de este recorte y entra como respuesta común (nunca como BAJA falsa); hoy no se alcanza porque el webhook no trae cuerpo.
  const crudo = typeof html === 'string' ? html.slice(0, MAX_CARACTERES_CUERPO) : '';
  const sinEstilos = quitarBloques(crudo, /<style/gi, /<\/style>/gi, '<style'.length);
  const sinCitas = quitarBloques(sinEstilos, /<blockquote/gi, /<\/blockquote>/gi, '<blockquote'.length);
  return sinEtiquetas(sinHiloCitadoDeDiv(sinCitas)).replace(/\s+/g, ' ');
}

export interface RespuestaCampanaEvento {
  from?: string;
  subject?: string;
  text?: string;
  html?: string;
}

/**
 * AUDITORÍA 25 (ALTO) → AUDITORÍA 28 (LEG-M3, MEDIO, REINCIDENTE): el borrado
 * real de una BAJA. Antes de la 25, un BAJA solo suprimía el correo (no
 * volver a escribirle) y registraba un `prospecto_contacto` que además
 * REINICIABA el reloj de 365 días de `purgar_prospecto_persona` — ejercer el
 * derecho alargaba la retención en vez de acortarla. La 25 borró tres tablas
 * a mano; la fuente de verdad real es `purgar_prospecto_persona` (0258, ver
 * su cabecera en `supabase/migrations/0258_purga_satelites_prospecto.sql`),
 * que decide SEIS. Esta función replica su inventario en TS —invocar la
 * purga desde aquí exigiría una RPC nueva (migración), fuera de este lote—,
 * así que 0258 manda: si esa función cambia de columnas o de tablas, este
 * inventario se queda desactualizado hasta que alguien lo note.
 *
 * Las seis, con el mismo criterio de columnas que 0258:
 *   · `prospecto_persona` → DELETE (la fila entera es la persona).
 *   · `prospecto_correo` → DELETE (cada fila es un correo de esta persona).
 *   · `prospecto_toque.resumen` → NULL: la prosa puede nombrar a la persona
 *     (0130) y NO se acota a `esContactoPrincipal` — el toque es del
 *     PROSPECTO, y cualquiera de sus contactos pudo dejar el nombre ahí.
 *   · `prospecto` (cabecera) → columnas de persona a NULL — SOLO si
 *     `esContactoPrincipal`: si quien pidió la baja era una copia
 *     (`prospecto_correo`), la cabecera es de OTRA persona.
 *   · `prospecto_dossier` (telefonos/datos) → NULL — mismo gate que la
 *     cabecera: es la ficha del prospecto, no de un contacto suelto.
 *   · `cola_aprobacion` → DELETE por `prospecto_id` — mismo gate. La tabla
 *     (0117) NO tiene columna de destinatario/correo, solo `prospecto_id`: no
 *     hay forma de acotar a la pieza de ESTE correo, así que se borran todas
 *     las del prospecto, igual que hace 0258 (`cuerpo` es NOT NULL, no se
 *     puede anonimizar en sitio).
 *
 * No toca (mismas exentas que 0258, con su razón): `prospecto_contacto` (sin
 * datos de persona por diseño — y es donde ESTA función deja su propio
 * historial) y `comercial_evento` (la anonimiza `purgar_comercial_evento` por
 * edad, no por baja).
 *
 * Respeta `conservar_hasta` (0148) SOLO en `prospecto_persona`, igual que
 * antes de esta migración: un freno humano vigente (p. ej. un ARCO de acceso
 * en curso) no se pisa por una BAJA concurrente en esa tabla. Las cinco
 * tablas nuevas no comprueban `conservar_hasta` — 0258 sí lo hace, pero a
 * nivel de lote (congela el prospecto ENTERO antes de decidir a quién tocar);
 * replicar ese filtro aquí, por prospecto individual, queda fuera de este
 * lote y se deja escrito como pendiente.
 *
 * Mejor esfuerzo por tabla: el fallo de una no debe impedir el resto: cada
 * una se registra si truena, y nunca lanza hacia el webhook que la llama
 * (mismo contrato que `suprimirCorreo`).
 *
 * A37-S25-03: devuelve `true` solo si TODAS las tablas aplicables se
 * borraron/anonimizaron. Antes un timeout dejaba la persona en la base y el
 * webhook contestaba 200 (Resend no reintenta): un éxito falso sobre una
 * promesa legal. Quien llama debe tratar `false` como «reintentar» (503/500);
 * el reintento es idempotente (delete/update por las mismas llaves).
 */
export async function borrarDatosPersonaPorBaja(prospectoId: string, correo: string, esContactoPrincipal: boolean): Promise<boolean> {
  let completo = true;
  const fallo = (evento: string, err: { message: string } | null): void => {
    if (!err) return;
    completo = false;
    logger.error(evento, { prospecto: prospectoId, err: err.message });
  };
  const db = supabaseAdmin();
  const ahoraIso = new Date().toISOString();

  const { error: errPersona } = await db.from('prospecto_persona')
    .delete()
    .eq('prospecto_id', prospectoId)
    .ilike('correo', escaparLike(correo))
    .or(`conservar_hasta.is.null,conservar_hasta.lt.${ahoraIso}`);
  fallo('campania.baja_persona_no_borrada', errPersona);

  const { error: errCopia } = await db.from('prospecto_correo')
    .delete()
    .eq('prospecto_id', prospectoId)
    .ilike('correo', escaparLike(correo));
  fallo('campania.baja_correo_no_borrado', errCopia);

  // 0258 (bloque `prospecto_toque`): la prosa fuera, el hecho (canal, fecha,
  // actor interno) se queda. Del PROSPECTO, no del contacto — sin gate de
  // `esContactoPrincipal`.
  const { error: errToque } = await db.from('prospecto_toque')
    .update({ resumen: null })
    .eq('prospecto_id', prospectoId);
  fallo('campania.baja_toque_no_anonimizado', errToque);

  // Solo si ESTE correo era el contacto de cabecera del prospecto: si el
  // remitente era una copia (`prospecto_correo`), el nombre/correo/teléfono
  // de cabecera son de OTRA persona y no se tocan — ni la ficha del
  // prospecto que cuelga de esa misma cabecera (dossier, piezas en cola).
  if (esContactoPrincipal) {
    const sinPersona = {
      contacto_nombre: null, telefono: null, correo: null, notas: null,
      lead_clave: null, mensaje_wa: null, mensaje_correo_asunto: null,
      mensaje_correo: null, mensajes_generados_en: null, mensajes_modelo: null,
      atribucion: null, updated_at: ahoraIso,
    };
    // 1061: los envíos repetidos del formulario se guardan aparte con el mismo correo; la baja también los alcanza. Primero las
    // copias: si esto falla, el prospecto principal conserva el correo y el reintento vuelve a encontrarlos.
    const { error: errCopias } = await db.from('prospecto').update(sinPersona)
      .eq('correo_normalizado', correo.trim().toLowerCase()).not('por_revisar', 'is', null);
    fallo('campania.baja_copias_no_anonimizadas', errCopias);
    if (errCopias) return false;

    const { error: errPrincipal } = await db.from('prospecto').update(sinPersona).eq('id', prospectoId);
    fallo('campania.baja_prospecto_no_anonimizado', errPrincipal);

    // 0258 (bloque `prospecto_dossier`): telefonos/datos son lo personal; el
    // resto de la ficha (historia/empleados/flotilla/fuentes) es de la
    // EMPRESA y se queda.
    const { error: errDossier } = await db.from('prospecto_dossier')
      .update({ telefonos: null, datos: null })
      .eq('prospecto_id', prospectoId);
    fallo('campania.baja_dossier_no_anonimizado', errDossier);

    // 0258 (bloque `cola_aprobacion`): borrador completo con el nombre de
    // pila adentro (0117) — no hay columna de destinatario que permita acotar
    // a la pieza de este correo, así que se borran todas las del prospecto.
    const { error: errPiezas } = await db.from('cola_aprobacion')
      .delete()
      .eq('prospecto_id', prospectoId);
    fallo('campania.baja_piezas_no_borradas', errPiezas);
  }
  return completo;
}

export interface ProspectoPorCorreo {
  prospectoId: string | null;
  /** ¿El correo es el contacto de cabecera del prospecto (`prospecto.correo`),
   *  o solo apareció como copia en `prospecto_correo`? */
  esContactoPrincipal: boolean;
}

/** El mismo prospecto que ve `procesarRespuestaCampana`: por correo
 *  principal, o por cualquiera de las copias que dejó el investigador
 *  (0217). Exportada para que la liga de un clic (`api/correo/baja`) borre
 *  los mismos datos que borraría una respuesta de correo. */
export async function resolverProspectoPorCorreo(correo: string): Promise<ProspectoPorCorreo | { error: string }> {
  const { data: porPrincipal, error: errPrincipal } = await supabaseAdmin()
    .from('prospecto').select('id')
    .ilike('correo', escaparLike(correo)).is('duplicado_de', null)
    // 1061: con un envío repetido del mismo correo, manda el prospecto ya trabajado y no la copia por revisar.
    .order('por_revisar', { ascending: true, nullsFirst: true }).order('created_at', { ascending: true }).limit(1);
  if (errPrincipal) return { error: `prospecto ilegible: ${errPrincipal.message}` };
  const idPrincipal = (porPrincipal?.[0] as { id: string } | undefined)?.id ?? null;
  if (idPrincipal) return { prospectoId: idPrincipal, esContactoPrincipal: true };

  const { data: porCopia, error: errCopia } = await supabaseAdmin()
    .from('prospecto_correo').select('prospecto_id')
    .eq('correo', correo).limit(1);
  if (errCopia) return { error: `prospecto_correo ilegible: ${errCopia.message}` };
  const idCopia = (porCopia?.[0] as { prospecto_id: string } | undefined)?.prospecto_id ?? null;
  return { prospectoId: idCopia, esContactoPrincipal: false };
}

/**
 * La misma baja real de `borrarDatosPersonaPorBaja`, pero para el camino que
 * solo tiene un correo (la liga de un clic, `api/correo/baja/route.ts`) y no
 * pasó ya por `resolverProspectoPorCorreo`. Un prospecto que no existe no es
 * error (no hay nada que borrar). A37-S08-01: si la LECTURA falla no se sabe
 * si había datos que borrar, así que LANZA — la liga responde 500 y el cliente
 * de correo reintenta (la supresión es idempotente), en vez de decir «Listo»
 * con los datos intactos.
 */
export async function borrarDatosPersonaPorBajaPorCorreo(correo: string): Promise<void> {
  const r = await resolverProspectoPorCorreo(correo);
  if ('error' in r) {
    logger.error('campania.baja_prospecto_no_resuelto', { err: r.error });
    throw new Error(r.error);
  }
  if (r.prospectoId && !(await borrarDatosPersonaPorBaja(r.prospectoId, correo, r.esContactoPrincipal))) {
    // A37-S25-03: borrado incompleto → la liga responde 500 y el cliente reintenta.
    throw new Error('borrado incompleto de datos personales');
  }
  // Ya está suprimida: lo que estuviera por confirmar de esa dirección sobra. Si falla, solo queda una fila de más por revisar.
  await borrarRespuestasPendientes(correo);
}

export type ResultadoRespuesta =
  | { ok: true; resultado: 'respuesta_registrada' | 'baja_registrada' | 'baja_sin_prospecto' | 'respuesta_sin_prospecto' | 'baja_sin_verificar' | 'respuesta_sin_verificar' | 'sin_remitente' }
  /** El historial no se pudo escribir: el llamador contesta 503 para que el
   *  proveedor reintente — perder la respuesta deja al SDR insistiéndole a
   *  quien ya contestó. La supresión de una BAJA es idempotente, así que el
   *  reintento no duplica nada que importe. */
  | { ok: false; motivo: string };

/** Cómo se procesa una respuesta que `planDeRespuesta` (`respuesta_campana_remitente.ts`) ya evaluó. */
export interface OpcionesRespuestaCampana {
  /**
   * El texto plano del cuerpo YA calculado con `textoPlano` sobre este mismo evento: evita repetir lo más caro del camino
   * (R3-2). Sin él se calcula aquí. No es una vía para afirmar una BAJA: el veredicto sigue saliendo de `esBaja`.
   */
  cuerpo?: string;
  /**
   * La respuesta pide la BAJA pero el remitente NO quedó verificado: no se suprime ni se borra nada. Queda por confirmar
   * —del asunto o del cuerpo del remitente no se guarda nada— y el operador recibe un aviso propio por prospecto.
   */
  bajaSinVerificar?: boolean;
  /** Respuesta común cuyo remitente NO quedó verificado: queda por confirmar, sin tocar el historial ni detener la cadencia. */
  sinVerificar?: boolean;
  /** Junto con `sinVerificar`: el cuerpo no se pudo leer. Puede pedir la baja, así que se pausan los envíos hasta que alguien lo lea. */
  cuerpoIlegible?: boolean;
  /** Con cualquiera de las dos anteriores: qué dijo el servidor receptor del remitente. */
  verificacion?: VerificacionPendiente;
  /** El id del correo en Resend, para poder leerlo ahí. */
  emailId?: string;
}

/**
 * Cuántos avisos de «BAJA sin verificar» (uno por prospecto) salen por hora. Los provoca un remitente ANÓNIMO —el buzón es
 * abierto y el `From` se falsifica—: sin tope, quien conozca direcciones de prospectos le mandaría al operador un correo por
 * cada una (el mismo defecto que F55 cerró en la calculadora) y gastaría la cuota de Resend que comparten los correos que sí
 * importan. Pasado el tope sale UN aviso agregado por hora y cada baja sigue por confirmar en Aprobaciones.
 */
export const TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA = 10;
const HORA_MS = 60 * 60 * 1000;
const LLAVE_TOPE_AVISOS_BAJA_SIN_VERIFICAR = 'campania:baja_sin_verificar:avisos';

const DETALLE_BAJA_SIN_VERIFICAR =
  'BAJA SIN VERIFICAR: un prospecto contestó pidiendo la baja y no se pudo comprobar que el mensaje fuera suyo; no se suprimió nada ni se borró ningún dato. Decide en Aprobaciones, «Rebotes y bajas».';

const TEXTO_BAJA_SIN_VERIFICAR: TextoInformativo = {
  asunto: '[Likida] BAJA SIN VERIFICAR: revisar a mano',
  titulo: 'BAJA sin verificar',
  avance: 'Un prospecto contestó pidiendo la baja y no se pudo comprobar que fuera él; no se suprimió nada.',
  parrafos: [
    'BAJA SIN VERIFICAR: alguien contestó un correo de campaña pidiendo la baja, pero no se pudo comprobar que el mensaje venga de esa persona (el remitente de un correo lo falsifica cualquiera). No se borró ningún dato. Si el servidor de correo no rechazó al remitente, los envíos a esa dirección quedan en pausa hasta que decidas.',
    'En el panel de Likida, Aprobaciones, «Rebotes y bajas»: ahí puedes darla de baja o descartarla. Ante la duda, dala de baja. La liga de baja de un clic que va en el pie de cada correo sí actúa sola.',
  ],
};

const TEXTO_TOPE_BAJA_SIN_VERIFICAR: TextoInformativo = {
  asunto: '[Likida] Muchas BAJAS SIN VERIFICAR en una hora',
  titulo: 'Muchas bajas sin verificar',
  avance: `Llegaron más de ${TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA} respuestas que piden la baja sin poder verificar al remitente en una hora.`,
  parrafos: [
    `BAJAS SIN VERIFICAR: en la última hora llegaron más de ${TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA} respuestas a la campaña que piden la baja sin que se pudiera comprobar al remitente. Puede ser un envío masivo falso. No se suprimió nada ni se borró ningún dato.`,
    'Todas esperan en Aprobaciones, «Rebotes y bajas». Para no llenar tu bandeja, hasta dentro de una hora no saldrá otro aviso de este tipo.',
  ],
};

/** El aviso al operador por una BAJA sin verificar: uno por prospecto y hora; pasado el tope por hora, uno solo agregado. Nunca lanza. */
async function avisarBajaSinVerificar(prospectoId: string): Promise<void> {
  // Cuenta cada aviso que se intenta (también los que el piso por prospecto descartaría): bajo ataque la señal sigue siendo «hay un volumen anormal».
  const cabe = await rateLimit(LLAVE_TOPE_AVISOS_BAJA_SIN_VERIFICAR, TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA, HORA_MS, { fallaCerrado: false });
  if (!cabe) {
    await alertarOperador(
      'campania.baja_sin_verificar',
      { codigo: 'campania_baja_sin_verificar_tope', error: `Más de ${TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA} bajas sin verificar en una hora; no se suprimió nada.` },
      TEXTO_TOPE_BAJA_SIN_VERIFICAR,
    );
    return;
  }
  // `prospectoId` entra a la huella del piso de `alertarOperador`: un aviso por prospecto, no uno por hora para todos.
  await alertarOperador(
    'campania.baja_sin_verificar',
    { codigo: 'campania_baja_sin_verificar', prospectoId, error: DETALLE_BAJA_SIN_VERIFICAR },
    TEXTO_BAJA_SIN_VERIFICAR,
  );
}

/**
 * El aviso de una respuesta común, por prospecto (F122): con la hora compartida entre todos, unas cuantas respuestas falsas escondían la
 * de un prospecto real. Las comprobadas y las que no llevan topes separados; pasado el tope, uno agregado por hora. Nunca lanza.
 */
async function avisarRespuesta(prospectoId: string, codigo: string, tope: string, detalle: string, agregado: string): Promise<void> {
  const cabe = await rateLimit(tope, TOPE_AVISOS_RESPUESTA_HORA, HORA_MS, { fallaCerrado: false });
  await alertarOperador('campania.respuesta', cabe ? { codigo, prospectoId, error: detalle } : { codigo: `${codigo}_tope`, error: agregado });
}
/** Avisos de respuesta por hora, contados aparte para las comprobadas y las que no. */
export const TOPE_AVISOS_RESPUESTA_HORA = 20;
/** Una respuesta más del mismo prospecto dentro de este plazo no agrega otra fila al historial: la primera ya detuvo la cadencia (F93). */
const VENTANA_RESPUESTA_REPETIDA_MS = 24 * 60 * 60 * 1000;

/** Lo que no se pudo comprobar: queda por confirmar y se avisa. No escribe en el historial, no suprime y no borra. */
async function dejarPorConfirmar(remitente: string, prospectoId: string | null, opciones: OpcionesRespuestaCampana): Promise<ResultadoRespuesta> {
  const baja = opciones.bajaSinVerificar === true;
  // Una respuesta común de quien no es prospecto no tiene qué confirmar; una BAJA es de la persona, esté o no en nuestra lista.
  if (!prospectoId && !baja) {
    logger.info('campania.respuesta_sin_prospecto', { baja: false, sinVerificar: true });
    return { ok: true, resultado: 'respuesta_sin_prospecto' };
  }
  const ilegible = !baja && opciones.cuerpoIlegible === true;
  const guardada = await guardarRespuestaPendiente({
    correo: remitente, tipo: baja ? 'baja' : ilegible ? 'ilegible' : 'respuesta', verificacion: opciones.verificacion ?? 'sin_informacion', emailId: opciones.emailId,
  });
  if (!guardada) return { ok: false, motivo: 'la respuesta por confirmar no se pudo guardar' };
  if (prospectoId && baja) await avisarBajaSinVerificar(prospectoId);
  if (prospectoId && ilegible) {
    await avisarRespuesta(prospectoId, 'campania_respuesta_ilegible', 'campania:respuesta_ilegible:avisos',
      'Contestó un prospecto y NO se pudo leer su correo: puede estar pidiendo la baja. Los envíos a esa dirección están en pausa; léelo en Resend y decide en Aprobaciones, «Rebotes y bajas».',
      'Llegaron muchas respuestas que no se pudieron leer en una hora; alguna puede pedir la baja. Esperan en Aprobaciones, «Rebotes y bajas».');
  } else if (prospectoId && !baja) {
    await avisarRespuesta(prospectoId, 'campania_respuesta_sin_verificar', 'campania:respuesta_sin_verificar:avisos',
      'Llegó una respuesta a nombre de un prospecto y NO se pudo comprobar el remitente. Los seguimientos no se detuvieron: confírmala o descártala en Aprobaciones, «Rebotes y bajas».',
      'Llegaron muchas respuestas sin comprobar en una hora. Esperan en Aprobaciones, «Rebotes y bajas».');
  }
  logger.info('campania.respuesta', { prospecto: prospectoId, baja: false, sinVerificar: true });
  return { ok: true, resultado: baja ? 'baja_sin_verificar' : 'respuesta_sin_verificar' };
}

/**
 * Procesa UNA respuesta al buzón de campaña. La supresión va PRIMERO (la
 * promesa del pie no puede depender de que encontremos al prospecto); el
 * historial después; el aviso al operador al final, best-effort.
 */
export async function procesarRespuestaCampana(d: RespuestaCampanaEvento, opciones: OpcionesRespuestaCampana = {}): Promise<ResultadoRespuesta> {
  const remitente = extraerCorreo(d.from);
  if (!remitente) return { ok: true, resultado: 'sin_remitente' };

  // BAJA sin verificar: del remitente no se lee ni el asunto ni el cuerpo (no se guardan, y no se vuelve a decidir nada con ellos).
  const sinVerificar = opciones.bajaSinVerificar === true || opciones.sinVerificar === true;
  const asunto = sinVerificar ? '' : (d.subject ?? '').slice(0, 200);
  const baja = !sinVerificar && esBaja(asunto, opciones.cuerpo ?? textoPlano(d.text, d.html));
  if (baja) {
    const s = await suprimirCorreoConfirmado(remitente, 'baja pedida (respuesta de campaña)');
    // Sin la fila guardada no hay baja: se reintenta en vez de contestar que ya quedó.
    if (!s.ok && s.reintentable) return { ok: false, motivo: 'la baja no se pudo guardar' };
  }

  // El prospecto: por su correo principal o por cualquiera de los hallados.
  const resuelto = await resolverProspectoPorCorreo(remitente);
  if ('error' in resuelto) return { ok: false, motivo: resuelto.error };
  const { prospectoId, esContactoPrincipal } = resuelto;
  if (sinVerificar) return dejarPorConfirmar(remitente, prospectoId, opciones);
  if (baja) await borrarRespuestasPendientes(remitente);

  if (!prospectoId) {
    logger.info('campania.respuesta_sin_prospecto', { baja });
    return { ok: true, resultado: baja ? 'baja_sin_prospecto' : 'respuesta_sin_prospecto' };
  }

  // AUDITORÍA 25 (ALTO): el borrado real, ANTES del historial — la promesa
  // de la baja no depende de que el historial se pueda escribir.
  // A37-S25-03: si alguna tabla falló, 503 ANTES del historial (que reiniciaría
  // el reloj de purga): Resend reintenta y el borrado idempotente se completa.
  if (baja && !(await borrarDatosPersonaPorBaja(prospectoId, remitente, esContactoPrincipal))) {
    return { ok: false, motivo: 'borrado de datos personales incompleto' };
  }

  // La respuesta al historial (0118): es lo que detiene la cadencia del SDR.
  // AUDITORÍA 28 (LEG-M3): una BAJA ya NO lleva el asunto que la persona
  // escribió — texto fijo. `purgar_prospecto_persona` (0258) mantiene
  // «caliente» (sin purgar) 365 días a quien tiene un `prospecto_contacto`
  // reciente, y este registro es justo ESE: para entonces la persona que
  // pidió la baja ya no tiene datos que purgar (el borrado de arriba la
  // adelantó), pero el prospecto sigue sin calificar para la purga por este
  // mismo renglón — es un efecto del filtro de frialdad de 0258, no de esta
  // función, y no se corrige aquí porque exigiría tocar esa migración.
  const resumen = baja ? 'Pidió BAJA' : `Contestó: «${asunto || 'sin asunto'}»`;
  const { data: recientes, error: errRecientes } = await supabaseAdmin().from('prospecto_contacto').select('id')
    .eq('prospecto_id', prospectoId).eq('direccion', 'respuesta').eq('canal', 'correo')
    .gte('ocurrio_en', new Date(Date.now() - VENTANA_RESPUESTA_REPETIDA_MS).toISOString())
    // orden-no-importa: solo se mira si existe alguna, no cuál es
    .limit(1);
  if (errRecientes) return { ok: false, motivo: `historial ilegible: ${errRecientes.message}` };
  const repetida = !baja && (recientes ?? []).length > 0;
  const { error: errContacto } = repetida ? { error: null } : await supabaseAdmin().from('prospecto_contacto').insert({
    prospecto_id: prospectoId, canal: 'correo', direccion: 'respuesta',
    resumen: resumen.slice(0, 300),
    actor_id: null,
  });
  if (errContacto) return { ok: false, motivo: `historial no escrito: ${errContacto.message}` };

  // El humano toma la conversación — la máquina jamás contesta.
  if (baja) {
    await alertarOperador('campania.respuesta', {
      error: 'Un prospecto contestó pidiendo BAJA — quedó suprimido; nada que hacer salvo tomar nota.', codigo: 'campania_baja', prospectoId,
    });
  } else {
    await avisarRespuesta(prospectoId, 'campania_respuesta', 'campania:respuesta:avisos',
      `Un prospecto CONTESTÓ un correo de campaña («${asunto || 'sin asunto'}», remitente comprobado) — la cadencia se detuvo; la conversación es tuya.`,
      'Contestaron muchos prospectos en una hora: están en su historial, en el Cerebro de ventas.');
  }
  logger.info('campania.respuesta', { prospecto: prospectoId, baja });
  return { ok: true, resultado: baja ? 'baja_registrada' : 'respuesta_registrada' };
}
