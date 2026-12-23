import { describe, it, expect } from 'vitest';
import {
  UMBRAL_EXTRAORDINARIA, armarItems, calcularPerfil, contarAbiertas, decisionDeEvento, esExcepcionSinDesglose, estadoDeDecisiones,
  evaluarExtraordinaria, evaluarLote, filtrarItems, liberablesSinRegla, motivosDeRetencion, paginarItems, FILTRO_ATENCION_VACIO,
  type BitacoraHistorial, type DecisionRegistrada, type ItemAtencion, type ResumenLiquidacion,
} from './atencion';
import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import type { Excepcion } from './repo_correo';

// Datos 100 % sintéticos: operadores, bitácoras y montos inventados.

const bit = (id: string, total: number, dia: number, conceptos: string[] = ['Sueldo', 'Viáticos'], operadorId = 'op-1'): BitacoraHistorial => ({
  id, operadorId, total, conceptos: conceptos.map((descripcion) => ({ descripcion })), creadoEn: `2026-10-${String(dia).padStart(2, '0')}T12:00:00Z`,
});

describe('regla de extraordinaria — neto', () => {
  it('marca un neto mayor a 2× el promedio de las previas (con al menos 3)', () => {
    const previas = [bit('a', 1000, 1), bit('b', 1200, 2), bit('c', 800, 3)];
    const m = evaluarExtraordinaria(bit('x', 2100, 10), previas);
    expect(m).toEqual([{ tipo: 'neto_alto', promedio: 1000, factor: 2, previas: 3 }]);
  });

  it('justo en el doble NO marca (la regla es «mayor a»)', () => {
    const previas = [bit('a', 1000, 1), bit('b', 1000, 2), bit('c', 1000, 3)];
    expect(evaluarExtraordinaria(bit('x', 2000, 10), previas)).toEqual([]);
  });

  it('con menos de 3 previas no marca nada (ni neto ni concepto nuevo)', () => {
    const previas = [bit('a', 100, 1), bit('b', 100, 2)];
    expect(evaluarExtraordinaria(bit('x', 99999, 10, ['Bono inventado']), previas)).toEqual([]);
  });

  it('el promedio usa solo las 8 previas más recientes', () => {
    // 4 viejas muy altas (fuera de la ventana) y 8 recientes de 500: el promedio es 500, no se diluye con las viejas.
    const viejas = [1, 2, 3, 4].map((d) => bit(`v${d}`, 50000, d));
    const recientes = [5, 6, 7, 8, 9, 10, 11, 12].map((d) => bit(`r${d}`, 500, d));
    const m = evaluarExtraordinaria(bit('x', 1100, 20), [...viejas, ...recientes]);
    expect(m).toEqual([{ tipo: 'neto_alto', promedio: 500, factor: 2, previas: UMBRAL_EXTRAORDINARIA.ventana }]);
  });

  it('solo cuentan las ANTERIORES y del mismo operador (las posteriores y las de otro operador no entran)', () => {
    const historial = [bit('a', 1000, 1), bit('b', 1000, 2), bit('p', 99999, 25), bit('o1', 1, 3, ['Sueldo'], 'op-2'), bit('o2', 1, 4, ['Sueldo'], 'op-2')];
    expect(evaluarExtraordinaria(bit('x', 5000, 10), historial)).toEqual([]); // solo 2 previas propias
  });

  it('un promedio ≤ 0 no da escala: no marca por neto', () => {
    const previas = [bit('a', -100, 1), bit('b', 0, 2), bit('c', 100, 3)];
    expect(evaluarExtraordinaria(bit('x', 50, 10), previas)).toEqual([]);
  });

  it('el umbral es configurable por quien llama (factor, ventana, mínimo)', () => {
    const previas = [bit('a', 1000, 1), bit('b', 1000, 2)];
    expect(evaluarExtraordinaria(bit('x', 1600, 10), previas, { factor: 1.5, ventana: 8, minimoPrevias: 2 })[0]?.tipo).toBe('neto_alto');
  });
});

