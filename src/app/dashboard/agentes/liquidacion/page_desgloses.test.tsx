import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// QUÉ PANTALLA ELIGE LA PUERTA SEGÚN EL CANAL DEL DESGLOSE (T-A1-28).
//
// Lo que se fija:
//   · sin configuración guardada (o ilegible) la pantalla es la de siempre: KPIs, cola y «Liquidaciones externas»;
//   · con el canal en correo se muestra la lista de desgloses y NO se leen ni se pintan los KPIs, la cola ni la estrategia del flujo
//     de fotos (se ocultan, no se borran).
// Se inspecciona el elemento que devuelve la página; no hay base ni render de la pantalla.
// ═══════════════════════════════════════════════════════════════════════════

const m = vi.hoisted(() => {
  const vacio = () => vi.fn(async () => null);
  return {
    leerConfigCorreo: vi.fn(),
    getKpis: vi.fn(async () => ({ porRevisar: 0 })),
    colaRevision: vi.fn(async () => ({ filas: [] })),
    otras: vacio,
    admin: vi.fn((_rol?: string) => true),
    reintentar: vi.fn(async () => 'reintentada'),
    copia: vi.fn(async () => ({ estado: 'enviada' })),
    reavisar: vi.fn(async () => 'reavisada'),
    listar: vi.fn(async (..._a: unknown[]) => ({ ok: true, valor: { items: [] as unknown[], siguiente: null } })),
    resumen: vi.fn(async (..._a: unknown[]) => [] as unknown[]),
    leerPorId: vi.fn(async (..._a: unknown[]) => null),
    entregas: vi.fn(async (..._a: unknown[]) => ({ ok: true, valor: [] as unknown[] })),
    entregasVarias: vi.fn(async (..._a: unknown[]) => new Map<string, unknown[]>()),
  };
});

vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => ({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' }) }));
vi.mock('@/lib/auth/visibilidad', () => ({ puedeVerRuta: () => true, puedeVerArea: () => true, puedeOperarAgente: () => true }));
vi.mock('@/lib/auth/permisos', () => ({ puedeAdministrar: (r: string) => m.admin(r), puedeExportar: () => true }));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('redirect'); } }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/likida/analytics', () => ({
  getKpis: m.getKpis, getLiquidaciones: m.otras(), contarViajes: m.otras(), getLiquidacionesPorDia: m.otras(), getHechosSolos: m.otras(),
  getDineroObservadoPorTipo: m.otras(), getStatsPorOperador: m.otras(), getValorAhorro: m.otras(),
}));
vi.mock('@/lib/likida/config', () => ({ getConfig: m.otras() }));
vi.mock('@/lib/likida/costos', () => ({ traerResumenCostoIaTenant: m.otras() }));
vi.mock('@/lib/likida/agentes/corridas', () => ({ ultimasCorridas: m.otras() }));
vi.mock('@/lib/likida/agentes/estrategia', () => ({ validarUmbralConfianza: () => 0, guardarEstrategiaAgente: async () => {} }));
vi.mock('@/lib/likida/errores', () => ({ mensajeParaPantalla: () => '' }));
vi.mock('@/lib/likida/revision', () => ({
  colaRevision: m.colaRevision, leerFiltrosCola: () => ({}), decodificarCursorCola: () => null, listarTerminales: m.otras(),
}));
vi.mock('@/lib/likida/repo', () => ({ buscarCatalogo: async () => [] }));
vi.mock('@/lib/likida/liquidacion_externa/repo', async (orig) => ({
  ...await orig<typeof import('@/lib/likida/liquidacion_externa/repo')>(),
  contarPorEstado: m.otras(), contarNoCoincide: m.otras(), avisosDiscrepanciaDe: async () => null,
  listarLiquidacionesExternas: async () => ({ filas: [], hayMas: false, total: 0 }),
  leerFormatoFlota: m.otras(), leerTelefonosFlota: m.otras(), leerPorId: (...a: unknown[]) => m.leerPorId(...a),
}));
vi.mock('@/lib/likida/liquidacion_externa/servicio', () => ({
  reintentarLiquidacionExterna: (...a: unknown[]) => (m.reintentar as (...x: unknown[]) => unknown)(...a), reenviarCopiaAJefe: (...a: unknown[]) => (m.copia as (...x: unknown[]) => unknown)(...a), reavisarDiscrepancia: (...a: unknown[]) => (m.reavisar as (...x: unknown[]) => unknown)(...a),
  // A37-S14-02: la página usa LA MISMA función de canal que la entrega; aquí lee la configuración simulada (sin perfil cinco_agentes).
  canalDeEntregaPorOmision: async () => { const c = await m.leerConfigCorreo(); return c.ok ? c.valor.canal : 'whatsapp'; },
}));
vi.mock('@/lib/likida/liquidacion_externa/reenvio_correo', () => ({ reenviarDesglose: async () => ({ estado: 'reenviado' }) }));
vi.mock('@/lib/likida/liquidacion_externa/importar_archivo', () => ({ importarLiquidacionesDeArchivo: async () => ({}) }));
vi.mock('@/lib/likida/liquidacion_externa/repo_correo', async (orig) => ({
  ...await orig<typeof import('@/lib/likida/liquidacion_externa/repo_correo')>(),
  leerEnviosDesde: async () => [],
  leerConfigCorreo: m.leerConfigCorreo,
  listarDesgloses: (...a: unknown[]) => m.listar(...a),
  entregasDe: (...a: unknown[]) => m.entregas(...a),
  entregasDeVarias: (...a: unknown[]) => m.entregasVarias(...a),
  leerResumenLiquidaciones: (...a: unknown[]) => m.resumen(...a),
  contarParaInsights: async () => ({ ok: true, valor: { desgloses: 0, entregasPorEstado: {}, excepcionesAbiertas: 0 } }),
  listarExcepciones: async () => ({ ok: true, valor: [] }),
  // Fase 4a: la frase del día (enviados a RH hoy) y las excepciones abiertas por causa.
  contarDesglosesEnviadosRhDesde: async () => 0,
  contarExcepcionesAbiertasPorTipo: async () => ({}),
}));
vi.mock('@/app/api/v1/_comun', () => ({ decodificarCursor: () => null, codificarCursor: () => 'x' }));
vi.mock('../seccion-notificaciones', () => ({ SeccionNotificaciones: () => null }));
vi.mock('../ficha-corridas', () => ({ FichaCorridas: () => null }));
vi.mock('../estrategia-forma', () => ({ FormaEstrategiaLiquidacion: () => null }));

