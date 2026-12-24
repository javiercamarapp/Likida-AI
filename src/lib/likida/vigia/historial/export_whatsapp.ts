// ═══════════════════════════════════════════════════════════════════════════
// EL HISTÓRICO EXPORTADO DE WHATSAPP («Exportar chat» → .txt, o el .zip que lo trae).
//
// El cliente pidió entrenar al Vigía con el histórico de sus grupos críticos. WhatsApp exporta cada chat como
// texto plano con dos familias de encabezado (según iOS o Android y el idioma del teléfono):
//
//   iOS      [12/09/2026, 10:23:45 a. m.] Nombre: texto
//   Android  12/09/2026 10:23 - Nombre: texto          (también «12/9/26, 10:23 a. m. - Nombre: texto»)
//
// Un mensaje de varias líneas continúa en las líneas siguientes (que NO traen encabezado). Las líneas de sistema
// («Los mensajes están cifrados…», «Fulano se unió») no traen «Nombre:» y se descartan; lo multimedia omitido
// («<Multimedia omitido>», «imagen omitida») no es texto y también.
//
// PRIVACIDAD (repo público, datos de clientes finales): el autor NUNCA se guarda en claro, solo un hash corto con sal
// de la flota; los teléfonos y correos que alguien escribió DENTRO del texto se tapan. Este módulo es PURO: no toca base.
// ═══════════════════════════════════════════════════════════════════════════
import { createHash } from 'node:crypto';

export type RolHistorial = 'cliente' | 'equipo';

export interface MensajeHistorial {
  /** ISO UTC. La exportación trae hora local de México (sin horario de verano desde 2022 → UTC-6). */
  enviadoEn: string;
  rol: RolHistorial;
  /** Hash corto del autor con sal de la flota: sirve para contar «personas distintas», no para saber quién. */
  autorHash: string;
  texto: string;
}

export interface ResultadoExport {
  mensajes: MensajeHistorial[];
  /** Líneas de sistema y multimedia que se descartaron (para que el reporte sea honesto sobre lo que no entró). */
  descartados: number;
  /** Autores distintos vistos (solo el conteo; los nombres se usan para decidir el rol y se tiran). */
  autores: number;
  /** Cuántos mensajes no pudieron leerse como fecha válida. */
  fechasInvalidas: number;
  formato: 'ios' | 'android' | 'desconocido';
  /**
   * Cuántos mensajes eran SOLO un adjunto omitido (foto, audio, video, documento, sticker, contacto o ubicación). Es un conteo
   * calculado al leer: no se guarda ni se lee su contenido (el archivo ni viene en la exportación «sin multimedia»).
   * Las llamadas perdidas y los mensajes borrados no son adjuntos y no entran aquí.
   */
  adjuntosOmitidos: number;
  /** `true` = el archivo traía más de MAX_MENSAJES_IMPORTACION mensajes y se dejó de leer: lo leído es solo el principio del chat. */
  truncado: boolean;
}

export const MAX_MENSAJES_IMPORTACION = 50_000;
export const MAX_TEXTO_MENSAJE = 1_500;

// Quita las marcas invisibles que WhatsApp mete (LRM, RLM, NNBSP, BOM) antes de comparar nada.
const INVISIBLES = /[\u200e\u200f\u202a-\u202e\ufeff]/g;
const ESPACIOS_RAROS = /[\u202f\u00a0]/g;

const FECHA = String.raw`(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})`;
// Espacios ACOTADOS (WhatsApp pone uno): con `\s*` y `\s+` seguidos, una línea con hora y miles de espacios probaba todas las formas de
// repartirlos. Los patrones solo cubren el encabezado; el resto de la línea se toma con `slice`, no con `(.*)$`.
const HORA = String.raw`(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s{0,3}([ap])\.?\s?m?\.?)?`;
const ENCABEZADO_IOS = new RegExp(String.raw`^\[${FECHA},?\s{1,3}${HORA}\]`, 'i');
const ENCABEZADO_ANDROID = new RegExp(String.raw`^${FECHA},?\s{1,3}${HORA}\s{1,3}-\s`, 'i');

interface Encabezado { formato: 'ios' | 'android'; g: RegExpMatchArray; resto: string }

function leerEncabezado(linea: string): Encabezado | null {
  const ios = linea.match(ENCABEZADO_IOS);
  const g = ios ?? linea.match(ENCABEZADO_ANDROID);
  return g ? { formato: ios ? 'ios' : 'android', g, resto: linea.slice(g[0].length).trimStart() } : null;
}