describe('regla de extraordinaria — concepto nuevo', () => {
  it('marca un concepto que el operador nunca había tenido (sin acentos ni mayúsculas)', () => {
    const previas = [bit('a', 1000, 1), bit('b', 1000, 2), bit('c', 1000, 3)];
    const m = evaluarExtraordinaria(bit('x', 1000, 10, ['SUELDO', 'viaticos', 'Bono por kilometraje']), previas);
    expect(m).toEqual([{ tipo: 'concepto_nuevo', conceptos: ['Bono por kilometraje'], previas: 3 }]);
  });

  it('mira TODAS las previas, no solo la ventana del promedio', () => {
    const vieja = bit('v', 1000, 1, ['Sueldo', 'Prima vacacional']);
    const recientes = [2, 3, 4, 5, 6, 7, 8, 9, 10].map((d) => bit(`r${d}`, 1000, d));
    expect(evaluarExtraordinaria(bit('x', 1000, 20, ['Sueldo', 'Prima vacacional']), [vieja, ...recientes])).toEqual([]);
  });

  it('puede traer los dos motivos a la vez', () => {
    const previas = [bit('a', 1000, 1), bit('b', 1000, 2), bit('c', 1000, 3)];
    expect(evaluarExtraordinaria(bit('x', 5000, 10, ['Sueldo', 'Ajuste extraordinario']), previas).map((m) => m.tipo)).toEqual(['neto_alto', 'concepto_nuevo']);
  });
});

describe('evaluarLote', () => {
  it('evalúa varias bitácoras de varios operadores con UN historial leído de una vez', () => {
    const historial = [bit('a', 1000, 1), bit('b', 1000, 2), bit('c', 1000, 3), bit('d', 500, 1, ['Sueldo'], 'op-2'), bit('e', 500, 2, ['Sueldo'], 'op-2'), bit('f', 500, 3, ['Sueldo'], 'op-2')];
    const r = evaluarLote([bit('x', 3000, 10), bit('y', 600, 10, ['Sueldo'], 'op-2')], historial);
    expect([...r.keys()]).toEqual(['x']);
  });

  it('dos objetivos del mismo operador: el segundo compara también contra el primero (ya es su previa)', () => {
    const historial = [bit('a', 1000, 1), bit('b', 1000, 2)];
    const r = evaluarLote([bit('x', 1000, 5), bit('y', 4000, 6)], historial);
    expect(r.get('y')?.[0]?.tipo).toBe('neto_alto');
    expect(r.has('x')).toBe(false); // x solo tenía 2 previas
  });
});

describe('motivos de una retención en lenguaje claro', () => {
  it('reconoce las líneas de guardasPreEnvio y conserva el dato', () => {
    const texto = 'El neto es negativo. Concepto no permitido en el desglose: Préstamo, Multa. No hay regla de envío para operadores de tipo permisionario.';
    expect(motivosDeRetencion(texto, { neto: -1234.56 })).toEqual([
      { tipo: 'neto_negativo', neto: -1234.56 },
      { tipo: 'concepto_prohibido', conceptos: ['Préstamo', 'Multa'] },
      { tipo: 'tipo_sin_regla', tipoOperador: 'permisionario' },
    ]);
  });

  it('póliza provisional y tipo ausente', () => {
    expect(motivosDeRetencion('Póliza provisional: pendiente de revisión humana antes de enviar. El tipo de operador no viene en el desglose.', { neto: 10 }))
      .toEqual([{ tipo: 'poliza_provisional' }, { tipo: 'tipo_sin_regla', tipoOperador: null }]);
  });

  it('lo que no reconoce queda COMPLETO como «otro»: jamás se esconde un motivo', () => {
    expect(motivosDeRetencion('Una regla nueva que nadie clasificó.', { neto: 1 })).toEqual([{ tipo: 'otro', texto: 'Una regla nueva que nadie clasificó.' }]);
  });
});

