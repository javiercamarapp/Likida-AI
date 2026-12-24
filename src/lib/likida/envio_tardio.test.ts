import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({
  reclamar: vi.fn(), guardar: vi.fn(async (_r: unknown) => null), sendTemplate: vi.fn(), encolar: vi.fn(async (_p: unknown, _e: string) => {}),
  canal: vi.fn(async (_t: unknown): Promise<Record<string, unknown>> => ({ canal: undefined })), correo: vi.fn(), alertar: vi.fn(async (..._a: unknown[]) => true),
}));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: d.alertar }));
vi.mock('@/lib/meta/respaldo_envio', () => ({ reclamarRespaldoEnvio: d.reclamar, guardarRespaldoEnvio: d.guardar, codigoDeAcuse: () => null }));
vi.mock('@/lib/meta/client', async (i) => ({ ...(await i<typeof import('@/lib/meta/client')>()), sendTemplate: d.sendTemplate }));
vi.mock('@/lib/meta/canal_envio', () => ({ canalDeEnvio: d.canal }));
vi.mock('./wa_outbox', () => ({ encolarSalidaWhatsApp: d.encolar }));
vi.mock('./wa_ventana', () => ({ registrarDecisionEnvio: vi.fn(async () => {}), ventanaDeContacto: vi.fn() }));
vi.mock('./vigia/repo', () => ({ crearRepoVigia: vi.fn() }));
vi.mock('./vigia/respaldo_correo', () => ({ respaldarPorCorreo: d.correo }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { atenderEnvioFallido } from './envio_tardio';

const repo = { corregirEnvio: vi.fn(), reanudarEspera: vi.fn(), evento: vi.fn() };
const deps = { repo, esperar: vi.fn(async () => {}) } as unknown as Parameters<typeof atenderEnvioFallido>[3];
const MENSAJE = { tipo: 'vigia_mensaje', conversacionId: 'c-1', mensajeId: 'm-1' };
const AVISO = {
  tipo: 'vigia_escalamiento', conversacionId: 'c-1', nivel: 1, destinatarioHash: 'h', servicio: false,
  correo: { clave: 'k', directorId: 'd-1', correo: 'coordinacion@example.com', datos: { cliente: 'Cliente A', motivo: 'm', minutos: 5, nivel: 1 } },
};
const respaldo = (extra: Record<string, unknown> = {}) => ({
  wamid: 'w.1', tenantId: 't-1', contexto: 'vigia', telefono: '525512345678', via: 'texto', plantilla: { nombre: 'p_v1', parametros: ['a'] }, referencia: MENSAJE, ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  repo.corregirEnvio.mockResolvedValue(true);
  d.canal.mockResolvedValue({ canal: undefined });
  d.sendTemplate.mockResolvedValue({ ok: true, id: 'w.2' });
  d.correo.mockResolvedValue('enviado');
});

describe('atenderEnvioFallido', () => {
  it('sin respaldo (o ya atendido) no hace nada', async () => {
    d.reclamar.mockResolvedValue(null);
    expect(await atenderEnvioFallido('w.1', 131047, 'x', deps)).toBe('sin_respaldo');
    expect(d.sendTemplate).not.toHaveBeenCalled();
  });

  it('un texto fuera de ventana: manda su plantilla y el registro queda «por plantilla» con el wamid nuevo', async () => {
    d.reclamar.mockResolvedValue(respaldo());
    expect(await atenderEnvioFallido('w.1', 131047, 'x', deps)).toBe('por_plantilla');
    expect(d.sendTemplate).toHaveBeenCalledWith('525512345678', 'p_v1', expect.objectContaining({ parametros: ['a'] }));
    expect(repo.corregirEnvio).toHaveBeenCalledWith('t-1', 'm-1', 'w.1', { via: 'plantilla', wamid: 'w.2' });
    expect(d.guardar).toHaveBeenCalledWith(expect.objectContaining({ wamid: 'w.2', via: 'plantilla' }));
  });

  it('la plantilla también falla: el mensaje deja de decir «enviado» y la conversación vuelve a esperar', async () => {
    d.reclamar.mockResolvedValue(respaldo({ via: 'plantilla' }));
    expect(await atenderEnvioFallido('w.1', 131047, 'x', deps)).toBe('fallido');
    expect(d.sendTemplate).not.toHaveBeenCalled();
    expect(repo.corregirEnvio).toHaveBeenCalledWith('t-1', 'm-1', 'w.1', { error: expect.stringContaining('131047') });
    expect(repo.reanudarEspera).toHaveBeenCalledWith('t-1', 'c-1', expect.any(Date));
  });

  it('si el acuse llega antes que el registro, espera un momento y reintenta la corrección', async () => {
    d.reclamar.mockResolvedValue(respaldo());
    repo.corregirEnvio.mockResolvedValueOnce(false);
    await atenderEnvioFallido('w.1', 131047, 'x', deps);
    expect(repo.corregirEnvio).toHaveBeenCalledTimes(2);
  });

  it.each([131049, 131050])('%i en un aviso de escalamiento: pasa a correo, sin otra plantilla ni reintento', async (codigo) => {
    d.reclamar.mockResolvedValue(respaldo({ via: 'plantilla', referencia: AVISO }));
    expect(await atenderEnvioFallido('w.1', codigo, 'x', deps)).toBe('por_correo');
    expect(d.correo).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 't-1', correo: 'coordinacion@example.com' }), expect.anything());
    expect(d.sendTemplate).not.toHaveBeenCalled();
    expect(d.encolar).not.toHaveBeenCalled();
  });

  it('131049 sin correo: a la cola con el código, que es lo que la base usa para esperar 24 h; 131050 no se reintenta', async () => {
    d.reclamar.mockResolvedValue(respaldo({ via: 'plantilla', referencia: { ...AVISO, correo: null } }));
    expect(await atenderEnvioFallido('w.1', 131049, 'x', deps)).toBe('en_cola');
    expect(d.encolar).toHaveBeenCalledWith(expect.anything(), expect.stringContaining('131049'));
    d.encolar.mockClear();
    expect(await atenderEnvioFallido('w.1', 131050, 'x', deps)).toBe('fallido');
    expect(d.encolar).not.toHaveBeenCalled();
  });

  it('131042 (pago): no manda plantilla y avisa al operador, aunque el mensaje no tuviera respaldo', async () => {
    d.reclamar.mockResolvedValueOnce(null);
    expect(await atenderEnvioFallido('w.0', 131042, 'x', deps)).toBe('sin_respaldo');
    expect(d.alertar).toHaveBeenCalledWith('whatsapp.pago_meta', expect.objectContaining({ codigo: '131042' }));
    d.reclamar.mockResolvedValue(respaldo());
    expect(await atenderEnvioFallido('w.1', 131042, 'x', deps)).toBe('fallido');
    expect(d.sendTemplate).not.toHaveBeenCalled();
  });

  it('la línea de la flota no disponible: no cae a otra línea', async () => {
    d.reclamar.mockResolvedValue(respaldo());
    d.canal.mockResolvedValue({ error: 'pausada' });
    expect(await atenderEnvioFallido('w.1', 131047, 'x', deps)).toBe('fallido');
    expect(d.sendTemplate).not.toHaveBeenCalled();
  });

  it('nunca lanza', async () => {
    d.reclamar.mockRejectedValue(new Error('x'));
    expect(await atenderEnvioFallido('w.1', 131047, 'x', deps)).toBe('fallido');
  });
});
