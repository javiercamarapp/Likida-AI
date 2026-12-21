/* eslint-disable security/detect-non-literal-fs-filename -- rutas fijas del propio módulo */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReactElement } from 'react';
import { renderToReadableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { emojis } from '../guardas/medir';

vi.mock('@/lib/likida/vendedores', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/likida/vendedores')>();
  return { ...real, listarProspectos: async () => [], listarVendedores: async () => [] };
});
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => ({}) }) }));
vi.mock('@/lib/likida/pg', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/likida/pg')>()),
  conteo: () => ({}),
  traerTodoEnParalelo: async () => [],
  traerPorIds: async () => [],
}));
vi.mock('@/lib/likida/agentes/corridas', () => ({ ultimasCorridasNegocio: async () => [], duracionLegible: () => '' }));
vi.mock('./acciones', () => ({
  accionMover: async () => ({ ok: true }), accionAsignar: async () => ({ ok: true }), accionNota: async () => ({ ok: true }),
  accionRedactar: async () => ({ ok: true }), accionCrearProspecto: async () => ({ ok: true }), accionInvitar: async () => ({ ok: true }),
  accionRepartir: async () => ({ ok: true }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const comis = vi.hoisted(() => ({
  vendedores: { estado: 'ok', dato: [{ id: 'v1', nombre: 'Vendedora Uno', email: 'v1@x.mx' }] } as unknown,
}));
vi.mock('@/lib/backoffice/comisiones', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backoffice/comisiones')>()),
  leerVendedoresBasico: async () => comis.vendedores,
  leerMovimientosComision: async () => ({ estado: 'ok', dato: [] }),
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

describe('Vendedores: comisiones con las cifras del libro del Back-office', () => {
  it('con el libro legible: devengado y por pagar del mes (cero REAL de la lectura) y el enlace a Comisiones', async () => {
    comis.vendedores = { estado: 'ok', dato: [{ id: 'v1', nombre: 'Vendedora Uno', email: 'v1@x.mx' }] };
    const html = await render(await ConsolaVendedores({ sp: {} }));
    expect(html).toContain('Comisiones de');
    expect(html).toContain('Devengado');
    expect(html).toContain('Por pagar');
    expect(html).toContain('href="/admin/back-office/comisiones"');
    expect(html).not.toContain('Falta: aún no hay base para calcularlas');
  });
  it('sin lectura del libro: lo dice y no pinta ninguna cifra de comisión', async () => {
    comis.vendedores = { estado: 'error', error: 'caída' };
    const html = await render(await ConsolaVendedores({ sp: {} }));
    expect(html).toContain('No se pudo leer el libro de comisiones');
    expect(html).not.toContain('Devengado');
  });
  it('un solo h1 con el nombre de la entrada del menú y una frase con la cifra real del equipo', async () => {
    const html = await render(await ConsolaVendedores({ sp: {} }));
    expect((html.match(/<h1/g) ?? []).length).toBe(1);
    expect(html).toMatch(/<h1[^>]*>Vendedores<\/h1>/);
    expect(html).toContain('0 vendedores con cuenta · 0 prospectos en seguimiento, 0 sin vendedor asignado.');
    expect(html).not.toContain('Próximamente');
  });
  it('pipeline vacío: dice que no hay prospectos todavía y cómo se llena', async () => {
    const html = await render(await ConsolaVendedores({ sp: {} }));
    expect(html).toContain('Sin prospectos todavía');
  });
});
