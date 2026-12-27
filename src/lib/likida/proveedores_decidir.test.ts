import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// EL CANDADO ANTI-CARRERA DE `decidirFacturaProveedor` (auditoría 28, PRU-M6).
//
// El código YA está bien: `.eq('estado', 'pendiente')` es lo que impide que
// la segunda decisión pise `estado`/`decidido_por`/`decidido_en` de la
// primera — cifras que salen tal cual en el export contable (SAP B1/CONTPAQi).
// `proveedores.test.ts` solo cubre los layouts puros y el parseo de XML: esta
// función nunca se llamó desde una prueba. Sin una que la llame y mire la
// consulta armada, un refactor de buena fe puede borrar el `.eq('estado', …)`
// sin que la suite se entere.
// ═══════════════════════════════════════════════════════════════════════════

type Resp = { data: unknown; error: { message: string; code?: string } | null };
const respuestas = new Map<string, Resp>();

interface Llamada {
  tabla: string;
  op: 'update' | 'select' | 'insert';
  fila: Record<string, unknown> | null;
  eq: Array<[string, unknown]>;
  is: Array<[string, unknown]>;
}
const llamadas: Llamada[] = [];

function crearBuilder(tabla: string) {
  const l: Llamada = { tabla, op: 'update', fila: null, eq: [], is: [] };
  llamadas.push(l);
  const resp = (): Resp => respuestas.get(`${tabla}#update`) ?? { data: [{ id: 'fp-1' }], error: null };
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => { if (l.fila === null) l.op = 'select'; return b; },
    maybeSingle: () => Promise.resolve(respuestas.get(`${tabla}#select`) ?? { data: { cfdi_uuid: 'u', emisor_rfc: 'AAA010101AAA', receptor_rfc: 'BBB010101BBB', total: 100, estado: 'pendiente', estado_sat: 'vigente', receptor_es_flota: true }, error: null }),
    update: (fila: Record<string, unknown>) => { l.fila = fila; l.op = 'update'; return b; },
    eq: (c: string, v: unknown) => { l.eq.push([c, v]); return b; },
    is: (c: string, v: unknown) => { l.is.push([c, v]); return b; },
    insert: (fila: Record<string, unknown>) => { l.fila = fila; l.op = 'insert'; return Promise.resolve({ error: null }); },
    then: (res: (x: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve().then(() => resp()).then(res, rej),
  });
  return b;
}

vi.mock('./presupuesto', () => ({ acotada: <T,>(q: T) => q }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (t: string) => crearBuilder(t) }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const consultar = vi.fn(async (_q: unknown) => ({ estado: 'vigente' as string, efos: null }));
vi.mock('./intake/sat', () => ({ consultarCFDI: (q: unknown) => consultar(q) }));

const { decidirFacturaProveedor } = await import('./proveedores');

const TENANT = 'tenant-1';

beforeEach(() => { llamadas.length = 0; respuestas.clear(); consultar.mockClear(); });

const previa = (o: Record<string, unknown>) => ({ data: { cfdi_uuid: 'u', emisor_rfc: 'AAA010101AAA', receptor_rfc: 'BBB010101BBB', total: 100, estado: 'pendiente', estado_sat: 'vigente', receptor_es_flota: true, ...o }, error: null });

describe('decidirFacturaProveedor — el candado eq(estado, pendiente)', () => {
  it('ancla eq(id), eq(tenant_id) y eq(estado, pendiente) EN LA CONSULTA', async () => {
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(r).toEqual({});
    const l = llamadas.filter((x) => x.op === 'update')[0];
    expect(l.tabla).toBe('factura_proveedor');
    expect(l.fila).toMatchObject({ estado: 'aprobada', decidido_por: 'u1' });
    expect(l.eq).toContainEqual(['id', 'fp-1']);
    expect(l.eq).toContainEqual(['tenant_id', TENANT]);
    // EL CANDADO: sin este filtro, la segunda decisión pisa la primera en
    // vez de enterarse de que ya no está pendiente.
    expect(l.eq).toContainEqual(['estado', 'pendiente']);
  });

  it('data: [] — alguien más ya la decidió, y NO se afirma que se guardó', async () => {
    respuestas.set('factura_proveedor#update', { data: [], error: null });
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'rechazada', 'u1');
    expect(r).toEqual({ error: 'Esa factura ya no está pendiente — alguien más la decidió. Recarga la página.' });
  });

  it('error de la base: mensaje genérico y logger.error, no el mensaje crudo de Postgres', async () => {
    respuestas.set('factura_proveedor#update', { data: null, error: { message: 'connection reset' } });
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(r).toEqual({ error: 'No se pudo guardar la decisión. Inténtalo de nuevo.' });
  });
});

