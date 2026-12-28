// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 18 (C2): EL NOMBRE DEL DECISOR NO SALE HACIA EL MODELO.
//
// "Ing. Ramón Treviño, Director de Operaciones" es una persona física que
// nunca contrató nada con Likida y no sabe que existe. Frente a ella Likida
// es RESPONSABLE (LFPDPPP art. 14), no encargada, y mandar su nombre a un
// modelo externo es un tratamiento más —uno que ningún aviso cubría—. La
// ficha que se le entrega al redactor lleva un MARCADOR en vez del nombre; el
// nombre de pila se repone AQUÍ, después, sin salir del proceso. El modelo
// redacta igual de bien: "estimado {{DECISOR}}" se convierte en "estimado
// Ramón" al volver.
//
// Lo mismo para lo que se cuela en `notas`: correos y teléfonos de personas,
// y el propio nombre del contacto si el censo lo repitió ahí.
//
// ── POR QUÉ VIVE EN lib/ Y NO JUNTO A LA RUTA (auditoría 19, C2 / C.18) ────
//
// Nació pegado a /api/admin/mapa-prospectos/mensaje, y por eso el SEGUNDO
// camino que manda datos de prospecto a un modelo —el Redactor de correos
// fríos (agentes/redactor.ts)— no lo encontró: cerró el nombre con su propio
// marcador y dejó `prospecto.notas` saliendo crudo hacia OpenRouter durante
// seis pasadas de auditoría. La lección no es "arreglar el redactor": es que
// una protección pegada a UN llamador se queda en ese llamador. Ahora es LA
// PUERTA ÚNICA: todo prompt que se arme con datos de un prospecto pasa las
// notas por `notasSinPersona`, y seudonimo_puerta_unica.test.ts vigila que
// ningún archivo que llame al modelo interpole `notas` sin importar de aquí.
// ═══════════════════════════════════════════════════════════════════════════

export const MARCADOR_DECISOR = '{{DECISOR}}';

/** Títulos que preceden al nombre en el censo y que no son nombre de pila. */
const HONORIFICOS = /^(ing|lic|c\.?p|l\.?c|dr|dra|sr|sra|srta|mtro|mtra|arq|prof|don|doña)\.?$/i;

/** Lo que el censo escribe en `contacto_nombre` cuando NO hay una persona a quien saludar. */
const NO_ES_PERSONA = /^(no|sin|n\/a|desconocid[oa]|descartad[oa]|pendiente|por|familia|contacto|direcci[oó]n|gerencia|recepci[oó]n|departamento|depto|administraci[oó]n|operaciones|ventas|tr[aá]fico|recursos|equipo|grupo|transportes?|autotransportes?|empresa|direct(?:or|ora|ivo)|gerente|due[ñn][oa]|propietari[oa]|titular|presidente|representante|coordinador|coordinadora|encargad[oa]|jef[ea]|socio|socia|ceo)$/i;
/** «DIRECTOR GENERAL: Fulano»: el puesto va antes de los dos puntos. */
const PUESTO_ANTES = /^([^:()]{2,60}):\s*/;

/** El nombre de pila de un contacto: "Ing. Ramón Treviño" → "Ramón", "DIRECTOR: JUAN PÉREZ" → "Juan". '' si lo capturado no
 *  nombra a una persona («No identificado», «Familia X») o solo trae una inicial. */
export function nombreDePila(contacto: string): string {
  const limpio = contacto.trim();
  const primeraPalabra = limpio.split(/[\s:]+/)[0] ?? '';
  const sinPuesto = NO_ES_PERSONA.test(primeraPalabra) ? limpio.replace(PUESTO_ANTES, '') : limpio;
  const pelon = sinPuesto.split(/\s+/).filter((p) => p && !HONORIFICOS.test(p))[0] ?? '';
  if (NO_ES_PERSONA.test(pelon) || pelon.endsWith('.') || [...pelon].length < 2) return '';
  if (pelon !== pelon.toUpperCase() && pelon !== pelon.toLowerCase()) return pelon;
  return pelon.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_t, sep: string, letra: string) => sep + letra.toUpperCase());
}

/** ¿La «empresa» es el nombre completo del propio contacto (persona física sin marca)? Entonces ese nombre tampoco va al
 *  modelo, y el correo no le habla a la persona de sí misma en tercera persona. PURA. */
export function empresaEsElContacto(empresa: string, contacto: string | null): boolean {
  const partes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}]+/u).filter((x) => x && !HONORIFICOS.test(x));
  const persona = partes((contacto ?? '').replace(PUESTO_ANTES, '').split(/[(—,;]/)[0]);
  return persona.length >= 2 && persona.join(' ') === partes(empresa).join(' ');
}

const AREAS_DE_CARGO: ReadonlyArray<readonly [string, RegExp]> = [
  ['dirección general o dueño de la empresa', /direct\w* (?:general|ejecutiv)|gerente general|\bceo\b|president|due[ñn][oa]|propietari|fundador|titular|\bsoci[oa]\b|permisionari|representante legal/i],
  ['operaciones', /operaci|operativ|operations/i],
  ['tráfico y logística', /tr[aá]fico|log[ií]stic/i],
  ['administración y finanzas', /finan|administra|contab|contador|contralor|\bcfo\b/i],
  ['área comercial', /comercial|ventas/i],
  ['recursos humanos', /recursos humanos|\brh\b/i],
  ['flota y mantenimiento', /mantenimiento|flota/i],
];

