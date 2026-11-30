import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

// ═══════════════════════════════════════════════════════════════════════════
// EL REPO ES PÚBLICO: NINGÚN ARCHIVO RASTREADO LLEVA EL ID DE UNA FLOTA REAL.
//
// Auditoría 30-nov-2026 (C30 · H13-01 / S12-03): una prueba llevaba el UUID
// completo de la flota piloto, y `/aviso/<uuid>` lo convertía en su razón
// social. La guarda de `sin_datos_privados_rastreados.test.ts` busca el NOMBRE
// del cliente, no sus ids.
//
// Esta guarda mira cada UUID del índice de git y compara su sha256 contra los
// de las flotas reales. Se guardan HASHES de UUID completos, no los ids: un
// UUID v4 tiene 122 bits aleatorios y su sha256 no se puede invertir, así que
// la lista no publica nada. Para no depender de este archivo, CI puede sumar
// más hashes en `LIKIDA_TENANTS_REALES_SHA256` (separados por coma o espacio).
//
// Si falla: cambia el id por uno sintético (p. ej. `c0ffee00-…-4000-8000-…`).
// No basta con recortarlo: el prefijo también ayuda a reconocerlo.
// ═══════════════════════════════════════════════════════════════════════════

/** sha256(uuid en minúsculas) de flotas reales cuyo nombre identifica al cliente. 30-nov-2026. */
const HASHES_TENANTS_REALES = [
  '8a0ae6f0879c5e840397828222729997f1711cd119acd16758fed51790a4c79d',
  'b84ff83dcf48b092bb7b1b16f45abf3882c01ed257cea32620e68a7f94dc9260',
];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function sha256(texto: string): string {
  return createHash('sha256').update(texto, 'utf8').digest('hex');
}

/** Los hashes prohibidos: los de este archivo más los del entorno de CI. */
export function hashesProhibidos(env: string | undefined = process.env.LIKIDA_TENANTS_REALES_SHA256): Set<string> {
  const extra = (env ?? '').split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter((h) => /^[0-9a-f]{64}$/.test(h));
  return new Set([...HASHES_TENANTS_REALES, ...extra]);
}

/** Las líneas (`archivo:línea`) con un UUID cuyo hash está prohibido. */
export function hallarIdsReales(salidaGrep: string, prohibidos: Set<string>): string[] {
  const hallados: string[] = [];
  for (const linea of salidaGrep.split('\n')) {
    const m = /^(.+?):(\d+):(.*)$/.exec(linea);
    if (!m) continue;
    for (const u of m[3]!.match(UUID) ?? []) {
      if (prohibidos.has(sha256(u.toLowerCase()))) hallados.push(`${m[1]}:${m[2]}`);
    }
  }
  return hallados;
}

describe('el índice de git no lleva ids de flotas reales', () => {
  it('detecta un id prohibido y deja pasar uno sintético', () => {
    const sintetico = 'c0ffee00-1d1e-4000-8000-00000000abcd';
    const prohibidos = new Set([sha256(sintetico)]);
    expect(hallarIdsReales(`a.test.ts:3:  tenantId: '${sintetico.toUpperCase()}'`, prohibidos)).toEqual(['a.test.ts:3']);
    expect(hallarIdsReales(`a.test.ts:3:  tenantId: '11111111-1111-4111-8111-111111111111'`, prohibidos)).toEqual([]);
    expect(hashesProhibidos(`${'A'.repeat(64)}, basura`).has('a'.repeat(64))).toBe(true);
  });

  it('ningún archivo rastreado contiene el UUID de una flota real', () => {
    let salida = '';
    try {
      salida = execFileSync('git', ['grep', '-I', '-n', '-i', '-E', '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '--', '.'], {
        cwd: process.cwd(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
      });
    } catch (e) {
      if ((e as { status?: number }).status === 1) return; // sin UUIDs
      return; // sin git (tarball): no hay índice que auditar
    }
    expect(hallarIdsReales(salida, hashesProhibidos()), 'ids de flotas reales en un repo PÚBLICO: cámbialos por sintéticos').toEqual([]);
  });
});
