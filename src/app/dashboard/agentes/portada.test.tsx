import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToReadableStream } from 'react-dom/server';

// LA PORTADA «AGENTES»: cada tarjeta dice las cifras de la ficha de su agente (leídas con el lector de esa ficha), «sin dato» solo si la
// lectura falla, y la actividad cuenta corridas reales por día de los agentes que el usuario abre.

const d = vi.hoisted(() => ({
  tablero: vi.fn(), facturar: vi.fn(), vivos: vi.fn(), aceptados: vi.fn(), escalados: vi.fn(),
  dias: [] as Array<{ filtros: Record<string, unknown> }>, porDia: (_desde: string): { count: number | null; error: { message: string } | null } => ({ count: 0, error: null }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      const filtros: Record<string, unknown> = { tabla };
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'gte', 'lt']) q[m] = (c: string, v: unknown) => { filtros[`${m}:${c}`] = v; return q; };
      q.then = (ok: (r: unknown) => unknown) => { d.dias.push({ filtros }); return Promise.resolve(d.porDia(String(filtros['gte:inicio']))).then(ok); };
      return q;
    },
  }),
}));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/saludo', () => ({ ahoraMs: () => Date.parse('2026-12-21T18:00:00Z') }));
vi.mock('@/lib/likida/vigia/repo', () => ({ cargarTablero: d.tablero, TOPE_CONVERSACIONES_TABLERO: 100 }));
vi.mock('@/lib/likida/facturacion/pendientes', async () => ({
  getPorFacturar: d.facturar,
  resumen: (l: Array<{ monto: number; vencido: boolean }>) => ({ total: l.length, vencidos: l.filter((x) => x.vencido).length, montoTotal: l.reduce((s, x) => s + x.monto, 0) }),
}));
vi.mock('./conductores/datos', () => ({ contarViajesVivos: d.vivos, contarAceptados: d.aceptados }));
vi.mock('@/lib/likida/analytics', () => ({ contarEscalados: d.escalados }));
vi.mock('@/lib/likida/liquidacion_externa/atencion_lectura', () => ({ contarAtencion: async () => 0 }));
vi.mock('@/lib/likida/inicio_lecturas', () => ({ leerCasetasMes: async () => null, leerSemanasLiquidadas: async () => null }));
vi.mock('@/lib/likida/carta_porte_datos', () => ({ getEstadoCartaPorte: async () => { throw new Error('x'); } }));
vi.mock('@/lib/saas/suscripcion', () => ({ getSuscripcion: async () => null }));
vi.mock('../inicio-cinco-lectores', () => ({ leerUltimasCorridas: async () => ({}) }));
const enc = vi.hoisted(() => ({ leer: vi.fn() }));
vi.mock('@/lib/likida/agentes/encendido', () => ({ leerEncendidos: enc.leer }));
vi.mock('./que-hara', () => ({ QueHara: () => null }));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

import { VistaAgentes } from './vista';

const hilo = (id: string, espera: string | null) => ({
  id, contactoId: 'k', contactoNombre: null, clienteNombre: null, control: 'agente', sinRespuestaDesde: espera, molestiaNivel: 0, molestiaMotivos: [],
  prioridad: 0, escalamientoNivel: 0, atendida: false, ultimaEntradaEn: null, ultimoMensajeCliente: null,
});
const tablero = (n = 3) => ({
  config: { slaRespuestaMin: 30 }, gerentes: [], pendientes: [{ conversacionId: 'c0' }],
  conversaciones: Array.from({ length: n }, (_, i) => hilo(`c${i}`, i < 2 ? '2026-12-21T17:00:00Z' : null)),
});
/** Cada tarjeta llega con su lectura: se espera el flujo completo y se lee la pantalla ya armada. */
const pintar = async (rol = 'flota_admin') => {
  const flujo = await renderToReadableStream(await VistaAgentes({ tenantId: 't-1', rol, perfil: null, proximos: [], sufijo: '' }), { progressiveChunkSize: Infinity });
  await flujo.allReady;
  return (await new Response(flujo).text()).replace(/<!--.*?-->/g, '');
};
/** El texto de la tarjeta que abre `href`. */
const tarjeta = (html: string, href: string) => (html.match(/<article[\s\S]*?<\/article>/g) ?? []).find((a) => a.includes(`href="${href}"`))?.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|') ?? '';

beforeEach(() => {
  enc.leer.mockReset().mockResolvedValue({});
  d.dias.length = 0;
  d.porDia = (desde) => ({ count: desde.startsWith('2026-12-21') ? 5 : desde.startsWith('2026-12-08') ? 2 : 0, error: null });
  d.tablero.mockReset().mockResolvedValue(tablero());
  d.facturar.mockReset().mockResolvedValue([{ monto: 1200, vencido: true }, { monto: 300, vencido: false }]);
  d.vivos.mockReset().mockResolvedValue(9); d.aceptados.mockReset().mockResolvedValue(6); d.escalados.mockReset().mockResolvedValue(1);
});

