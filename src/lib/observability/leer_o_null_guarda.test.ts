/* eslint-disable security/detect-non-literal-fs-filename -- recorre el propio árbol src/ del repo; ninguna ruta viene de entrada externa. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fuentesDeProduccion, sinComentarios } from '@/lib/pruebas/codigo';

// AUDITORÍA 30-nov (C28, H16-08): `.catch(() => null)` desnudo en una página de servidor devuelve el `null` de «no se pudo leer»
// pero NO deja evento que investigar. Las lecturas de dinero, envíos y avisos pasan ya por `leerONull` (ronda 4: 74 → 33). Esta guarda es de
// TRINQUETE: el conteo de `.catch(() => null|undefined|{})` en src/app/{admin,dashboard} solo puede BAJAR. Quien lo sube debe usar
// `leerONull(evento, lectura)` (o registrar en su catch); si migra uno más, baja el tope aquí.
const RAIZ = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
const DESNUDO = /\.catch\(\(\)\s*=>\s*(null|undefined|\{\})\)/g;
const TOPE_DESNUDOS = 33;

function desnudos(): { total: number; porArchivo: Record<string, number> } {
  const porArchivo: Record<string, number> = {};
  let total = 0;
  for (const f of fuentesDeProduccion(RAIZ)) {
    const rel = f.slice(RAIZ.length + 1);
    if (!/^app\/(admin|dashboard)\//.test(rel)) continue;
    const n = (sinComentarios(readFileSync(f, 'utf8')).match(DESNUDO) ?? []).length;
    if (n > 0) { porArchivo[rel] = n; total += n; }
  }
  return { total, porArchivo };
}

describe('guarda de lecturas con null mudo (C28, H16-08)', () => {
  it('el conteo de .catch(() => null) desnudos en admin y dashboard no sube del tope', () => {
    const { total, porArchivo } = desnudos();
    expect(total, `subió el conteo de .catch(() => null) sin registro; usa leerONull(evento, lectura) de @/lib/observability/leer_o_null. Por archivo: ${JSON.stringify(porArchivo)}`).toBeLessThanOrEqual(TOPE_DESNUDOS);
  });
  it('las páginas de dinero y avisos migradas ya no tienen ninguno', () => {
    const { porArchivo } = desnudos();
    for (const rel of ['app/admin/flotas/page.tsx', 'app/admin/flotas/[id]/page.tsx', 'app/admin/consumo/page.tsx', 'app/admin/aprobaciones/page.tsx',
      'app/dashboard/agentes/proveedores/page.tsx', 'app/dashboard/agentes/cobranza/page.tsx',
      'app/admin/layout.tsx', 'app/admin/calidad-evals/page.tsx', 'app/admin/marketing/page.tsx', 'app/admin/crecimiento/bloques.tsx',
      'app/dashboard/rentabilidad/page.tsx', 'app/dashboard/conexiones/page.tsx', 'app/dashboard/agentes/facturas/page.tsx']) {
      expect(porArchivo[rel], rel).toBeUndefined();
    }
  });
  it('(control) el detector ve un null mudo', () => {
    expect('x().catch(() => null)'.match(DESNUDO)).not.toBeNull();
  });
});
