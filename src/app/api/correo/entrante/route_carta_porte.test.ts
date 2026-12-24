import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHmac } from 'node:crypto';

// El buzón `cp-<token>@…` comparte el webhook del buzón de facturas: la firma se verifica ANTES (401 sin ella),
// la flota sale del token del DESTINATARIO y el correo NUNCA entra al flujo de facturas.
const rpcs: string[] = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: (n: string) => { rpcs.push(n); return Promise.resolve({ data: null, error: { message: 'no se esperaba' } }); },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const atender = vi.hoisted(() => vi.fn());
vi.mock('@/lib/likida/carta_porte_docs/correo_entrante', async (orig) => ({ ...(await orig<typeof import('@/lib/likida/carta_porte_docs/correo_entrante')>()), atenderCorreoCartaPorte: atender }));
const atenderPj = vi.hoisted(() => vi.fn());
vi.mock('@/lib/likida/peajes/correo_entrante', async (orig) => ({ ...(await orig<typeof import('@/lib/likida/peajes/correo_entrante')>()), atenderCorreoPeajes: atenderPj }));
// F9: el limitador REAL (en memoria), con un espía que anota qué llaves se cobran.
const cobros = vi.hoisted(() => [] as string[]);
vi.mock('@/lib/ratelimit', async (orig) => {
  const real = await orig<typeof import('@/lib/ratelimit')>();
  return {
    ...real,
    rateLimit: async (clave: string, limite: number, ventanaMs: number, opciones?: { fallaCerrado?: boolean }) => {
      cobros.push(clave);
      return real.rateLimit(clave, limite, ventanaMs, opciones);
    },
  };
});

const { POST } = await import('./route');
const { reiniciarLimites } = await import('@/lib/ratelimit');

const SECRETO = 'whsec_' + Buffer.from('secreto-de-webhook-para-pruebas').toString('base64');
const TOKEN = 'abcdefghjkmnpqrstvwxyz23';

function pedir(data: Record<string, unknown>, firmar = true): Request {
  const texto = JSON.stringify({ type: 'email.received', data });
  const ts = String(Math.floor(Date.now() / 1000));
  const h = new Headers({ 'content-type': 'application/json' });
  if (firmar) {
    const f = createHmac('sha256', Buffer.from(SECRETO.slice(6), 'base64')).update(`msg_1.${ts}.${texto}`, 'utf8').digest('base64');
    h.set('svix-id', 'msg_1'); h.set('svix-timestamp', ts); h.set('svix-signature', `v1,${f}`);
  }
  return new Request('https://app.likida.ai/api/correo/entrante', { method: 'POST', headers: h, body: texto });
}

beforeEach(() => {
  vi.clearAllMocks(); rpcs.length = 0; cobros.length = 0; reiniciarLimites();
  process.env.RESEND_WEBHOOK_SECRET = SECRETO; process.env.RESEND_EMAIL_DOMAIN = 'mail.likida.ai'; process.env.RESEND_API_KEY = 'llave';
  atender.mockResolvedValue({ status: 200, cuerpo: { ok: true, recibidos: 1 } });
  atenderPj.mockResolvedValue({ status: 200, cuerpo: { ok: true, recibidos: 1 } });
});

