import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// C35 / R08-03 (auditoría 30-nov-2026): `supabase_migrations.schema_migrations` de producción mezcla dos esquemas de versión
// (`0001`–`0303` y timestamps para 0304 en adelante). `db push` coteja por VERSIÓN: vería ~700 migraciones «solo local» y
// las re-aplicaría (muchas no son idempotentes); `migration repair` reescribiría el registro sin correr SQL. El documento
// operativo lo prohíbe (APLICAR-EN-PRODUCCION.md, CT-BAS-08), pero el workflow manual y el script lo seguían ejecutando
// contra producción tras la confirmación. Aquí se fija por texto que esos caminos FALLAN CERRADO contra producción.
// ═══════════════════════════════════════════════════════════════════════════

const workflow = readFileSync('.github/workflows/deploy-preview-promote.yml', 'utf8');
const sh = readFileSync('scripts/aplicar-migraciones-y-humos.sh', 'utf8');

function job(name: string): string {
  return workflow.split(`\n  ${name}:\n`)[1]?.split(/\n  [a-z_-]+:\n/)[0] ?? '';
}
/** Líneas ejecutables (sin comentarios de shell/YAML). */
const ejecutables = (texto: string) => texto.split('\n').filter((l) => !/^\s*#/.test(l));
const pushReal = (l: string) => /\bdb push\b/.test(l) && !/--dry-run/.test(l) && /npx/.test(l);

describe('C35: nada de db push ni migration repair contra producción', () => {
  it('el job production_migrations no ejecuta `db push` real y falla cerrado remitiendo al procedimiento manual', () => {
    const j = job('production_migrations');
    expect(j).not.toBe('');
    expect(ejecutables(j).filter(pushReal)).toEqual([]);
    expect(j).toMatch(/APLICAR-EN-PRODUCCION\.md/);
    expect(j).toMatch(/exit 1/);
  });

  it('repair_migrations rechaza el destino production ANTES de cualquier `migration repair`', () => {
    const j = job('repair_migrations');
    const iGuarda = j.indexOf('Rechazar repair contra producción');
    const iRepair = j.search(/npx[^\n]+migration repair/);
    expect(iGuarda).toBeGreaterThan(-1);
    expect(iRepair).toBeGreaterThan(iGuarda);
    const guarda = j.slice(iGuarda, iRepair);
    expect(guarda).toMatch(/"\$DESTINO" = "production"/);
    expect(guarda).toMatch(/exit 1/);
  });

  it('el script corta en producción entre el dry-run y el push real', () => {
    const lineas = ejecutables(sh);
    const iDry = lineas.findIndex((l) => /db push/.test(l) && /--dry-run/.test(l));
    const iPush = lineas.findIndex(pushReal);
    expect(iDry).toBeGreaterThan(-1);
    expect(iPush).toBeGreaterThan(iDry);
    const entre = lineas.slice(iDry + 1, iPush).join('\n');
    expect(entre).toMatch(/"\$REF_URL_CONEXION" = "\$REF_PRODUCCION"/);
    expect(entre).toMatch(/exit 5/);
  });
});
