import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// LA PÁGINA DEL AGENTE DE LIQUIDACIONES PARA EL ROL `nomina` (0949).
//
// Con espías en TODA la capa de datos de la pantalla del dueño (KPIs, liquidaciones, cola, desgloses, excepciones, configuración,
// formato, corridas, costos...). CAMBIO DEL 21-dic-2026 (decisión del dueño): `nomina` ve el NETO y los renglones de los desgloses SIEMPRE.
// Antes, en una flota con el canal de fotos (WhatsApp), veía solo conteos y esta prueba lo exigía; ahora, con cualquier canal, ve la misma
// lista. Lo que NO cambia y se sigue fijando: no se le abre el flujo de fotos (KPIs, cola de firma, costos, formato), ni la exportación,
// ni las cargas; opera lo de su agente (reenviar, liberar, buscar en el catálogo) y NADA de lo que exige administrar.
// ═══════════════════════════════════════════════════════════════════════════

const m = vi.hoisted(() => {
  const espia = () => vi.fn(async () => null);
  return {
    rol: 'nomina',
    resolver: vi.fn(),
    getKpis: vi.fn(async () => ({ porRevisar: 0 })),
    getLiquidaciones: espia(), contarViajes: espia(), getLiquidacionesPorDia: espia(), getHechosSolos: espia(),
    getDineroObservadoPorTipo: espia(), getStatsPorOperador: espia(), getValorAhorro: espia(), getConfig: espia(),
    traerResumenCostoIaTenant: espia(), ultimasCorridas: espia(), colaRevision: vi.fn(async () => ({ filas: [] })),
    listarTerminales: espia(), buscarCatalogo: vi.fn(async () => []),
    contarPorEstado: espia(), contarNoCoincide: espia(), listarLiquidacionesExternas: vi.fn(async () => ({ filas: [], hayMas: false, total: 0 })),
    leerFormatoFlota: espia(), leerTelefonosFlota: espia(), leerPorId: espia(), avisosDiscrepanciaDe: espia(),
    leerConfigCorreo: vi.fn(async () => ({ ok: true, valor: { canal: 'correo' } })),
    listarDesgloses: vi.fn(async () => ({ ok: true, valor: { items: [], siguiente: null } })),
    entregasDe: vi.fn(async () => ({ ok: true, valor: [] })),
    entregasDeVarias: vi.fn(async () => new Map()),
    contarParaInsights: vi.fn(async () => ({ ok: true, valor: { desgloses: 0, entregasPorEstado: {}, excepcionesAbiertas: 0 } })),
    listarExcepciones: vi.fn(async () => ({ ok: true, valor: [] })),
    contarDesglosesEnviadosRhDesde: vi.fn(async () => 0), contarExcepcionesAbiertasPorTipo: vi.fn(async () => ({})),
    totalNetoDeLaFlota: vi.fn(async () => []),
    leerFlash: vi.fn(async () => ({})),
    canal: vi.fn(async () => 'correo'),
    efectos: {
      reintentar: vi.fn(async () => 'x'), copia: vi.fn(async () => ({})), reavisar: vi.fn(async () => 'x'), reenviar: vi.fn(async () => ({ estado: 'reenviado' })),
      liberar: vi.fn(async () => ({ estado: 'liberado' })), importar: vi.fn(async () => ({})), guardarEstrategia: vi.fn(async () => {}),
    },
  };
});

vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => m.resolver() }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => 'cinco_agentes' }));
vi.mock('@/lib/likida/mensaje_flash', () => ({ dejarFlash: async () => {}, leerFlash: m.leerFlash }));
vi.mock('next/navigation', () => ({ redirect: (a: string) => { throw new Error(`redirect:${a}`); } }));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@/lib/likida/analytics', () => ({
  getKpis: m.getKpis, getLiquidaciones: m.getLiquidaciones, contarViajes: m.contarViajes, getLiquidacionesPorDia: m.getLiquidacionesPorDia,
  getHechosSolos: m.getHechosSolos, getDineroObservadoPorTipo: m.getDineroObservadoPorTipo, getStatsPorOperador: m.getStatsPorOperador, getValorAhorro: m.getValorAhorro,
}));
vi.mock('@/lib/likida/config', () => ({ getConfig: m.getConfig }));
vi.mock('@/lib/likida/costos', () => ({ traerResumenCostoIaTenant: m.traerResumenCostoIaTenant }));
vi.mock('@/lib/likida/agentes/corridas', () => ({ ultimasCorridas: m.ultimasCorridas }));
vi.mock('@/lib/likida/agentes/estrategia', () => ({ validarUmbralConfianza: () => 0, guardarEstrategiaAgente: m.efectos.guardarEstrategia }));
vi.mock('@/lib/likida/liquidacion_externa/liberar_envio', () => ({ liberarEnvio: m.efectos.liberar }));
vi.mock('@/lib/likida/errores', () => ({ mensajeParaPantalla: () => '' }));
vi.mock('@/lib/likida/revision', () => ({
  colaRevision: m.colaRevision, leerFiltrosCola: () => ({}), decodificarCursorCola: () => null, listarTerminales: m.listarTerminales,
}));
vi.mock('@/lib/likida/repo', () => ({ buscarCatalogo: m.buscarCatalogo }));
vi.mock('@/lib/likida/liquidacion_externa/repo', async (orig) => ({
  ...await orig<typeof import('@/lib/likida/liquidacion_externa/repo')>(),
  contarPorEstado: m.contarPorEstado, contarNoCoincide: m.contarNoCoincide, avisosDiscrepanciaDe: m.avisosDiscrepanciaDe,
  listarLiquidacionesExternas: m.listarLiquidacionesExternas, leerFormatoFlota: m.leerFormatoFlota, leerTelefonosFlota: m.leerTelefonosFlota, leerPorId: m.leerPorId,
}));
vi.mock('@/lib/likida/liquidacion_externa/servicio', () => ({
  reintentarLiquidacionExterna: m.efectos.reintentar, reenviarCopiaAJefe: m.efectos.copia, reavisarDiscrepancia: m.efectos.reavisar,
  canalDeEntregaPorOmision: m.canal,
}));
vi.mock('@/lib/likida/liquidacion_externa/reenvio_correo', () => ({ reenviarDesglose: m.efectos.reenviar }));
vi.mock('@/lib/likida/liquidacion_externa/importar_archivo', () => ({ importarLiquidacionesDeArchivo: m.efectos.importar }));
vi.mock('@/lib/likida/liquidacion_externa/repo_correo', async (orig) => ({
  ...await orig<typeof import('@/lib/likida/liquidacion_externa/repo_correo')>(),
  leerEnviosDesde: async () => [],
  leerConfigCorreo: m.leerConfigCorreo, listarDesgloses: m.listarDesgloses, entregasDe: m.entregasDe, entregasDeVarias: m.entregasDeVarias,
  contarParaInsights: m.contarParaInsights, listarExcepciones: m.listarExcepciones,
  contarDesglosesEnviadosRhDesde: m.contarDesglosesEnviadosRhDesde, contarExcepcionesAbiertasPorTipo: m.contarExcepcionesAbiertasPorTipo,
  totalNetoDeLaFlota: m.totalNetoDeLaFlota,
}));
vi.mock('@/app/api/v1/_comun', () => ({ decodificarCursor: () => null, codificarCursor: () => 'x' }));
vi.mock('../seccion-notificaciones', () => ({ SeccionNotificaciones: () => null }));
vi.mock('../ficha-corridas', () => ({ FichaCorridas: () => null }));
vi.mock('../estrategia-forma', () => ({ FormaEstrategiaLiquidacion: () => null }));

import PaginaAgenteLiquidacion from './page';
import { PanelDetalleDesglose, SeccionDesgloses } from './desgloses';
import { SeccionCargas } from './cargas';
import { MarcoLiquidaciones } from './marco-liquidaciones';
import type { ReactElement } from 'react';

const pedir = async (sp: Record<string, string> = {}) =>
  (await PaginaAgenteLiquidacion({ searchParams: Promise.resolve(sp) })) as ReactElement<Record<string, unknown>>;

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

const LECTORES = [
  'getKpis', 'getLiquidaciones', 'contarViajes', 'getLiquidacionesPorDia', 'getHechosSolos', 'getDineroObservadoPorTipo', 'getStatsPorOperador',
  'getValorAhorro', 'getConfig', 'traerResumenCostoIaTenant', 'ultimasCorridas', 'colaRevision', 'listarTerminales', 'buscarCatalogo',
  'contarPorEstado', 'contarNoCoincide', 'listarLiquidacionesExternas', 'leerFormatoFlota', 'leerTelefonosFlota', 'leerPorId',
  'avisosDiscrepanciaDe', 'leerConfigCorreo', 'listarDesgloses', 'entregasDe', 'entregasDeVarias', 'contarParaInsights', 'listarExcepciones', 'contarDesglosesEnviadosRhDesde', 'contarExcepcionesAbiertasPorTipo', 'leerFlash', 'canal',
] as const;

beforeEach(() => {
  for (const k of LECTORES) (m[k] as ReturnType<typeof vi.fn>).mockClear();
  m.totalNetoDeLaFlota.mockClear();
  m.resolver.mockReset();
  m.canal.mockResolvedValue('correo');
});

