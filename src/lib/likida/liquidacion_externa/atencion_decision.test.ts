import { describe, it, expect, vi } from 'vitest';
import { decidirAtencion, liberarSinReglaEnBloque, limpiarNota, MOTIVO_OMISION_DESCARTE, type DependenciasDecision } from './atencion_decision';
import type { LiquidacionExterna } from './repo';
import type { Desglose, Excepcion } from './repo_correo';
import { liberarEnvio, type DependenciasLiberar } from './liberar_envio';
import type { ItemAtencion } from './atencion';

// Decisiones de «Necesitan atención» con dependencias inyectadas (sin base). Datos sintéticos.

const T = 'tenant-sintetico';
const LIQ = '0b6f2c1e-7d3a-4c8e-9f10-123456789abc';
const liq = { id: LIQ, claveExterna: 'T1|B-0001', operadorId: 'op-1', periodoHasta: '2026-10-07', huella: 'a'.repeat(64) } as unknown as LiquidacionExterna;
const desglose = (retenidaMotivo: string | null): Desglose => ({ retenidaMotivo, poliza: 'P-1' } as unknown as Desglose);
const excepcion = (extra: Partial<Excepcion> = {}): Excepcion => ({
  id: 7, claveExterna: 'T1|B-0007', tipo: 'operador_no_encontrado', detalle: { bitacora: 'B-0007', motivo: 'no_existe' },
  primeraVez: '2026-10-11T00:00:00Z', ultimaVez: '2026-10-11T00:00:00Z', resueltaEn: null, ...extra,
});

function deps(o: { retenida?: string | null; eventos?: Array<{ detalle: Record<string, unknown>; creadoEn: string }>; exc?: Excepcion | null } = {}) {
  const log = { liberar: [] as unknown[], eventos: [] as Array<{ id: string; detalle: Record<string, unknown> }>, omitidas: [] as unknown[], resueltas: [] as number[], anotadas: [] as unknown[] };
  const d: DependenciasDecision = {
    leerLiquidacion: async (_t, id) => (id === LIQ ? liq : null),
    leerDesglose: async () => ({ desglose: desglose(o.retenida === undefined ? 'El neto es negativo.' : o.retenida) }),
    eventos: async () => o.eventos ?? [],
    liberar: async (_t, id, actor) => { log.liberar.push({ id, actor }); return { estado: 'liberado', entregas: 3, roles: ['operador', 'coordinador', 'rh'] }; },
    registrarEvento: async (_t, id, _tipo, detalle) => { log.eventos.push({ id, detalle }); },
    excepcionesAbiertas: async () => [excepcion({ id: 70, tipo: 'neto_negativo' }), excepcion({ id: 71, tipo: 'operador_sin_correo' })],
    resolverExcepcion: async (_t, id) => { log.resueltas.push(id); return true; },
    omitirPendientes: async (_t, ids, motivo) => { log.omitidas.push({ ids, motivo }); return 2; },
    leerExcepcion: async () => (o.exc === undefined ? excepcion() : o.exc),
    anotarDecisionExcepcion: async (_t, x, decision, cerrar) => { log.anotadas.push({ id: x.id, decision, cerrar }); return true; },
    ahora: () => new Date('2026-11-30T12:00:00Z'),
  };
  return { d, log };
}

const ADMIN = { userId: 'u-admin', rol: 'flota_admin' };
const NOMINA = { userId: 'u-nomina', rol: 'nomina' };
const CONTADOR = { userId: 'u-cont', rol: 'contador' };

describe('permisos', () => {
  it('el contador y el encargado NO deciden: nada se escribe', async () => {
    for (const actor of [CONTADOR, { userId: 'u', rol: 'encargado' }, { userId: 'u', rol: '' }]) {
      const { d, log } = deps();
      expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'descartar', actor, 'motivo', d)).toEqual({ estado: 'rechazado', motivo: 'sin_permiso' });
      expect(log.eventos).toEqual([]);
      expect(log.omitidas).toEqual([]);
    }
  });

  it('el dueño y Nómina y RH sí deciden', async () => {
    for (const actor of [ADMIN, NOMINA, { userId: 'u', rol: 'superadmin' }]) {
      const { d } = deps();
      expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'pendiente', actor, 'Lo reviso con el coordinador', d)).toEqual({ estado: 'ok', accion: 'pendiente' });
    }
  });

  it('liberarEnvio acepta a Nómina y RH y sigue rechazando al contador', async () => {
    const base: DependenciasLiberar = {
      leerLiquidacion: async () => null, leerDesglose: async () => null, leerConfig: async () => null, leerContacto: async () => null,
      leerCoordinador: async () => null, entregas: async () => null, excepcionesAbiertas: async () => null, insertarEntregas: async () => 0,
      liberarRetencion: async () => false, resolverExcepcion: async () => false, registrarEvento: async () => {}, ahora: () => new Date(),
    };
    expect(await liberarEnvio(T, LIQ, CONTADOR, base)).toMatchObject({ estado: 'rechazado', motivo: 'sin_permiso' });
    expect(await liberarEnvio(T, LIQ, NOMINA, base)).toMatchObject({ estado: 'rechazado', motivo: 'no_encontrada' });
  });
});

