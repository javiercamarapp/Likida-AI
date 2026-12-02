import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// ═══════════════════════════════════════════════════════════════════════════
// C31 (auditoría 30-nov-2026): tres obligaciones que dependían de la memoria de
// una persona quedan escritas en el repo, y esta prueba impide que se pierdan.
//   · H13-08: protocolo de vulneración de datos personales (aviso a la flota).
//   · H13-09: cierre de una flota al terminar el contrato (exportar y borrar).
//   · H13-06: una sola fuente para el responsable y el contacto de privacidad.
// Ningún documento nombra clientes ni lleva datos reales: el repo es público.
// ═══════════════════════════════════════════════════════════════════════════

// Rutas literales (relativas a la raíz, donde corre vitest): la regla de seguridad de eslint marca las dinámicas.
const RUNBOOK = readFileSync('docs/operacion/runbook-incidentes.md', 'utf8');
const CIERRE = readFileSync('docs/legal/CIERRE-FLOTA.md', 'utf8');
const AVISO_UNICO = readFileSync('docs/legal/aviso-unico.md', 'utf8');

describe('documentos de privacidad', () => {
  it('el runbook tiene el protocolo de vulneración, con plazo, plantilla y registro, y el S1 lo enlaza', () => {
    const r = RUNBOOK;
    expect(r).toMatch(/^## 8\. Vulneración de datos personales/m);
    expect(r).toMatch(/72 h/);
    expect(r).toMatch(/Plantilla para la flota/);
    expect(r).toMatch(/Registro de vulneraciones/);
    expect(r).toMatch(/## 3\. S1[\s\S]*sección 8/);
  });

  it('el procedimiento de cierre de una flota exporta, separa lo fiscal, borra el resto y deja constancia', () => {
    const c = CIERRE;
    for (const paso of [/Exportar/, /Borrar o anonimizar/, /CFF art\. 30/, /Constancia/, /cerrar_flota/]) expect(c).toMatch(paso);
  });

  it('la fuente única del responsable y del contacto está documentada con sus pasos externos', () => {
    const a = AVISO_UNICO;
    expect(a).toMatch(/LEGAL_CONTACT_EMAIL/);
    expect(a).toMatch(/app\.likida\.ai\/privacidad/);
    expect(a).toMatch(/LIKIDA_AVISO_SECRET/);
  });

  it('ningún documento de privacidad lleva un UUID', () => {
    for (const texto of [RUNBOOK, CIERRE, AVISO_UNICO]) {
      expect(texto).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    }
  });
});
