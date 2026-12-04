import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// F39 (R4-T8): el aviso del envío al TMS (reque agotado, rechazo, listo para subir a mano) sale POR CUENTA de una flota. Aquí corre el cableado REAL
// (`depsEnviosReales().alertarEnvio`) con el `enviarCorreo` REAL y el veredicto REAL del plan de la flota; solo la red, la base y los repos se
// simulan. Con el plan pausado, cancelado o ilegible NO debe salir ningún correo desde el dominio de Likida. Todo sintético.
vi.unmock('@/lib/saas/salidas_flota');

type R = { data: unknown; error: { message: string } | null };
let plan: R = { data: [{ estado: 'pausada' }], error: null };
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'is', 'not', 'gte', 'order', 'limit', 'range']) b[m] = () => b;
      b.then = (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(plan).then(res, rej);
      return b;
    },
    rpc: async () => ({ data: true, error: null }),
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/env', async (importar) => ({ ...(await importar<typeof import('@/lib/env')>()), appUrl: () => 'https://app.test' }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: vi.fn(async () => undefined) }));
const avisarOficina = vi.fn(async () => ({ ok: true, via: 'texto', id: 'w1' }));
vi.mock('@/lib/meta/aviso_oficina', async (importar) => ({ ...(await importar<typeof import('@/lib/meta/aviso_oficina')>()), avisarOficina: (...a: unknown[]) => (avisarOficina as unknown as (...x: unknown[]) => unknown)(...a) }));
vi.mock('../contactos', () => ({ telefonoDeUsuario: async () => null, telefonoJefeDe: async () => '+520000000001' })); // grep-limpio:ok
vi.mock('./primer_mes', () => ({ revisoresPrimerMes: async () => [] }));
vi.mock('./repo', async (importar) => ({ ...(await importar<typeof import('./repo')>()), leerDocumento: async () => null }));
vi.mock('./salida_config', async (importar) => {
  const real = await importar<typeof import('./salida_config')>();
  return { ...real, leerConfigSalida: async () => ({ ...real.CONFIG_SALIDA_ARRANQUE, modo: 'api', destinatarioAlertaCorreo: 'oficina@flota.test' }) };
});

const { depsEnviosReales } = await import('./worker_envios_deps');
const { olvidarCacheSalidas } = await import('@/lib/saas/salidas_flota');

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ENTRADA = { tenantId: TENANT, envioId: 'e1', documentoId: 'd0000000-0000-4000-8000-000000000001', motivo: 'reque_agotado' as const, destinatario: 'la oficina', mensaje: 'x' };
let llamadasAResend: number;

beforeEach(() => {
  olvidarCacheSalidas();
  avisarOficina.mockClear();
  llamadasAResend = 0;
  vi.stubEnv('RESEND_API_KEY', 'llave-sintetica');
  vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
  vi.stubGlobal('fetch', vi.fn(async () => { llamadasAResend += 1; return new Response(JSON.stringify({ id: 're_sintetico' }), { status: 200 }); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('F39 · depsEnviosReales().alertarEnvio aplica el plan de la flota al correo del aviso', () => {
  it.each([
    ['pausada', { data: [{ estado: 'pausada' }], error: null }],
    ['cancelada', { data: [{ estado: 'cancelada' }], error: null }],
    ['ilegible', { data: null, error: { message: 'caída' } }],
  ] as const)('plan %s: NO sale ningún correo (ni una llamada al proveedor); el aviso sigue por WhatsApp', async (_n, p) => {
    plan = p;
    await depsEnviosReales().alertarEnvio(ENTRADA);
    expect(llamadasAResend).toBe(0);
    expect(avisarOficina).toHaveBeenCalledTimes(1);
  });

  it('plan activo: el correo del aviso sale como siempre, una vez, desde avisos@', async () => {
    plan = { data: [{ estado: 'activa' }], error: null };
    await depsEnviosReales().alertarEnvio(ENTRADA);
    expect(llamadasAResend).toBe(1);
    const cuerpo = JSON.parse(String((vi.mocked(fetch).mock.calls[0]![1] as RequestInit).body)) as { from: string; to: string[] };
    expect(cuerpo.from).toContain('avisos@mail.likida.ai');
    expect(cuerpo.to).toEqual(['oficina@flota.test']);
  });
});