describe('liberar', () => {
  it('una retenida se libera con liberarEnvio (las entregas y el evento los hace él), con la nota', async () => {
    const { d, log } = deps();
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', NOMINA, '  Revisado  con RH ', d)).toEqual({ estado: 'ok', accion: 'liberar' });
    expect(log.liberar).toEqual([{ id: LIQ, actor: { ...NOMINA, nota: 'Revisado con RH' } }]);
    expect(log.eventos).toEqual([]);
  });

  it('un rechazo de liberarEnvio se devuelve tal cual (p. ej. sin destinatarios)', async () => {
    const { d } = deps();
    d.liberar = async () => ({ estado: 'rechazado', motivo: 'sin_destinatarios', mensaje: 'x' });
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', ADMIN, null, d)).toEqual({ estado: 'rechazado', motivo: 'sin_destinatarios' });
  });

  it('una extraordinaria NO retenida queda revisada con su evento; no se crean entregas', async () => {
    const { d, log } = deps({ retenida: null, eventos: [{ detalle: { accion: 'marca_extraordinaria', motivos: ['neto_alto'] }, creadoEn: '2026-11-29T00:00:00Z' }] });
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', ADMIN, null, d)).toEqual({ estado: 'ok', accion: 'liberar' });
    expect(log.liberar).toEqual([]);
    expect(log.eventos).toEqual([{ id: LIQ, detalle: expect.objectContaining({ accion: 'atencion_liberar', actor: 'u-admin', extraordinaria: true }) }]);
  });

  it('una bitácora que no está retenida ni marcada no aplica', async () => {
    const { d } = deps({ retenida: null });
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', ADMIN, null, d)).toEqual({ estado: 'rechazado', motivo: 'no_aplica' });
  });
});

describe('dejar pendiente y descartar', () => {
  it('la nota es obligatoria para dejar pendiente y para descartar', async () => {
    for (const accion of ['pendiente', 'descartar'] as const) {
      const { d, log } = deps();
      expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, accion, ADMIN, '   ', d)).toEqual({ estado: 'rechazado', motivo: 'nota_obligatoria' });
      expect(log.eventos).toEqual([]);
    }
  });

  it('pendiente deja SU evento con actor y nota', async () => {
    const { d, log } = deps();
    await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'pendiente', NOMINA, 'Esperando la póliza correcta', d);
    expect(log.eventos).toEqual([{ id: LIQ, detalle: expect.objectContaining({ accion: 'atencion_pendiente', actor: 'u-nomina', rol: 'nomina', nota: 'Esperando la póliza correcta' }) }]);
  });

  it('descartar omite lo que siga en cola, cierra TODAS sus excepciones abiertas y deja el evento', async () => {
    const { d, log } = deps();
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'descartar', ADMIN, 'Bitácora duplicada en el origen', d)).toEqual({ estado: 'ok', accion: 'descartar' });
    expect(log.omitidas).toEqual([{ ids: [LIQ], motivo: MOTIVO_OMISION_DESCARTE }]);
    expect(log.resueltas).toEqual([70, 71]);
    expect(log.eventos).toEqual([{ id: LIQ, detalle: expect.objectContaining({ accion: 'atencion_descartar', omitidas: 2, excepcionesCerradas: 2, nota: 'Bitácora duplicada en el origen' }) }]);
  });

  it('una decisión final (liberada o descartada) no se vuelve a decidir', async () => {
    for (const accion of ['atencion_descartar', 'liberar_envio']) {
      const { d, log } = deps({ eventos: [{ detalle: { accion, actor: 'u-1' }, creadoEn: '2026-11-29T00:00:00Z' }] });
      expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'pendiente', ADMIN, 'otra vez', d)).toEqual({ estado: 'rechazado', motivo: 'ya_decidida' });
      expect(log.eventos).toEqual([]);
    }
  });

  it('una pendiente sí se puede liberar después', async () => {
    const { d, log } = deps({ eventos: [{ detalle: { accion: 'atencion_pendiente', nota: 'x' }, creadoEn: '2026-11-29T00:00:00Z' }] });
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', ADMIN, null, d)).toEqual({ estado: 'ok', accion: 'liberar' });
    expect(log.liberar).toHaveLength(1);
  });

  it('un id de otra flota (o inexistente) no se encuentra', async () => {
    const { d } = deps();
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: '11111111-1111-4111-8111-111111111111' }, 'pendiente', ADMIN, 'x y z', d))
      .toEqual({ estado: 'rechazado', motivo: 'no_encontrada' });
  });
});

