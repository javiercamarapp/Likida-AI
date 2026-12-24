import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('la base no debe tocarse en estas pruebas'); } }));

import { recibirDesglose, type DependenciasDesglose } from './desglose_recibir';
import {
  aplicarCorreccion, armarCorreoCancelacion, avisarCancelaciones, cancelarLiquidacion, compararVersiones, limpiarMotivo, prepararCorreccion,
  type DependenciasAvisoCancelacion, type DependenciasCorregir,
} from './corregir_cancelar';
import { claveBase, type LiquidacionExterna } from './repo';
import { CONFIG_CORREO_POR_DEFECTO, type EntregaCorreo, type EventoAtencion, type NuevaEntrega, type PropuestaCorreccion } from './repo_correo';
import type { DesgloseBitacora } from './desglose_contrato';

// Corregir y cancelar de punta a punta, con la recepción REAL y una base en memoria. Datos 100 % sintéticos.

const T = '00000000-0000-4000-8000-000000000001';
const AHORA = new Date('2026-12-15T18:00:00Z');
const DUENO = { userId: 'u-dueno', rol: 'flota_admin' };
const desglose = (sueldo: number, extra: Partial<DesgloseBitacora> = {}): DesgloseBitacora => ({
  terminal: 'T1', bitacora: 'B-1', poliza: 'P-1', operador: { numeroEmpleado: 'E-1', nombre: 'Operador Sintético' }, tipoOperador: 'foraneo',
  desde: '2026-12-01', hasta: '2026-12-05', percepciones: [{ concepto: 'Sueldo', monto: sueldo }, { concepto: 'Bono', monto: 50 }],
  deducciones: [{ concepto: 'Vale', monto: 20 }], ...extra,
});

function banco() {
  const liqs: LiquidacionExterna[] = [];
  const entregas: Array<NuevaEntrega & { estadoReal: string }> = [];
  const propuestas = new Map<string, PropuestaCorreccion>();
  const excepciones: Array<{ clave: string; tipo: string; detalle: Record<string, unknown> }> = [];
  const eventos: Array<Record<string, unknown>> = [];
  const buscar = async (_t: string, clave: string) => liqs.find((l) => l.claveExterna === clave) ?? null;
  const dd: DependenciasDesglose = {
    ahora: () => AHORA,
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, rhCorreos: ['rh@ejemplo.test'] }),
    buscarPorClave: buscar,
    resolverOperador: async () => ({ id: 'op-1', nombre: 'Operador Sintético', telefono: '', activo: true }),
    resolverViajeIds: async () => [],
    leerContacto: async () => ({ operadorId: 'op-1', correo: 'operador@ejemplo.test', correoRebotadoEn: null, coordinadorId: null }),
    leerCoordinador: async () => null,
    subirXlsx: async () => 'ruta.xlsx',
    insertarLiquidacion: async (n) => {
      const l = {
        id: `liq-${liqs.length + 1}`, tenantId: n.tenantId, claveExterna: n.datos.claveExterna, huella: n.huella, sistemaOrigen: n.datos.sistemaOrigen,
        operadorId: n.operadorId, total: n.datos.total, conceptos: n.datos.conceptos, moneda: n.datos.moneda, periodoDesde: n.datos.periodo.desde, periodoHasta: n.datos.periodo.hasta,
        fueraDeTotales: null, canceladaEn: null,
      } as unknown as LiquidacionExterna;
      // Como el disparador de la 1040: una cancelada no admite corrección, y la corrección reemplaza a las anteriores.
      if (/-R\d+$/.test(l.claveExterna)) {
        const previas = liqs.filter((x) => claveBase(x.claveExterna) === claveBase(l.claveExterna));
        if (previas.some((x) => x.fueraDeTotales === 'cancelada')) throw new Error('liquidacion_cancelada: una bitácora cancelada no se corrige ni se reactiva');
        for (const x of previas) x.fueraDeTotales = 'reemplazada';
      }
      liqs.push(l);
      return l;
    },
    insertarDesglose: async () => true,
    insertarEntregas: async (_t, xs) => { entregas.push(...xs.map((x) => ({ ...x, estadoReal: 'pendiente' }))); return xs.length; },
    omitirPendientes: async (_t, ids) => { const xs = entregas.filter((e) => ids.includes(e.liquidacionExternaId) && e.estadoReal === 'pendiente'); xs.forEach((e) => { e.estadoReal = 'omitida'; }); return xs.length; },
    // Solo interesan las de versión distinta (la de «sin coordinador» de cada alta no viene al caso).
    abrirExcepcion: async (_t, clave, tipo, detalle) => { if (tipo === 'correccion_pendiente') excepciones.push({ clave, tipo, detalle }); return { id: excepciones.length, nueva: true }; },
    registrarEvento: async (_t, _id, _tipo, detalle) => { eventos.push(detalle ?? {}); },
    guardarPropuesta: async (_t, id, p, en) => { propuestas.set(id, { huella: p.huella, desglose: JSON.parse(JSON.stringify(p.desglose)), sistemaOrigen: p.sistemaOrigen, recibidaEn: en.toISOString() }); },
    borrarPropuesta: async (_t, id) => { propuestas.delete(id); },
  };
  const deps: DependenciasCorregir = {
    ahora: () => AHORA,
    leerLiquidacion: async (_t, id) => liqs.find((l) => l.id === id) ?? null,
    versiones: async (_t, clave) => liqs.filter((l) => claveBase(l.claveExterna) === claveBase(clave)),
    leerPropuesta: async (_t, id) => propuestas.get(id) ?? null,
    leerConfig: async () => null,
    recibir: (t, d, op) => recibirDesglose(t, d, dd, op),
    cancelar: async (_t, id) => {
      const l = liqs.find((x) => x.id === id);
      const cero = { omitidas: 0, salieron: 0, enCurso: 0 };
      if (!l) return { resultado: 'no_encontrada', ...cero };
      if (l.fueraDeTotales) return { resultado: l.fueraDeTotales === 'cancelada' ? 'ya_cancelada' : 'reemplazada', ...cero };
      l.fueraDeTotales = 'cancelada';
      return { resultado: 'cancelada', ...cero, salieron: 1 };
    },
  };
  const tms = (d: DesgloseBitacora) => recibirDesglose(T, d, dd);
  return { liqs, entregas, propuestas, excepciones, eventos, dd, deps, tms };
}

