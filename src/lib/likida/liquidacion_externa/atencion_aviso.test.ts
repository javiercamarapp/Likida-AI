import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  armarCorreoAtencion, avisarAtencionFlota, marcarExtraordinariasRecientes, procesarAtencion, recordarRetenidasFlota, MAX_LISTADAS_AVISO,
  type DependenciasAtencion,
} from './atencion_aviso';
import type { EventoAtencion, ResumenLiquidacionFila } from './repo_correo';
import type { BitacoraHistorial } from './atencion';

// El aviso al encargado y la marca de extraordinarias, con un doble en memoria (sin base ni proveedor de correo). Datos sintéticos.

const AHORA = new Date('2026-11-30T15:00:00Z');
const T = 'flota-sintetica';

const fila = (id: string, extra: Partial<ResumenLiquidacionFila> = {}): ResumenLiquidacionFila => ({
  id, claveExterna: `T1|B-${id}`, bitacora: `B-${id}`, operadorId: 'op-1', operadorNombre: `Operador ${id}`, numeroEmpleado: '9001',
  periodoDesde: '2026-11-20', periodoHasta: '2026-11-26', neto: -1234.56, moneda: 'MXN', creadoEn: '2026-11-30T10:00:00Z',
  retenidaMotivo: 'El neto es negativo.', poliza: 'P-1', tipoOperador: 'foraneo', unidad: 'U-1', ...extra,
});
const h = (id: string, total: number, creadoEn: string, conceptos = ['Sueldo']): BitacoraHistorial => ({
  id, operadorId: 'op-1', total, creadoEn, conceptos: conceptos.map((descripcion) => ({ descripcion })),
});

function doble(o: { retenidas?: ResumenLiquidacionFila[]; otras?: ResumenLiquidacionFila[]; destinatarios?: string[]; enviarFalla?: boolean } = {}) {
  const eventos: EventoAtencion[] = [];
  const correos: Array<{ para: string[]; asunto: string; texto: string; llave?: string }> = [];
  let n = 0;
  const d: DependenciasAtencion = {
    ahora: () => AHORA,
    recientes: async () => [],
    historial: async () => [],
    eventos: async (_t, acciones) => eventos.filter((e) => acciones.includes(String(e.detalle.accion))),
    registrarEvento: async (_t, id, tipo, detalle) => { eventos.push({ id: ++n, liquidacionId: id, tipo, detalle, creadoEn: AHORA.toISOString() }); },
    retenidas: async () => o.retenidas ?? [],
    resumen: async (_t, ids) => (o.otras ?? []).filter((r) => ids.includes(r.id)),
    destinatarios: async () => o.destinatarios ?? ['dueno@ejemplo.test', 'revisor.nomina@ejemplo.test'],
    enviar: async (para, correo, op) => {
      if (o.enviarFalla) return { ok: false, motivo: 'sin_configurar' };
      correos.push({ para, asunto: correo.asunto, texto: [correo.asunto, correo.avance, correo.titulo, ...correo.parrafos].join('\n'), llave: op.idempotencyKey });
      return { ok: true, id: `re_${correos.length}` };
    },
    enlaceBandeja: () => 'https://app.ejemplo.test/dashboard/agentes/liquidacion/atencion',
  };
  return { d, eventos, correos };
}