import PaginaAgenteLiquidacion from './page';
import { VistaAgenteLiquidacion } from './vista';
import { SeccionDesgloses } from './desgloses';
import { SeccionExternas } from './externas';
import { SeccionCargas } from './cargas';
import type { ReactElement } from 'react';

/** Busca en el árbol que devuelve la página el elemento de un componente (el marco de Liquidaciones envuelve la pestaña). */
function buscarEl(nodo: unknown, tipo: unknown, vistos = new Set<unknown>()): ReactElement<Record<string, unknown>> | null {
  if (!nodo || typeof nodo !== 'object' || vistos.has(nodo) || typeof (nodo as { then?: unknown }).then === 'function') return null;
  vistos.add(nodo);
  if ((nodo as { type?: unknown }).type === tipo) return nodo as ReactElement<Record<string, unknown>>;
  for (const v of Array.isArray(nodo) ? nodo : Object.values((nodo as { props?: object }).props ?? {})) {
    const r = buscarEl(v, tipo, vistos);
    if (r) return r;
  }
  return null;
}

const pedir = async () => (await PaginaAgenteLiquidacion({ searchParams: Promise.resolve({}) })) as ReactElement<Record<string, unknown>>;
const config = (canal: 'whatsapp' | 'correo' | 'ambos') => ({ ok: true, valor: { canal } });

beforeEach(() => { m.getKpis.mockClear(); m.colaRevision.mockClear(); m.leerConfigCorreo.mockReset(); });

