import { describe, it, expect, vi, beforeEach } from 'vitest';

// El pageview del sitio: lista CERRADA de páginas por forma, 'pageview' como
// único evento admitido por esta puerta (las conversiones las escribe el
// servidor donde ocurren), y 204 SIEMPRE — la analítica jamás le contesta un
// problema al visitante.

let limiteOk = true;
const contadores = new Map<string, number>();
let ipActual = '1.2.3.4';
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (k: string, tope: number) => {
    const n = (contadores.get(k) ?? 0) + 1;
    contadores.set(k, n);
    return limiteOk && n <= tope;
  },
  clientIp: () => ipActual,
  bodyExcede: () => false,
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const eventos: Array<Record<string, unknown>> = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({ insert: async (v: Record<string, unknown>) => { eventos.push(v); return { error: null }; } }),
  }),
}));

const { POST } = await import('./route');
const { logger } = await import('@/lib/logger');
const { VISTAS_POR_IP_DIA, TOPE_VISTAS_DIA, LLAVE_TOPE_VISTAS } = await import('@/lib/seguridad/cupos_formularios_publicos');

const pedir = (cuerpo: unknown) =>
  new Request('https://x/api/marketing/evento', { method: 'POST', body: JSON.stringify(cuerpo) });

beforeEach(() => { limiteOk = true; contadores.clear(); ipActual = '1.2.3.4'; eventos.length = 0; });

describe('POST /api/marketing/evento', () => {
  it('pageview de una página válida → 204 y fila SIN ningún dato del visitante', async () => {
    const res = await POST(pedir({ pagina: 'blog:peajes-50-por-ciento-bitacora', evento: 'pageview' }));
    expect(res.status).toBe(204);
    expect(eventos).toEqual([{ pagina: 'blog:peajes-50-por-ciento-bitacora', evento: 'pageview' }]);
    expect(JSON.stringify(eventos[0])).not.toContain('1.2.3.4');   // la IP no se escribe
  });

  it('página fuera de la lista cerrada → 204 sin escribir', async () => {
    const res = await POST(pedir({ pagina: 'admin', evento: 'pageview' }));
    expect(res.status).toBe(204);
    expect(eventos).toHaveLength(0);
  });

  it("'conversion' NO entra por esta puerta (la escribe el servidor del prospecto)", async () => {
    const res = await POST(pedir({ pagina: 'calculadora', evento: 'conversion' }));
    expect(res.status).toBe(204);
    expect(eventos).toHaveLength(0);
  });

  it('límite de tasa o cuerpo roto → 204 sin escribir, jamás un error al visitante', async () => {
    limiteOk = false;
    expect((await POST(pedir({ pagina: 'blog', evento: 'pageview' }))).status).toBe(204);
    limiteOk = true;
    const roto = new Request('https://x/api/marketing/evento', { method: 'POST', body: '{{{' });
    expect((await POST(roto)).status).toBe(204);
    expect(eventos).toHaveLength(0);
  });
});

describe('c5-13 — el slug del blog se valida contra el CATÁLOGO, no solo la forma', () => {
  it('un slug con buena forma pero que no existe NO inserta fila', async () => {
    const res = await POST(pedir({ pagina: 'blog:articulo-que-no-existe', evento: 'pageview' }));
    expect(res.status).toBe(204);
    expect(eventos).toHaveLength(0);
  });

  it('un slug del catálogo real sí entra', async () => {
    const res = await POST(pedir({ pagina: 'blog:ieps-diesel-litros-no-pesos', evento: 'pageview' }));
    expect(res.status).toBe(204);
    expect(eventos).toHaveLength(1);
  });

  it('calculadora con sufijo no existe como página', async () => {
    await POST(pedir({ pagina: 'calculadora:extra', evento: 'pageview' }));
    expect(eventos).toHaveLength(0);
  });
});

describe('F104 — lo que se acumula tiene tope', () => {
  const vista = () => POST(pedir({ pagina: 'blog', evento: 'pageview' }));

  it('una red no guarda más que su presupuesto diario aunque se reinicie su tope por minuto, y siempre recibe 204', async () => {
    for (let i = 0; i < VISTAS_POR_IP_DIA + 20; i++) {
      contadores.delete('marketing-evento:1.2.3.4');
      expect((await vista()).status).toBe(204);
    }
    expect(eventos).toHaveLength(VISTAS_POR_IP_DIA);
    ipActual = '9.9.9.9';
    await vista();
    expect(eventos, 'otra red sigue contando').toHaveLength(VISTAS_POR_IP_DIA + 1);
  });

  it('lleno el tope global del día no se guarda más, y queda un solo aviso en el log', async () => {
    contadores.set(LLAVE_TOPE_VISTAS, TOPE_VISTAS_DIA);
    expect((await vista()).status).toBe(204);
    expect((await vista()).status).toBe(204);
    expect(eventos).toHaveLength(0);
    expect(vi.mocked(logger.warn).mock.calls.filter(([e]) => e === 'marketing.tope_vistas_dia')).toHaveLength(1);
  });
});