/** Llegó la original y luego una versión con otro sueldo. */
async function conPropuesta() {
  const b = banco();
  await b.tms(desglose(100));
  await b.tms(desglose(150));
  return b;
}
const vista = async (b: Awaited<ReturnType<typeof conPropuesta>>, id = 'liq-1') => {
  const l = await prepararCorreccion(T, id, b.deps);
  if (l.estado !== 'ok') throw new Error(`se esperaba una vista previa, no ${l.estado}`);
  return l.vista;
};

describe('la versión propuesta', () => {
  it('el reenvío con otras cifras la guarda en privado y abre la excepción SIN importes; nada se envía ni se sobrescribe', async () => {
    const b = await conPropuesta();
    expect(b.liqs).toHaveLength(1);
    expect(b.propuestas.get('liq-1')?.desglose).toMatchObject({ bitacora: 'B-1', percepciones: [{ concepto: 'Sueldo', monto: 150 }, { concepto: 'Bono', monto: 50 }] });
    expect(b.excepciones).toEqual([{ clave: 'BIT-T1-B-1', tipo: 'correccion_pendiente', detalle: { bitacora: 'B-1', cambioElNeto: true } }]);
    expect(b.entregas).toHaveLength(2);
  });
  it('si la propuesta no se puede guardar, la excepción se abre igual', async () => {
    const b = banco();
    await b.tms(desglose(100));
    b.dd.guardarPropuesta = async () => { throw new Error('base caída'); };
    expect((await b.tms(desglose(150))).estado).toBe('correccion_pendiente');
    expect(b.excepciones).toHaveLength(1);
  });
  it('en simulación no se guarda nada', async () => {
    const b = banco();
    await b.tms(desglose(100));
    await recibirDesglose(T, desglose(150), b.dd, { simular: true });
    expect(b.propuestas.size).toBe(0);
  });
});