describe('la puerta elige la pantalla por el canal', () => {
  it('sin fila de configuración (canal por defecto) sigue la pantalla de siempre, con Liquidaciones externas', async () => {
    m.leerConfigCorreo.mockResolvedValue(config('whatsapp'));
    const el = await pedir();
    const vista = buscarEl(el, VistaAgenteLiquidacion)!;
    expect(m.getKpis).toHaveBeenCalled();
    const bloque = vista.props.externas as ReactElement<{ children: ReactElement }>;
    expect(bloque.props.children.type).toBe(SeccionExternas);
  });

  it('si la configuración no se puede leer, no cambia la pantalla de la flota', async () => {
    m.leerConfigCorreo.mockResolvedValue({ ok: false, motivo: 'no_disponible' });
    expect(buscarEl(await pedir(), VistaAgenteLiquidacion)).not.toBeNull();
    m.leerConfigCorreo.mockRejectedValue(new Error('base caída'));
    expect(buscarEl(await pedir(), VistaAgenteLiquidacion)).not.toBeNull();
  });

  it.each(['correo', 'ambos'] as const)('con el canal «%s» muestra los desgloses y no lee ni pinta KPIs, cola ni estrategia', async (canal) => {
    m.leerConfigCorreo.mockResolvedValue(config(canal));
    const el = await pedir();
    expect(m.getKpis).not.toHaveBeenCalled();
    expect(m.colaRevision).not.toHaveBeenCalled();
    expect(buscarEl(el, SeccionDesgloses)).not.toBeNull();
    expect(buscarEl(el, SeccionExternas)).toBeNull();
    expect(buscarEl(el, VistaAgenteLiquidacion)).toBeNull();
  });

  it('los filtros de la URL de los desgloses se validan antes de llegar a la sección', async () => {
    m.leerConfigCorreo.mockResolvedValue(config('correo'));
    const el = await PaginaAgenteLiquidacion({
      searchParams: Promise.resolve({ des_estado: 'drop table', des_desde: '2026-13-45', des_hasta: '2026-10-05' }),
    });
    const seccion = buscarEl(el, SeccionDesgloses)!.props;
    expect(seccion.filtro).toBeNull();
    expect(seccion.desde).toBeNull();
    expect(seccion.hasta).toBe('2026-10-05');
  });
});

describe('A37-A1-liquidaciones-20: las acciones de WhatsApp de la pantalla exigen administrar, no solo ver la ruta', () => {
  const ID = '4f1f6e2e-95c1-4c52-9f9e-3f6f6bd8d001';
  const fd = () => { const f = new FormData(); f.set('id', ID); return f; };
  type Acciones = { reintentar: (f: FormData) => Promise<void>; reenviarCopia: (f: FormData) => Promise<void>; reavisar: (f: FormData) => Promise<void> };
  const acciones = async () => {
    m.leerConfigCorreo.mockResolvedValue(config('whatsapp'));
    const bloque = buscarEl(await pedir(), VistaAgenteLiquidacion)!.props.externas as ReactElement<{ children: ReactElement<Acciones> }>;
    return bloque.props.children.props;
  };

  it('un rol que ve dinero pero no administra (contador) NO dispara reintento, copia ni reaviso', async () => {
    const a = await acciones();
    m.admin.mockImplementation(() => false);
    m.reintentar.mockClear(); m.copia.mockClear(); m.reavisar.mockClear();
    await expect(a.reintentar(fd())).rejects.toThrow(/administra/);
    await expect(a.reenviarCopia(fd())).rejects.toThrow(/administra/);
    await expect(a.reavisar(fd())).rejects.toThrow(/administra/);
    expect(m.reintentar).not.toHaveBeenCalled();
    expect(m.copia).not.toHaveBeenCalled();
    expect(m.reavisar).not.toHaveBeenCalled();
    m.admin.mockImplementation(() => true);
  });

  it('quien administra sí llega al servicio', async () => {
    const a = await acciones();
    m.reintentar.mockClear();
    await expect(a.reintentar(fd())).rejects.toThrow('redirect'); // la acción termina con redirect()
    expect(m.reintentar).toHaveBeenCalledTimes(1);
  });
});