const DEL_FLUJO_DE_FOTOS = [
  'getKpis', 'getLiquidaciones', 'contarViajes', 'getLiquidacionesPorDia', 'getHechosSolos', 'getDineroObservadoPorTipo', 'getStatsPorOperador',
  'getValorAhorro', 'traerResumenCostoIaTenant', 'ultimasCorridas', 'colaRevision', 'listarTerminales', 'contarPorEstado', 'contarNoCoincide',
  'listarLiquidacionesExternas', 'leerFormatoFlota', 'leerTelefonosFlota', 'avisosDiscrepanciaDe',
] as const;

describe.each(['correo', 'whatsapp'] as const)('para nomina con el canal «%s»', (canal) => {
  beforeEach(() => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'nomina', userId: 'u-n' });
    m.canal.mockResolvedValue(canal);
  });

  it('ve la lista de desgloses (neto y renglones) y el total neto del mes de SU flota (un ?tenant= no lo cambia)', async () => {
    const el = await pedir({ tenant: 't-ajeno' });
    expect(el.type).toBe(MarcoLiquidaciones);
    expect(el.props.tenantId).toBe('t-1');
    expect(buscarEl(el, SeccionDesgloses)).not.toBeNull();
    // De la flota de la sesión, en una ventana de un mes.
    expect(m.totalNetoDeLaFlota).toHaveBeenCalledTimes(1);
    const [tenant, ventana] = m.totalNetoDeLaFlota.mock.calls[0] as unknown as [string, { desde: string; hasta: string }];
    expect(tenant).toBe('t-1');
    expect(ventana.desde < ventana.hasta).toBe(true);
    for (const [t] of m.listarDesgloses.mock.calls as unknown as Array<[string]>) expect(t).toBe('t-1');
  });

  it('no se le abre el flujo de fotos: ni KPIs, ni cola de firma, ni costos, ni formato, aunque lo pida por la URL', async () => {
    await pedir({ rev: 'todas', estado: 'por_revisar', ext_estado: 'error', vista: 'demo', tenant: 't-ajeno', rol: 'flota_admin' });
    for (const k of DEL_FLUJO_DE_FOTOS) expect(m[k] as ReturnType<typeof vi.fn>, k).not.toHaveBeenCalled();
  });

  it('no se le ofrecen acciones que su rol no tiene: ni subir archivos, ni exportar el CSV, ni el PDF', async () => {
    const el = await pedir({ des_det: '0b6f2c1e-7d3a-4c8e-9f10-123456789abc' });
    expect(buscarEl(el, SeccionCargas)).toBeNull();
    expect(JSON.stringify(el.props.acciones ?? null)).not.toContain('/api/export/');
    expect(buscarEl(el, PanelDetalleDesglose)?.props.hrefPdf).toBeNull();
  });
});

describe('para el dueño nada cambia', () => {
  it('con el canal en correo sigue devolviendo la lista de desgloses y SÍ lee sus datos', async () => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' });
    const el = await pedir();
    expect(buscarEl(el, SeccionDesgloses)).not.toBeNull();
    expect(buscarEl(el, SeccionCargas)).not.toBeNull();
    expect(m.canal).toHaveBeenCalled();
    expect(m.listarDesgloses).toHaveBeenCalled();
    // El total neto del mes es la vista de Nómina y RH: el dueño sigue con su pantalla de siempre.
    expect(m.totalNetoDeLaFlota).not.toHaveBeenCalled();
  });
});