const resumen = (id: string, extra: Partial<ResumenLiquidacion> = {}): ResumenLiquidacion => ({
  id, claveExterna: `T1|B-${id}`, bitacora: `B-${id}`, operadorId: 'op-1', operadorNombre: 'Operador Sintético', numeroEmpleado: '9001',
  periodoDesde: '2026-10-01', periodoHasta: '2026-10-07', neto: 1000, moneda: 'MXN', creadoEn: '2026-10-10T12:00:00Z',
  retenidaMotivo: null, poliza: 'P-1', tipoOperador: 'foraneo', unidad: 'U-1', ...extra,
});
const exc = (id: number, tipo: Excepcion['tipo'], detalle: Record<string, unknown> = {}, extra: Partial<Excepcion> = {}): Excepcion => ({
  id, claveExterna: `T1|B-E${id}`, tipo, detalle, primeraVez: '2026-10-11T12:00:00Z', ultimaVez: '2026-10-11T12:00:00Z', resueltaEn: null, ...extra,
});
const dec = (accion: DecisionRegistrada['accion'], en: string, nota: string | null = null): DecisionRegistrada => ({ accion, actor: 'u-1', nota, en });

describe('decisiones', () => {
  it('el estado es el de la última decisión; sin decisiones, «sin revisar»', () => {
    expect(estadoDeDecisiones([])).toBe('sin_revisar');
    expect(estadoDeDecisiones([dec('pendiente', '2026-10-12T00:00:00Z'), dec('liberar', '2026-10-13T00:00:00Z')])).toBe('liberada');
    expect(estadoDeDecisiones([dec('descartar', '2026-10-14T00:00:00Z'), dec('pendiente', '2026-10-13T00:00:00Z')])).toBe('descartada');
  });

  it('un evento de liberarEnvio (accion liberar_envio) cuenta como decisión de liberar, con su nota', () => {
    expect(decisionDeEvento({ detalle: { accion: 'liberar_envio', actor: 'u-9', nota: 'Revisado con nómina' }, creadoEn: 'x' }))
      .toEqual({ accion: 'liberar', actor: 'u-9', nota: 'Revisado con nómina', en: 'x' });
    expect(decisionDeEvento({ detalle: { accion: 'marca_extraordinaria' }, creadoEn: 'x' })).toBeNull();
  });
});