describe('la vista previa', () => {
  it('enseña lo vigente contra lo nuevo y a quién llegará, sin escribir', async () => {
    const b = await conPropuesta();
    const v = await vista(b);
    expect(v).toMatchObject({
      netoAntes: 130, netoDespues: 180, retenida: false, omitida: false,
      cambios: [{ tipo: 'percepcion', descripcion: 'Sueldo', antes: 100, despues: 150 }],
      destinatarios: [{ rol: 'operador', correo: 'operador@ejemplo.test' }, { rol: 'rh', correo: 'rh@ejemplo.test' }],
    });
    expect(b.liqs).toHaveLength(1);
    expect(b.entregas).toHaveLength(2);
  });
  it('sin propuesta no ofrece nada; sin póliza u operador dice por qué no se puede', async () => {
    const b = banco();
    await b.tms(desglose(100));
    expect(await prepararCorreccion(T, 'liq-1', b.deps)).toEqual({ estado: 'sin_propuesta' });
    await b.tms(desglose(150, { poliza: null }));
    expect(await prepararCorreccion(T, 'liq-1', b.deps)).toEqual({ estado: 'bloqueada', por: 'sin_poliza' });
  });
  it('una lectura caída es error, no «sin propuesta»', async () => {
    const b = await conPropuesta();
    b.deps.leerPropuesta = async () => { throw new Error('base caída'); };
    expect(await prepararCorreccion(T, 'liq-1', b.deps)).toEqual({ estado: 'error' });
  });
  it('compara por concepto: suma repetidos, distingue el que entra del que sale y calla lo que no cambia', () => {
    const r = (descripcion: string, monto: number) => ({ descripcion, monto });
    expect(compararVersiones(
      { percepciones: [r('A', 0.1), r('A', 0.2), r('B', 5)], deducciones: [r('X', 1)] },
      { percepciones: [r('A', 0.3), r('C', 7)], deducciones: [r('X', 2)] },
    )).toEqual([
      { tipo: 'percepcion', descripcion: 'B', antes: 5, despues: null }, { tipo: 'percepcion', descripcion: 'C', antes: null, despues: 7 },
      { tipo: 'deduccion', descripcion: 'X', antes: 1, despues: 2 },
    ]);
  });
});

describe('aplicar la corrección', () => {
  it('guarda la versión nueva, saca la anterior de totales, omite lo pendiente y registra motivo y quién', async () => {
    const b = await conPropuesta();
    const r = await aplicarCorreccion(T, 'liq-1', (await vista(b)).huella, '  sueldo   corregido ', DUENO, b.deps);
    expect(r).toEqual({ estado: 'corregida', liquidacionId: 'liq-2', retenida: false, entregas: 2 });
    expect(b.liqs.map((l) => [l.claveExterna, l.fueraDeTotales])).toEqual([['BIT-T1-B-1', 'reemplazada'], ['BIT-T1-B-1-R1', null]]);
    expect(b.entregas.map((e) => e.estadoReal)).toEqual(['omitida', 'omitida', 'pendiente', 'pendiente']);
    expect(b.eventos.at(-1)).toMatchObject({ motivo_correccion: 'sueldo corregido', actor: 'u-dueno' });
    expect(b.propuestas.size).toBe(0);
  });
  it('doble clic: la segunda no crea otra corrección ni otro correo', async () => {
    const b = await conPropuesta();
    const p = b.propuestas.get('liq-1')!;
    await aplicarCorreccion(T, 'liq-1', p.huella, 'motivo', DUENO, b.deps);
    // La segunda petición ya había leído la propuesta cuando la primera la borró.
    b.deps.leerPropuesta = async () => p;
    expect(await aplicarCorreccion(T, 'liq-1', p.huella, 'motivo', DUENO, b.deps)).toMatchObject({ estado: 'corregida', liquidacionId: 'liq-2', entregas: 0 });
    expect(b.liqs).toHaveLength(2);
    expect(b.entregas).toHaveLength(4);
  });
  it('si llegó otra versión mientras decidía, no se aplica ninguna', async () => {
    const b = await conPropuesta();
    const { huella } = await vista(b);
    await b.tms(desglose(175));
    expect(await aplicarCorreccion(T, 'liq-1', huella, 'motivo', DUENO, b.deps)).toEqual({ estado: 'rechazado', motivo: 'version_cambio' });
    expect(b.liqs).toHaveLength(1);
  });
  it('solo quien administra, y con motivo: Nómina, contador y encargado no; no se lee ni se escribe nada', async () => {
    const b = await conPropuesta();
    const { huella } = await vista(b);
    const recibir = vi.spyOn(b.deps, 'recibir');
    for (const rol of ['nomina', 'contador', 'encargado', '']) {
      expect(await aplicarCorreccion(T, 'liq-1', huella, 'motivo', { userId: 'x', rol }, b.deps)).toEqual({ estado: 'rechazado', motivo: 'sin_permiso' });
      expect(await cancelarLiquidacion(T, 'liq-1', 'motivo', { userId: 'x', rol }, b.deps)).toEqual({ estado: 'rechazado', motivo: 'sin_permiso' });
    }
    expect(await aplicarCorreccion(T, 'liq-1', huella, '  a ', DUENO, b.deps)).toEqual({ estado: 'rechazado', motivo: 'motivo_obligatorio' });
    expect(await cancelarLiquidacion(T, 'liq-1', '', DUENO, b.deps)).toEqual({ estado: 'rechazado', motivo: 'motivo_obligatorio' });
    expect(recibir).not.toHaveBeenCalled();
    expect(b.liqs[0].fueraDeTotales).toBeNull();
  });
  it('una segunda corrección compara contra la vigente y reemplaza a la primera', async () => {
    const b = await conPropuesta();
    await aplicarCorreccion(T, 'liq-1', (await vista(b)).huella, 'primera', DUENO, b.deps);
    await b.tms(desglose(160));
    const v = await vista(b, 'liq-2');
    expect(v).toMatchObject({ netoAntes: 180, netoDespues: 190 });
    await aplicarCorreccion(T, 'liq-2', v.huella, 'segunda', DUENO, b.deps);
    expect(b.liqs.map((l) => l.fueraDeTotales)).toEqual(['reemplazada', 'reemplazada', null]);
  });
  it('ya corregida, el reenvío de esa misma versión no vuelve a pedir decisión', async () => {
    const b = await conPropuesta();
    await aplicarCorreccion(T, 'liq-1', (await vista(b)).huella, 'motivo', DUENO, b.deps);
    expect(await b.tms(desglose(150))).toMatchObject({ estado: 'idempotente', liquidacionId: 'liq-2' });
    expect(b.excepciones).toHaveLength(1);
    expect(b.propuestas.size).toBe(0);
  });
});