describe('el aviso al encargado', () => {
  it('UN correo por flota con las retenidas de la corrida, a los administradores y revisores; las que solo son extraordinarias no entran', async () => {
    const { d, eventos, correos } = doble({ retenidas: [fila('1'), fila('2', { operadorNombre: 'Ana Sintética' })], otras: [fila('3', { retenidaMotivo: null })] });
    eventos.push({ id: 99, liquidacionId: '3', tipo: 'aviso_oficina', detalle: { accion: 'marca_extraordinaria', motivos: ['concepto_nuevo'], conceptosNuevos: ['Bono'], previas: 4 }, creadoEn: AHORA.toISOString() });
    expect(await avisarAtencionFlota(T, d)).toEqual({ estado: 'enviado', bitacoras: 2, destinatarios: 2 });
    expect(correos).toHaveLength(1);
    expect(correos[0].para).toEqual(['dueno@ejemplo.test', 'revisor.nomina@ejemplo.test']);
    expect(correos[0].texto).toContain('B-1');
    expect(correos[0].texto).toContain('Ana Sintética');
    expect(correos[0].texto).toContain('Retenida: neto negativo');
    expect(correos[0].texto).not.toContain('Extraordinaria');
    // Cada bitácora avisada deja su evento.
    expect(eventos.filter((e) => e.detalle.accion === 'aviso_atencion').map((e) => e.liquidacionId).sort()).toEqual(['1', '2']);
  });

  it('con el plan en pausa no se intenta el correo ni se marca como avisada; al reactivarse, sale', async () => {
    const { d, eventos, correos } = doble({ retenidas: [fila('1')] });
    expect(await avisarAtencionFlota(T, { ...d, planDetenido: async () => true })).toEqual({ estado: 'plan_detenido', bitacoras: 1 });
    expect(correos).toEqual([]);
    expect(eventos).toEqual([]);
    expect(await avisarAtencionFlota(T, { ...d, planDetenido: async () => false })).toMatchObject({ estado: 'enviado', bitacoras: 1 });
  });

  it('SIN importes: ni el neto ni signos de dinero en el asunto o el cuerpo', async () => {
    const { d, correos } = doble({ retenidas: [fila('1', { neto: -98765.43 })] });
    await avisarAtencionFlota(T, d);
    expect(correos[0].texto).not.toMatch(/98[,.]?765|\$|MXN|USD/);
  });

  it('la segunda corrida NO repite: lo ya avisado no vuelve a salir; solo lo nuevo', async () => {
    const retenidas = [fila('1')];
    const { d, correos } = doble({ retenidas });
    await avisarAtencionFlota(T, d);
    expect(await avisarAtencionFlota(T, d)).toEqual({ estado: 'sin_pendientes' });
    expect(correos).toHaveLength(1);
    retenidas.push(fila('4'));
    await avisarAtencionFlota(T, d);
    expect(correos).toHaveLength(2);
    expect(correos[1].texto).toContain('B-4');
    expect(correos[1].texto).not.toContain('B-1 ');
  });

  it('no avisa lo ya decidido (liberada/descartada), lo viejo ni el histórico omitido', async () => {
    const { d, eventos, correos } = doble({
      retenidas: [
        fila('1'), fila('viejo', { creadoEn: '2026-11-01T00:00:00Z' }),
        fila('omitido', { retenidaMotivo: 'NO SE ENVÍA (histórico omitido): El neto es negativo.' }),
      ],
    });
    eventos.push({ id: 1, liquidacionId: '1', tipo: 'reintento_manual', detalle: { accion: 'atencion_descartar', nota: 'x' }, creadoEn: AHORA.toISOString() });
    expect(await avisarAtencionFlota(T, d)).toEqual({ estado: 'sin_pendientes' });
    expect(correos).toEqual([]);
  });

  it('sin destinatarios no manda nada ni marca como avisado (se reintenta cuando haya a quién)', async () => {
    const { d, eventos, correos } = doble({ retenidas: [fila('1')], destinatarios: [] });
    expect(await avisarAtencionFlota(T, d)).toEqual({ estado: 'sin_destinatarios', bitacoras: 1 });
    expect(correos).toEqual([]);
    expect(eventos).toEqual([]);
  });

  it('si el correo no sale, no se marca nada como avisado', async () => {
    const { d, eventos } = doble({ retenidas: [fila('1')], enviarFalla: true });
    expect(await avisarAtencionFlota(T, d)).toMatchObject({ estado: 'no_enviado' });
    expect(eventos).toEqual([]);
  });

  it('la llave de idempotencia depende del conjunto (un reintento del mismo conjunto no duplica el correo en el proveedor)', async () => {
    const a = doble({ retenidas: [fila('1'), fila('2')] });
    const b = doble({ retenidas: [fila('2'), fila('1')] });
    await avisarAtencionFlota(T, a.d);
    await avisarAtencionFlota(T, b.d);
    expect(a.correos[0].llave).toBe(b.correos[0].llave);
  });

  it('el correo lista hasta el tope y cuenta el resto', () => {
    const items = Array.from({ length: MAX_LISTADAS_AVISO + 5 }, (_, i) => ({ liquidacionId: String(i), bitacora: `B-${i}`, operador: null, motivos: [{ tipo: 'sin_poliza' as const }] }));
    const c = armarCorreoAtencion(items, 'https://x.test');
    expect(c.asunto).toContain(`${MAX_LISTADAS_AVISO + 5} bitácoras necesitan atención`);
    expect(c.parrafos.some((p) => p.includes('Y 5 más'))).toBe(true);
    expect(c.boton?.href).toBe('https://x.test');
  });
});