describe('Ola 1 · A1: las cargas por archivo viven solo en el canal correo', () => {
  it.each(['correo', 'ambos'] as const)('con el canal «%s» la pantalla trae la sección de cargas con sus dos acciones, para el dueño', async (canal) => {
    m.leerConfigCorreo.mockResolvedValue(config(canal));
    const el = await pedir();
    const acciones = buscarEl(el, SeccionCargas)!.props.acciones as Record<string, unknown>;
    expect(typeof acciones.desgloses).toBe('function');
    expect(typeof acciones.contactos).toBe('function');
  });

  it('con el canal WhatsApp la pantalla de siempre no cambia: no hay sección de cargas', async () => {
    m.leerConfigCorreo.mockResolvedValue(config('whatsapp'));
    expect(buscarEl(await pedir(), SeccionCargas)).toBeNull();
  });
});

// C22 (auditoría 30-nov-2026, 05-H5): la lista hacía DOS consultas por fila (encabezado y entregas). El encabezado ahora se lee en UNA
// consulta por lote (`leerResumenLiquidaciones`); un fallo de esa lectura no tumba la lista (las celdas quedan en «—», como antes).
describe('C22: la lista de desgloses lee los encabezados por lote, no fila por fila', () => {
  const desglose = (id: string) => ({ liquidacionExternaId: id, bitacora: `B-${id}`, folioOrigen: null, terminal: null, poliza: null, unidad: null,
    tipoOperador: null, dias: null, totalOrigen: 'tms', enviadoOrigenEn: null, retenidaMotivo: null, creadoEn: '2026-10-01T12:00:00Z' });
  const leerLista = async () => {
    m.leerConfigCorreo.mockResolvedValue(config('correo'));
    return buscarEl(await pedir(), SeccionDesgloses)!.props.lectura as Promise<{ ok: boolean; filas?: Array<{ operador: string | null; neto: number | null }> }>;
  };
  beforeEach(() => {
    m.listar.mockReset().mockResolvedValue({ ok: true, valor: { items: [desglose('a'), desglose('b'), desglose('c')], siguiente: null } });
    m.resumen.mockReset().mockResolvedValue([
      { id: 'a', operadorNombre: 'Op A', periodoDesde: null, periodoHasta: null, neto: 10, moneda: 'MXN' },
      { id: 'b', operadorNombre: 'Op B', periodoDesde: null, periodoHasta: null, neto: 20, moneda: 'MXN' },
    ]);
    m.leerPorId.mockClear();
    m.entregas.mockClear();
    m.entregasVarias.mockReset().mockResolvedValue(new Map());
  });

  it('una sola lectura de encabezados para el lote y ninguna por fila', async () => {
    const l = await leerLista();
    expect(l.ok).toBe(true);
    expect(m.leerPorId).not.toHaveBeenCalled();
    const conIds = m.resumen.mock.calls.filter((c) => Array.isArray(c[1]) && (c[1] as string[]).length === 3);
    expect(conIds).toHaveLength(1);
    expect(l.filas?.map((f) => f.operador)).toEqual(['Op A', 'Op B', null]);
    expect(l.filas?.map((f) => f.neto)).toEqual([10, 20, null]);
  });

  it('si la lectura de encabezados falla, la lista sigue con las celdas en «—»', async () => {
    m.resumen.mockRejectedValue(new Error('caída'));
    const l = await leerLista();
    expect(l.ok).toBe(true);
    expect(l.filas?.map((f) => f.operador)).toEqual([null, null, null]);
  });

  it('las entregas del lote van en UNA lectura (de esta flota y con todos los ids), ninguna por fila', async () => {
    const entregada = { rol: 'operador', generacion: 1, estado: 'entregada', enviadaEn: null, entregadaEn: '2026-10-01T12:05:00Z', rebotadaEn: null };
    m.entregasVarias.mockResolvedValue(new Map<string, unknown[]>([['a', []], ['b', [entregada]], ['c', []]]));
    const l = await leerLista() as { ok: boolean; filas?: Array<{ destinos: { operador: { estado: string } } }> };
    expect(m.entregas).not.toHaveBeenCalled();
    expect(m.entregasVarias.mock.calls).toEqual([['t-1', ['a', 'b', 'c']]]);
    expect(l.filas?.map((f) => f.destinos.operador.estado)).toEqual(['sin_correo', 'entregado', 'sin_correo']);
  });

  it('si las entregas no se pueden leer la lista NO sale: ningún estado de entrega se inventa', async () => {
    m.entregasVarias.mockRejectedValue(new Error('caída'));
    expect(await leerLista()).toEqual({ ok: false });
  });
});