const MEDIO_OMITIDO = /^(imagen|video|audio|sticker|gif|documento|contacto|ubicacion) omitid[oa]s?$/;
/** iOS y Android con el teléfono en inglés: «image omitted», «Contact card omitted»… (ya sin «<>» ni punto ni mayúsculas). */
const MEDIO_OMITIDO_EN = /^(image|video|audio|sticker|gif|document|contact card|contact|location|voice message) omitted$/;
/** Llamadas en inglés: «Missed voice call», «Missed group video call», o la llamada atendida sin texto libre detrás («Video call», «Voice call, 2 min»). */
// Sin cuantificadores anidados (security/detect-unsafe-regex): prefijo fijo + resto libre, y el resto se valida aparte.
const LLAMADA_PERDIDA_EN = /^missed (?:group )?(?:voice|video) call/;
const LLAMADA_EN_PREFIJO = /^(?:voice|video) call/;
function esLlamadaEn(n: string): boolean {
  const perdida = LLAMADA_PERDIDA_EN.exec(n);
  if (perdida) return n.length === perdida[0].length || n[perdida[0].length] === ' ';
  const llamada = LLAMADA_EN_PREFIJO.exec(n);
  if (!llamada) return false;
  const resto = n.slice(llamada[0].length);
  return resto === '' || /^,? ?\d/.test(resto);
}
const FRASES_SISTEMA = ['multimedia omitido', 'media omitted', 'se elimino este mensaje', 'eliminaste este mensaje', 'este mensaje fue eliminado', 'mensaje eliminado', 'this message was deleted', 'you deleted this message'];

/** Android con multimedia: «IMG-20260912-WA0001.jpg (archivo adjunto)» / «(file attached)». */
const ADJUNTO_ANDROID = /\((archivo adjunto|file attached)\)$/;

function normalizarMedio(texto: string): string {
  return texto.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[<>.]/g, '').trim();
}

/** Un adjunto omitido de la exportación (no es texto y no se revisa). Distinto de una llamada o un mensaje borrado. */
function esAdjuntoOmitido(texto: string): boolean {
  const n = normalizarMedio(texto);
  return n.startsWith('adjunto:') || n.startsWith('attached:') || ADJUNTO_ANDROID.test(n) || MEDIO_OMITIDO.test(n) || MEDIO_OMITIDO_EN.test(n) || n === 'multimedia omitido' || n === 'media omitted';
}

/** Lo que WhatsApp pone donde iría un archivo o un mensaje borrado: no es texto del chat. Sin expresiones anidadas. */
function esMultimedia(texto: string): boolean {
  const n = normalizarMedio(texto);
  if (n.startsWith('adjunto:') || n.startsWith('attached:') || ADJUNTO_ANDROID.test(n)) return true;
  if (esLlamadaEn(n)) return true;
  if (n.startsWith('llamada perdida') || n.startsWith('llamada de voz') || n.startsWith('llamada de video') || n.startsWith('videollamada perdida')) return true;
  return MEDIO_OMITIDO.test(n) || MEDIO_OMITIDO_EN.test(n) || FRASES_SISTEMA.includes(n);
}

function limpiar(s: string): string {
  return s.replace(INVISIBLES, '').replace(ESPACIOS_RAROS, ' ').replace(/\r/g, '');
}