/** El área del puesto que trae `contacto_nombre`, SIEMPRE una etiqueta fija de la lista: el texto capturado (que suele nombrar a
 *  otras personas) no sale de aquí, así que esto sí puede ir en la ficha del modelo. `null` si no consta. */
export function areaDelCargo(contacto: string | null): string | null {
  if (!contacto || /^(no|sin|n\/a|descartad[oa])\b/i.test(contacto.trim())) return null;
  const antes = contacto.match(PUESTO_ANTES)?.[1];
  const despues = contacto.match(/[(—]\s*([^(;[]*)/)?.[1];
  const puesto = (antes ?? despues ?? '').slice(0, 90);
  let mejor: { area: string; en: number } | null = null;
  for (const [area, patron] of AREAS_DE_CARGO) {
    const en = puesto.search(patron);
    if (en >= 0 && (mejor === null || en < mejor.en)) mejor = { area, en };
  }
  return mejor?.area ?? null;
}

// A37-S55-04: la clase era ASCII (\w): «josé.ñandú@correo.mx» no se tachaba completo.
const CORREO = /[\p{L}\p{N}_.+-]+@[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu;
/** Secuencias de 7+ dígitos con separadores — teléfonos y celulares. */
const TELEFONO = /(?:\+?\d[\d\s().-]{6,}\d)/g;

/** Quita las marcas diacríticas de UN carácter («ñ» → «n», «é» → «e»); lo que no tiene marca queda igual. */
function sinMarcas(ch: string): string {
  return ch.normalize('NFD').replace(/\p{M}/gu, '');
}

/**
 * Sustituye `nombre` por `marcador` en `texto` ignorando mayúsculas Y acentos/ñ («Ramón Treviño»
 * == «ramon trevino»), conservando intactos los caracteres que no coinciden. Se compara sobre una
 * copia plegada con un mapa de posiciones para reescribir el original (A37-S55-04).
 */
function reemplazarSinAcentos(texto: string, nombre: string, marcador: string): string {
  let plegado = '';
  // A39-S55-01: `plegado` se indexa en unidades UTF-16 (m.index), así que el mapa lleva UNA entrada por unidad UTF-16 del plegado.
  // Antes iteraba por code point: cada emoji (2 unidades) desfasaba el mapa y el nombre se tachaba corrido/duplicando texto.
  const mapa: number[] = [];    // unidad UTF-16 del plegado → inicio (UTF-16) del carácter original
  const finDe: number[] = [];   // ídem → fin (exclusivo) de ese carácter original
  for (let i = 0; i < texto.length;) {
    const ch = String.fromCodePoint(texto.codePointAt(i)!);
    const f = sinMarcas(ch);
    for (let k = 0; k < f.length; k++) { mapa.push(i); finDe.push(i + ch.length); }
    plegado += f;
    i += ch.length;
  }
  const objetivo = [...nombre].map(sinMarcas).join('');
  if (objetivo.length < 3) return texto;
  const re = new RegExp(`(?<![\\p{L}])${escaparRegex(objetivo)}(?![\\p{L}])`, 'giu');
  const tramos: Array<[number, number]> = [];
  for (const m of plegado.matchAll(re)) {
    const ini = mapa[m.index!];
    // El fin incluye las marcas combinantes que siguen al último carácter base.
    let fin = finDe[m.index! + m[0].length - 1];
    while (fin < texto.length && /\p{M}/u.test(texto[fin])) fin++;
    tramos.push([ini, fin]);
  }
  let salida = texto;
  for (const [ini, fin] of tramos.reverse()) salida = salida.slice(0, ini) + marcador + salida.slice(fin);
  return salida;
}

function escaparRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Las notas sin datos de contacto de personas. Se quitan correos, teléfonos
 * y cualquier aparición del nombre del contacto (completo o cada nombre y
 * apellido suelto de ≥3 letras, palabra entera). No es un anonimizador perfecto —una nota puede
 * nombrar a otra persona que no conocemos— y por eso se DICE en el aviso de
 * prospectos qué sale; esto reduce el dato al mínimo que el redactor necesita.
 *
 * `marcador` es el token con el que ESE prompt nombra al decisor: el Cerebro
 * usa `{{DECISOR}}` y el Redactor de correos `{{NOMBRE}}`. Se parametriza
 * para que la sustitución de vuelta (reponer el nombre tras la completion)
 * encuentre el mismo token que su propio system prompt enseña — un marcador
 * ajeno dentro de las notas confundiría al modelo y sobreviviría a la vuelta.
 */
export function notasSinPersona(
  notas: string | null,
  contactoNombre: string | null,
  marcador: string = MARCADOR_DECISOR,
): string | null {
  if (!notas) return null;
  let t = notas.replace(CORREO, '[correo omitido]').replace(TELEFONO, '[teléfono omitido]');
  if (contactoNombre) {
    const tokens = contactoNombre.trim().split(/\s+/).filter((p) => !HONORIFICOS.test(p));
    // Primero el nombre completo (sin título), luego cada nombre o apellido
    // suelto de 3+ letras: "Treviño" a secas también identifica.
    for (const n of [tokens.join(' '), ...tokens]) {
      if (n.length < 3) continue;
      t = reemplazarSinAcentos(t, n, marcador);
    }
  }
  return t;
}

/** La línea de la ficha sobre el decisor, sin el nombre. */
export function lineaDecisor(contactoNombre: string | null): string {
  return contactoNombre?.trim()
    ? `Decisor: identificado. En el mensaje dirígete a él escribiendo literalmente ${MARCADOR_DECISOR} donde iría su nombre de pila (es un marcador que se sustituye después; NO inventes un nombre).`
    : 'Decisor: no identificado aún (no uses ningún nombre de persona).';
}

/** Largo máximo de un nombre de pila que se imprime en el correo. Por encima de esto no es un nombre: es relleno. */
const LARGO_MAX_NOMBRE_PILA = 40;
/**
 * La FORMA de un nombre de pila: letras de cualquier alfabeto (acentos, ñ, ü…), sus marcas combinantes, y entre
 * partes un apóstrofo (`O'Brien`, `D’Angelo`) o un guion (`María-José`); un punto SOLO al final (`Ing.`, `J.`).
 * Todo lo demás se rechaza: dígitos, `@ : / \ < > & { } [ ] ( ) % = ? # ; ,`, comillas, espacios, puntos en medio
 * (`evil.example` es un dominio, no un nombre), y los caracteres invisibles o de control (`\p{C}`: saltos,
 * ZWSP, el override bidireccional U+202E…) que no están en la lista.
 */
/** Una parte de un nombre: solo letras y marcas combinantes (sin separadores). Se comprueba parte por parte, y no con una sola
 *  expresión con cuantificadores anidados, para que sea lineal por construcción (y el linter no la marque). */
const PARTE_DE_NOMBRE_PILA = /^[\p{L}\p{M}]+$/u;
const SEPARADOR_DE_NOMBRE_PILA = /['’-]/;

/**
 * F28 (escaneo Claude Security, 2-dic-2026): el nombre que escribe el visitante en el formulario público
 * llega a `prospecto.contacto_nombre` y de ahí se imprime TAL CUAL en el cuerpo y el asunto del correo
 * frío, DESPUÉS de la completion (el modelo solo ve el marcador, así que ni el filtro del modelo ni
 * `verificarFormatoCampana` lo miran). Un «nombre» como `https://sitio-malo.example/pago` (sin espacios,
 * así que sobrevive al `split(/\s+/)`) salía en «Hola https://sitio-malo.example/pago,» dentro de la pieza
 * que un humano aprueba y manda con la firma de Javier.
 *
 * Devuelve el nombre si TIENE FORMA de nombre de pila (ver `PARTE_DE_NOMBRE_PILA`) y cabe en
 * `LARGO_MAX_NOMBRE_PILA`; `null` si no. Falla CERRADO a propósito: sin nombre el saludo queda sin nombre
 * («Hola,»), que es un correo correcto; con un nombre dudoso quedaría un correo con un enlace ajeno.
 * Los nombres legítimos —acentuados, compuestos, con apóstrofo, «Ing.»— pasan intactos (se normaliza a NFC).
 */
export function nombreDePilaSeguro(nombre: string | null | undefined): string | null {
  if (!nombre) return null;
  const compuesto = nombre.normalize('NFC');
  if (compuesto.length > LARGO_MAX_NOMBRE_PILA) return null;
  // Un punto SOLO al final (`Ing.`, `J.`); lo demás son partes de letras separadas por apóstrofo o guion.
  const sinPuntoFinal = compuesto.endsWith('.') ? compuesto.slice(0, -1) : compuesto;
  return sinPuntoFinal.split(SEPARADOR_DE_NOMBRE_PILA).every((parte) => PARTE_DE_NOMBRE_PILA.test(parte)) ? compuesto : null;
}

/** Repone el nombre de pila donde el modelo dejó el marcador. Sin contacto, el
 *  marcador se quita y se limpia el espacio que deja. */
export function reponerDecisor(texto: string, contactoNombre: string | null): string {
  // F28 (sumidero hermano del redactor): este texto lo manda una persona con un clic, y `contacto_nombre` lo escribió el visitante
  // del formulario público. Un «nombre» sin forma de nombre (un enlace, un dominio…) se trata como «sin nombre»: saludo limpio.
  const pila = nombreDePilaSeguro(contactoNombre ? nombreDePila(contactoNombre) : '');
  // split/join y no `replace(regex, pila)`: el nombre se imprime literal, sin interpretar `$&`, `$'` ni `$1`.
  if (pila) return texto.split(MARCADOR_DECISOR).join(pila);
  return texto
    .replace(new RegExp(`[ ,]*${escaparRegex(MARCADOR_DECISOR)}`, 'g'), '')
    .replace(/ {2,}/g, ' ')
    .replace(/^[,\s]+/, '');
}