describe('las cifras de cada tarjeta son las de su ficha', () => {
  it('Servicio al cliente, Apoyo a conductores y Comprobantes, para el dueño', async () => {
    const h = await pintar();
    expect(tarjeta(h, '/dashboard/agentes/vigia')).toMatch(/\|3\|conversaciones abiertas\|2\|sin responder\|1\|por aprobar\|/);
    expect(tarjeta(h, '/dashboard/agentes/conductores')).toMatch(/\|9\|viajes en curso\|6\|aceptados\|1\|sin aceptar a tiempo\|/);
    expect(tarjeta(h, '/dashboard/agentes/facturas')).toMatch(/\|2\|por facturar\|\$1,500[^|]*\|sin factura\|1\|vencidos\|/);
  });
  it('un cero medido es 0; una lectura caída es «sin dato» y no arrastra a las demás', async () => {
    d.tablero.mockRejectedValue(new Error('base'));
    d.facturar.mockRejectedValue(new Error('base'));
    d.vivos.mockResolvedValue(0); d.aceptados.mockResolvedValue(null);
    const h = await pintar();
    expect(tarjeta(h, '/dashboard/agentes/vigia').match(/sin dato/g)).toHaveLength(3);
    expect(tarjeta(h, '/dashboard/agentes/facturas').match(/sin dato/g)).toHaveLength(3);
    expect(tarjeta(h, '/dashboard/agentes/conductores')).toMatch(/\|0\|viajes en curso\|sin dato\|aceptados\|1\|sin aceptar a tiempo\|/);
  });
  it('con el tope de hilos lleno, la cifra se dice como mínimo («100+»)', async () => {
    d.tablero.mockResolvedValue(tablero(100));
    expect(tarjeta(await pintar(), '/dashboard/agentes/vigia')).toContain('|100+|conversaciones abiertas|');
  });
  it('quien no ve dinero no recibe Comprobantes ni se leen sus tickets', async () => {
    const h = await pintar('encargado');
    expect(h).not.toContain('por facturar');
    expect(d.facturar).not.toHaveBeenCalled();
  });
});

describe('la insignia sale del interruptor del agente', () => {
  it('apagado dice «Apagado» y no cuenta como activo; encendido, «Activo»; sin lectura no afirma', async () => {
    enc.leer.mockResolvedValue({ vigia: 'apagado', conductor: 'sin_lectura' });
    const h = await pintar();
    expect(tarjeta(h, '/dashboard/agentes/vigia')).toContain('|Apagado|');
    expect(tarjeta(h, '/dashboard/agentes/vigia')).not.toContain('|Activo|');
    expect(tarjeta(h, '/dashboard/agentes/conductores')).toContain('|No se pudo leer|');
    expect(tarjeta(h, '/dashboard/agentes/peajes')).toContain('|Activo|');
    expect(h).toContain('1 sin encender'); expect(h).not.toContain('Todos encendidos');
  });
});

describe('las cifras de arriba', () => {
  const arriba = (h: string) => h.slice(h.indexOf('class="kpis'), h.indexOf('<article')).replace(/<[^>]+>/g, '|');
  it('un rol que no abre Liquidación ve dos cifras de lo que sí abre, y nunca que el agente está inactivo', async () => {
    const a = arriba(await pintar('encargado'));
    expect(a).not.toMatch(/iquidaci|no está activa|Tu rol no/);
    expect(a).toContain('Conversaciones sin responder'); expect(a).toContain('De 3 conversaciones abiertas');
    expect(a.match(/Agentes activos|Cartas Porte|Conversaciones sin responder/g)?.length).toBeGreaterThanOrEqual(3);
  });
  it('el dueño conserva las de Liquidación', async () => {
    const a = arriba(await pintar());
    expect(a).toContain('Liquidaciones enviadas esta semana'); expect(a).toContain('Por decidir hoy');
    expect(a).not.toContain('Conversaciones sin responder');
  });
});

describe('actividad de los agentes', () => {
  it('14 días contados en la base, solo de la flota, con hoy resaltado y qué cuenta cada barra', async () => {
    const h = await pintar();
    expect(d.dias).toHaveLength(14);
    for (const { filtros } of d.dias) expect(filtros).toMatchObject({ tabla: 'agente_corrida', 'eq:tenant_id': 't-1' });
    expect(d.dias[0].filtros).toMatchObject({ 'gte:inicio': '2026-12-08T00:00:00-06:00', 'lt:inicio': '2026-12-09T00:00:00-06:00' });
    expect(h.match(/<rect class="bar/g)).toHaveLength(14);
    expect(h.match(/class="bar hi"/g)).toHaveLength(1);
    expect(h).toMatch(/class="bar hi"[^>]*><title>21: 5<\/title>/);
    expect(h).toContain('últimos 14 días: 7 en total');
    expect(h).toContain('cuenta las corridas registradas de:');
  });
  it('solo cuenta las corridas de los agentes que el usuario abre', async () => {
    await pintar('flota_admin');
    expect(d.dias[0].filtros['in:agente']).toContain('facturas');
    d.dias.length = 0;
    await pintar('encargado');
    expect(d.dias[0].filtros['in:agente']).not.toContain('facturas');
  });
  it('sin corridas la tarjeta no se pinta; si un día no se pudo contar, no se pinta media serie', async () => {
    d.porDia = () => ({ count: 0, error: null });
    let h = await pintar();
    expect(h).not.toContain('Sin corridas en los últimos'); expect(h).not.toContain('cuenta las corridas registradas de:'); expect(h).not.toContain('class="bar');
    d.porDia = (desde) => (desde.startsWith('2026-12-10') ? { count: null, error: { message: 'x' } } : { count: 4, error: null });
    h = await pintar();
    expect(h).not.toContain('class="bar'); expect(h).not.toContain('Sin corridas en los últimos');
  });
});
