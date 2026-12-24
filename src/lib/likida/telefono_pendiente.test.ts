// F28/F150/F56/F37/F90: un número capturado no identifica a nadie hasta que su titular lo acepta desde ese WhatsApp.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(), sendText: vi.fn(async (..._a: unknown[]) => 'w'), sendButtons: vi.fn(async (..._a: unknown[]) => 'w'),
  identidad: vi.fn(), bitacora: vi.fn(async (..._a: unknown[]) => true), rate: vi.fn(async () => true),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc: m.rpc }) }));
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: m.rate }));
vi.mock('@/lib/meta/client', () => ({ sendText: m.sendText, sendButtons: m.sendButtons }));
vi.mock('./bitacora_escritura', () => ({ anotarBitacora: m.bitacora }));
vi.mock('./identidad_telefono', () => ({ identidadDeTelefono: m.identidad }));

const { atenderRespuestaTelefono, preguntarTelefonoPendiente, columnasPendiente, leerPendiente, rechazoVigente, DIAS_TRAS_RECHAZO, DIAS_VIGENCIA_PENDIENTE } =
  await import('./telefono_pendiente');

const REF = '11111111-1111-4111-8111-111111111111';
const FROM = '5215512345678';
const TEL = '525512345678';
const pend = (o: Record<string, unknown> = {}) => ({ tipo: 'operador', ref_id: REF, tenant_id: 'A', flota: 'Flota A', ...o });
const hace = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();

beforeEach(() => { vi.clearAllMocks(); m.rate.mockResolvedValue(true); m.identidad.mockResolvedValue({ resultado: 'ninguna' }); });

describe('preguntar', () => {
  it('nombra a la flota y ofrece aceptar o rechazar con botones (sin plantilla)', async () => {
    m.rpc.mockResolvedValue({ data: [pend()], error: null });
    expect(await preguntarTelefonoPendiente({ from: FROM, type: 'text', text: 'hola' })).toBe(true);
    expect(m.rpc).toHaveBeenCalledWith('telefono_pendientes', { p_telefono: TEL });
    const [a, cuerpo, botones] = m.sendButtons.mock.calls[0];
    expect(a).toBe(FROM);
    expect(cuerpo).toContain('Flota A');
    expect(botones).toEqual([expect.objectContaining({ id: `tel_si:operador:${REF}` }), expect.objectContaining({ id: `tel_no:operador:${REF}` })]);
  });
  it('a quien ya está registrado NO se le interrumpe el servicio', async () => {
    m.rpc.mockResolvedValue({ data: [pend()], error: null });
    m.identidad.mockResolvedValue({ resultado: 'unica', tenantId: 'B' });
    expect(await preguntarTelefonoPendiente({ from: FROM, type: 'text', text: 'hola' })).toBe(false);
    expect(m.sendButtons).not.toHaveBeenCalled();
  });
  it('por la línea de una flota solo se habla de esa flota', async () => {
    m.rpc.mockResolvedValue({ data: [pend()], error: null });
    expect(await preguntarTelefonoPendiente({ from: FROM, type: 'text', text: 'hola', tenantId: 'B' })).toBe(false);
  });
  it('sin pendientes, con la base sin migrar o con un remitente de 10 dígitos, el turno sigue como siempre', async () => {
    m.rpc.mockResolvedValue({ data: [], error: null });
    expect(await preguntarTelefonoPendiente({ from: FROM, type: 'text' })).toBe(false);
    m.rpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'no existe' } });
    expect(await preguntarTelefonoPendiente({ from: FROM, type: 'text' })).toBe(false);
    m.rpc.mockClear();
    expect(await preguntarTelefonoPendiente({ from: '5512345678', type: 'text' })).toBe(false);
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe('responder', () => {
  it('aceptar confirma con el número DEL REMITENTE y lo anota', async () => {
    m.rpc.mockResolvedValue({ data: [{ resultado: 'confirmado', tenant_id: 'A', flota: 'Flota A', anterior: 'sin-tel:abcdefghijklmnopqrst' }], error: null });
    expect(await atenderRespuestaTelefono({ from: FROM, type: 'text', text: `tel_si:operador:${REF}` })).toBe(true);
    expect(m.rpc).toHaveBeenCalledWith('telefono_confirmar', { p_tipo: 'operador', p_ref: REF, p_telefono: TEL, p_tenant: null });
    expect(m.bitacora).toHaveBeenCalledWith(expect.objectContaining({ accion: 'operador.telefono_cambiado', detalle: { de: null, a: TEL, confirmado_por_titular: true } }));
  });
  it('rechazar llama a la otra función y no confirma nada', async () => {
    m.rpc.mockResolvedValue({ data: [{ resultado: 'rechazado', tenant_id: 'A', flota: 'Flota A' }], error: null });
    expect(await atenderRespuestaTelefono({ from: FROM, type: 'text', text: `tel_no:operador:${REF}` })).toBe(true);
    expect(m.rpc.mock.calls.map(([f]) => f)).toEqual(['telefono_rechazar']);
  });
  it('número vigente en otro registro o solicitud vencida: se contesta y no se anota como confirmado', async () => {
    for (const resultado of ['en_uso', 'sin_pendiente']) {
      m.rpc.mockResolvedValue({ data: [{ resultado, tenant_id: 'A', flota: 'Flota A' }], error: null });
      expect(await atenderRespuestaTelefono({ from: FROM, type: 'text', text: `tel_si:operador:${REF}` })).toBe(true);
    }
    expect(m.bitacora).not.toHaveBeenCalled();
    expect(m.sendText).toHaveBeenCalledTimes(2);
  });
  it('si la base falla se lanza (se reintenta), y cualquier otro mensaje sigue su camino sin consultar', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'caída' } });
    await expect(atenderRespuestaTelefono({ from: FROM, type: 'text', text: `tel_si:operador:${REF}` })).rejects.toThrow(/caída/);
    m.rpc.mockClear();
    expect(await atenderRespuestaTelefono({ from: FROM, type: 'text', text: 'sí, confirmo' })).toBe(false);
    expect(await atenderRespuestaTelefono({ from: FROM, type: 'image' })).toBe(false);
    expect(m.rpc).not.toHaveBeenCalled();
  });
});

describe('estado del pendiente', () => {
  it('por confirmar, vencido y rechazado', () => {
    expect(leerPendiente(columnasPendiente(TEL))).toEqual({ telefono: TEL, estado: 'por_confirmar' });
    expect(leerPendiente({ telefono_pendiente: TEL, telefono_pendiente_en: hace(DIAS_VIGENCIA_PENDIENTE + 1) })?.estado).toBe('vencido');
    expect(leerPendiente({ telefono_pendiente: TEL, telefono_rechazado_en: hace(1) })?.estado).toBe('rechazado');
    expect(leerPendiente({ telefono_pendiente: null })).toBeNull();
    expect(rechazoVigente({ telefono_rechazado_en: hace(1) })).toBe(true);
    expect(rechazoVigente({ telefono_rechazado_en: hace(DIAS_TRAS_RECHAZO + 1) })).toBe(false);
  });
});
