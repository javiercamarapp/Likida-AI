// FRONTERA DE TEXTO de los lectores por rótulo: el correo, el PDF y la transcripción de una captura los escribe un tercero.
// Aquí se parte en renglones UNA sola vez, con tope de tamaño y las corridas de espacios colapsadas, para que ninguna expresión de
// los lectores tenga que recorrer (ni reintentar sobre) miles de espacios. Todo en tiempo lineal.

/** Más allá de esto un documento de embarque ya no trae rótulos nuevos (el texto que se guarda se corta en 60,000). */
export const MAX_CARACTERES_LECTOR = 120_000;
/** Un renglón de datos no llega a esto; lo que pasa se corta. */
export const MAX_CARACTERES_RENGLON = 4_000;

/** Los otros dos fines de línea que `.` no cruza: dentro de un renglón valen como un espacio. */
const FIN_DE_LINEA_RARO = /[\u2028\u2029]/g;
/** Tres o más espacios (sin tabulador) dicen lo mismo que dos: «aquí cambia de columna». Los tabuladores se respetan: cada uno es una celda. */
const CORRIDA_DE_ESPACIOS = /[^\S\t]{3,}/g;

export function renglonesAcotados(texto: string): string[] {
  const corto = texto.length > MAX_CARACTERES_LECTOR ? texto.slice(0, MAX_CARACTERES_LECTOR) : texto;
  return corto.replace(/\r/g, '').replace(FIN_DE_LINEA_RARO, ' ').split('\n').map((l) => {
    const r = l.trimEnd().replace(CORRIDA_DE_ESPACIOS, '  ');
    return r.length > MAX_CARACTERES_RENGLON ? r.slice(0, MAX_CARACTERES_RENGLON).trimEnd() : r;
  });
}

/** Viñetas y barras que se ignoran delante de un rótulo. */
const esAdorno = (c: string): boolean => c === '|' || c === '*' || c === '•' || c === '-' || c.trim() === '';

/**
 * «Rótulo: valor» con un rótulo de 2 a 60 caracteres, sin las viñetas de delante. Equivale a
 * `/^[\s|*•-]*([^:]{2,60}?)\s*:\s*(.*)$/`, que con muchos espacios o viñetas reintentaba cada reparto posible; aquí se busca el primer «:».
 */
export function partirRotulo(linea: string): { rotulo: string; valor: string } | null {
  const corte = linea.indexOf(':');
  if (corte < 2) return null;
  let inicio = 0;
  while (inicio < corte && esAdorno(linea[inicio])) inicio++;
  // El rótulo necesita al menos dos caracteres: si solo queda uno (o ninguno), cuentan los últimos adornos.
  inicio = Math.min(inicio, corte - 2);
  const largo = Math.max(2, linea.slice(inicio, corte).trimEnd().length);
  if (largo > 60) return null;
  return { rotulo: linea.slice(inicio, inicio + largo), valor: linea.slice(corte + 1).trimStart() };
}
