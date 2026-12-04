// ═══════════════════════════════════════════════════════════════════════════
// F29 (escaneo Claude Security, 2-dic-2026) — la FORMA de un correo que escribió un visitante anónimo.
//
// El correo de un formulario público (POST /api/lead, POST /api/marketing/prospecto) se guarda en
// `prospecto.correo` y el CRM de /admin lo pone en un `mailto:`. Con la forma laxa de `CORREO_RE`
// (vendedores.ts: «sin espacios ni comillas, con @ y punto») un valor como
//   ventas@example.com?bcc=atacante%40evil.com&body=…
// pasa la validación y, sin codificar, el `mailto:` lo convierte en cabeceras (bcc, cc, subject, body).
//
// Esto es la forma ESTRICTA: parte local y dominio con letras/dígitos de cualquier alfabeto, y en la
// parte local además `. _ + ' -`. Nada de `? & = % # / \ : ; , < > ( ) [ ] { } " ` ni espacios ni
// caracteres de control o invisibles: justo lo que arma una URL, una cabecera o un marcado. Se usa en
// DOS lugares que se completan:
//  · al ENTRAR (las rutas públicas descartan/rechazan lo que no tiene esta forma), y
//  · al RENDERIZAR el enlace (`hrefMailtoSeguro`: sin esta forma no hay enlace, solo texto; con ella,
//    el valor además va codificado — el cinturón sobre los tirantes, porque la base puede traer filas
//    anteriores a la regla o de otras vías de captura).
//
// Sin dependencias y sin importar nada de servidor: lo usa también un componente de cliente.
// Los cuantificadores están acotados y los separadores (`@`, `.`) no pertenecen a las clases que
// separan: no hay retroceso catastrófico (la entrada ya viene recortada a 160 por las rutas).
// ═══════════════════════════════════════════════════════════════════════════

/** El tope de la RFC 5321 para una dirección completa. */
const LARGO_MAX_CORREO = 254;

const PARTE_LOCAL = String.raw`[\p{L}\p{N}._+'-]{1,64}`;
const ETIQUETA_DOMINIO = String.raw`[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?`;
const CORREO_CON_FORMA = new RegExp(`^${PARTE_LOCAL}@${ETIQUETA_DOMINIO}(?:\\.${ETIQUETA_DOMINIO})+$`, 'u');

/** `true` si `valor` es una cadena con forma de UNA dirección de correo (ver la cabecera). */
export function correoConFormaDeCorreo(valor: unknown): valor is string {
  return typeof valor === 'string' && valor.length <= LARGO_MAX_CORREO && CORREO_CON_FORMA.test(valor);
}

/**
 * El `href` de un enlace «escribir a este correo», o `null` si el valor no tiene forma de correo
 * (quien lo pinta muestra entonces el texto sin enlace). Codifica el valor como un componente de URL
 * y deja la `@` legible, igual que `hrefCorreo` de mapa-prospectos/mensajes.ts: lo que el correo
 * traiga no puede abrir cabeceras (`?bcc=`, `&cc=`, `&body=`) del `mailto:`.
 */
export function hrefMailtoSeguro(correo: string | null | undefined): string | null {
  if (!correoConFormaDeCorreo(correo)) return null;
  return `mailto:${encodeURIComponent(correo).replace(/%40/g, '@')}`;
}
