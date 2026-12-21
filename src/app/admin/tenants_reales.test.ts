import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 10, ALTO — "La consola de Javier le dice que tiene 1 flota.
// Tiene 0."
//
// Cuatro afirmaciones estáticas en el panel cuya premisa es NUNCA INVENTAR
// UNA CIFRA (CLAUDE.md): "Con 1 flota dada de alta…", "solo existe el
// tenant demo", "hoy Likida tiene 1 flota" y "Flota (solo el demo)" — texto
// fijo, sin relación con `r.tenants` (el conteo real de `getResumenNegocio`).
// El 4-ago-2026 la base quedó en CERO tenants y las cuatro pantallas
// siguieron afirmando que había una.
//
// Se prueba contra el CÓDIGO FUENTE de los cuatro archivos reales (mismo
// patrón que `foto_no_expuesta.test.ts`), no un mock: lo que falla aquí es
// exactamente lo que un `grep` sobre el repo real encontraría.
// ═══════════════════════════════════════════════════════════════════════════

function leer(ruta: string): string {
  return readFileSync(fileURLToPath(new URL(ruta, import.meta.url)), 'utf8');
}

// R9c: el H1 y su párrafo viven en `bloques.tsx` (cada bloque con su propio Suspense), no en page.tsx.
const CRECIMIENTO = leer('./crecimiento/bloques.tsx');

describe('admin/crecimiento: el conteo de flotas ya no es texto fijo', () => {
  it('el H1 no dice "Con 1 flota dada de alta" sin condición', () => {
    expect(CRECIMIENTO).not.toMatch(/Con 1 flota dada de alta/);
  });

  it('el párrafo no afirma "solo existe el tenant demo" sin comprobarlo', () => {
    // La forma exacta del bug: la frase del demo pegada, en la misma línea,
    // a la continuación del párrafo — sin ningún operador ternario de por
    // medio, texto plano incondicional.
    expect(CRECIMIENTO).not.toMatch(
      /No hay historial de altas de flota que graficar \(solo existe el tenant demo\), y Likida no/,
    );
    // Fase 4f: el párrafo de las flotas salió de Adquisición (la frase de arriba sale de conteos leídos), así que ya no puede afirmarlo.
    expect(CRECIMIENTO).not.toMatch(/tenant demo/);
  });
});

// AUDITORÍA 24, ADM-5 (MEDIO) — "Likida sigue con solo el tenant demo" y
// "Cifras reales, no de ejemplo…" en consola.tsx (y la MISMA alerta en
// calcular-alertas.ts) usaban `r.tenants <= 1`: con el PRIMER cliente real
// (1 tenant, pero NO el demo) seguían afirmando "solo el demo". El criterio
// correcto es `esSoloDemo` — comprobado contra el id real del tenant demo,
// no contra "hay como máximo uno". Ver calcular-alertas.test.ts para el
// caso funcional (llama a `calcularAlertas` de verdad).
const CALCULAR_ALERTAS = leer('./calcular-alertas.ts');

describe('calcular-alertas.ts: "solo el tenant demo" ya no es r.tenants <= 1', () => {
  it('calcular-alertas.ts: la alerta "solo el tenant demo" ya no cuelga de `r.tenants <= 1`', () => {
    expect(CALCULAR_ALERTAS).not.toMatch(/if \(r\.tenants <= 1\)/);
    expect(CALCULAR_ALERTAS).toMatch(/esSoloDemo/);
  });
});