describe('cancelar', () => {
  it('cancela, y repetirlo no hace nada más', async () => {
    const b = await conPropuesta();
    expect(await cancelarLiquidacion(T, 'liq-1', 'viaje anulado', DUENO, b.deps)).toEqual({ estado: 'cancelada', omitidas: 0, salieron: 1, enCurso: 0 });
    expect(await cancelarLiquidacion(T, 'liq-1', 'viaje anulado', DUENO, b.deps)).toEqual({ estado: 'ya_cancelada' });
    expect(await cancelarLiquidacion(T, 'otra-flota', 'viaje anulado', DUENO, b.deps)).toEqual({ estado: 'rechazado', motivo: 'no_encontrada' });
  });
  it('una reemplazada no se cancela: se cancela la vigente', async () => {
    const b = await conPropuesta();
    await aplicarCorreccion(T, 'liq-1', (await vista(b)).huella, 'motivo', DUENO, b.deps);
    expect(await cancelarLiquidacion(T, 'liq-1', 'motivo', DUENO, b.deps)).toEqual({ estado: 'rechazado', motivo: 'reemplazado' });
    expect(await cancelarLiquidacion(T, 'liq-2', 'motivo', DUENO, b.deps)).toMatchObject({ estado: 'cancelada' });
  });
  it('corregir y cancelar a la vez: si la cancelación gana, la corrección se rechaza y no sale nada', async () => {
    const b = await conPropuesta();
    const { huella } = await vista(b);
    const versiones = b.deps.versiones;
    // La corrección leyó antes de la cancelación; la base la frena al guardar.
    let primera = true;
    b.deps.versiones = async (t, c) => { const v = (await versiones(t, c)).map((x) => ({ ...x })); if (primera) { primera = false; await b.deps.cancelar(t, 'liq-1', 'x', 'x', AHORA); } return v; };
    const buscar = b.dd.buscarPorClave;
    b.dd.buscarPorClave = async (t, c) => { const l = await buscar(t, c); return l ? { ...l, fueraDeTotales: null } : null; };
    expect(await aplicarCorreccion(T, 'liq-1', huella, 'motivo', DUENO, b.deps)).toEqual({ estado: 'rechazado', motivo: 'cancelada' });
    expect(b.liqs).toHaveLength(1);
    expect(b.entregas).toHaveLength(2);
  });
  it('una cancelada no se corrige ni se reactiva, tampoco por la API; el origen insistiendo solo deja aviso', async () => {
    const b = banco();
    await b.tms(desglose(100));
    await cancelarLiquidacion(T, 'liq-1', 'motivo', DUENO, b.deps);
    expect((await b.tms(desglose(100))).estado).toBe('idempotente');
    expect((await b.tms(desglose(150))).estado).toBe('correccion_pendiente');
    expect(b.excepciones[0].detalle).toMatchObject({ cancelada: true });
    expect(b.propuestas.size).toBe(0);
    await expect(recibirDesglose(T, desglose(150), b.dd, { correccion: { motivo: 'm', actor: 'llave:administracion' } })).rejects.toThrow(/cancel/i);
    expect(b.liqs).toHaveLength(1);
  });
  it('el motivo se limpia y se recorta', () => {
    expect(limpiarMotivo(' a  b ')).toBe('a b');
    expect(limpiarMotivo('ab')).toBeNull();
    expect(limpiarMotivo('x'.repeat(900))).toHaveLength(300);
  });
});

