import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// ═══════════════════════════════════════════════════════════════════════════
// A69-OP-01 — UN `curl` A `/api/health` SIN TOKEN NO VE LA BASE.
//
// Desde CT-SEG-12, `route.ts:107-115` contesta
// `{ok:true, status:'ok', acceso:'publico', version, hora}` y vuelve ANTES de
// tocar la base. La rama con token (`route.ts:311`) es la única que trae
// `checks.db`, `checks.crons`, `migracion` y `webhooks`.
//
// Por eso un procedimiento documentado que haga `curl` SIN el token y luego
// mande «mirar `checks.crons` y `migracion`» afirma salud con la base caída y
// los crons muertos: los campos que manda leer no vienen, y `status` dice `ok`
// porque es el pulso público. El paso 1 del runbook de incidentes era
// exactamente eso.
//
// Esta red no exige el token a TODO `curl`: `version` y `status` sí son
// públicos, así que comprobar el sha desplegado sin token es correcto. Lo que
// prohíbe es la combinación «sin token» + «leer un campo que exige token».
// ═══════════════════════════════════════════════════════════════════════════

/** Campos que SOLO existen en la respuesta con token (`route.ts:311`). */
const SOLO_CON_TOKEN = ['checks', 'migracion', 'webhooks'];

const RAICES = ['docs', 'scripts', '.github'];
/** Los informes de auditoría citan estos comandos para hablar de ellos; no son procedimientos. */
const EXCLUIDOS = /(^|\/)(auditoria-\d+|node_modules)(\/|$)/;

/** Mismo recorrido que `fuentesDeProduccion`, pero sobre documentos y guiones. */
function archivos(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') && e.name !== '.github') continue;
    const p = join(dir, e.name);
    if (EXCLUIDOS.test(p)) continue;
    if (e.isDirectory()) out.push(...archivos(p));
    else if (/\.(md|sh|ya?ml|mjs|js|ts)$/.test(e.name)) out.push(p);
  }
  return out;
}

interface Sitio { archivo: string; linea: number; campos: string[] }

function sitiosSinToken(): Sitio[] {
  const malos: Sitio[] = [];
  for (const archivo of RAICES.flatMap(archivos)) {
    const lineas = readFileSync(archivo, 'utf8').split('\n');
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      if (!/curl/.test(l) || !/api\/health/.test(l)) continue;
      if (/x-health-token/.test(l)) continue;
      // El comando y lo que la receta manda leer a continuación (el renglón envuelve).
      const bloque = lineas.slice(i, i + 3).join('\n');
      const campos = SOLO_CON_TOKEN.filter((c) => new RegExp(`\\b${c}\\b`).test(bloque));
      if (campos.length > 0) malos.push({ archivo, linea: i + 1, campos });
    }
  }
  return malos;
}

describe('los `curl` documentados a /api/health', () => {
  it('ninguno lee un campo que exige token sin mandar el token', () => {
    const malos = sitiosSinToken();
    expect(
      malos.map((m) => `${m.archivo}:${m.linea} lee ${m.campos.join(', ')} sin -H "x-health-token: $HEALTH_TOKEN"`),
      'Sin token /api/health contesta solo el pulso público y diría `ok` con la base caída',
    ).toEqual([]);
  });

  it('la rama PÚBLICA de la ruta no trae ninguno de esos campos (la premisa de esta red)', () => {
    const route = readFileSync('src/app/api/health/route.ts', 'utf8');
    const i = route.indexOf("acceso: 'publico'");
    expect(i, 'la rama pública cambió de forma: revisa esta red').toBeGreaterThan(0);
    // El objeto que contesta sin token: desde el `return` que lo abre hasta su cierre.
    const publico = route.slice(route.lastIndexOf('return', i), route.indexOf('}', i));
    for (const c of SOLO_CON_TOKEN) expect(publico, `la rama pública NO debe traer ${c}`).not.toContain(c);
    // Y `ratelimit` no es un campo de la respuesta en NINGUNA de las dos ramas,
    // aunque tres documentos lo citen como si lo fuera (eso es A69-OP-02).
    expect(/ratelimit:/.test(route)).toBe(false);
  });

});