describe('POST /api/correo/entrante con un buzón de Carta Porte', () => {
  it('sin firma válida: 401 y NADA se lee ni se atiende', async () => {
    const r = await POST(pedir({ email_id: 'e1', to: [`cp-${TOKEN}@mail.likida.ai`] }, false));
    expect(r.status).toBe(401);
    expect(atender).not.toHaveBeenCalled();
  });

  it('con firma: la flota sale del token del destinatario y el correo va al agente de Carta Porte, no al de facturas', async () => {
    const r = await POST(pedir({
      email_id: 'e1', from: 'Ana <ana@cliente.example>', subject: 'Embarque', text: 'cuerpo', to: ['otro@x.com'], cc: [`CP-${TOKEN.toUpperCase()}@mail.likida.ai`],
      attachments: [{ id: 'a1', filename: 'plan.xlsx' }],
    }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, recibidos: 1 });
    expect(atender).toHaveBeenCalledTimes(1);
    const [token, correo, deps] = atender.mock.calls[0];
    expect(token).toBe(TOKEN);
    expect(correo).toMatchObject({ emailId: 'e1', from: 'Ana <ana@cliente.example>', subject: 'Embarque', text: 'cuerpo', attachments: [{ id: 'a1', filename: 'plan.xlsx' }] });
    expect(typeof deps.descargar).toBe('function');
    expect(typeof deps.leerCuerpo).toBe('function'); // el webhook trae solo metadatos: el agente pide el cuerpo
    expect(deps.restanteMs()).toBeGreaterThan(30_000);
    expect(rpcs).toEqual([]); // jamás tocó el claim del buzón de facturas
  });

  it('el status del agente se respeta: 503 para que Resend reintente', async () => {
    atender.mockResolvedValueOnce({ status: 503, cuerpo: { error: 'no se pudieron descargar todos los adjuntos' } });
    const r = await POST(pedir({ email_id: 'e2', to: [`cp-${TOKEN}@mail.likida.ai`] }));
    expect(r.status).toBe(503);
  });

  it('dos buzones cp- distintos en el mismo correo: no se adivina a cuál iba (cae al flujo normal y se ignora)', async () => {
    const r = await POST(pedir({ email_id: 'e3', to: [`cp-${TOKEN}@mail.likida.ai`, `cp-${'z'.repeat(24).replace(/z/g, 'k')}@mail.likida.ai`] }));
    expect(atender).not.toHaveBeenCalled();
    expect(r.status).toBe(200);
  });

  it('un cp- de OTRO dominio no es nuestro', async () => {
    const r = await POST(pedir({ email_id: 'e4', to: [`cp-${TOKEN}@otro-dominio.com`] }));
    expect(atender).not.toHaveBeenCalled();
    expect(r.status).toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F9 (escaneo de seguridad, 2-dic-2026): el cupo de los buzones cp- y pj- sale del TOKEN (con huella), ya con la firma
// válida, y nunca de la IP de Resend: esa es la misma para todas las flotas y cualquiera puede mandar correo al dominio.
// ═══════════════════════════════════════════════════════════════════════════
describe('F9 — el cupo de los buzones cp- y pj- sale del token, con la firma ya válida', () => {
  const A = 'n'.repeat(24);
  const B = 'p'.repeat(24);

  it('el canal cp- cobra por la HUELLA del token: el token en claro no viaja al limitador', async () => {
    await POST(pedir({ email_id: 'e9', to: [`cp-${TOKEN}@mail.likida.ai`] }));
    expect(cobros).toHaveLength(1);
    expect(cobros[0]).toMatch(/^correo-entrante:cp:[0-9a-f]{16}$/);
    expect(cobros[0]).not.toContain(TOKEN);
  });

  it('el canal pj- cobra por su propia huella, separada de la de cp-', async () => {
    const r = await POST(pedir({ email_id: 'e10', to: [`pj-${TOKEN}@mail.likida.ai`] }));
    expect(r.status).toBe(200);
    expect(atenderPj).toHaveBeenCalledTimes(1);
    expect(cobros).toHaveLength(1);
    expect(cobros[0]).toMatch(/^correo-entrante:pj:[0-9a-f]{16}$/);
  });

  it('una firma inválida no cobra el cupo del buzón: el atacante no puede gastar el de la flota', async () => {
    // 25 < 30: debajo del corte por IP de las firmas inválidas, para que la entrega firmada de abajo siga entrando.
    for (let i = 0; i < 25; i++) expect((await POST(pedir({ email_id: `ex${i}`, to: [`cp-${A}@mail.likida.ai`] }, false))).status).toBe(401);
    expect(cobros.filter((c) => c.startsWith('correo-entrante:cp:'))).toEqual([]);
    expect((await POST(pedir({ email_id: 'ok', to: [`cp-${A}@mail.likida.ai`] }))).status).toBe(200);
  });

  it('el buzón cp- que pasa de 60 correos por minuto recibe 429 SIN atenderse, y otro buzón cp- no se entera', async () => {
    for (let i = 0; i < 60; i++) expect((await POST(pedir({ email_id: `ea${i}`, to: [`cp-${A}@mail.likida.ai`] }))).status, `correo #${i}`).toBe(200);
    atender.mockClear();
    expect((await POST(pedir({ email_id: 'ea60', to: [`cp-${A}@mail.likida.ai`] }))).status).toBe(429);
    expect(atender).not.toHaveBeenCalled();
    expect((await POST(pedir({ email_id: 'eb0', to: [`cp-${B}@mail.likida.ai`] }))).status).toBe(200);
  });

  it('el buzón pj- que pasa de 60 correos por minuto recibe 429 SIN atenderse, y el buzón cp- del mismo token no se entera', async () => {
    for (let i = 0; i < 60; i++) expect((await POST(pedir({ email_id: `ep${i}`, to: [`pj-${A}@mail.likida.ai`] }))).status, `correo #${i}`).toBe(200);
    atenderPj.mockClear();
    expect((await POST(pedir({ email_id: 'ep60', to: [`pj-${A}@mail.likida.ai`] }))).status).toBe(429);
    expect(atenderPj).not.toHaveBeenCalled();
    expect((await POST(pedir({ email_id: 'ec0', to: [`cp-${A}@mail.likida.ai`] }))).status).toBe(200);
  });
});
