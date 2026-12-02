import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { logger } from '@/lib/logger';
import {
  procesarEntregasCorreo, avisarCorridaSinEnvios, armarCopiaLoteRh, REMITENTE_LOTE_RH,
  type DependenciasEntregaCorreo, type ContextoLiquidacion,
} from './entrega_correo';
import { bloqueCorrida, huellaCorrida, resumirCorrida, MAX_BITACORAS_POR_MOTIVO, type ResumenCorrida } from './resumen_corrida';
import { procesarAtencion, type DependenciasAtencion } from './atencion_aviso';
import { CONFIG_CORREO_POR_DEFECTO, type ConfigCorreo, type EntregaCorreo } from './repo_correo';
import type { ResultadoEnvio } from '@/lib/correo/enviar';

// ═══════════════════════════════════════════════════════════════════════════
// LA COPIA DEL LOTE A LA OFICINA DICE QUÉ LLEGÓ, QUÉ SALIÓ Y QUÉ QUEDÓ RETENIDO (1-dic-2026). Datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const TENANT = '11111111-1111-4111-8111-111111111111';
const BYTES = new Uint8Array([80, 75, 3, 4, 9, 9, 9]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const AHORA = new Date('2026-12-01T20:30:00.000Z');
const HACE_20_MIN = new Date(AHORA.getTime() - 20 * 60_000).toISOString();

const rh = (n: number): EntregaCorreo => ({
  id: `e-${n}`, tenantId: TENANT, liquidacionExternaId: `liq-${n}`, generacion: 1, rol: 'rh', correo: 'nomina.prueba@ejemplo.test',
  estado: 'enviando', intentos: 0, proximoIntentoEn: HACE_20_MIN, claimToken: `tok-${n}`, claimExpiraEn: null,
  resendId: null, ultimoError: null, disparo: 'auto', xlsxRuta: `${TENANT}/externas/${n}.xlsx`, xlsxSha256: SHA,
  enviadaEn: null, entregadaEn: null, rebotadaEn: null, creadaEn: HACE_20_MIN,
});
const ctxDe = (liq: string): ContextoLiquidacion => {
  const n = Number(liq.replace('liq-', ''));
  return { claveExterna: `BIT-${9000 + n}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: String(9000 + n), operadorNombre: `OPERADOR ${n}` };
};

const bitacoras = (desde: number, n: number): string[] => Array.from({ length: n }, (_, i) => String(desde + i));
const RESUMEN_44: ResumenCorrida = {
  recibidasHoy: 44, totalRetenidas: 18, ancla: 'liq-100',
  retenidas: [
    { motivo: 'Tipo de operador sin regla (rabon)', n: 18, bitacoras: bitacoras(8001, 18) },
    { motivo: 'Neto negativo', n: 1, bitacoras: ['8001'] },
  ],
};

function montar(cola: EntregaCorreo[], extra: Partial<DependenciasEntregaCorreo> = {}, config: Partial<ConfigCorreo> = {}, resultado: ResultadoEnvio = { ok: true, id: 're_x' }) {
  const envios: Array<{ para: string | string[]; asunto: string; parrafos: string[]; op: Parameters<DependenciasEntregaCorreo['enviar']>[2] }> = [];
  const eventos: Array<{ liq: string; detalle: Record<string, unknown> }> = [];
  const deps: DependenciasEntregaCorreo = {
    ahora: () => AHORA,
    enviar: async (para, correo, op) => { envios.push({ para, asunto: correo.asunto, parrafos: correo.parrafos, op }); return resultado; },
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'buzon@ejemplo.test', ...config }),
    reclamar: async (limite) => cola.slice(0, limite),
    leerContexto: async (_t, liq) => ctxDe(liq),
    descargarXlsx: async () => BYTES,
    marcarEnviada: async () => true,
    marcarFallida: async () => true,
    reprogramar: async () => true,
    liquidacionEnviada: async () => true,
    registrarEvento: async (_t, liq, _tipo, detalle) => { eventos.push({ liq, detalle: detalle ?? {} }); },
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    agruparRh: true,
    ...extra,
  };
  return { deps, envios, eventos };
}
const copiaDe = <T extends { op: { adjuntos?: unknown[] } }>(xs: T[]): T | undefined => xs.find((x) => (x.op.adjuntos ?? []).length === 0);

beforeEach(() => vi.clearAllMocks());

describe('resumirCorrida / bloqueCorrida (puros)', () => {
  it('agrupa por motivo con conteo, cuenta cada bitácora una vez y no lleva importes', () => {
    const r = resumirCorrida([
      { id: 'a', bitacora: '8002', retenidaMotivo: 'No hay regla de envío para operadores de tipo rabon.' },
      { id: 'b', bitacora: '8001', retenidaMotivo: 'El neto es negativo. No hay regla de envío para operadores de tipo rabon.' },
      { id: 'c', bitacora: '8003', retenidaMotivo: null },
      { id: 'd', bitacora: '7000', retenidaMotivo: 'NO SE ENVÍA (histórico omitido): No hay regla de envío para operadores de tipo rabon.' },
    ], 1);
    expect(r.recibidasHoy).toBe(3);
    expect(r.totalRetenidas).toBe(2);
    expect(r.enviadasHoy).toBe(1);
    expect(r.retenidas).toEqual([
      { motivo: 'Tipo de operador sin regla (rabon)', n: 2, bitacoras: ['8001', '8002'] },
      { motivo: 'Neto negativo', n: 1, bitacoras: ['8001'] },
    ]);
    const texto = bloqueCorrida(r, 1).join('\n');
    expect(texto).toContain('Recibidas del TMS: 3 · Enviadas: 1 · Retenidas: 2');
    expect(texto).not.toMatch(/\$|\d,\d{3}\.\d{2}/);
  });

  it('lista máx. 20 bitácoras por motivo y cuenta el resto', () => {
    const lineas = bloqueCorrida({ recibidasHoy: 30, totalRetenidas: 25, retenidas: [{ motivo: 'Tipo de operador sin regla (rabon)', n: 25, bitacoras: bitacoras(1, 25) }] }, 5);
    const motivo = lineas.find((l) => l.startsWith('Tipo de operador'))!;
    expect(motivo).toContain(`(${bitacoras(1, MAX_BITACORAS_POR_MOTIVO).join(', ')} …y 5 más)`);
    expect(motivo).not.toContain('21,');
    expect(lineas[0]).toBe('Recibidas del TMS: 30 · Enviadas: 5 · Retenidas: 25');
    expect(lineas.at(-1)).toContain('Necesitan atención');
    expect(lineas.at(-1)).toContain('/dashboard/agentes/liquidacion/atencion');
  });
});

describe('la copia del lote lleva el bloque de la corrida', () => {
  it('44 recibidas, 2 enviadas, 18 retenidas por «rabon»: el bloque sale en la copia, no en el correo a RH', async () => {
    const m = montar([rh(1), rh(2)], { resumenRetenidas: async () => ({ ...RESUMEN_44, enviadasHoy: 2 }) });
    await procesarEntregasCorreo(m.deps);
    const copia = copiaDe(m.envios)!;
    expect(copia.para).toEqual([REMITENTE_LOTE_RH]);
    expect(copia.parrafos).toContain('Recibidas del TMS: 44 · Enviadas: 2 · Retenidas: 18');
    const linea = copia.parrafos.find((p) => p.startsWith('Tipo de operador sin regla (rabon): 18'))!;
    expect(linea).toContain('8001, 8002');
    expect(copia.parrafos.some((p) => p.startsWith('Neto negativo: 1 (8001)'))).toBe(true);
    expect(copia.parrafos.some((p) => p.includes('Necesitan atención') && p.includes('/dashboard/agentes/liquidacion/atencion'))).toBe(true);
    expect(copia.parrafos.join(' ')).not.toMatch(/\$/);
    const nomina = m.envios.find((x) => (x.op.adjuntos ?? []).length > 0)!;
    expect(nomina.parrafos.join(' ')).not.toContain('Recibidas del TMS');
  });

  it('sin retenidas: «Retenidas: 0» y ni motivos ni enlace; «Enviadas» toma lo que salió en este envío si el conteo no llegó', async () => {
    const m = montar([rh(1), rh(2), rh(3)], { resumenRetenidas: async () => ({ recibidasHoy: 3, retenidas: [] }) });
    await procesarEntregasCorreo(m.deps);
    const copia = copiaDe(m.envios)!;
    expect(copia.parrafos).toContain('Recibidas del TMS: 3 · Enviadas: 3 · Retenidas: 0');
    expect(copia.parrafos.some((p) => p.includes('Necesitan atención'))).toBe(false);
  });

  it('la lectura falla: la copia sale igual SIN el bloque, el correo a RH no se afecta y queda un warn', async () => {
    const m = montar([rh(1), rh(2)], { resumenRetenidas: async () => { throw new Error('base caída'); } });
    const r = await procesarEntregasCorreo(m.deps);
    expect(r).toMatchObject({ enviadas: 2, correosLote: 1, errores: 0 });
    const copia = copiaDe(m.envios)!;
    expect(copia.parrafos.some((p) => p.startsWith('Recibidas del TMS'))).toBe(false);
    expect(copia.asunto.startsWith('[Copia] ')).toBe(true);
    expect(logger.warn).toHaveBeenCalledWith('liqcorreo.copia_sin_resumen', expect.objectContaining({ tenant: TENANT }));
  });

  it('armarCopiaLoteRh sin bloque conserva el texto de siempre', () => {
    const c = armarCopiaLoteRh({ asunto: 'A', avance: 'a', titulo: 't', porQueLoRecibes: 'prueba', parrafos: ['Van adjuntos 1 desglose', 'otro'] }, 2);
    expect(c.parrafos).toEqual(['Copia sin adjuntos: los archivos de Excel salieron a 2 buzones de nómina o RH.', 'otro']);
  });
});

describe('corrida con SOLO retenidas y cero enviadas', () => {
  /** El estado que dejan el evento y la lectura de eventos entre pasadas (lo que haría la base). */
  function conMemoria(resumen: () => ResumenCorrida, extra: Partial<DependenciasEntregaCorreo> = {}) {
    const huellas: string[] = [];
    const m = montar([], {
      resumenRetenidas: async () => resumen(),
      avisosCorridaDesde: async () => [...huellas],
      masNuevaRhEnCola: async () => null,
      ...extra,
    });
    const registrar = m.deps.registrarEvento;
    m.deps.registrarEvento = async (t, liq, tipo, detalle) => { huellas.push(String(detalle?.huella)); return registrar(t, liq, tipo, detalle); };
    return m;
  }
  const SOLO_RETENIDAS = (): ResumenCorrida => ({ ...RESUMEN_44, enviadasHoy: 0 });

  it('avisa a ventas@ UNA vez con el bloque y no lo repite en la pasada siguiente', async () => {
    const m = conMemoria(SOLO_RETENIDAS);
    expect(await avisarCorridaSinEnvios(TENANT, m.deps)).toEqual({ estado: 'enviado', retenidas: 18 });
    expect(m.envios).toHaveLength(1);
    expect(m.envios[0]!.para).toEqual([REMITENTE_LOTE_RH]);
    expect(m.envios[0]!.parrafos).toContain('Recibidas del TMS: 44 · Enviadas: 0 · Retenidas: 18');
    expect(m.envios[0]!.op.idempotencyKey).toMatch(/^liqcorrida:2026-12-01:[0-9a-f]{32}$/);
    expect(m.eventos).toEqual([{ liq: 'liq-100', detalle: expect.objectContaining({ accion: 'copia_corrida' }) }]);
    // La pasada de 5 minutos después, con el mismo contenido: nada.
    expect(await avisarCorridaSinEnvios(TENANT, m.deps)).toEqual({ estado: 'ya_avisada' });
    expect(m.envios).toHaveLength(1);
  });

  it('si el contenido cambia (llega otra retenida) vuelve a avisar, con otra llave', async () => {
    let r: ResumenCorrida = SOLO_RETENIDAS();
    const m = conMemoria(() => r);
    await avisarCorridaSinEnvios(TENANT, m.deps);
    r = { ...r, recibidasHoy: 45, totalRetenidas: 19, retenidas: [{ ...r.retenidas[0]!, n: 19, bitacoras: [...r.retenidas[0]!.bitacoras, '8099'] }, r.retenidas[1]!] };
    expect((await avisarCorridaSinEnvios(TENANT, m.deps)).estado).toBe('enviado');
    expect(m.envios).toHaveLength(2);
    expect(m.envios[1]!.op.idempotencyKey).not.toBe(m.envios[0]!.op.idempotencyKey);
    expect(huellaCorrida(TENANT, '2026-12-01', r, 0)).toBe(String(m.eventos[1]!.detalle.huella));
  });

  it('no avisa si hoy ya salió algo a RH (lo cubre la copia del lote), si no hay retenidas o si hay entregas esperando en la cola', async () => {
    expect((await avisarCorridaSinEnvios(TENANT, conMemoria(() => ({ ...SOLO_RETENIDAS(), enviadasHoy: 26 })).deps)).estado).toBe('no_aplica');
    expect((await avisarCorridaSinEnvios(TENANT, conMemoria(() => ({ recibidasHoy: 5, retenidas: [], enviadasHoy: 0 })).deps)).estado).toBe('no_aplica');
    expect((await avisarCorridaSinEnvios(TENANT, conMemoria(SOLO_RETENIDAS, { masNuevaRhEnCola: async () => HACE_20_MIN }).deps)).estado).toBe('no_aplica');
    // Sin saber cuántas salieron (el conteo falló) tampoco se arriesga a decir «0 enviadas».
    expect((await avisarCorridaSinEnvios(TENANT, conMemoria(() => ({ ...SOLO_RETENIDAS(), enviadasHoy: undefined })).deps)).estado).toBe('no_aplica');
  });

  it('flota apagada o solo WhatsApp: no avisa; lectura que falla: no avisa y deja un warn', async () => {
    const apagada = montar([], { resumenRetenidas: async () => SOLO_RETENIDAS(), avisosCorridaDesde: async () => [] }, { activa: false });
    expect((await avisarCorridaSinEnvios(TENANT, apagada.deps)).estado).toBe('no_aplica');
    const wa = montar([], { resumenRetenidas: async () => SOLO_RETENIDAS(), avisosCorridaDesde: async () => [] }, { canal: 'whatsapp' });
    expect((await avisarCorridaSinEnvios(TENANT, wa.deps)).estado).toBe('no_aplica');
    const rota = montar([], { resumenRetenidas: async () => { throw new Error('base caída'); }, avisosCorridaDesde: async () => [] });
    expect((await avisarCorridaSinEnvios(TENANT, rota.deps)).estado).toBe('no_aplica');
    expect(rota.envios).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('liqcorreo.copia_sin_resumen', expect.anything());
  });

  it('si el correo no salió no se recuerda: la siguiente pasada lo reintenta', async () => {
    const m = conMemoria(SOLO_RETENIDAS);
    let falla = true;
    const enviar = m.deps.enviar;
    m.deps.enviar = async (...a) => (falla ? { ok: false, motivo: 'red' } as ResultadoEnvio : enviar(...a));
    expect((await avisarCorridaSinEnvios(TENANT, m.deps)).estado).toBe('no_enviado');
    expect(m.eventos).toEqual([]);
    falla = false;
    expect((await avisarCorridaSinEnvios(TENANT, m.deps)).estado).toBe('enviado');
  });

  it('el cron de «Necesitan atención» lo dispara por flota y un fallo suyo no cuenta como error de la flota', async () => {
    const corridaSinEnvios = vi.fn(async () => { throw new Error('boom'); });
    const deps: DependenciasAtencion = {
      ahora: () => AHORA, recientes: async () => [], historial: async () => [], eventos: async () => [], registrarEvento: async () => undefined,
      retenidas: async () => [], resumen: async () => [], destinatarios: async () => [], enviar: async () => ({ ok: true, id: 'x' }),
      enlaceBandeja: () => 'https://ejemplo.test/atencion', corridaSinEnvios,
    };
    const r = await procesarAtencion([TENANT], deps);
    expect(corridaSinEnvios).toHaveBeenCalledWith(TENANT);
    expect(r).toMatchObject({ flotas: 1, errores: 0 });
    expect(logger.warn).toHaveBeenCalledWith('liqext.corrida_sin_envios_fallo', expect.objectContaining({ tenantId: TENANT }));
  });
});
