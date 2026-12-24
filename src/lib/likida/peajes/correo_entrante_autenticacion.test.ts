import { describe, it, expect, vi, beforeEach } from 'vitest';

const avisos: Array<{ evento: string; datos: unknown }> = [];
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: (evento: string, datos: unknown) => { avisos.push({ evento, datos }); } } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('sin base'); } }));
vi.mock('@/lib/likida/interruptores', () => ({ estaApagado: async () => false }));
vi.mock('../agentes/corridas', () => ({ registrarCorrida: async (_t: string, _a: string, c: { error?: string }) => { corridas.push(c); } }));
vi.mock('../carta_porte_docs/repo', () => ({
  reclamarCorreo: async () => ({ resultado: 'claimed', token: 't' }),
  finalizarCorreo: async (...a: unknown[]) => { cierres.push(a); return true; },
}));
vi.mock('./datos', () => ({ buzonCorreoPeajesPorToken: async () => ({ tenantId: 'T-1', activo: true, remitentes: ['b.test'] }) }));
const cierres: unknown[][] = [];
const recibidos: string[] = [];
const retenidos: Array<{ nombre: string; motivo: string }> = [];
const corridas: Array<{ error?: string }> = [];
vi.mock('./ingesta', () => ({
  MAX_ARCHIVO_INGESTA_BYTES: 4 * 1024 * 1024,
  recibirArchivoPeaje: async (_t: string, a: { nombre: string }) => { recibidos.push(a.nombre); return { ok: true, id: 'x', duplicado: false, estado: 'pendiente' }; },
  retenerArchivoPeaje: async (_t: string, a: { nombre: string }, _o: string, motivo: string) => { retenidos.push({ nombre: a.nombre, motivo }); return { ok: true, id: 'x', duplicado: false, estado: 'en_revision' }; },
}));
process.env.RESEND_API_KEY = 'x';
const { atenderCorreoPeajes } = await import('./correo_entrante');

const TOKEN = 'a'.repeat(24);
const deps = { descargar: async () => ({ ok: true as const, bytes: new Uint8Array([1]) }) };
const correo = (headers?: unknown) => ({ emailId: 'e1', from: 'Juan <juan@b.test>', headers, attachments: [{ id: 'a', filename: 'corte.csv' }] }) as never;

beforeEach(() => { avisos.length = 0; recibidos.length = 0; retenidos.length = 0; corridas.length = 0; });

const leer = (authentication: unknown) => ({ ...deps, leerCuerpo: async () => ({ ok: true as const, text: '', html: '', authentication }) });

describe('peajes por correo: solo entra directo lo que el proveedor de correo comprobó', () => {
  it('DMARC pasó según el proveedor: entra a la cola', async () => {
    const r = await atenderCorreoPeajes(TOKEN, correo(), leer({ spf: 'pass', dkim: 'pass', dmarc: 'pass' }));
    expect(r.cuerpo).toMatchObject({ recibidos: 1 });
    expect(recibidos).toEqual(['corte.csv']);
    expect(retenidos).toEqual([]);
  });
  it('SPF y DKIM fallan en la cabecera: no entra, falla cerrado y sin la dirección en el log', async () => {
    const r = await atenderCorreoPeajes(TOKEN, correo([{ name: 'Authentication-Results', value: 'mx; spf=fail smtp.mailfrom=b.test; dkim=fail header.d=b.test' }]), deps);
    expect(r.cuerpo).toMatchObject({ ignorado: 'remitente_no_autenticado' });
    expect(recibidos).toEqual([]);
    expect(JSON.stringify(avisos)).not.toContain('juan@');
  });
  // Antes estos casos entraban solos a la conciliación: un From de la lista bastaba.
  it.each([
    ['sin información', deps],
    ['el proveedor no contestó', { ...deps, leerCuerpo: async () => ({ ok: false as const }) }],
    ['resultado no concluyente', leer({ spf: 'pass', dkim: 'gray', dmarc: 'gray' })],
    ['DMARC falló', leer({ dmarc: 'fail' })],
  ])('%s: queda por revisar, con aviso a la flota, sin procesarse ni perderse', async (_n, d) => {
    const r = await atenderCorreoPeajes(TOKEN, correo(), d);
    expect(r).toMatchObject({ status: 200, cuerpo: { recibidos: 0, por_revisar: 1 } });
    expect(recibidos).toEqual([]);
    expect(retenidos).toEqual([{ nombre: 'corte.csv', motivo: expect.stringMatching(/^Por revisar/) }]);
    expect(corridas[0].error).toMatch(/no se pudo comprobar.*corte\.csv/);
    expect(avisos.map((a) => a.evento)).toContain('peajes_correo.autenticacion_no_verificable');
    expect(JSON.stringify([avisos, corridas])).not.toContain('juan@');
  });
  it('si el proveedor de correo falló de paso, se reintenta: ni entra ni se le pide a una persona', async () => {
    cierres.length = 0;
    const r = await atenderCorreoPeajes(TOKEN, correo(), { ...deps, leerCuerpo: async () => ({ ok: false as const, transitorio: true }) });
    expect(r.status).toBe(503);
    expect([recibidos, retenidos]).toEqual([[], []]);
    expect(cierres[0].slice(0, 3)).toEqual(['e1', 't', false]); // el reclamo se suelta: el reintento lo vuelve a tomar
  });
  it('una cabecera que dice «pass» no aprueba: la puede escribir quien manda', async () => {
    await atenderCorreoPeajes(TOKEN, correo([{ name: 'Authentication-Results', value: 'mx; spf=pass smtp.mailfrom=b.test' }]), deps);
    expect(recibidos).toEqual([]);
    expect(retenidos).toHaveLength(1);
  });
});
