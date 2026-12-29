import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// CLAUDE.md es lo primero que lee un agente, y ya afirmó cosas falsas: decía 5 roles cuando la base admitía 11, y mandaba buscar funciones en
// un archivo del que habían salido. Aquí se contrasta lo que se puede medir barato: los roles, contra la ÚLTIMA migración que define
// el dominio, y que exista cada archivo que cita.

const doc = readFileSync('CLAUDE.md', 'utf8').replace(/<!-- BEGIN:nextjs[\s\S]*?END:nextjs-agent-rules -->/, '');
const MIGRACIONES = 'supabase/migrations';

/** Los roles del último `constraint app_user_rol_dominio check (rol in (…))`, con el número de su migración. */
function rolesDeLaBase(): { numero: string; roles: string[] } {
  let ultimo = { numero: '', roles: [] as string[] };
  for (const f of readdirSync(MIGRACIONES).filter((n) => n.endsWith('.sql')).sort()) {
    const sql = readFileSync(`${MIGRACIONES}/${f}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const m of sql.matchAll(/constraint\s+app_user_rol_dominio\s+check\s*\(\s*rol\s+in\s*\(([^)]*)\)/gi)) {
      ultimo = { numero: f.slice(0, 4), roles: [...m[1].matchAll(/'(\w+)'/g)].map((r) => r[1]) };
    }
  }
  return ultimo;
}

/** El párrafo que los enumera, sin el paréntesis final (el rol que se retiró). */
function parrafoDeRoles(texto: string): string {
  const i = texto.indexOf('`app_user.rol` admite');
  return i < 0 ? '' : texto.slice(i, texto.indexOf('(`operador`', i));
}

function rolesQueDice(texto: string): { cuantos: number; numero: string; roles: string[] } {
  const p = parrafoDeRoles(texto);
  const cabeza = /admite (\d+) \(constraint\s+`app_user_rol_dominio`, (\d{4})\):/.exec(p);
  const lista = cabeza ? p.slice(cabeza.index + cabeza[0].length).replace(/y uno por agente que solo ve el suyo:/, '') : '';
  return { cuantos: Number(cabeza?.[1]), numero: cabeza?.[2] ?? '', roles: lista.split(/[,.]/).map((r) => r.trim()).filter(Boolean) };
}

/** Rutas citadas entre comillas invertidas que se pueden comprobar: con carpeta y extensión, sin comodines ni marcadores. */
function rutasCitadas(texto: string): string[] {
  return [...new Set([...texto.matchAll(/`([\w./\[\]{},\s-]+\/[\w.\[\]{},\s-]*\.(?:tsx?|mjs|ya?ml))`/g)].map((m) => m[1].replace(/\s+/g, '')))]
    .flatMap((r) => { const g = /^(.*)\{(.*)\}(.*)$/.exec(r); return g ? g[2].split(',').map((x) => `${g[1]}${x}${g[3]}`) : [r]; });
}
const BASES = ['', 'src/', 'src/app/', 'src/lib/', 'src/lib/likida/', 'src/app/dashboard/'];
const existe = (r: string) => BASES.some((b) => existsSync(`${b}${r}`));

describe('CLAUDE.md dice la verdad', () => {
  it('los roles son los de la última migración que define el dominio: cuántos, cuáles y cuál', () => {
    const base = rolesDeLaBase();
    expect(base.roles.length, 'no se encontró el dominio en las migraciones').toBeGreaterThan(5);
    const dice = rolesQueDice(doc);
    expect([...dice.roles].sort()).toEqual([...base.roles].sort());
    expect(dice.cuantos).toBe(base.roles.length);
    expect(dice.numero).toBe(base.numero);
  });

  it('cada archivo que cita existe', () => {
    const rutas = rutasCitadas(doc);
    expect(rutas.length, 'el lector de rutas se quedó ciego').toBeGreaterThan(12);
    expect(rutas.filter((r) => !existe(r))).toEqual([]);
  });

  it('(control) un rol de menos o una ruta inventada se notan', () => {
    expect(rolesQueDice(doc.replace('monitoreo, ', '')).roles).not.toContain('monitoreo');
    expect(rutasCitadas('ver `lib/admin/no_existe.ts`').filter((r) => !existe(r))).toEqual(['lib/admin/no_existe.ts']);
  });
});
