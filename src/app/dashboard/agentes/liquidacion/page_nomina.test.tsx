import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// LA PÁGINA DEL AGENTE DE LIQUIDACIONES PARA EL ROL `nomina` (0949).
//
// Con espías en TODA la capa de datos de la pantalla del dueño (KPIs, liquidaciones, cola, desgloses, excepciones, configuración,
// formato, corridas, costos...). Fase 3 (roles por agente, D1/D5): en el canal de fotos (WhatsApp) `nomina` sigue viendo SOLO conteos
// y no toca nada más que el canal; con el canal de correo ve los desgloses (neto y renglones) y el total neto del mes. Opera lo de su
// agente (reenviar, liberar, buscar en el catálogo) y NADA de lo que exige administrar.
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
    contarParaInsights: vi.fn(async () => ({ ok: true, valor: { desgloses: 0, entregasPorEstado: {}, excepcionesAbiertas: 0 } })),
    listarExcepciones: vi.fn(async () => ({ ok: true, valor: [] })),
    contarDesglosesEnviadosRhDesde: vi.fn(async () => 0), contarExcepcionesAbiertasPorTipo: vi.fn(async () => ({})),
    totalNetoDeLaFlota: vi.fn(async () => []),
    contarParaNomina: vi.fn(async () => ({ recibidosHoy: 1, enviados: 2, entregados: 3, rebotados: 4, retenidos: 5, sinPoliza: 6 })),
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
vi.mock('@/lib/likida/liquidacion_externa/repo', () => ({
  contarPorEstado: m.contarPorEstado, contarNoCoincide: m.contarNoCoincide, avisosDiscrepanciaDe: m.avisosDiscrepanciaDe,
  listarLiquidacionesExternas: m.listarLiquidacionesExternas, leerFormatoFlota: m.leerFormatoFlota, leerTelefonosFlota: m.leerTelefonosFlota, leerPorId: m.leerPorId,
  contarParaNomina: m.contarParaNomina,
}));
vi.mock('@/lib/likida/liquidacion_externa/servicio', () => ({
  reintentarLiquidacionExterna: m.efectos.reintentar, reenviarCopiaAJefe: m.efectos.copia, reavisarDiscrepancia: m.efectos.reavisar,
  canalDeEntregaPorOmision: m.canal,
}));
vi.mock('@/lib/likida/liquidacion_externa/reenvio_correo', () => ({ reenviarDesglose: m.efectos.reenviar }));
vi.mock('@/lib/likida/liquidacion_externa/importar_archivo', () => ({ importarLiquidacionesDeArchivo: m.efectos.importar }));
vi.mock('@/lib/likida/liquidacion_externa/repo_correo', () => ({
  leerConfigCorreo: m.leerConfigCorreo, listarDesgloses: m.listarDesgloses, entregasDe: m.entregasDe,
  contarParaInsights: m.contarParaInsights, listarExcepciones: m.listarExcepciones,
  contarDesglosesEnviadosRhDesde: m.contarDesglosesEnviadosRhDesde, contarExcepcionesAbiertasPorTipo: m.contarExcepcionesAbiertasPorTipo,
  totalNetoDeLaFlota: m.totalNetoDeLaFlota,
}));
vi.mock('@/app/api/v1/_comun', () => ({ decodificarCursor: () => null, codificarCursor: () => 'x' }));
vi.mock('../seccion-notificaciones', () => ({ SeccionNotificaciones: () => null }));
vi.mock('../ficha-corridas', () => ({ FichaCorridas: () => null }));
vi.mock('../estrategia-forma', () => ({ FormaEstrategiaLiquidacion: () => null }));

import PaginaAgenteLiquidacion from './page';
import { PaginaConteosNomina } from './conteos-nomina';
import { VistaDesgloses } from './desgloses';
import type { ReactElement } from 'react';

const pedir = async (sp: Record<string, string> = {}) =>
  (await PaginaAgenteLiquidacion({ searchParams: Promise.resolve(sp) })) as ReactElement<Record<string, unknown>>;