describe('la marca de extraordinaria', () => {
  it('marca lo reciente que pasa la regla, UNA vez (la segunda pasada no remarca)', async () => {
    const { d, eventos } = doble();
    d.recientes = async () => [{ ...h('nueva', 5000, '2026-11-30T09:00:00Z'), retenidaMotivo: null }];
    d.historial = async () => [h('a', 1000, '2026-11-01T00:00:00Z'), h('b', 1000, '2026-11-08T00:00:00Z'), h('c', 1000, '2026-11-15T00:00:00Z')];
    expect(await marcarExtraordinariasRecientes(T, d)).toEqual({ evaluadas: 1, marcadas: 1 });
    expect(eventos).toEqual([expect.objectContaining({ liquidacionId: 'nueva', tipo: 'aviso_oficina', detalle: expect.objectContaining({ accion: 'marca_extraordinaria', motivos: ['neto_alto'], previas: 3 }) })]);
    expect(await marcarExtraordinariasRecientes(T, d)).toEqual({ evaluadas: 1, marcadas: 0 });
    expect(eventos).toHaveLength(1);
  });

  it('lee el historial UNA vez para todos los operadores de lo reciente (no una consulta por bitácora)', async () => {
    const { d } = doble();
    d.recientes = async () => ['x', 'y', 'z'].map((id) => ({ ...h(id, 100, '2026-11-30T09:00:00Z'), retenidaMotivo: null }));
    const historial = vi.fn(async (_t: string, _ids: string[], _desde: string) => [] as BitacoraHistorial[]);
    d.historial = historial;
    await marcarExtraordinariasRecientes(T, d);
    expect(historial).toHaveBeenCalledTimes(1);
    expect(historial.mock.calls[0][1]).toEqual(['op-1']);
  });
});

describe('la fase del cron', () => {
  it('una flota que falla no tumba a las demás y el reloj se respeta', async () => {
    const { d } = doble({ retenidas: [fila('1')] });
    const retenidas = d.retenidas;
    d.retenidas = async (t) => { if (t === 'rota') throw new Error('caída'); return retenidas(t); };
    expect(await procesarAtencion(['rota', T], d)).toEqual({ flotas: 2, marcadas: 0, avisos: 1, errores: 1 });
    expect(await procesarAtencion([T, 'otra'], d, Date.now() - 1)).toEqual({ flotas: 0, marcadas: 0, avisos: 0, errores: 0, cortadasPorReloj: 2 });
  });
});

