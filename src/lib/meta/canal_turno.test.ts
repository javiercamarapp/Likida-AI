import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// B2: lo que entra por la línea de una flota se contesta por ESA línea, aunque quien envía no pase canal; y si la línea no se puede
// abrir, nada sale por el número de la plataforma.
const encolar = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => {}));
const porPnid = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/wa_outbox', () => ({
  encolarSalidaWhatsApp: encolar, encolarSalidaWhatsAppDedupe: vi.fn(), leerSalidasPorLlave: vi.fn(async () => new Map()), RETRASO_AMBIGUO_SEGUNDOS: 300,
}));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: vi.fn(async () => true) }));
vi.mock('@/lib/saas/salidas_flota', () => ({ veredictoSalidasHaciaTelefono: async () => ({ salen: true }) }));
vi.unmock('@/lib/meta/canal_envio');
const resolver = vi.hoisted(() => vi.fn());
vi.mock('@/lib/meta/canal', () => ({ resolverCanal: resolver, canalPorPhoneNumberId: porPnid, marcarLineaTokenVencido: vi.fn() }));

const { enLineaDelMensaje, canalDelTurno } = await import('./canal_turno');
const { sendText, enviarBotones, sendDocument, enviarRespuestaArco } = await import('./client');
const { canalDeEnvio } = await import('./canal_envio');

const TEL = '525500000001';
const LINEA = { phoneNumberId: 'PNID_A', token: 'TOKEN_A', origen: 'tenant' as const, lineaId: 'linea-a' };
const MSG = { tenantId: 't1', linea: { phoneNumberId: 'PNID_A', lineaId: 'linea-a' } };
let f: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  process.env.WHATSAPP_ACCESS_TOKEN = 'TOKEN_ENV';
  process.env.WHATSAPP_PHONE_NUMBER_ID = 'PNID_ENV';
  porPnid.mockResolvedValue({ canal: LINEA, tenantId: 't1' });
  f = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.X' }] }), { status: 200 }));
  vi.stubGlobal('fetch', f);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('la línea del turno', () => {
  it('texto, botones, documento y respuesta de privacidad salen por la línea que recibió, sin pasar canal', async () => {
    await enLineaDelMensaje(MSG, async () => {
      await sendText(TEL, 'a');
      await enviarBotones(TEL, 'b', [{ id: 'x', titulo: 'Sí' }]);
      await sendDocument(TEL, 'https://ejemplo.test/a.pdf', 'a.pdf');
      await enviarRespuestaArco(TEL, 'c');
    });
    expect(f).toHaveBeenCalledTimes(4);
    for (const [u, init] of f.mock.calls) {
      expect(String(u)).toContain('/PNID_A/messages');
      expect((init as { headers: Record<string, string> }).headers.Authorization).toBe('Bearer TOKEN_A');
    }
  });

  it('fuera del turno, o en un mensaje del número de la plataforma, sale por el de siempre', async () => {
    await enLineaDelMensaje(MSG, async () => {});
    expect(canalDelTurno()).toBeUndefined();
    await enLineaDelMensaje({}, () => sendText(TEL, 'a'));
    expect(String(f.mock.calls[0][0])).toContain('/PNID_ENV/messages');
  });

  it.each([
    ['la línea ya no está habilitada', async () => null],
    ['la línea es de otra flota', async () => ({ canal: LINEA, tenantId: 't2' })],
    ['la base no contesta', async () => { throw new Error('x'); }],
  ])('%s: no sale por la plataforma; queda en cola con la línea fijada', async (_n, r) => {
    porPnid.mockImplementation(r);
    await enLineaDelMensaje(MSG, () => sendText(TEL, 'a').catch(() => null));
    expect(f).not.toHaveBeenCalled();
    for (const [payload] of encolar.mock.calls) expect(payload).toMatchObject({ _canal: { phoneNumberId: 'PNID_A' } });
  });

  it('canalDeEnvio usa la línea del turno solo para esa flota', async () => {
    resolver.mockResolvedValue({ ...LINEA, phoneNumberId: 'PNID_B', lineaId: 'linea-b' });
    await enLineaDelMensaje(MSG, async () => {
      expect(await canalDeEnvio('t1')).toEqual({ canal: LINEA });
      expect(await canalDeEnvio('t2')).toMatchObject({ canal: { lineaId: 'linea-b' } });
    });
  });
});
