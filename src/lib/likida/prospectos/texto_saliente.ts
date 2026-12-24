// Dos guardas de los textos que un modelo redacta para un prospecto (F120, F135, F183). PURAS.
//  · `datoDeFormulario`: lo que escribió un visitante entra al prompt en UNA línea, sin enlaces ni marcas que cierren el bloque de datos.
//  · `contactosAjenos`: lo que el modelo devolvió no lleva enlaces, correos ni teléfonos. Los que sí van (aviso de privacidad, baja,
//    firma) los agrega el servidor DESPUÉS, así que cualquiera que aparezca aquí no lo puso Likida.
// Se revisa palabra por palabra y con comparaciones simples: el costo crece en proporción al texto.

/** Terminaciones con las que un cliente de correo o WhatsApp vuelve enlace un dominio escrito a secas. */
const TERMINACIONES = new Set([
  'com', 'mx', 'net', 'org', 'info', 'biz', 'io', 'ai', 'app', 'dev', 'co', 'xyz', 'site', 'online', 'shop', 'store', 'top', 'link',
  'click', 'live', 'page', 'web', 'cloud', 'pro', 'club', 'icu', 'vip', 'work', 'space', 'website', 'digital', 'agency', 'us', 'ru',
  'cn', 'tk', 'ml', 'ga', 'cf', 'gq', 'cc', 'ws', 'ly', 'gl', 'gd', 'br', 'es', 'uk', 'de', 'fr', 'eu', 'ca', 'in', 'example', 'test',
  'me', 'tv', 'lat', 'zip', 'mov', 'tech', 'email', 'support', 'help', 'fun', 'buzz', 'today', 'world', 'life', 'mobi', 'bar', 'rest',
  'monster', 'cfd', 'sbs', 'pw', 'sh', 'im', 'to', 'ar', 'cl', 'pe', 'gt', 'ec', 'it', 'nl', 'pl', 'pt', 'jp', 'kr', 'hk', 'sg',
]);
/** «S.A.de C.V.» escrito sin espacio no es un dominio. */
const INICIALES_Y_PREPOSICION = /^(?:\p{L}\.){1,6}de$/u;
const LARGO_MIN_TELEFONO = 10;

function normalizar(texto: string): string {
  // NFKC junta las variantes de ancho completo; los caracteres de formato (invisibles) parten un dominio sin que se note.
  return texto.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[。｡]/g, '.');
}

const esPropio = (host: string): boolean => host === 'likida.ai' || host.endsWith('.likida.ai');

/** El host de una palabra si se lee como enlace; `null` si no es un enlace. */
function hostDe(palabra: string): string | null {
  const p = palabra.toLowerCase();
  const esquema = p.indexOf('://');
  if (esquema < 0 && /^(?:mailto|tel|javascript|data|whatsapp):/.test(p)) return p;
  const resto = esquema >= 0 ? p.slice(esquema + 3) : p;
  const fin = resto.search(/[/?#\\:]/);
  const host = (fin >= 0 ? resto.slice(0, fin) : resto).replace(/\.+$/, '');
  if (esquema >= 0) return host || p;
  if (INICIALES_Y_PREPOSICION.test(host)) return null;
  const partes = host.split('.');
  if (partes.length < 2 || partes.some((x) => !/^[\p{L}\p{N}-]+$/u.test(x))) return null;
  const terminacion = partes[partes.length - 1];
  const conRuta = fin >= 0 && resto[fin] === '/' && resto.length > fin + 1;
  if (partes[0] === 'www' || TERMINACIONES.has(terminacion) || (conRuta && /^\p{L}{2,}$/u.test(terminacion))) return host;
  return null;
}

/** Las palabras de un texto, sin la puntuación que las rodea. */
function palabras(texto: string): string[] {
  return normalizar(texto).split(/[\s<>()[\]{}"'«»“”‘’,;|*_`]+/)
    .map((p) => p.replace(/^[.:!?¡¿]+/, '').replace(/[.:!?]+$/, '')).filter(Boolean);
}

function esEnlaceAjeno(palabra: string): boolean {
  if (palabra.includes('@') && /[^@]@[^@]/.test(palabra)) return true;
  const host = hostDe(palabra);
  if (host !== null) return !esPropio(host);
  // Un dominio pegado a otra palabra («sitio:dominio», «texto—dominio», «//dominio») también se vuelve enlace al mostrarse.
  return palabra.split(/[^\p{L}\p{N}.-]+/u).some((trozo) => {
    const suelto = trozo === palabra || !trozo.includes('.') ? null : hostDe(trozo);
    return suelto !== null && !esPropio(suelto);
  });
}

/** Lo que un texto redactado por el modelo no puede llevar: `enlace` (URL, dominio o correo ajeno) y `telefono`. Vacío = cumple. */
export function contactosAjenos(texto: string): Array<'enlace' | 'telefono'> {
  const out: Array<'enlace' | 'telefono'> = [];
  if (palabras(texto).some(esEnlaceAjeno)) out.push('enlace');
  // Un teléfono: diez dígitos o más unidos solo por espacios, puntos, guiones o paréntesis.
  let digitos = 0;
  let separadores = 0;
  for (const ch of normalizar(texto)) {
    if (ch >= '0' && ch <= '9') { digitos++; separadores = 0; } else if (/[ .()+-]/.test(ch) && separadores < 3) separadores++;
    else { digitos = 0; separadores = 0; }
    if (digitos >= LARGO_MIN_TELEFONO) { out.push('telefono'); break; }
  }
  return out;
}

/** Un dato capturado (empresa, ciudad, vacante) listo para el prompt: una línea, sin marcas `<…>` ni enlaces, acotado. */
export function datoDeFormulario(valor: string | null | undefined, max = 160): string {
  if (!valor) return '';
  return normalizar(valor.slice(0, max * 4)).replace(/[\p{Cc}\s]+/gu, ' ').replace(/[<>]/g, ' ')
    .split(' ').filter(Boolean)
    .map((p) => (palabras(p).some(esEnlaceAjeno) ? '[enlace omitido]' : p))
    .join(' ').slice(0, max).trim();
}

/** Texto largo no confiable (notas, dossier): conserva los saltos de línea, pero no puede cerrar el bloque que lo contiene. */
export const sinMarcas = (texto: string): string => texto.replace(/[<>]/g, ' ');
