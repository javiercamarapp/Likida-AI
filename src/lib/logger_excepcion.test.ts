import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 30-nov (C28, H16-05): fuera de una petición web (crons, `after()`,
// agentes) ningún fallo dejaba stack: los `logger.error` mandan un
// `captureMessage` con el texto y nada más. `logger.excepcion` deja el stack
// REDACTADO en la línea de log y manda a Sentry la excepción (un solo evento),
// agrupada por evento + causa + stack.
// ═══════════════════════════════════════════════════════════════════════════

const reportar = vi.fn();
const reportarExcepcion = vi.fn();
vi.mock('./observability/sentry', () => ({ reportar, reportarExcepcion }));

beforeEach(() => { reportar.mockClear(); reportarExcepcion.mockClear(); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('logger.excepcion', () => {
  it('la línea de log lleva el error y su stack, redactados', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { logger } = await import('./logger');
    const e = new Error('fila de XEXX010101HNEXXXA4 rechazada');
    logger.excepcion('cron.prueba.falló', e, { codigo: 'err:abc' });
    const linea = JSON.parse(String(spy.mock.calls.at(-1)![0])) as { level: string; msg: string; meta: Record<string, string> };
    expect(linea.level).toBe('error');
    expect(linea.msg).toBe('cron.prueba.falló');
    expect(linea.meta.codigo).toBe('err:abc');
    expect(linea.meta.err).toContain('[CURP]');
    expect(linea.meta.stack).toContain('logger_excepcion.test');
    expect(JSON.stringify(linea)).not.toContain('XEXX010101HNEXXXA4');
  });

  it('con SENTRY_DSN manda UNA excepción (con stack) y ningún mensaje', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('SENTRY_DSN', 'https://k@o0.ingest.sentry.io/1');
    const { logger } = await import('./logger');
    const e = new Error('se cayó');
    logger.excepcion('cron.prueba.falló', e, { codigo: 'err:abc' });
    await vi.waitFor(() => expect(reportarExcepcion).toHaveBeenCalledTimes(1));
    expect(reportar).not.toHaveBeenCalled();
    const [err, contexto, opciones] = reportarExcepcion.mock.calls[0] as [unknown, Record<string, unknown>, { evento?: string }];
    expect(err).toBe(e);
    expect(contexto).toMatchObject({ codigo: 'err:abc' });
    expect(opciones).toEqual({ evento: 'cron.prueba.falló' });
  });

  // Revisión del lote C (30-nov): dentro de una corrida, la excepción también
  // lleva su `corrida` a Sentry (como ya hacía `logger.error`); sin ella, el
  // issue de un cron no se podía cruzar con las líneas de esa corrida.
  it('dentro de una corrida, la excepción lleva `corrida` en el contexto de Sentry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv('SENTRY_DSN', 'https://k@o0.ingest.sentry.io/1');
    const { logger } = await import('./logger');
    const { conCorrelacion } = await import('./observability/correlacion');
    conCorrelacion('rid_abcdef123456', () => { void logger.excepcion('cron.prueba.falló', new Error('x'), { codigo: 'err:abc' }); });
    await vi.waitFor(() => expect(reportarExcepcion).toHaveBeenCalledTimes(1));
    expect(reportarExcepcion.mock.calls[0][1]).toMatchObject({ codigo: 'err:abc', corrida: 'rid_abcdef123456' });
  });
});
