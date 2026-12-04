import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// F39 (escaneo de seguridad del 2-dic-2026): la respuesta con el CCP timbrado sale por cuenta de una flota. Con el plan de esa flota
// pausado, cancelado o ilegible NO debe salir ningún correo (ni adjuntos a terceros) desde el dominio de Likida, igual que el resto de
// los correos automáticos por flota. Aquí corre el `enviarCorreo` REAL (con el veredicto real del plan) y solo la red y la base se simulan.
// Todo sintético.
vi.unmock('@/lib/saas/salidas_flota');

type R = { data: unknown; error: { message: string } | null };
let plan: R = { data: [{ estado: 'pausada' }], error: null };
/** R4-T8: lecturas del plan que se gastan de a una antes de caer en `plan` (para una caída pasajera). */
let secuencia: R[] = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'is', 'not', 'gte', 'order', 'limit', 'range']) b[m] = () => b;
      b.then = (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(secuencia.length > 0 ? secuencia.shift()! : plan).then(res, rej);
      return b;
    },
    rpc: async () => ({ data: true, error: null }),
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { depsCcp } = await import('./ccp_respuesta_repo');
const { procesarCcpTimbrado } = await import('./ccp_respuesta');
const { olvidarCacheSalidas } = await import('@/lib/saas/salidas_flota');
const { dobleCcp, pdfSintetico, REFERENCIA, TENANT, UUID_FISCAL, xmlCcp } = await import('./ccp_respuesta.fixture');

const CORREO = { asunto: 'Respuesta sintetica', avance: 'a', titulo: 't', parrafos: ['p'], porQueLoRecibes: 'x' };
const ADJUNTOS = [{ filename: 'a.pdf', content: 'QQ==', contentType: 'application/pdf' }];
let llamadasAResend: number;

beforeEach(() => {
  secuencia = [];
  olvidarCacheSalidas();
  llamadasAResend = 0;
  vi.stubEnv('RESEND_API_KEY', 'llave-sintetica');
  vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
  vi.stubGlobal('fetch', vi.fn(async () => { llamadasAResend += 1; return new Response(JSON.stringify({ id: 're_sintetico' }), { status: 200 }); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('F39 · depsCcp().enviarCorreo aplica el plan de la flota', () => {
  it.each([
    ['pausada', { data: [{ estado: 'pausada' }], error: null }, 'plan_en_pausa'],
    ['cancelada', { data: [{ estado: 'cancelada' }], error: null }, 'plan_cancelada'],
    ['ilegible', { data: null, error: { message: 'caída' } }, 'plan_ilegible'],
  ] as const)('plan %s: no sale NADA (ni una llamada al proveedor) y el motivo es el del plan', async (_n, p, detalle) => {
    plan = p;
    const r = await depsCcp().enviarCorreo('cliente@cliente-sintetico.test', CORREO, ADJUNTOS, 'ccp-llave', TENANT);
    expect(r).toMatchObject({ ok: false, motivo: 'rechazado', detalle });
    expect(llamadasAResend).toBe(0);
  });

  it('plan libre: el correo sale como siempre, una vez, desde avisos@', async () => {
    plan = { data: [{ estado: 'activa' }], error: null };
    const r = await depsCcp().enviarCorreo('cliente@cliente-sintetico.test', CORREO, ADJUNTOS, 'ccp-llave', TENANT);
    expect(r).toEqual({ ok: true, id: 're_sintetico' });
    expect(llamadasAResend).toBe(1);
    const cuerpo = JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body)) as { from: string };
    expect(cuerpo.from).toContain('avisos@mail.likida.ai');
  });
});

describe('F39 · la respuesta completa con el plan frenado', () => {
  it('pausada: el cliente NO recibe nada y la fila queda en error_envio (reintentable cuando el plan vuelva)', async () => {
    plan = { data: [{ estado: 'pausada' }], error: null };
    const { deps, e } = dobleCcp();
    e.filas.push({
      id: 'previa', tenantId: TENANT, documentoId: 'd-x', envioId: 'e-x', uuid: 'cccccccc-1111-4222-8333-dddddddddddd',
      pdfRuta: 'p', xmlRuta: 'x', destinoCorreo: 'compras@cliente-sintetico.test', estado: 'respondido', respondidoEn: '2026-10-01T00:00:00.000Z',
    });
    // Todo es el doble de siempre MENOS el envío: ese es el real, con el veredicto real del plan.
    const real = { ...deps, enviarCorreo: depsCcp().enviarCorreo };
    const r = await procesarCcpTimbrado(real, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(), pdf: pdfSintetico() });
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'error_envio', respondido: false });
    expect(e.filas.find((f) => f.uuid === UUID_FISCAL)).toMatchObject({ estado: 'error_envio', respondidoEn: null });
    expect(llamadasAResend).toBe(0);
  });
});

describe('R4-T8 · una caída pasajera en la lectura del plan no deja la respuesta de una flota activa en error_envio', () => {
  it('la lectura del plan falla una vez y luego responde "activa": el correo sale UNA vez (una sola llamada al proveedor) y la fila queda respondida', async () => {
    plan = { data: [{ estado: 'activa' }], error: null };
    secuencia = [{ data: null, error: { message: 'caída pasajera' } }];
    const { deps, e } = dobleCcp();
    e.filas.push({
      id: 'previa', tenantId: TENANT, documentoId: 'd-x', envioId: 'e-x', uuid: 'cccccccc-1111-4222-8333-dddddddddddd',
      pdfRuta: 'p', xmlRuta: 'x', destinoCorreo: 'compras@cliente-sintetico.test', estado: 'respondido', respondidoEn: '2026-10-01T00:00:00.000Z',
    });
    const real = { ...deps, enviarCorreo: depsCcp().enviarCorreo };
    const r = await procesarCcpTimbrado(real, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(), pdf: pdfSintetico() });
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'respondido', respondido: true });
    expect(llamadasAResend).toBe(1);
    expect(e.esperas).toEqual([500]);
    expect(e.filas.find((f) => f.uuid === UUID_FISCAL)).toMatchObject({ estado: 'respondido' });
  });

  it('el plan sigue ilegible en los tres intentos: no sale NADA y queda en error_envio (falla cerrado)', async () => {
    plan = { data: null, error: { message: 'caída' } };
    const { deps, e } = dobleCcp();
    e.filas.push({
      id: 'previa', tenantId: TENANT, documentoId: 'd-x', envioId: 'e-x', uuid: 'cccccccc-1111-4222-8333-dddddddddddd',
      pdfRuta: 'p', xmlRuta: 'x', destinoCorreo: 'compras@cliente-sintetico.test', estado: 'respondido', respondidoEn: '2026-10-01T00:00:00.000Z',
    });
    const real = { ...deps, enviarCorreo: depsCcp().enviarCorreo };
    const r = await procesarCcpTimbrado(real, { tenantId: TENANT, referencia: REFERENCIA, xml: xmlCcp(), pdf: pdfSintetico() });
    expect(r).toEqual({ ok: true, duplicado: false, estado: 'error_envio', respondido: false });
    expect(llamadasAResend).toBe(0);
    expect(e.esperas).toEqual([500, 1_500]);
  });
});