describe('A37-S55-03 — aprobar comprueba CFDI cancelado y receptor ajeno en el servidor', () => {
  const actualizaciones = () => llamadas.filter((x) => x.op === 'update' && x.fila?.estado);

  it('estado_sat cancelado: no se aprueba, ni confirmando', async () => {
    respuestas.set('factura_proveedor#select', previa({ estado_sat: 'cancelado' }));
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1', { confirmarAdvertencias: true });
    expect(r.error).toMatch(/CANCELADO/);
    expect(actualizaciones()).toHaveLength(0);
  });

  it('un CFDI que se canceló DESPUÉS de la ingesta se detecta reconsultando al SAT', async () => {
    respuestas.set('factura_proveedor#select', previa({ estado_sat: 'pendiente' }));
    consultar.mockResolvedValueOnce({ estado: 'cancelado', efos: null });
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(consultar).toHaveBeenCalledTimes(1);
    expect(r.error).toMatch(/CANCELADO/);
    expect(actualizaciones()).toHaveLength(0);
  });

  it('receptor que no es la flota: pide confirmación; confirmada, aprueba', async () => {
    respuestas.set('factura_proveedor#select', previa({ receptor_es_flota: false }));
    const sin = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(sin.requiereConfirmacion).toBe(true);
    expect(actualizaciones()).toHaveLength(0);
    const con = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1', { confirmarAdvertencias: true });
    expect(con).toEqual({});
    expect(actualizaciones()).toHaveLength(1);
  });

  it('no_encontrado exige confirmación; rechazar nunca se condiciona', async () => {
    respuestas.set('factura_proveedor#select', previa({ estado_sat: 'no_encontrado' }));
    consultar.mockResolvedValueOnce({ estado: 'no_encontrado', efos: null });
    expect((await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1')).requiereConfirmacion).toBe(true);
    expect(await decidirFacturaProveedor(TENANT, 'fp-1', 'rechazada', 'u1')).toEqual({});
  });

  it('si no se puede leer la factura, NO aprueba (fail-closed)', async () => {
    respuestas.set('factura_proveedor#select', { data: null, error: { message: 'timeout' } });
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(r.error).toMatch(/No se pudo comprobar/);
    expect(actualizaciones()).toHaveLength(0);
  });
});

describe('F87/F116 — el SAT se consulta al aprobar, no se confía en la foto de la ingesta', () => {
  const aprobadas = () => llamadas.filter((x) => x.op === 'update' && x.fila?.estado === 'aprobada');
  const anotadas = () => llamadas.filter((x) => x.tabla === 'bitacora_auditoria' && x.op === 'insert');

  it('guardada como vigente y cancelada después: no se aprueba', async () => {
    consultar.mockResolvedValueOnce({ estado: 'cancelado', efos: null });
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1', { confirmarAdvertencias: true });
    expect(r.error).toMatch(/CANCELADO/);
    expect(aprobadas()).toHaveLength(0);
  });

  it('el SAT no contesta: se dice, exige confirmación y queda en la bitácora', async () => {
    consultar.mockResolvedValue({ estado: 'pendiente', efos: null });
    const sin = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(sin).toMatchObject({ requiereConfirmacion: true });
    expect(sin.error).toMatch(/SAT no contestó/);
    expect(aprobadas()).toHaveLength(0);
    expect(await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1', { confirmarAdvertencias: true, actorId: 'id-1' })).toEqual({});
    expect(aprobadas()).toHaveLength(1);
    expect(anotadas()[0].fila).toMatchObject({ accion: 'aprobada_con_advertencias', actor_id: 'id-1', entidad_id: 'fp-1' });
    consultar.mockResolvedValue({ estado: 'vigente', efos: null });
  });

  it('sin RFC no hay consulta posible: tampoco se aprueba en silencio', async () => {
    respuestas.set('factura_proveedor#select', previa({ emisor_rfc: null }));
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(consultar).not.toHaveBeenCalled();
    expect(r.requiereConfirmacion).toBe(true);
  });

  it('importes que no cuadran: se enseña el motivo y se confirma', async () => {
    respuestas.set('factura_proveedor#select', previa({ requiere_revision: true, revision_motivo: 'los importes no cuadran' }));
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(r).toMatchObject({ requiereConfirmacion: true, error: expect.stringContaining('los importes no cuadran') });
  });

  it('F74: el PDF sin comprobar se advierte antes de aprobar', async () => {
    respuestas.set('factura_proveedor#select', previa({ pdf_sin_comprobar: true }));
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(r).toMatchObject({ requiereConfirmacion: true, error: expect.stringContaining('PDF adjunto está sin comprobar') });
    expect(aprobadas()).toHaveLength(0);
  });

  it('F73: con dos XML del mismo folio sin decidir no se aprueba, ni confirmando, y la escritura lleva el candado', async () => {
    respuestas.set('factura_proveedor#select', previa({ xml_conflicto: 'Dos XML' }));
    const r = await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1', { confirmarAdvertencias: true });
    expect(r.error).toMatch(/otro XML/);
    expect(aprobadas()).toHaveLength(0);
    respuestas.clear();
    await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1');
    expect(aprobadas()[0].is).toContainEqual(['xml_conflicto', null]);
  });
});

describe('decidirFacturaProveedor — el motivo que lee el proveedor (1045)', () => {
  const escrito = () => llamadas.find((l) => l.op === 'update')!.fila!;
  it('viaja solo al rechazar y solo si lo escribieron', async () => {
    await decidirFacturaProveedor(TENANT, 'fp-1', 'rechazada', 'u1', { motivoProveedor: '  Falta la orden de compra  ' });
    expect(escrito().motivo_rechazo_proveedor).toBe('Falta la orden de compra');
    llamadas.length = 0;
    await decidirFacturaProveedor(TENANT, 'fp-1', 'rechazada', 'u1', { motivoProveedor: '   ' });
    expect(escrito()).not.toHaveProperty('motivo_rechazo_proveedor');
    llamadas.length = 0;
    await decidirFacturaProveedor(TENANT, 'fp-1', 'aprobada', 'u1', { motivoProveedor: 'no aplica' });
    expect(escrito()).not.toHaveProperty('motivo_rechazo_proveedor');
  });
});