describe('el recordatorio semanal de retenidas sin decidir', () => {
  const DIA = 24 * 3600_000;
  const hace = (dias: number) => new Date(AHORA.getTime() - dias * DIA).toISOString();
  function montar(retenidas: ResumenLiquidacionFila[], extra: Partial<DependenciasAtencion> = {}) {
    const x = doble({ retenidas });
    let ahora = AHORA;
    Object.assign(x.d, {
      ahora: () => ahora, recordatorioActivo: async () => true,
      eventos: async (_t: string, acciones: readonly string[], desde?: string) => x.eventos.filter((e) => acciones.includes(String(e.detalle.accion)) && (!desde || e.creadoEn >= desde)),
      registrarEvento: async (_t: string, id: string, tipo: string, detalle: Record<string, unknown>) => { x.eventos.push({ id: x.eventos.length, liquidacionId: id, tipo, detalle, creadoEn: ahora.toISOString() }); },
    } satisfies Partial<DependenciasAtencion>, extra);
    return { ...x, avanzar: (dias: number) => { ahora = new Date(ahora.getTime() + dias * DIA); } };
  }

  it('agrupa en UN correo las de más de 3 días, las más viejas primero y sin importes; las recientes no entran', async () => {
    const m = montar([fila('nueva', { creadoEn: hace(2) }), fila('1', { creadoEn: hace(4) }), fila('2', { creadoEn: hace(9) })]);
    expect(await recordarRetenidasFlota(T, m.d)).toEqual({ estado: 'enviado', bitacoras: 2, destinatarios: 2 });
    expect(m.correos).toHaveLength(1);
    expect(m.correos[0].texto.indexOf('B-2')).toBeLessThan(m.correos[0].texto.indexOf('B-1'));
    expect(m.correos[0].texto).not.toMatch(/B-nueva|1[,.]?234|\$|MXN/);
  });
  it('una vez por semana: a los 6 días no, a los 8 sí', async () => {
    const m = montar([fila('1', { creadoEn: hace(4) })]);
    await recordarRetenidasFlota(T, m.d);
    m.avanzar(6);
    expect(await recordarRetenidasFlota(T, m.d)).toEqual({ estado: 'ya_recordado' });
    m.avanzar(2);
    expect(await recordarRetenidasFlota(T, m.d)).toMatchObject({ estado: 'enviado' });
    expect(m.correos).toHaveLength(2);
  });
  it('no entran las decididas ni el histórico; una «pendiente con nota» sí', async () => {
    const m = montar([fila('1', { creadoEn: hace(5) }), fila('2', { creadoEn: hace(5) }), fila('3', { creadoEn: hace(5), retenidaMotivo: 'NO SE ENVÍA (histórico omitido): x' })]);
    m.eventos.push({ id: 90, liquidacionId: '1', tipo: 'reintento_manual', detalle: { accion: 'atencion_descartar' }, creadoEn: hace(4) });
    m.eventos.push({ id: 91, liquidacionId: '2', tipo: 'reintento_manual', detalle: { accion: 'atencion_pendiente', nota: 'x' }, creadoEn: hace(4) });
    expect(await recordarRetenidasFlota(T, m.d)).toMatchObject({ estado: 'enviado', bitacoras: 1 });
    expect(m.correos[0].texto).toContain('B-2');
  });
  it('no sale antes de las 8:00 de México, ni con el envío apagado; si el correo falla no se marca', async () => {
    const vieja = [fila('1', { creadoEn: hace(5) })];
    expect(await recordarRetenidasFlota(T, montar(vieja, { ahora: () => new Date('2026-11-30T13:59:00Z') }).d)).toEqual({ estado: 'no_aplica' });
    expect(await recordarRetenidasFlota(T, montar(vieja, { recordatorioActivo: async () => false }).d)).toEqual({ estado: 'no_aplica' });
    const m = montar(vieja, { enviar: async () => ({ ok: false, motivo: 'sin_configurar' }) });
    expect(await recordarRetenidasFlota(T, m.d)).toMatchObject({ estado: 'no_enviado' });
    expect(m.eventos).toEqual([]);
  });
  it('con el plan en pausa la fase no intenta NINGÚN correo ni marca nada; si el plan no se puede leer, sí intenta', async () => {
    const cancelaciones = vi.fn(async () => {}); const corridaSinEnvios = vi.fn(async () => {});
    const m = montar([fila('1', { creadoEn: hace(5) })], { cancelaciones, corridaSinEnvios, planDetenido: async () => true });
    expect(await procesarAtencion([T], m.d)).toMatchObject({ flotas: 1, avisos: 0, errores: 0 });
    expect(m.correos).toEqual([]);
    expect(m.eventos).toEqual([]);
    expect(cancelaciones).not.toHaveBeenCalled();
    expect(corridaSinEnvios).not.toHaveBeenCalled();
    const n = montar([], { cancelaciones, corridaSinEnvios, planDetenido: async () => { throw new Error('sin base'); } });
    await procesarAtencion([T], n.d);
    expect(cancelaciones).toHaveBeenCalledTimes(1);
    expect(corridaSinEnvios).toHaveBeenCalledTimes(1);
  });
  it('la fase lo corre junto con el aviso de cancelación, y que uno falle no tumba al otro', async () => {
    const cancelaciones = vi.fn(async () => { throw new Error('x'); });
    const m = montar([fila('1', { creadoEn: hace(5) })], { cancelaciones });
    expect(await procesarAtencion([T], m.d)).toMatchObject({ flotas: 1, errores: 0 });
    expect(cancelaciones).toHaveBeenCalledWith(T);
    expect(m.eventos.some((e) => e.detalle.accion === 'recordatorio_atencion')).toBe(true);
  });
});
