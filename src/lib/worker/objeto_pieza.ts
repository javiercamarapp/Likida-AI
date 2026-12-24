import { createHash } from 'node:crypto';

// ═══════════════════════════════════════════════════════════════════════════
// LA RUTA DE STORAGE DE UNA PIEZA DEL BUS.
//
// El cliente de Storage pega la ruta a la URL sin codificarla, así que `%`, `?`, `#`, `\\` o un segmento de puntos cambian
// el destino de una petición que va con el rol de servicio. Aquí se rechaza lo que altera la ruta y lo demás (espacios,
// acentos) se convierte a caracteres seguros, para que una carpeta legítima con esos nombres siga funcionando.
// ═══════════════════════════════════════════════════════════════════════════

const SEGMENTO_SEGURO = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;
const PROHIBIDO = /[%\\?#\u0000-\u001f\u007f]/;

function segmentoSeguro(s: string): string {
  if (SEGMENTO_SEGURO.test(s)) return s;
  // La huella evita que dos carpetas distintas («a b» y «a_b») terminen en el mismo objeto.
  const limpio = s.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_');
  return `${limpio}-${createHash('sha256').update(s).digest('hex').slice(0, 10)}`;
}

/** `piezas/<carpeta>/<nombre>` con caracteres seguros, o `null` si la carpeta no es una ruta relativa simple. */
export function objetoDePieza(carpeta: string, nombre: string): string | null {
  if (PROHIBIDO.test(carpeta)) return null;
  const segmentos = carpeta.split('/');
  if (segmentos.some((s) => s.trim() === '' || /^\.+$/.test(s.trim()))) return null;
  const archivo = nombre.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return `piezas/${segmentos.map(segmentoSeguro).join('/')}/${/^\.*$/.test(archivo) ? 'preview' : archivo}`;
}

/** El tipo de la vista previa según sus primeros bytes; lo que no es una imagen conocida se guarda como binario sin interpretar. */
export function tipoDePreview(b: Uint8Array): string {
  const en = (desde: number, ...v: number[]) => v.every((x, i) => b[desde + i] === x);
  if (en(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (en(0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (en(0, 0x52, 0x49, 0x46, 0x46) && en(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp';
  return 'application/octet-stream';
}