describe('la bandeja', () => {
  const entrada = () => ({
    retenidas: [
      resumen('1', { retenidaMotivo: 'El neto es negativo.', neto: -50, creadoEn: '2026-10-12T00:00:00Z' }),
      resumen('2', { retenidaMotivo: `${MARCA_RETENIDA_OMITIDA}El neto es negativo.` }), // histórico omitido: fuera
      resumen('3', { retenidaMotivo: 'El neto es negativo.', creadoEn: '2026-10-05T00:00:00Z' }),
    ],
    marcas: new Map([['4', [{ tipo: 'concepto_nuevo' as const, conceptos: ['Bono'], previas: 5 }]], ['1', [{ tipo: 'neto_alto' as const, promedio: 0, factor: 2, previas: 4 }]]]),
    otras: new Map([['4', resumen('4', { creadoEn: '2026-10-13T00:00:00Z', operadorNombre: 'Otra Persona', numeroEmpleado: '9002' })], ['5', resumen('5')]]),
    decisiones: new Map([['3', [dec('descartar', '2026-10-06T00:00:00Z', 'Duplicado')]], ['5', [dec('liberar', '2026-10-11T00:00:00Z')]]]),
    motivosLiberados: new Map([['5', ['neto_negativo']]]),
    excepciones: [
      exc(7, 'operador_no_encontrado', { bitacora: 'B-77', motivo: 'no_existe', numeroEmpleado: '123' }),
      exc(8, 'sin_poliza', { bitacora: 'B-88', provisional: true }), // provisional: tiene desglose, no es de la familia
      exc(9, 'operador_sin_correo', { bitacora: 'B-99' }), // no es de la familia «no se guarda»
      exc(10, 'sin_poliza', { bitacora: 'B-10' }, { resueltaEn: '2026-10-12T00:00:00Z' }), // resuelta sola: ya no pide nada
      exc(11, 'unidades_mezcladas', { bitacora: 'B-11', unidades: ['U-1', 'U-2'], decisiones: [{ accion: 'descartar', actor: 'u-1', nota: 'x', en: '2026-10-12T00:00:00Z' }] }, { resueltaEn: '2026-10-12T00:00:00Z' }),
    ],
  });

  it('junta retenidas, extraordinarias y excepciones sin desglose; deja fuera el histórico omitido y lo resuelto solo', () => {
    const items = armarItems(entrada());
    expect(items.map((i) => i.clave).sort()).toEqual(['exc:11', 'exc:7', 'liq:1', 'liq:3', 'liq:4', 'liq:5'].sort());
    const uno = items.find((i) => i.clave === 'liq:1')!;
    expect(uno.tipos).toEqual(['retenida', 'extraordinaria']);
    expect(uno.motivos.map((m) => m.tipo)).toEqual(['neto_negativo', 'neto_alto']);
    expect(items.find((i) => i.clave === 'exc:7')!.motivos).toEqual([{ tipo: 'operador_no_encontrado', motivo: 'no_existe', numeroEmpleado: '123', nombre: null }]);
    expect(items.find((i) => i.clave === 'liq:5')!).toMatchObject({ estado: 'liberada', tipos: ['retenida'] });
  });

  it('por omisión solo cuenta y enseña lo que espera decisión: lo retenido y los errores, no lo que ya se envió con una marca', () => {
    const items = armarItems(entrada());
    const abiertas = filtrarItems(items, FILTRO_ATENCION_VACIO, (iso) => iso.slice(0, 10));
    expect(abiertas.map((i) => i.clave).sort()).toEqual(['exc:7', 'liq:1']);
    expect(contarAbiertas(items)).toBe(2);
    // Si una persona la dejó pendiente a propósito, sí cuenta.
    expect(contarAbiertas(items.map((i) => (i.clave === 'liq:4' ? { ...i, estado: 'pendiente' as const } : i)))).toBe(3);
  });

  it('filtra por tipo, motivo, estado, operador (texto) y rango de fechas', () => {
    const items = armarItems(entrada());
    const dia = (iso: string) => iso.slice(0, 10);
    expect(filtrarItems(items, { ...FILTRO_ATENCION_VACIO, tipo: 'extraordinaria' }, dia).map((i) => i.clave).sort()).toEqual(['liq:1', 'liq:4']);
    expect(filtrarItems(items, { ...FILTRO_ATENCION_VACIO, estado: null, motivo: 'neto_negativo' }, dia).map((i) => i.clave).sort()).toEqual(['liq:1', 'liq:3', 'liq:5']);
    expect(filtrarItems(items, { ...FILTRO_ATENCION_VACIO, estado: 'descartada' }, dia).map((i) => i.clave).sort()).toEqual(['exc:11', 'liq:3']);
    expect(filtrarItems(items, { ...FILTRO_ATENCION_VACIO, estado: null, operador: '9002' }, dia).map((i) => i.clave)).toEqual(['liq:4']);
    expect(filtrarItems(items, { ...FILTRO_ATENCION_VACIO, estado: null, desde: '2026-10-12', hasta: '2026-10-12' }, dia).map((i) => i.clave)).toEqual(['liq:1']);
  });

  it('pagina sobre el conjunto entero (sin tope): 60 renglones son 3 páginas de 25', () => {
    const xs = Array.from({ length: 60 }, (_, i) => i);
    const p3 = paginarItems(xs, 3);
    expect(p3).toMatchObject({ pagina: 3, paginas: 3, total: 60 });
    expect(p3.items).toHaveLength(10);
    expect(paginarItems(xs, 99).pagina).toBe(3);
    expect(paginarItems([], 1)).toMatchObject({ pagina: 1, paginas: 1, total: 0 });
  });

  it('esExcepcionSinDesglose: la familia «no se guarda», sin la póliza provisional', () => {
    expect(esExcepcionSinDesglose(exc(1, 'correccion_pendiente'))).toBe(true);
    expect(esExcepcionSinDesglose(exc(1, 'sin_poliza', { provisional: true }))).toBe(false);
    expect(esExcepcionSinDesglose(exc(1, 'neto_negativo'))).toBe(false);
  });
});

