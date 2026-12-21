/* eslint-disable security/detect-non-literal-fs-filename -- rutas fijas del propio módulo */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emojis } from '../guardas/medir';

vi.mock('@/lib/likida/vendedores', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/likida/vendedores')>();
  return { ...real, listarVendedores: async () => { if (comis.falla) throw new Error('caída'); return comis.equipo; } };
});
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => ({}) }) }));
vi.mock('./acciones', () => ({
  accionMover: async () => ({ ok: true }), accionAsignar: async () => ({ ok: true }), accionNota: async () => ({ ok: true }),
  accionRedactar: async () => ({ ok: true }), accionCrearProspecto: async () => ({ ok: true }), accionInvitar: async () => ({ ok: true }),
  accionRepartir: async () => ({ ok: true }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const comis = vi.hoisted(() => ({ equipo: [] as unknown[], falla: false, movs: { estado: 'ok', dato: [] } as unknown }));
vi.mock('@/lib/backoffice/comisiones', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backoffice/comisiones')>()),
  leerMovimientosComision: async () => comis.movs,
  leerPagosVendedor: async () => ({ estado: 'ok', dato: [] }),
}));

const { ConsolaVendedores } = await import('./consola-vendedores');
async function render(el: ReactElement): Promise<string> {
  const flujo = await renderToReadableStream(el);
  await flujo.allReady;
  return new Response(flujo).text();
}
const leer = (f: string) => readFileSync(join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('Vendedores: contrato visual del tablero compartido', () => {
  it.each(['tablero.tsx', 'formas.tsx', 'consola-vendedores.tsx', 'tablero.css'])('%s: sin emojis, glifos de icono, hex, style= ni .card', (f) => {
    const t = leer(f);
    expect(emojis(t)).toBe(0);
    expect(t).not.toMatch(/[✓✕⌂⤢⛔✉]/);
    expect(t.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    if (f.endsWith('.tsx')) {
      expect(t).not.toMatch(/style=\{/);
      expect(t).not.toMatch(/className="card/);
      expect(t).not.toMatch(/<table/);
      expect(t).not.toMatch(/BarraPagina|StatCard|StatusPill|TituloSeccion/);
    }
  });
});

const vendedor = (extra: object = {}) => ({
  id: 'v1', nombre: 'Vendedora Uno', email: 'v1@x.mx', activo: true, conteos: { demo: 2, won: 1 }, asignados: 10, vivos: 9, cerrados: 1, tasaConversion: 0.1, ...extra,
});
const pintar = async () => render(await ConsolaVendedores());

describe('Vendedores: cómo va cada quien', () => {
  beforeEach(() => { comis.equipo = [vendedor()]; comis.falla = false; comis.movs = { estado: 'ok', dato: [] }; });

  it('un solo h1; asignados, demos, cierres y conversión de cada vendedor; la fila lleva a su cartera en el mapa', async () => {
    const html = await pintar();
    expect(html.match(/<h1[^>]*>[^<]*/g)).toEqual(['<h1>Vendedores']);
    for (const t of ['Vendedora Uno', 'v1@x.mx', 'Asignados', 'Cierres', 'Conversión', '10%']) expect(html.replace(/(\d)\s%/g, '$1%'), t).toContain(t);
    expect(html).toContain('href="/admin/mapa-prospectos?vista=mapa&amp;vendedor=v1"');
  });
  it('sin cuota, zona ni bono: esos datos no existen', async () => {
    expect(await pintar()).not.toMatch(/cuota|zona|bono/i);
  });
  it('la base cobrada es la del libro (cero REAL si se leyó); sin lectura dice «sin dato», nunca un cero', async () => {
    expect(await pintar()).toContain('$0.00');
    comis.movs = { estado: 'error', error: 'caída' };
    const html = await pintar();
    expect(html).not.toContain('$0.00');
    expect(html).toContain('No se pudo leer el libro de comisiones');
  });
  it('quien está de baja no cuenta como activo, pero su cartera sigue a la vista', async () => {
    comis.equipo = [vendedor(), vendedor({ id: 'v2', nombre: 'Vendedor Dos', activo: false })];
    const html = await pintar();
    expect(html).toContain('1 de baja, sin contar');
    expect(html).toContain('Vendedor Dos');
  });
  it('equipo vacío y equipo ilegible no se confunden', async () => {
    comis.equipo = [];
    expect(await pintar()).toContain('Aún no hay vendedores');
    comis.falla = true;
    const html = await pintar();
    expect(html).toContain('No se pudo leer la lista de vendedores');
    expect(html).not.toContain('Aún no hay vendedores');
  });
});