describe('excepciones sin desglose', () => {
  it('pendiente anota la decisión sin cerrar; descartar la anota y la cierra', async () => {
    const a = deps();
    expect(await decidirAtencion(T, { tipo: 'excepcion', id: 7 }, 'pendiente', NOMINA, 'Pedí el alta a RH', a.d)).toEqual({ estado: 'ok', accion: 'pendiente' });
    expect(a.log.anotadas).toEqual([{ id: 7, cerrar: false, decision: { accion: 'pendiente', actor: 'u-nomina', rol: 'nomina', nota: 'Pedí el alta a RH', en: '2026-11-30T12:00:00.000Z' } }]);
    const b = deps();
    await decidirAtencion(T, { tipo: 'excepcion', id: 7 }, 'descartar', ADMIN, 'Operador que ya no trabaja aquí', b.d);
    expect(b.log.anotadas).toEqual([expect.objectContaining({ id: 7, cerrar: true })]);
  });

  it('liberar una excepción no aplica (no hay desglose que enviar)', async () => {
    const { d, log } = deps();
    expect(await decidirAtencion(T, { tipo: 'excepcion', id: 7 }, 'liberar', ADMIN, null, d)).toEqual({ estado: 'rechazado', motivo: 'no_aplica' });
    expect(log.anotadas).toEqual([]);
  });

  it('una resuelta o ajena a la familia no se decide; un choque de escritura es «conflicto»', async () => {
    expect(await decidirAtencion(T, { tipo: 'excepcion', id: 7 }, 'pendiente', ADMIN, 'nota', deps({ exc: excepcion({ resueltaEn: '2026-11-01T00:00:00Z' }) }).d))
      .toEqual({ estado: 'rechazado', motivo: 'ya_decidida' });
    expect(await decidirAtencion(T, { tipo: 'excepcion', id: 7 }, 'pendiente', ADMIN, 'nota', deps({ exc: excepcion({ tipo: 'operador_sin_correo' }) }).d))
      .toEqual({ estado: 'rechazado', motivo: 'no_encontrada' });
    const c = deps();
    c.d.anotarDecisionExcepcion = vi.fn(async () => false);
    expect(await decidirAtencion(T, { tipo: 'excepcion', id: 7 }, 'descartar', ADMIN, 'nota', c.d)).toEqual({ estado: 'rechazado', motivo: 'conflicto' });
  });
});

describe('limpiarNota', () => {
  it('quita espacios de más, recorta a 500 y vacía = null', () => {
    expect(limpiarNota('  a   b ')).toBe('a b');
    expect(limpiarNota('x'.repeat(900))).toHaveLength(500);
    expect(limpiarNota('   ')).toBeNull();
    expect(limpiarNota(undefined)).toBeNull();
  });
});

