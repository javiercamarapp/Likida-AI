/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// R8: el marco de /admin pasa piezas a componentes de cliente. Una función cruzando de un componente de servidor a uno de cliente
// tumbó /dashboard en producción (PR #812): esta guarda lo caza en el código fuente.
const leer = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');

/** Los atributos JSX de cada uso de `<Nombre ...>` (hasta el `>` de cierre de la etiqueta de apertura, respetando llaves). */
function usos(src: string, nombre: string): string[] {
  const out: string[] = [];
  for (let i = src.indexOf(`<${nombre}`); i >= 0; i = src.indexOf(`<${nombre}`, i + 1)) {
    const c = src[i + nombre.length + 1];
    if (c && /[A-Za-z0-9]/.test(c)) continue;
    let d = 0, k = i;
    for (; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}') d--; else if (src[k] === '>' && d === 0 && src[k - 1] !== '=') break; }
    out.push(src.slice(i, k));
  }
  return out;
}

describe('marco de /admin: el servidor no pasa funciones a los componentes de cliente del marco', () => {
  const layout = leer('layout.tsx');
  it('cerrarSesion solo viaja como server action dentro del formulario de salir; MarcoProto no recibe funciones', () => {
    for (const t of usos(layout, 'MarcoProto')) expect(t, `MarcoProto: ${t}`).not.toMatch(/cerrarSesion|=>|\bon[A-Z]\w*=/);
    expect(layout).toMatch(/<SalirMarco accion=\{cerrarSesion\}[^>]*\/>/);
  });
});
