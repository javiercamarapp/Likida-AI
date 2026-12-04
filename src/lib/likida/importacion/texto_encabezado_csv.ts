// TEXTO LIBRE EN UN RENGLÓN «# …» DE UN CSV DESCARGABLE (escaneo de seguridad del 2-dic-2026: F31 y F66).
//
// Las bitácoras de peajes abren con renglones «# …» (leyenda, desglose, resumen). Uno de ellos interpolaba el proveedor tal
// cual. Una COMA o un PUNTO Y COMA lo parte en celdas (Excel separa por la configuración regional) y la celda de la derecha
// puede empezar con «=», «+», «-» o «@»: Excel la evalúa como fórmula. Un salto de línea abre un renglón nuevo, que también
// puede empezar así.
//
// Los renglones de datos ya se neutralizan celda por celda (`celdaCsvSegura`, `textoCsvSeguro`: prefijo «'»). Un renglón de
// comentario no es una celda de datos: se arregla de raíz, que el texto NO traiga separadores de celda ni de renglón. Así
// todo el renglón es UNA celda que empieza con «#» y ninguna parte del texto puede abrirse como fórmula.

/** Controles C0 y C1 (incluye tabulador, CR, LF, VT, FF y NEL), DEL, los separadores Unicode de línea y de párrafo, la coma y el punto y coma. */
const SEPARADORES_Y_CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029,;]+/g;

/**
 * El texto listo para ir DENTRO de un renglón «# …»: los separadores de celda, los saltos de línea y los controles se vuelven
 * un espacio, los espacios repetidos se juntan y los extremos se recortan. «Operadora de Casetas, S.A.» queda «Operadora de
 * Casetas S.A.»: legible, sin la coma.
 */
export function textoEncabezadoCsv(texto: string): string {
  return texto.replace(SEPARADORES_Y_CONTROLES, ' ').replace(/ {2,}/g, ' ').trim();
}