describe('N7 · candado de la decisión final (re-auditoría 1-dic-2026)', () => {
  /** Simula el UPDATE condicionado de la 1026: una sola decisión final por liquidación. */
  function candado() {
    let tomada: string | null = null;
    const soltadas: string[] = [];
    return {
      tomar: async (_t: string, _id: string, accion: 'liberar' | 'descartar') => { if (tomada) return false; tomada = accion; return true; },
      soltar: async (_t: string, _id: string, accion: 'liberar' | 'descartar') => { soltadas.push(accion); if (tomada === accion) tomada = null; },
      tomada: () => tomada,
      soltadas,
    };
  }

  it('«liberar» y «descartar» simultáneos: solo uno actúa, el otro recibe ya_decidida y no escribe nada', async () => {
    const c = candado();
    const a = deps();
    const b = deps();
    a.d.tomarDecisionFinal = c.tomar; a.d.soltarDecisionFinal = c.soltar;
    b.d.tomarDecisionFinal = c.tomar; b.d.soltarDecisionFinal = c.soltar;
    const [r1, r2] = await Promise.all([
      decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', ADMIN, null, a.d),
      decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'descartar', NOMINA, 'Duplicado en el TMS', b.d),
    ]);
    const resultados = [r1, r2];
    expect(resultados.filter((r) => r.estado === 'ok')).toHaveLength(1);
    expect(resultados.filter((r) => r.estado === 'rechazado' && r.motivo === 'ya_decidida')).toHaveLength(1);
    // Solo una de las dos tuvo efectos.
    const efectos = [a.log.liberar.length + a.log.omitidas.length, b.log.liberar.length + b.log.omitidas.length];
    expect(efectos.filter((n) => n > 0)).toHaveLength(1);
  });

  it('si liberar se rechaza, la decisión se suelta y otra persona puede decidir', async () => {
    const c = candado();
    const { d } = deps();
    d.tomarDecisionFinal = c.tomar; d.soltarDecisionFinal = c.soltar;
    d.liberar = async () => ({ estado: 'rechazado', motivo: 'sin_destinatarios', mensaje: 'x' } as never);
    const r = await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'liberar', ADMIN, null, d);
    expect(r.estado).toBe('rechazado');
    expect(c.soltadas).toEqual(['liberar']);
    expect(c.tomada()).toBeNull();
  });

  it('«pendiente» no toma el candado; sin la 1026 (null) la decisión sigue como antes', async () => {
    const c = candado();
    const { d } = deps();
    d.tomarDecisionFinal = c.tomar;
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'pendiente', ADMIN, 'Lo reviso', d)).toEqual({ estado: 'ok', accion: 'pendiente' });
    expect(c.tomada()).toBeNull();
    const sin = deps();
    sin.d.tomarDecisionFinal = async () => null;
    expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, 'descartar', ADMIN, 'Duplicado', sin.d)).toEqual({ estado: 'ok', accion: 'descartar' });
  });
});

