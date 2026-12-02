import { describe, it, expect, vi, beforeEach } from 'vitest';

// R2 (re-auditoría 1-dic-2026, mig. 1031): la autorización del primer factor del superadmin puede venir de la variable
// `LIKIDA_SUPERADMIN_ALTA_FACTOR` (como siempre) o de una fila con vencimiento que el dueño otorga sin desplegar.
let rpcResultado: { data: unknown; error: { message: string } | null } = { data: false, error: null };
let rpcLanza = false;
const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => {
  if (rpcLanza) throw new Error('red caída');
  return rpcResultado;
});
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc: (f: string, a: Record<string, unknown>) => rpc(f, a), from: () => ({}) }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { altaFactorAutorizada, consumirAltaFactor } from './superadmin_factor';

beforeEach(() => {
  rpc.mockClear();
  rpcResultado = { data: false, error: null };
  rpcLanza = false;
  delete process.env.LIKIDA_SUPERADMIN_ALTA_FACTOR;
});

describe('altaFactorAutorizada (R2)', () => {
  it('la variable de entorno sigue autorizando y no consulta la base (compatibilidad con la pila E2E)', async () => {
    process.env.LIKIDA_SUPERADMIN_ALTA_FACTOR = ' U-1 ,u-2';
    expect(await altaFactorAutorizada('u-1')).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sin variable, una fila vigente autoriza (sin redeploy)', async () => {
    rpcResultado = { data: true, error: null };
    expect(await altaFactorAutorizada('u-9')).toBe(true);
    expect(rpc).toHaveBeenCalledWith('alta_factor_superadmin_vigente', { p_user: 'u-9' });
  });

  it('sin variable ni fila vigente: no autoriza (producción sin tabla poblada = igual que hoy)', async () => {
    expect(await altaFactorAutorizada('u-9')).toBe(false);
  });

  it('migración 1031 sin aplicar (la función no existe): falla cerrado, no lanza', async () => {
    rpcResultado = { data: null, error: { message: 'function public.alta_factor_superadmin_vigente does not exist' } };
    expect(await altaFactorAutorizada('u-9')).toBe(false);
  });

  it('un error de red tampoco autoriza', async () => {
    rpcLanza = true;
    expect(await altaFactorAutorizada('u-9')).toBe(false);
  });

  it('un id vacío nunca se autoriza', async () => {
    process.env.LIKIDA_SUPERADMIN_ALTA_FACTOR = ',,';
    expect(await altaFactorAutorizada('')).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('consumirAltaFactor (R2)', () => {
  it('llama la RPC que gasta la autorización de la cuenta', async () => {
    await consumirAltaFactor('u-9');
    expect(rpc).toHaveBeenCalledWith('consumir_alta_factor_superadmin', { p_user: 'u-9' });
  });

  it('si falla no lanza (la autorización vence sola y nadie queda fuera)', async () => {
    rpcLanza = true;
    await expect(consumirAltaFactor('u-9')).resolves.toBeUndefined();
    rpcLanza = false;
    rpcResultado = { data: null, error: { message: 'x' } };
    await expect(consumirAltaFactor('u-9')).resolves.toBeUndefined();
  });
});
