import { describe, it, expect, vi, afterEach } from 'vitest';
import { logger } from '@/lib/logger';
import { conCorrelacion, idCorrelacionActual, nuevaCorrelacion } from './correlacion';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 30-nov (C28, H16-06): no había ID de correlación. Las líneas de
// una misma corrida de cron no se podían agrupar y un fallo solo se ubicaba por
// la hora aproximada. Dentro de `conCorrelacion` cada línea lleva `rid`.
// ═══════════════════════════════════════════════════════════════════════════

afterEach(() => { vi.restoreAllMocks(); });

describe('correlación por corrida', () => {
  it('cada línea emitida dentro de la corrida lleva el mismo `rid`, y fuera no', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const rid = nuevaCorrelacion();
    expect(rid).toMatch(/^rid_[0-9a-f]{12}$/);
    await conCorrelacion(rid, async () => {
      logger.info('cron.prueba.uno');
      await new Promise((r) => setTimeout(r, 1));
      logger.info('cron.prueba.dos');
      expect(idCorrelacionActual()).toBe(rid);
    });
    logger.info('fuera');
    const lineas = spy.mock.calls.map((c) => JSON.parse(String(c[0])) as { msg: string; rid?: string });
    expect(lineas.find((l) => l.msg === 'cron.prueba.uno')?.rid).toBe(rid);
    expect(lineas.find((l) => l.msg === 'cron.prueba.dos')?.rid).toBe(rid);
    expect(lineas.find((l) => l.msg === 'fuera')?.rid).toBeUndefined();
    expect(idCorrelacionActual()).toBeUndefined();
  });

  it('el `rid` sobrevive al redactor: no tiene forma de teléfono, UUID ni RFC', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const rid = 'rid_123456789012';
    conCorrelacion(rid, () => logger.error('x', { otra: rid }));
    expect(String(spy.mock.calls.at(-1)![0])).toContain(`"rid":"${rid}"`);
    expect(String(spy.mock.calls.at(-1)![0])).toContain(`"otra":"${rid}"`);
  });
});
