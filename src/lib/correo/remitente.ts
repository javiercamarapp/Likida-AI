// Quién mandó un correo entrante, contra la lista de remitentes que declaró la flota.
// Pura (sin I/O): la comparten los buzones de carta porte y de peajes.

/** Lo más largo que puede medir una dirección (64 del buzón, la arroba y 255 del dominio). */
const MAX_DIRECCION = 320;
const DIRECCION = /^[a-z0-9._%+'-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;

/**
 * La dirección REAL del From (A37-A3-16, A37-S31-09): la que va entre `< >` o, sin ellos, el valor completo si es una
 * sola dirección. El nombre visible ("alguien@listado.com" <otro@x.com>) NUNCA cuenta: es texto libre del remitente.
 * `null` = no hay una dirección inequívoca (no se adivina). Lo que se lee aquí es solo el From DECLARADO: si de verdad lo
 * mandó esa dirección lo dice `evaluarRemitente` (autenticacion_entrante.ts) con lo que comprobó el proveedor.
 */
export function direccionDeRemitente(remitente: string | null | undefined): string | null {
  const t = (remitente ?? '').trim();
  const ang = /<([^<>]*)>\s*$/.exec(t);
  if (ang && traeOtraDireccion(t.slice(0, ang.index))) return null;
  const candidato = (ang ? ang[1] : t).trim();
  return candidato.length <= MAX_DIRECCION && DIRECCION.test(candidato) ? candidato.toLowerCase() : null;
}

/**
 * ¿Hay OTRO remitente antes del último «<…>»? Un From con varias direcciones no dice cuál comprobó el proveedor. Un correo escrito como nombre
 * visible («ana@x.com <otro@y.com>») no es otro remitente: para serlo tiene que ir entre «< >» o separado por una coma.
 */
function traeOtraDireccion(antes: string): boolean {
  const partes = sinTramos(antes, '"', '"').split(',');
  return partes.some((p, i) => contenidoEntreAngulos(p)?.includes('@') === true || (i < partes.length - 1 && p.length <= MAX_DIRECCION * 2 && DIRECCION.test(p.trim())));
}

// ── Lectura LINEAL de los encabezados (N-1, escaneo de seguridad 2-dic-2026) ─────────────────────────────────────────────
// `From`, `To` y `Cc` los escribe quien manda el correo y la ruta no los acota (solo el cuerpo completo, 256 KB). Con un
// delimitador SIN cerrar, las expresiones de aquí abajo reintentaban hasta el final desde cada comilla, paréntesis o letra:
// tiempo ×4 al duplicar el texto (96 KB de `"x\"` repetido: 2.9 s; de `a` repetida: 5 s, por cada llamada). Estas funciones
// recorren el texto UNA vez y dan el MISMO resultado que las expresiones que sustituyen (`remitente_lineal.test.ts` lo compara).

/** `.` de una expresión sin la bandera `s`: no cruza estos saltos de línea. */
const esFinDeLinea = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;

/**
 * Cambia por un espacio cada tramo «abre … cierra» (con `\x` como escape), igual que `texto.replace(/"(?:[^"\\]|\\.)*"/g, ' ')`
 * para comillas y `texto.replace(/\((?:[^()\\]|\\.)*\)/g, ' ')` para paréntesis, donde un `(` sin escapar dentro anula el tramo.
 * Cuando un tramo no cierra, todo `abre` que quede dentro de lo recorrido está escapado y llegaría al mismo final sin cerrar:
 * se sigue desde donde se paró en vez de reintentar desde cada uno.
 */
function sinTramos(texto: string, abre: string, cierra: string): string {
  let salida = '';
  let copiado = 0; // hasta aquí ya está en `salida`
  let i = texto.indexOf(abre);
  while (i !== -1) {
    let k = i + 1;
    let cerrado = false;
    while (k < texto.length) {
      const c = texto[k];
      if (c === cierra) { cerrado = true; break; }
      if (c === '\\') {
        if (k + 1 >= texto.length || esFinDeLinea(texto.charCodeAt(k + 1))) break; // un `\` que no puede escapar nada: no cierra
        k += 2;
        continue;
      }
      if (c === abre) break; // paréntesis: otro `(` sin escapar anula el tramo (en las comillas `abre` es `cierra` y ya salió arriba)
      k++;
    }
    if (cerrado) {
      salida += texto.slice(copiado, i) + ' ';
      copiado = k + 1;
      i = texto.indexOf(abre, copiado);
    } else {
      i = texto.indexOf(abre, k); // desde donde se paró: ahí puede abrir un tramo nuevo (el `(` que anuló al anterior)
    }
  }
  return salida + texto.slice(copiado);
}

const TRAMOS_DE_DIRECCION = /[a-z0-9._%+-]+/gi;
const DIRECCION_DESDE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/iy;

/**
 * La primera dirección «local@dominio.tld» del texto, igual que `/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.exec(texto)`.
 * Solo se prueba al INICIO de cada tramo de caracteres de dirección que termina en «@»: desde un punto intermedio del mismo
 * tramo se llega al mismo «@» con el mismo dominio, así que si el inicio no acierta tampoco ese (y probarlos todos era
 * cuadrático). Cada carácter cae en un tramo local y, a lo más, en un dominio, porque ninguna de las dos clases incluye «@».
 */
function primeraDireccion(texto: string): string | null {
  for (const tramo of texto.matchAll(TRAMOS_DE_DIRECCION)) {
    const inicio = tramo.index ?? 0;
    if (texto[inicio + tramo[0].length] !== '@') continue;
    DIRECCION_DESDE.lastIndex = inicio;
    const m = DIRECCION_DESDE.exec(texto);
    if (m) return m[0].toLowerCase();
  }
  return null;
}

/**
 * Lo que va entre el primer «<» y el primer «>» que le sigue (con algo en medio), igual que `/<([^>]+)>/.exec(texto)?.[1]`: dentro
 * admite otros «<». Con muchos «<» y ningún «>» esa expresión recorría hasta el final desde cada «<» (cuadrático); los buzones por
 * token (facturas, carta porte, peajes) la corrían sobre CADA `to`/`cc` del correo antes de saber de quién era.
 */
export function contenidoEntreAngulos(texto: string): string | null {
  let desde = 0;
  for (;;) {
    const abre = texto.indexOf('<', desde);
    if (abre === -1) return null;
    const cierra = texto.indexOf('>', abre + 1);
    if (cierra === -1) return null; // sin «>» más adelante, ningún «<» posterior puede cerrar
    if (cierra > abre + 1) return texto.slice(abre + 1, cierra);
    desde = abre + 1; // «<>» pegados: sigue con el «<» que venga después
  }
}

/**
 * Versión TOLERANTE para enrutar respuestas de campaña (From/To); para AUTORIZAR un remitente se usa `direccionDeRemitente`, que no adivina.
 * La dirección real de un encabezado From/To (A37-S25-04): la del <ángulo>, o la única sin
 * nombre. El nombre visible ("compras@cliente.com" <x@evil.com>) y los comentarios (…) se
 * ignoran: es texto libre que cualquiera puede falsear. Minúsculas; null si no hay dirección.
 * Lineal en el tamaño del encabezado (N-1): ver arriba.
 */
export function direccionDeEncabezado(encabezado: string | null | undefined): string | null {
  const limpio = sinTramos(sinTramos(encabezado ?? '', '"', '"'), '(', ')');
  const angulo = /<([^<>]*)>/.exec(limpio); // lineal: solo prueba desde cada «<» y no cruza otro «<» ni «>»
  return primeraDireccion(angulo ? angulo[1] : limpio);
}

/** `null` = la flota no declaró lista (no hay con qué comparar); `true/false` = coincide o no (por correo o por dominio). */
export function remitenteReconocido(remitente: string | null | undefined, permitidos: readonly string[]): boolean | null {
  if (permitidos.length === 0) return null;
  const correo = direccionDeRemitente(remitente);
  if (!correo) return false;
  const dominio = correo.slice(correo.lastIndexOf('@') + 1);
  return permitidos.some((p) => { const x = p.trim().toLowerCase(); return x === correo || x === dominio || x === `@${dominio}`; });
}

/**
 * S-06 / CT-SEG-06: motivo con el que un buzón de entrada ignora un correo cuando la flota NO declaró ningún remitente.
 * Un buzón autenticado solo por token + From declarado, con la lista vacía, aceptaba a cualquiera que conociera la
 * dirección; ahora la lista vacía falla CERRADO (200: reintentar no lo arregla, lo arregla la flota en el panel).
 */
export const SIN_REMITENTES_AUTORIZADOS = 'sin_remitentes_autorizados';

/** Texto del panel cuando el buzón está encendido y la lista de remitentes está vacía. */
export const AVISO_SIN_REMITENTES =
  'Sin remitentes autorizados: el buzón no recibe ningún correo hasta que agregues al menos un correo o dominio de tus clientes.';
