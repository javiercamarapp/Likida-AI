import { beforeEach, describe, expect, it, vi } from 'vitest';

// C12 (auditoría 30-nov): la llave del TMS solo podía ser de área `administracion` porque la ingesta de desgloses la pide, y con
// eso la misma credencial guardada en un sistema ajeno reescribía `/contactos`, daba de alta viajes y leía todo el dinero. El área
// `ingesta_liquidaciones` abre UNA cosa: el POST de desgloses. Todo lo demás —incluidos `/contactos` y cualquier GET— es 403.
const resolverLlave = vi.fn();
vi.mock('@/lib/auth/llave-api', async (orig) => ({ ...(await orig<Record<string, unknown>>()), resolverLlave: (...a: unknown[]) => resolverLlave(...a) }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ apiDenegadaPorPerfil: async () => false, MOTIVO_PERFIL_API: 'plan' }));
vi.mock('@/lib/auth/tenant-api', () => ({ resolverTenantApi: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/seguridad/registro_acceso', () => ({ registrarLlaveInvalida: async () => {}, registrarApiNegada: async () => {} }));

const { reiniciarLimites } = await import('@/lib/ratelimit');
const { abrir, areaDeLlaveAlcanza } = await import('./_comun');

let n = 0;
const peticion = (ruta: string, metodo = 'POST') =>
  new Request(`https://app.likida.ai${ruta}`, {
    method: metodo,
    headers: { 'x-forwarded-for': `10.77.${++n}.1`, authorization: 'Bearer lk_live_ingesta' },
  });

beforeEach(() => {
  reiniciarLimites();
  resolverLlave.mockReset();
  resolverLlave.mockResolvedValue({ ok: true, tenantId: 't1', area: 'ingesta_liquidaciones', llaveId: 'k-ing' });
});

describe('llave de solo ingesta (C12)', () => {
  it('abre el POST de desgloses', async () => {
    const r = await abrir(peticion('/api/v1/liquidaciones-externas/desgloses'), 'administracion');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rol).toBe('llave:ingesta_liquidaciones');
  });

  it('NO abre /contactos (reescribir destinatarios de pago)', async () => {
    const r = await abrir(peticion('/api/v1/liquidaciones-externas/contactos'), 'administracion');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.respuesta.status).toBe(403);
  });

  it.each([
    ['POST', '/api/v1/viajes', 'administracion'],
    ['POST', '/api/v1/liquidaciones-externas', 'administracion'],
    ['POST', '/api/v1/liquidaciones-externas/acuses/confirmar', 'administracion'],
    ['GET', '/api/v1/liquidaciones-externas', 'dinero'],
    ['GET', '/api/v1/viajes', 'operacion'],
    ['GET', '/api/v1/liquidaciones-externas/desgloses', 'administracion'],
  ] as const)('NO abre %s %s', async (metodo, ruta, area) => {
    const r = await abrir(peticion(ruta, metodo), area);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.respuesta.status).toBe(403);
  });

  it('una ruta parecida no cuela (sufijo o barra extra)', async () => {
    for (const ruta of ['/api/v1/liquidaciones-externas/desgloses/x', '/api/v1/liquidaciones-externas/desglosesx']) {
      const r = await abrir(peticion(ruta), 'administracion');
      expect(r.ok, ruta).toBe(false);
    }
  });

  it('fuera de la ruta de ingesta, el área por sí sola no alcanza para nada (MCP usa areaDeLlaveAlcanza)', () => {
    for (const a of ['operacion', 'dinero', 'administracion'] as const) {
      expect(areaDeLlaveAlcanza('ingesta_liquidaciones', a), a).toBe(false);
    }
  });

  it('la llave de administración sigue abriendo desgloses y contactos como hoy (no se toca la llave vigente)', async () => {
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't1', area: 'administracion', llaveId: 'k-adm' });
    expect((await abrir(peticion('/api/v1/liquidaciones-externas/desgloses'), 'administracion')).ok).toBe(true);
    expect((await abrir(peticion('/api/v1/liquidaciones-externas/contactos'), 'administracion')).ok).toBe(true);
  });
});