// Correos con cada tramo ACOTADO (R7-A5): con `+` sin tope, un mensaje de ~1,500 letras sin espacios (`aaa…a@aaa…a`) hacía cuadrática la
// búsqueda (~1.5 ms por mensaje; un zip grande, decenas de segundos de CPU). Los topes siguen los límites del correo (usuario 64, dominio
// 255, etiqueta final 63): ningún correo legítimo los rebasa.
const CORREO = /[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{1,63}/g;

/** Tapa teléfonos (7+ dígitos con separadores; una fecha aaaa-mm-dd no lo es) y correos del texto. */
export function taparDatosPersonales(texto: string): string {
  return (texto.includes('@') ? texto.replace(CORREO, '[correo]') : texto)
    .replace(/[\d+][\d\s().-]{6,}\d/g, (m) => (m.replace(/\D/g, '').length >= 7 && !/^\d{4}-\d{1,2}-\d{1,2}$/.test(m) ? '[tel]' : m));
}

/**
 * Sal del hash de autor (A37-S58-09). Con `VIGIA_HISTORIAL_SAL` (secreto de servidor) el hash ya no se revierte por
 * diccionario conociendo solo el id de la flota; sin el secreto cae a la sal anterior (el id de la flota) para no
 * romper los hashes ya guardados. Nota: activar el secreto cambia el hash de los autores de importaciones NUEVAS.
 */
export function salDeFlota(tenantId: string, secreto: string | undefined = process.env.VIGIA_HISTORIAL_SAL): string {
  const s = (secreto ?? '').trim();
  return s.length >= 16 ? `${s}\u0000${tenantId}` : tenantId;
}

export function hashAutor(sal: string, nombre: string): string {
  return createHash('sha256').update(`${sal}\u0000${nombre.trim().toLowerCase()}`).digest('hex').slice(0, 12);
}

interface Partes { d: number; m: number; a: number; h: number; mi: number; s: number; resto: string }

function partesDe({ g, resto }: Encabezado, ordenDiaMes: 'dm' | 'md'): Partes | null {
  const n1 = Number(g[1]); const n2 = Number(g[2]); let a = Number(g[3]);
  if (a < 100) a += 2000;
  let h = Number(g[4]); const mi = Number(g[5]); const s = g[6] ? Number(g[6]) : 0;
  const ampm = g[7]?.toLowerCase();
  if (ampm === 'p' && h < 12) h += 12;
  if (ampm === 'a' && h === 12) h = 0;
  const [d, m] = ordenDiaMes === 'dm' ? [n1, n2] : [n2, n1];
  if (m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  return { d, m, a, h, mi, s, resto };
}

function isoMexico(p: Partes): string | null {
  // Descarta fechas imposibles como 31/02 (Date las desborda a marzo).
  const control = new Date(Date.UTC(p.a, p.m - 1, p.d));
  if (control.getUTCMonth() !== p.m - 1 || control.getUTCDate() !== p.d) return null;
  return new Date(Date.UTC(p.a, p.m - 1, p.d, p.h + 6, p.mi, p.s)).toISOString();
}

/**
 * Lee el texto exportado. `equipo` son los NOMBRES (como salen en el chat) de la gente de la flota; todo otro autor es
 * cliente. `sal` (el id de la flota) mezcla el hash del autor para que el mismo nombre no sea el mismo hash en otra flota.
 */
export function leerExportWhatsapp(crudo: string, opciones: { equipo: readonly string[]; sal: string }): ResultadoExport {
  const equipo = new Set(opciones.equipo.map((n) => limpiar(n).trim().toLowerCase()).filter(Boolean));
  const lineas = limpiar(crudo).split('\n');

  // Pasada 1: ¿día/mes o mes/día? Si algún primer número pasa de 12 es día/mes; si algún segundo pasa de 12, mes/día.
  let formato: ResultadoExport['formato'] = 'desconocido';
  let primerMayor = false; let segundoMayor = false;
  for (const l of lineas) {
    const e = leerEncabezado(l);
    if (!e) continue;
    if (formato === 'desconocido') formato = e.formato;
    if (Number(e.g[1]) > 12) primerMayor = true;
    if (Number(e.g[2]) > 12) segundoMayor = true;
  }
  const orden: 'dm' | 'md' = segundoMayor && !primerMayor ? 'md' : 'dm';

  const mensajes: MensajeHistorial[] = [];
  const autores = new Set<string>();
  let descartados = 0; let fechasInvalidas = 0; let adjuntosOmitidos = 0;
  let truncado = false;
  let actual: { enviadoEn: string; autor: string; texto: string } | null = null;

  const cerrar = () => {
    if (!actual) return;
    // Se acota ANTES de tapar: las expresiones de tapado corren sobre a lo más MAX_TEXTO_MENSAJE caracteres (entrada de un tercero).
    const texto = taparDatosPersonales(actual.texto.trim().slice(0, MAX_TEXTO_MENSAJE));
    if (!texto || esMultimedia(texto)) {
      descartados += 1;
      if (texto && esAdjuntoOmitido(texto)) adjuntosOmitidos += 1;
    }
    else {
      autores.add(actual.autor);
      mensajes.push({
        enviadoEn: actual.enviadoEn,
        rol: equipo.has(actual.autor.trim().toLowerCase()) ? 'equipo' : 'cliente',
        autorHash: hashAutor(opciones.sal, actual.autor),
        texto,
      });
    }
    actual = null;
  };

  for (const l of lineas) {
    const e = leerEncabezado(l);
    if (e) {
      cerrar();
      const p = partesDe(e, orden);
      const iso = p ? isoMexico(p) : null;
      if (!p || !iso) { fechasInvalidas += 1; continue; }
      const dos = p.resto.indexOf(': ');
      if (dos <= 0 || dos > 80) { descartados += 1; continue; } // línea de sistema: no hay «Nombre: »
      // A37-S58-02: llegó OTRO mensaje con el tope ya lleno: lo que sigue no se lee y el resultado lo declara.
      if (mensajes.length >= MAX_MENSAJES_IMPORTACION) { truncado = true; break; }
      actual = { enviadoEn: iso, autor: p.resto.slice(0, dos).trim(), texto: p.resto.slice(dos + 2) };
    } else if (actual && l.length > 0) {
      actual.texto += `\n${l}`;
    }
  }
  cerrar();
  return { mensajes, descartados, autores: autores.size, fechasInvalidas, formato, adjuntosOmitidos, truncado };
}