// ── El aviso ────────────────────────────────────────────────────────────────

describe('el aviso de cancelación', () => {
  let eventos: EventoAtencion[];
  let envios: Array<{ para: string[]; texto: string; llave?: string }>;
  let entregas: Record<string, Array<Partial<EntregaCorreo>>>;
  let deps: DependenciasAvisoCancelacion;
  const liq = (id: string, claveExterna: string, extra = {}) => ({ id, claveExterna, fueraDeTotales: 'cancelada', ...extra }) as unknown as LiquidacionExterna;

  beforeEach(() => {
    eventos = []; envios = [];
    entregas = {
      o: [{ estado: 'entregada', correo: 'Operador@ejemplo.test' }, { estado: 'rebotada', correo: 'rebota@ejemplo.test' }],
      r1: [{ estado: 'enviada', correo: 'operador@ejemplo.test' }, { estado: 'queja', correo: 'rh@ejemplo.test' }, { estado: 'omitida', correo: 'nunca@ejemplo.test' }, { estado: 'enviando', correo: 'saliendo@ejemplo.test' }],
    };
    deps = {
      ahora: () => AHORA,
      leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true }),
      canceladasDesde: async () => [liq('r1', 'BIT-1-R1')],
      versiones: async () => [liq('o', 'BIT-1', { fueraDeTotales: 'reemplazada' }), liq('r1', 'BIT-1-R1')],
      entregas: async (_t, id) => entregas[id] as EntregaCorreo[],
      bitacora: async () => 'B-1',
      avisos: async (_t, ids) => eventos.filter((e) => ids.includes(e.liquidacionId)),
      registrarEvento: async (_t, liquidacionId, tipo, detalle) => { eventos.push({ id: eventos.length, liquidacionId, tipo, detalle: detalle ?? {}, creadoEn: AHORA.toISOString() }); },
      enviar: async (para, c, op) => { envios.push({ para, texto: [c.asunto, c.avance, c.titulo, ...c.parrafos].join('\n'), llave: op.idempotencyKey }); return { ok: true, id: 're' }; },
      opcionesEnvio: () => ({}),
      enVentana: () => true,
    };
  });

  it('solo a quien ya la recibió (en cualquier versión), uno por dirección; el evento no guarda el correo', async () => {
    expect(await avisarCancelaciones(T, deps)).toEqual({ avisados: 2, fallidos: 0 });
    expect(envios.map((e) => e.para[0]).sort()).toEqual(['operador@ejemplo.test', 'rh@ejemplo.test']);
    expect(JSON.stringify(eventos)).not.toContain('@');
  });
  it('no se repite; el que iba saliendo se avisa en cuanto sale', async () => {
    await avisarCancelaciones(T, deps);
    entregas.r1[3].estado = 'enviada';
    expect(await avisarCancelaciones(T, deps)).toEqual({ avisados: 1, fallidos: 0 });
    expect(envios.at(-1)?.para).toEqual(['saliendo@ejemplo.test']);
    expect(await avisarCancelaciones(T, deps)).toEqual({ avisados: 0, fallidos: 0 });
    expect(new Set(envios.map((e) => e.llave)).size).toBe(3);
  });
  it('sin importes en el correo', () => {
    const c = armarCorreoCancelacion('B-1');
    expect([c.asunto, ...c.parrafos].join(' ')).not.toMatch(/\$|MXN|importe|neto|motivo/i);
    expect(c.asunto).toContain('CANCELACIÓN');
  });
  it('con el envío apagado o fuera de ventana no sale; sin cuota se detiene y sigue en otra pasada', async () => {
    const config = deps.leerConfig;
    deps.leerConfig = async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: false });
    expect(await avisarCancelaciones(T, deps)).toEqual({ avisados: 0, fallidos: 0 });
    deps.leerConfig = config;
    deps.enVentana = () => false;
    expect(await avisarCancelaciones(T, deps)).toEqual({ avisados: 0, fallidos: 0 });
    deps.enVentana = () => true;
    const enviar = vi.fn(async () => ({ ok: false as const, motivo: 'rechazado' as const, detalle: 'HTTP 429', status: 429, cuota: true as const }));
    deps.enviar = enviar;
    expect(await avisarCancelaciones(T, deps)).toEqual({ avisados: 0, fallidos: 1 });
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(eventos).toEqual([]);
  });
  it('si no se pueden leer las entregas, lanza: no concluye que nadie la recibió', async () => {
    deps.entregas = async () => null;
    await expect(avisarCancelaciones(T, deps)).rejects.toThrow();
  });
});