const LECTORES = [
  'getKpis', 'getLiquidaciones', 'contarViajes', 'getLiquidacionesPorDia', 'getHechosSolos', 'getDineroObservadoPorTipo', 'getStatsPorOperador',
  'getValorAhorro', 'getConfig', 'traerResumenCostoIaTenant', 'ultimasCorridas', 'colaRevision', 'listarTerminales', 'buscarCatalogo',
  'contarPorEstado', 'contarNoCoincide', 'listarLiquidacionesExternas', 'leerFormatoFlota', 'leerTelefonosFlota', 'leerPorId',
  'avisosDiscrepanciaDe', 'leerConfigCorreo', 'listarDesgloses', 'entregasDe', 'contarParaInsights', 'listarExcepciones', 'contarDesglosesEnviadosRhDesde', 'contarExcepcionesAbiertasPorTipo', 'leerFlash', 'canal',
] as const;

beforeEach(() => {
  for (const k of LECTORES) (m[k] as ReturnType<typeof vi.fn>).mockClear();
  m.contarParaNomina.mockClear();
  m.totalNetoDeLaFlota.mockClear();
  m.resolver.mockReset();
  m.canal.mockResolvedValue('correo');
});

describe('para nomina con el canal de fotos (WhatsApp)', () => {
  beforeEach(() => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'nomina', userId: 'u-n' });
    m.canal.mockResolvedValue('whatsapp');
  });
  const SIN_CANAL = LECTORES.filter((k) => k !== 'canal');

  it('devuelve la vista de conteos', async () => {
    const el = await pedir();
    expect(el.type).toBe(PaginaConteosNomina);
    expect(el.props.tenantId).toBe('t-1');
  });

  it('lo único que lee es el canal: ni KPIs, ni cola, ni desgloses, ni formato, ni costos, ni flash', async () => {
    await pedir();
    expect(m.canal).toHaveBeenCalled();
    for (const k of SIN_CANAL) expect(m[k] as ReturnType<typeof vi.fn>, k).not.toHaveBeenCalled();
    expect(m.totalNetoDeLaFlota).not.toHaveBeenCalled();
  });

  it('los parámetros de la URL no abren nada más: ni el detalle de un desglose, ni los filtros, ni la cola', async () => {
    const el = await pedir({
      des_det: '0b6f2c1e-7d3a-4c8e-9f10-123456789abc', des_estado: 'retenido', des_cursor: 'x', rev: 'todas', estado: 'por_revisar',
      ext_estado: 'error', vista: 'demo', tenant: 't-ajeno', rol: 'flota_admin',
    });
    expect(el.type).toBe(PaginaConteosNomina);
    for (const k of SIN_CANAL) expect(m[k] as ReturnType<typeof vi.fn>, k).not.toHaveBeenCalled();
  });

  it('el tenant de la vista es SOLO el de la sesión (un ?tenant= no lo cambia)', async () => {
    const el = await pedir({ tenant: 't-ajeno' });
    expect(el.props.tenantId).toBe('t-1');
  });
});

describe('para nomina con el canal de correo (Fase 3, D1/D5)', () => {
  beforeEach(() => m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'nomina', userId: 'u-n' }));

  it('ve la lista de desgloses (neto y renglones) y el total neto del mes de SU flota', async () => {
    const el = await pedir({ tenant: 't-ajeno' });
    expect(el.type).toBe(VistaDesgloses);
    // El total neto se pide ya en la frase (el Bloque lo espera): de la flota de la sesión, en una ventana de un mes.
    expect(m.totalNetoDeLaFlota).toHaveBeenCalledTimes(1);
    const [tenant, ventana] = m.totalNetoDeLaFlota.mock.calls[0] as unknown as [string, { desde: string; hasta: string }];
    expect(tenant).toBe('t-1');
    expect(ventana.desde < ventana.hasta).toBe(true);
    // Lo del flujo de fotos (KPIs, cola, costos) no se lee.
    for (const k of ['getKpis', 'colaRevision', 'traerResumenCostoIaTenant'] as const) expect(m[k], k).not.toHaveBeenCalled();
  });
});

describe('para el dueño nada cambia', () => {
  it('con el canal en correo sigue devolviendo la lista de desgloses y SÍ lee sus datos', async () => {
    m.resolver.mockResolvedValue({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' });
    const el = await pedir();
    expect(el.type).toBe(VistaDesgloses);
    expect(m.canal).toHaveBeenCalled();
    expect(m.contarParaInsights).toHaveBeenCalled();
    expect(m.contarParaNomina).not.toHaveBeenCalled();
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