describe('un rol que no ve la ruta rebota como siempre', () => {
  it('un encargado (operación, sin dinero) no abre Liquidaciones', async () => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'encargado', userId: 'u-e' });
    await expect(pedir()).rejects.toThrow('redirect:/dashboard');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// LAS DIEZ ACCIONES DE SERVIDOR: alcanzables por POST directo, así que se sacan de la pantalla del dueño (la que las trae como
// props), se cambia la sesión a `nomina` y se invocan. Fase 3: las tres de su agente (reenviar, liberar, buscar) llegan a su efecto;
// las siete que exigen administrar rechazan y NINGÚN efecto de ellas se ejecuta.
// ═══════════════════════════════════════════════════════════════════════════
const DE_SU_AGENTE = ['reenviarDesgloseExterno', 'liberarEnvioExterno', 'buscarFiltro'];
const DE_ADMINISTRAR = [
  'subirDesglosesExportados', 'subirContactosOperadores', 'reintentarExterna', 'subirLiquidacionesExternas', 'reenviarCopiaExterna',
  'reavisarExterna', 'guardarEstrategia',
];
const ACCIONES = [...DE_SU_AGENTE, ...DE_ADMINISTRAR];

function funciones(nodo: unknown, vistos = new Set<unknown>(), fuera: Array<(...a: unknown[]) => unknown> = []) {
  if (!nodo || typeof nodo !== 'object' || vistos.has(nodo) || typeof (nodo as { then?: unknown }).then === 'function') return fuera;
  vistos.add(nodo);
  const valores = Array.isArray(nodo) ? nodo : Object.values(nodo as object);
  for (const v of valores) {
    if (typeof v === 'function') { if (!fuera.includes(v as never)) fuera.push(v as never); } else funciones(v, vistos, fuera);
  }
  return fuera;
}

describe('las acciones de servidor con la sesión en nomina', () => {
  it('las diez existen; las de su agente operan y las de administrar rechazan sin efecto', async () => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' });
    const todas: Array<(...a: unknown[]) => unknown> = [];
    for (const canal of ['whatsapp', 'correo'] as const) {
      m.canal.mockResolvedValue(canal);
      // `des_det` abre el detalle de un desglose, que es donde la pantalla del dueño trae reenviar y liberar.
      funciones(await pedir({ des_det: '0b6f2c1e-7d3a-4c8e-9f10-123456789abc' }), new Set(), todas);
    }
    const acciones = todas.filter((f) => ACCIONES.includes(f.name));
    expect(new Set(acciones.map((f) => f.name))).toEqual(new Set(ACCIONES));

    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'nomina', userId: 'u-n' });
    for (const k of LECTORES) (m[k] as ReturnType<typeof vi.fn>).mockClear();
    for (const f of Object.values(m.efectos)) f.mockClear();
    const fd = new FormData();
    fd.set('id', '0b6f2c1e-7d3a-4c8e-9f10-123456789abc'); fd.set('a', 'todos'); fd.set('motivo', 'manual');
    for (const accion of acciones.filter((f) => DE_ADMINISTRAR.includes(f.name))) {
      let rechazo = false;
      try {
        const r = await (accion.length >= 2 ? accion({ ok: true }, fd) : accion.name === 'buscarFiltro' ? accion('operador', 'x') : accion(fd));
        rechazo = !!r && typeof r === 'object' && 'ok' in r && (r as { ok: boolean }).ok === false;
      } catch {
        rechazo = true;
      }
      expect(rechazo, `${accion.name} no rechazó a nomina`).toBe(true);
    }
    for (const [k, f] of Object.entries(m.efectos)) expect(f, k).not.toHaveBeenCalled();

    // Las de su agente sí llegan a su efecto (vuelven con un redirect al detalle, que en la prueba se lanza).
    const invocar = async (nombre: string) => {
      const f = acciones.find((a) => a.name === nombre)!;
      try { await (nombre === 'buscarFiltro' ? f('operador', 'x') : f(fd)); } catch { /* redirect de vuelta al detalle */ }
    };
    await invocar('reenviarDesgloseExterno');
    expect(m.efectos.reenviar).toHaveBeenCalledTimes(1);
    await invocar('liberarEnvioExterno');
    expect(m.efectos.liberar).toHaveBeenCalledTimes(1);
    await invocar('buscarFiltro');
    expect(m.buscarCatalogo).toHaveBeenCalledWith('t-1', 'operador', 'x');
  });
});

// Corregir y cancelar (mig. 1040): solo quien administra. Nómina no las ve, y tampoco puede invocarlas por POST directo.
describe('corregir y cancelar una bitácora', () => {
  const ID = '0b6f2c1e-7d3a-4c8e-9f10-123456789abc';
  const panelDe = async (rol: string) => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol, userId: 'u' });
    return buscarEl(await pedir({ des_det: ID }), PanelDetalleDesglose)!.props as unknown as {
      acciones: Record<string, ((fd: FormData) => Promise<void>) | undefined>; correccion: unknown;
    };
  };

  it('a Nómina no se le ofrecen ni se le lee la versión propuesta; al dueño sí', async () => {
    const n = await panelDe('nomina');
    expect(n.acciones.corregir).toBeUndefined();
    expect(n.acciones.cancelar).toBeUndefined();
    expect(n.correccion).toBeNull();
    const d = await panelDe('flota_admin');
    expect(d.acciones.corregir).toBeTypeOf('function');
    expect(d.acciones.cancelar).toBeTypeOf('function');
    expect(d.correccion).not.toBeNull();
  });
  it.each(['corregir', 'cancelar'])('«%s» con la sesión ya en nomina se rechaza en el servidor', async (accion) => {
    const { acciones } = await panelDe('flota_admin');
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'nomina', userId: 'u-n' });
    const fd = new FormData();
    fd.set('id', ID); fd.set('huella', 'h'); fd.set('motivo', 'un motivo');
    await expect(acciones[accion]!(fd)).rejects.toThrow(/redirect:.*r_solo_administra/);
  });
});
