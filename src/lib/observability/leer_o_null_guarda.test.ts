/* eslint-disable security/detect-non-literal-fs-filename -- recorre el propio árbol src/ del repo; ninguna ruta viene de entrada externa. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fuentesDeProduccion, sinComentarios } from '@/lib/pruebas/codigo';

// AUDITORÍA 30-nov (C28, H16-08): `.catch(() => null)` desnudo en una página de servidor devuelve el `null` de «no se pudo leer»
// pero NO deja evento que investigar. Las lecturas de dinero, envíos y avisos pasan ya por `leerONull` (ronda 4: 74 → 33). Esta guarda es de
// TRINQUETE: el conteo de `.catch(() => null|undefined|{})` en src/app/{admin,dashboard} solo puede BAJAR. Quien lo sube debe usar
// `leerONull(evento, lectura)` (o registrar en su catch); si migra uno más, baja el tope aquí.
const RAIZ = new URL('../../', import.meta.url).pathname.replace(/\/$/, '');
// Con tipo de retorno (`(): Filas | null => null`), con parámetro sin usar (`(_e) =>`) o con `[]` es igual de mudo: el patrón viejo
// solo veía `() =>` y certificaba POR NOMBRE una página que tenía uno tipado (A83-PRU-01).
const DESNUDO = /\.catch\(\s*\(\s*\w*\s*(?::\s*unknown)?\s*\)\s*(?::[^=]*)?=>\s*(null|undefined|\{\s*\}|\[\s*\])\s*\)/g;
// 33 con el patrón viejo; 42 al medir también los tipados y los `[]` (28-dic-2026). No subieron: ahora se ven.
const TOPE_DESNUDOS = 41;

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
      'app/dashboard/agentes/cobranza/page.tsx',
      'app/admin/layout.tsx', 'app/admin/calidad-evals/page.tsx', 'app/admin/crecimiento/bloques.tsx',
      'app/dashboard/conexiones/page.tsx', 'app/dashboard/agentes/facturas/page.tsx']) {
      expect(porArchivo[rel], rel).toBeUndefined();
    }
  });
  // Esta página figuraba arriba como migrada y le queda UNO (`ultimasCorridas`), que el patrón viejo no veía. No puede crecer.
  it('proveedores: a lo más el que queda por migrar', () => {
    expect(desnudos().porArchivo['app/dashboard/agentes/proveedores/page.tsx'] ?? 0).toBeLessThanOrEqual(1);
  });
  it('(control) el detector ve un null mudo', () => {
    for (const mudo of ['x().catch(() => null)', 'x().catch((): Fila[] | null => null)', 'x().catch((_e) => undefined)', 'x().catch((e: unknown) => null)', 'x().catch(() => [])']) {
      expect(mudo.match(DESNUDO), mudo).not.toBeNull();
    }
    expect('x().catch((e) => { logger.warn("a"); return null; })'.match(DESNUDO)).toBeNull();
  });
});