describe('perfil del operador', () => {
  it('cuenta, promedia y agrupa sobre TODAS sus bitácoras', () => {
    const bs = [
      { id: 'a', total: 1000, moneda: 'MXN' as const, conceptos: [{ descripcion: 'Sueldo' }, { descripcion: 'Viáticos' }], creadoEn: '2026-09-05T12:00:00Z', unidad: 'U-1', retenida: false },
      { id: 'b', total: 3000, moneda: 'MXN' as const, conceptos: [{ descripcion: 'Sueldo' }], creadoEn: '2026-10-05T12:00:00Z', unidad: 'U-2', retenida: true },
      { id: 'c', total: -200, moneda: 'MXN' as const, conceptos: [{ descripcion: 'SUELDO' }, { descripcion: 'Sueldo' }], creadoEn: '2026-10-20T12:00:00Z', unidad: 'U-1', retenida: false },
    ];
    const p = calcularPerfil(bs, 1, (iso) => iso.slice(0, 7));
    expect(p).toMatchObject({
      bitacoras: 3, primera: '2026-09-05T12:00:00Z', ultima: '2026-10-20T12:00:00Z', netoPromedio: 1266.67, netoMinimo: -200, netoMaximo: 3000,
      porMes: [{ mes: '2026-09', n: 1 }, { mes: '2026-10', n: 2 }], unidades: ['U-1', 'U-2'], retenciones: 1, extraordinarias: 1,
    });
    // «Sueldo» aparece en las 3 (una sola vez por bitácora aunque se repita dentro), «Viáticos» en 1.
    expect(p.conceptos).toEqual([{ concepto: 'Sueldo', veces: 3 }, { concepto: 'Viáticos', veces: 1 }]);
  });

  it('sin bitácoras no inventa cifras', () => {
    expect(calcularPerfil([], 0, (i) => i)).toMatchObject({ bitacoras: 0, netoPromedio: null, netoMinimo: null, primera: null });
  });
});

describe('liberablesSinRegla (liberar en bloque, ronda 3)', () => {
  const it0 = (extra: Partial<ItemAtencion>): ItemAtencion => ({
    clave: 'liq:x', tipo: 'retenida', tipos: ['retenida'], liquidacionId: 'x', excepcionId: null, bitacora: 'B', operadorId: null, operadorNombre: null,
    numeroEmpleado: null, fecha: '2026-11-30T00:00:00Z', periodoDesde: null, periodoHasta: null, neto: 1, moneda: 'MXN',
    motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'rabon' }], estado: 'sin_revisar', ultima: null, ...extra,
  });
  it('solo cuenta retenidas abiertas cuyo ÚNICO motivo es tipo_sin_regla, agrupadas por tipo', () => {
    const r = liberablesSinRegla([
      it0({ liquidacionId: 'a' }), it0({ liquidacionId: 'b', estado: 'pendiente' }),
      it0({ liquidacionId: 'c', motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: null }] }),
      it0({ liquidacionId: 'd', motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'rabon' }, { tipo: 'sin_poliza' }] }),
      it0({ liquidacionId: 'e', estado: 'liberada' }), it0({ liquidacionId: 'f', estado: 'descartada' }),
      it0({ liquidacionId: 'g', tipos: ['extraordinaria'] }), it0({ liquidacionId: null, tipos: ['excepcion'] }),
      it0({ liquidacionId: 'h', motivos: [] }),
      // Un aviso no la saca del bloque; un neto negativo sí: ésa se decide aparte.
      it0({ liquidacionId: 'i', motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'rabon' }, { tipo: 'concepto_nuevo', conceptos: ['Bono'], previas: 4 }] }),
      it0({ liquidacionId: 'j', motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'rabon' }, { tipo: 'neto_negativo', neto: -1 }] }),
    ]);
    // R4: «(sin tipo)» (la 'c') ya no entra al bloque.
    expect(r.ids).toEqual(['a', 'b', 'i']);
    expect(r.porTipo).toEqual({ rabon: 3 });
    expect(liberablesSinRegla([it0({ liquidacionId: 'a' }), it0({ liquidacionId: 'z', motivos: [{ tipo: 'tipo_sin_regla', tipoOperador: 'torton' }] })], 'torton').ids).toEqual(['z']);
  });
});