// ── Liberar en bloque las retenidas por «tipo sin regla» (ronda 3, flota piloto) ──
describe('liberarSinReglaEnBloque', () => {
  const ID2 = '1c7f3d2f-8e4b-4d9f-a021-234567890bcd';
  const item = (id: string | null, extra: Partial<ItemAtencion> = {}): ItemAtencion => ({
    clave: `liq:${id}`, tipo: 'retenida', tipos: ['retenida'], liquidacionId: id, excepcionId: null, bitacora: 'B', operadorId: null, operadorNombre: null,
    numeroEmpleado: null, fecha: '2026-11-30T00:00:00Z', periodoDesde: null, periodoHasta: null, neto: 100, moneda: 'MXN',
    motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'rabon' }], estado: 'sin_revisar', ultima: null, ...extra,
  });

  it('libera una por una solo las de ÚNICO motivo tipo_sin_regla, con la nota por omisión y el actor', async () => {
    const { d, log } = deps({ retenida: 'No hay regla de envío para operadores de tipo rabon.' });
    d.leerLiquidacion = async (_t, id) => ({ ...liq, id } as LiquidacionExterna);
    const items = [
      item(LIQ), item(ID2),
      item('3d8a4e3a-9f5c-4eaa-b132-34567890cdef', { motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'rabon' }, { tipo: 'neto_negativo', neto: -1 }] }),
      item('4e9b5f4b-a06d-4fbb-8243-4567890def01', { estado: 'liberada' }),
      item(null, { tipo: 'excepcion', tipos: ['excepcion'] }),
    ];
    const r = await liberarSinReglaEnBloque(T, 'rabon', items, NOMINA, null, d);
    expect(r).toEqual({ estado: 'ok', liberadas: 2, rechazadas: 0, restantes: 0 });
    expect(log.liberar.map((x) => (x as { id: string }).id)).toEqual([LIQ, ID2]);
    expect((log.liberar[0] as { actor: { nota: string; userId: string } }).actor).toMatchObject({ userId: 'u-nomina', nota: 'Liberada en bloque: tipo de operador sin regla (rabon)' });
  });

  it('una que no se puede liberar se cuenta como rechazada y NO frena a las demás', async () => {
    const { d, log } = deps({ retenida: 'No hay regla de envío para operadores de tipo rabon.' });
    d.leerLiquidacion = async (_t, id) => ({ ...liq, id } as LiquidacionExterna);
    let n = 0;
    d.liberar = async (_t, id) => { log.liberar.push({ id }); n += 1; return n === 1 ? { estado: 'rechazado', motivo: 'sin_destinatarios', mensaje: 'x' } : { estado: 'liberado', entregas: 1, roles: ['operador'] }; };
    expect(await liberarSinReglaEnBloque(T, 'rabon', [item(LIQ), item(ID2)], ADMIN, 'ok', d)).toEqual({ estado: 'ok', liberadas: 1, rechazadas: 1, restantes: 0 });
  });

  it('sin permiso no escribe nada; sin elegibles lo dice; el tope por gesto deja el resto', async () => {
    const { d, log } = deps();
    expect(await liberarSinReglaEnBloque(T, 'rabon', [item(LIQ)], CONTADOR, null, d)).toEqual({ estado: 'rechazado', motivo: 'sin_permiso' });
    expect(await liberarSinReglaEnBloque(T, 'rabon', [item(LIQ, { motivos: [{ tipo: 'sin_poliza' }] })], ADMIN, null, d)).toEqual({ estado: 'rechazado', motivo: 'nada_que_liberar' });
    expect(log.liberar).toEqual([]);
    const muchas = Array.from({ length: 103 }, (_, i) => item(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`));
    const dd = deps({ retenida: 'No hay regla de envío para operadores de tipo rabon.' });
    dd.d.leerLiquidacion = async (_t, id) => ({ ...liq, id } as LiquidacionExterna);
    expect(await liberarSinReglaEnBloque(T, 'rabon', muchas, ADMIN, null, dd.d)).toEqual({ estado: 'ok', liberadas: 40, rechazadas: 0, restantes: 63 });
  });

  it('R4: el tipo es obligatorio y explícito; «(sin tipo)» y los de otro tipo NO se liberan en bloque', async () => {
    const { d, log } = deps({ retenida: 'No hay regla de envío para operadores de tipo rabon.' });
    d.leerLiquidacion = async (_t, id) => ({ ...liq, id } as LiquidacionExterna);
    const sinTipo = item(ID2, { motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: null }] });
    const otro = item('3d8a4e3a-9f5c-4eaa-b132-34567890cdef', { motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'torton' }] });
    expect(await liberarSinReglaEnBloque(T, '', [item(LIQ)], ADMIN, null, d)).toEqual({ estado: 'rechazado', motivo: 'nada_que_liberar' });
    expect(await liberarSinReglaEnBloque(T, '(sin tipo)', [sinTipo], ADMIN, null, d)).toEqual({ estado: 'rechazado', motivo: 'nada_que_liberar' });
    expect(log.liberar).toEqual([]);
    expect(await liberarSinReglaEnBloque(T, 'rabon', [item(LIQ), sinTipo, otro], ADMIN, null, d)).toEqual({ estado: 'ok', liberadas: 1, rechazadas: 0, restantes: 0 });
    expect(log.liberar.map((x) => (x as { id: string }).id)).toEqual([LIQ]);
  });
});

describe('fuera de totales (mig. 1040)', () => {
  it('una cancelada no se libera ni se descarta', async () => {
    for (const accion of ['liberar', 'descartar'] as const) {
      const { d, log } = deps();
      d.leerLiquidacion = async () => ({ ...liq, fueraDeTotales: 'cancelada' });
      expect(await decidirAtencion(T, { tipo: 'liquidacion', id: LIQ }, accion, ADMIN, 'motivo', d)).toEqual({ estado: 'rechazado', motivo: 'cancelada' });
      expect([log.liberar, log.eventos, log.omitidas]).toEqual([[], [], []]);
    }
  });
  it('descartar la versión distinta borra la propuesta guardada; dejarla pendiente la conserva', async () => {
    const x = excepcion({ tipo: 'correccion_pendiente', detalle: { bitacora: 'B-0007' } });
    const { d } = deps({ exc: x });
    d.borrarPropuesta = vi.fn(async () => {});
    await decidirAtencion(T, { tipo: 'excepcion', id: x.id }, 'pendiente', ADMIN, 'lo reviso', d);
    expect(d.borrarPropuesta).not.toHaveBeenCalled();
    expect(await decidirAtencion(T, { tipo: 'excepcion', id: x.id }, 'descartar', ADMIN, 'se queda la anterior', d)).toMatchObject({ estado: 'ok' });
    expect(d.borrarPropuesta).toHaveBeenCalledWith(T, x.claveExterna, new Date('2026-11-30T12:00:00Z'));
  });
});
