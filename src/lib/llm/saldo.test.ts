import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({ alertar: vi.fn(async () => true) }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: d.alertar }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), excepcion: vi.fn() } }));

import { revisarSaldoIa, umbralSaldoUsd } from './saldo';
import { _reiniciarCredencial } from './credencial';

const LLAVE = 'sk-or-llave-de-prueba';
/** `key` y `credits` = lo que contesta cada consulta; un número es un status de error. */
const red = (key: unknown, credits: unknown) => vi.fn(async (url: string | URL | Request) => {
  const r = String(url).endsWith('/credits') ? credits : key;
  return typeof r === 'number' ? new Response('{}', { status: r }) : new Response(JSON.stringify({ data: r }), { status: 200 });
}) as unknown as typeof fetch;

beforeEach(() => {
  vi.clearAllMocks(); vi.unstubAllEnvs(); _reiniciarCredencial();
  vi.stubEnv('OPENROUTER_API_KEY', LLAVE); vi.stubEnv('OPENROUTER_LLAVE_SALDO', ''); vi.stubEnv('IA_SALDO_MINIMO_USD', '');
});
afterAll(() => { vi.unstubAllEnvs(); });

describe('revisarSaldoIa', () => {
  it('con saldo de sobra no avisa', async () => {
    expect(await revisarSaldoIa(red({ limit_remaining: null }, { total_credits: 100, total_usage: 40 }))).toEqual({ estado: 'ok', restanteUsd: 60 });
    expect(d.alertar).not.toHaveBeenCalled();
  });
  it('avisa con lo que se acabe primero: el tope de la llave o los créditos de la cuenta', async () => {
    expect(await revisarSaldoIa(red({ limit_remaining: 50 }, { total_credits: 100, total_usage: 96 }))).toEqual({ estado: 'saldo_bajo', restanteUsd: 4 });
    expect(await revisarSaldoIa(red({ limit_remaining: 3 }, { total_credits: 100, total_usage: 0 }))).toEqual({ estado: 'saldo_bajo', restanteUsd: 3 });
    expect(d.alertar).toHaveBeenCalledTimes(2);
    expect(d.alertar).toHaveBeenCalledWith('llm.saldo_bajo', expect.objectContaining({ msg: expect.stringContaining('US$4.00') }));
    expect(JSON.stringify(d.alertar.mock.calls)).not.toContain(LLAVE);
  });
  it('si no hay forma de saberlo dice «sin_dato», no «ok»', async () => {
    expect(await revisarSaldoIa(red({ limit_remaining: null }, 403))).toEqual({ estado: 'sin_dato', restanteUsd: null });
    expect(d.alertar).not.toHaveBeenCalled();
  });
  it('el tope holgado de la llave no se lee como «ok» si no se pudo ver la cuenta: puede estar en cero', async () => {
    expect(await revisarSaldoIa(red({ limit_remaining: 49.8 }, 403))).toEqual({ estado: 'sin_dato', restanteUsd: 49.8 });
    expect((await revisarSaldoIa(red({ limit_remaining: 3 }, 403))).estado).toBe('saldo_bajo');
  });
  it('usa la llave de consulta para los créditos cuando existe', async () => {
    const f = red({ limit_remaining: null }, { total_credits: 100, total_usage: 0 });
    vi.stubEnv('OPENROUTER_LLAVE_SALDO', 'sk-or-consulta');
    await revisarSaldoIa(f);
    const [url, init] = vi.mocked(f).mock.calls[1];
    expect(String(url)).toContain('/credits');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-or-consulta');
  });
  it('el proveedor caído no lanza', async () => {
    const f = vi.fn(async () => { throw new Error('red'); }) as unknown as typeof fetch;
    expect((await revisarSaldoIa(f)).estado).toBe('inalcanzable');
  });
  it('el umbral se configura y un valor sin sentido cae al de omisión', () => {
    expect(umbralSaldoUsd('25')).toBe(25);
    expect(umbralSaldoUsd('x')).toBe(10);
    expect(umbralSaldoUsd('')).toBe(10);
  });
});
