/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REDIRECCIONES_308 } from './guardas/redirecciones_308';

// Las pantallas retiradas (Fases 1 y 2: playground, conocimiento-rag, comunicacion, configuracion, ejecutivo, analitica) se borraron el
// 21-dic-2026 porque nada las enlazaba. Lo poco real que mostraban sigue en otro sitio; esto lo fija.
const ADMIN = join(process.cwd(), 'src/app/admin');
const sinComentarios = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('lo retirado no pierde función', () => {
  it('las direcciones viejas ya no existen ni están registradas como 308', () => {
    for (const v of ['playground', 'conocimiento-rag', 'comunicacion', 'configuracion', 'ejecutivo', 'analitica']) {
      expect(existsSync(join(ADMIN, v, 'page.tsx')), v).toBe(false);
      expect(REDIRECCIONES_308[`/admin/${v}`], v).toBeUndefined();
    }
  });

  it('el plan de cada flota (lo único real de Configuración) se pinta en Flotas y en el Resumen', () => {
    expect(sinComentarios(readFileSync(join(ADMIN, 'flotas/page.tsx'), 'utf8'))).toMatch(/\{f\.plan\}/);
    expect(sinComentarios(readFileSync(join(ADMIN, 'consola.tsx'), 'utf8'))).toMatch(/\{f\.plan\}/);
  });
});
