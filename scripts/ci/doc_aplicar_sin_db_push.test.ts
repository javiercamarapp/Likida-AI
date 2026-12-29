// CT-BAS-08: producción tiene dos esquemas de versión en schema_migrations; un
// `supabase db push` re-aplicaría ~256 migraciones. El documento operativo no
// puede volver a recomendarlo como camino de aplicación.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const doc = readFileSync('supabase/APLICAR-EN-PRODUCCION.md', 'utf8');

describe('APLICAR-EN-PRODUCCION.md (CT-BAS-08)', () => {
  it('advierte que nunca se corre db push ni migration repair contra producción', () => {
    expect(doc).toMatch(/NUNCA `supabase db push` NI `supabase migration repair`/);
    expect(doc).toMatch(/dos esquemas de versión|DOS esquemas de versión/i);
  });

  it('describe el procedimiento una por una con respaldo, RPC y sonda de salud', () => {
    expect(doc).toMatch(/El procedimiento correcto/);
    expect(doc).toMatch(/migraciones_aplicadas\(\)/);
    expect(doc).toMatch(/\/api\/health/);
    expect(doc).toMatch(/[Rr]espaldo/);
  });

  it('ninguna línea instruye aplicar con `supabase db push` (solo se menciona para prohibirlo)', () => {
    const ofensivas = doc.split('\n').filter((l) => {
      if (!/supabase db push/.test(l)) return false;
      return !/(NUNCA|NO |Nunca|ver el aviso|cotejan|intentaría|`db push` de)/.test(l);
    });
    expect(ofensivas).toEqual([]);
  });

  it('no deja el bloque de código «supabase db push» como regla corta', () => {
    expect(doc).not.toMatch(/```bash\s*\nsupabase db push\s*\n```/);
  });

  // La guarda anterior solo veía `> **…Pendiente de aplicar` (2 líneas de 15): un «> **Pendiente (fecha): 1065…» o un
  // «## … pendientes de aplicar» ya aplicado podía mandar a repetir una migración sin que nada se pusiera rojo.
  const techo = /aplicadas en producción 0001 a (\d{4})/.exec(doc)?.[1] ?? '';
  const anuncios = doc.split('\n').filter((l) => /^(> \*\*|## )/.test(l) && /pendientes? (de aplicar|cuando se escribió|\(\d)/i.test(l));
  const vigentes = anuncios.filter((l) => !/Histórico/.test(l));
  const numeros = (l: string) => l.replace(/\d{1,2}-[a-z]{3}-\d{4}/g, '').match(/\b\d{4}\b/g) ?? [];

  it('declara hasta qué número está aplicado, y lo ya aplicado no se anuncia como pendiente (CT-BAS-16)', () => {
    expect(doc).toMatch(/Estado verificado el 3-nov-2026/);
    expect(techo).toMatch(/^\d{4}$/);
    expect(anuncios.length).toBeGreaterThanOrEqual(8);
    for (const l of vigentes) {
      expect(numeros(l).length, l).toBeGreaterThan(0);
      for (const n of numeros(l)) expect(n > techo, `${n} ya está aplicada: marca la línea como histórica → ${l}`).toBe(true);
    }
  });

  it('toda migración posterior a ese número está anotada como pendiente', () => {
    const anotadas = new Set(vigentes.flatMap(numeros));
    const sinAnotar = readdirSync('supabase/migrations')
      .map((f) => /^(\d{4})_.*\.sql$/.exec(f)?.[1])
      .filter((n): n is string => n !== undefined && n > techo && !anotadas.has(n));
    expect(sinAnotar).toEqual([]);
  });
});
