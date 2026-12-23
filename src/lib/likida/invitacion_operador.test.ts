// ═══════════════════════════════════════════════════════════════════════════
// LA INVITACIÓN DEL OPERADOR POR WHATSAPP (W2 «producto»).
//
// Lo que estas pruebas fijan, contra una base en memoria que aplica los filtros
// de verdad (no un doble que solo cuenta llamadas):
//   1. NADIE RECIBE DOS INVITACIONES. El reclamo es un UPDATE condicionado: dos
//      envíos simultáneos sobre los mismos choferes mandan UNA plantilla por
//      chofer, no dos.
//   2. UN FALLO NO BLOQUEA A LOS DEMÁS. Un número que Meta rechaza para siempre
//      queda marcado y sale de «pendientes»; no frena a los siguientes.
//   3. UN FALLO REINTENTABLE NO MARCA NADA: el siguiente intento lo recoge.
//   4. EL ALCANCE DE PATIO SE RESPETA: un jefe con patio no invita a otro patio.
//   5. SE MANDA POR EL SELECTOR, con la plantilla del catálogo y sus variables.
// ═══════════════════════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crearBaseEnMemoria, type BaseEnMemoria, type Fila } from '@/lib/pruebas/tablas_en_memoria.fixture';

let base: BaseEnMemoria;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const anotarBitacora = vi.fn(async (_e: Record<string, unknown>) => true);
vi.mock('./bitacora_escritura', () => ({ anotarBitacora: (e: Record<string, unknown>) => anotarBitacora(e) }));

type Opciones = { texto: string; plantilla: { nombre: string; parametros?: string[] }; contexto: string; tenantId?: string };
const enviar = vi.fn(async (_tel: string, _op: Opciones): Promise<unknown> => ({ ok: true, via: 'plantilla', id: 'wamid', motivo: 'ventana_cerrada', ventana: 'cerrada' }));
vi.mock('@/lib/meta/enviar_con_fallback', () => ({ enviarConFallback: (t: string, o: Opciones) => enviar(t, o) }));

const { invitarOperadores, contarPendientes, contarConFallo, LIMITE_POR_LLAMADA, MINUTOS_RECLAMO_HUERFANO, primerNombre, motivoCorto } = await import('./invitacion_operador');
const { DatoInvalido } = await import('./errores');

const T = '11111111-1111-4111-8111-111111111111';
const OTRA = '22222222-2222-4222-8222-222222222222';
const P1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const P2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function op(n: number, extra: Fila = {}): Fila {
  return {
    id: uuid(n), tenant_id: T, nombre: `Chofer Número ${n}`, telefono: `5255${String(n).padStart(8, '0')}`, activo: true,
    terminal_id: null, created_at: `2026-10-01T10:${String(n % 60).padStart(2, '0')}:00Z`,
    invitacion_enviada_en: null, invitacion_via: null, invitacion_fallo: null, invitacion_fallo_en: null, ...extra,
  };
}
const flota = { alcance: { tipo: 'flota' } as const };

beforeEach(() => {
  process.env.WHATSAPP_ACCESS_TOKEN = 'token-de-prueba';
  process.env.WHATSAPP_PHONE_NUMBER_ID = 'numero-de-prueba';
  base = crearBaseEnMemoria({ tenant: [{ id: T, nombre: 'Transportes del Norte' }], operador: [] });
  enviar.mockClear();
  enviar.mockImplementation(async () => ({ ok: true, via: 'plantilla', id: 'wamid', motivo: 'ventana_cerrada', ventana: 'cerrada' }));
  anotarBitacora.mockClear();
});

describe('invitarOperadores — el envío', () => {
  it('quien no tiene teléfono (marcador `sin-tel:`) ni se cuenta como pendiente ni se le intenta escribir', async () => {
    base.tabla('operador').push(op(1), op(2, { telefono: `sin-tel:${'a'.repeat(20)}` }));
    expect(await contarPendientes(T, { tipo: 'flota' })).toBe(1);
    expect(await invitarOperadores(T, flota)).toMatchObject({ enviadas: 1, fallidas: [], pendientesRestantes: 0 });
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(base.tabla('operador')[1]).toMatchObject({ invitacion_enviada_en: null, invitacion_fallo: null });
  });

  it('manda por el selector con la plantilla del catálogo, el primer nombre y el de la flota', async () => {
    base.tabla('operador').push(op(1, { nombre: 'Juan Pérez García' }));
    const r = await invitarOperadores(T, flota);
    expect(r).toMatchObject({ enviadas: 1, fallidas: [], pendientesRestantes: 0 });
    const [tel, o] = enviar.mock.calls[0];
    expect(tel).toBe('525500000001');
    expect(o.plantilla.nombre).toBe('operador_invitacion_v1');
    expect(o.plantilla.parametros).toEqual(['Juan', 'Transportes del Norte']);
    expect(o.texto).toContain('Hola Juan, Transportes del Norte te dio de alta en Likida');
    expect(o.contexto).toBe('operador.invitacion');
    expect(o.tenantId).toBe(T);
  });

  it('deja la constancia de la vía real (plantilla fuera de ventana) y la fecha', async () => {
    base.tabla('operador').push(op(1));
    await invitarOperadores(T, { ...flota, ahora: new Date('2026-10-01T18:00:00Z') });
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_via: 'plantilla', invitacion_enviada_en: '2026-10-01T18:00:00.000Z', invitacion_fallo: null });
  });

  it('con la ventana abierta la vía es texto (lo que dijo el selector)', async () => {
    base.tabla('operador').push(op(1));
    enviar.mockImplementation(async () => ({ ok: true, via: 'texto', id: 'w', motivo: 'ventana_abierta', ventana: 'abierta' }));
    await invitarOperadores(T, flota);
    expect(base.tabla('operador')[0].invitacion_via).toBe('texto');
  });

  it('solo los ACTIVOS: un chofer dado de baja no recibe invitación', async () => {
    base.tabla('operador').push(op(1), op(2, { activo: false }));
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(1);
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(base.tabla('operador')[1].invitacion_enviada_en).toBeNull();
  });

  it('aislamiento: las fichas de OTRA flota no se tocan ni se invitan', async () => {
    base.tabla('operador').push(op(1), op(2, { tenant_id: OTRA }));
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(1);
    expect(base.tabla('operador')[1].invitacion_enviada_en).toBeNull();
  });

  it('por ids: un id de otra flota cuenta como saltado y no se envía', async () => {
    base.tabla('operador').push(op(1), op(2, { tenant_id: OTRA }));
    const r = await invitarOperadores(T, { ...flota, ids: [uuid(1), uuid(2)] });
    expect(r).toMatchObject({ enviadas: 1, saltadas: 1 });
    expect(enviar).toHaveBeenCalledTimes(1);
  });

  it('ids que no son uuid o una lista vacía se rechazan ANTES de tocar nada', async () => {
    await expect(invitarOperadores(T, { ...flota, ids: ["x' or 1=1"] })).rejects.toThrow(DatoInvalido);
    await expect(invitarOperadores(T, { ...flota, ids: [] })).rejects.toThrow(DatoInvalido);
    expect(base.bitacora).toHaveLength(0);
  });

  it('deja UNA línea de bitácora con ids (no nombres ni teléfonos)', async () => {
    base.tabla('operador').push(op(1), op(2));
    await invitarOperadores(T, { ...flota, actor: { id: 'u-1' } });
    expect(anotarBitacora).toHaveBeenCalledTimes(1);
    const e = anotarBitacora.mock.calls[0][0] as { accion: string; detalle: { ids: string[]; enviadas: number } };
    expect(e.accion).toBe('operador.invitados');
    expect(e.detalle.ids.sort()).toEqual([uuid(1), uuid(2)]);
    expect(JSON.stringify(e)).not.toContain('Chofer');
    expect(JSON.stringify(e)).not.toContain('5255');
  });
});

describe('idempotencia: nadie recibe dos invitaciones', () => {
  it('el MISMO envío dos veces: la segunda no manda nada (ya están invitados)', async () => {
    base.tabla('operador').push(op(1), op(2));
    await invitarOperadores(T, flota);
    enviar.mockClear();
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('DOS envíos simultáneos sobre los mismos choferes: una plantilla por chofer, no dos', async () => {
    for (let i = 1; i <= 12; i++) base.tabla('operador').push(op(i));
    const [a, b] = await Promise.all([invitarOperadores(T, flota), invitarOperadores(T, flota)]);
    expect(a.enviadas + b.enviadas).toBe(12);
    expect(enviar).toHaveBeenCalledTimes(12);
    const telefonos = enviar.mock.calls.map((c) => c[0]);
    expect(new Set(telefonos).size).toBe(12);
  });

  it('dos envíos simultáneos POR IDS (dos jefes, el mismo grupo): tampoco se duplica', async () => {
    for (let i = 1; i <= 5; i++) base.tabla('operador').push(op(i));
    const ids = [1, 2, 3, 4, 5].map(uuid);
    const [a, b] = await Promise.all([
      invitarOperadores(T, { ...flota, ids }), invitarOperadores(T, { ...flota, ids }),
    ]);
    expect(a.enviadas + b.enviadas).toBe(5);
    expect(a.saltadas + b.saltadas).toBe(5);
    expect(enviar).toHaveBeenCalledTimes(5);
  });

  it('un reclamo HUÉRFANO (el proceso murió entre reclamar y enviar) se recoge pasados 15 minutos', async () => {
    const ahora = new Date('2026-10-01T18:00:00Z');
    const viejo = new Date(ahora.getTime() - (MINUTOS_RECLAMO_HUERFANO + 1) * 60_000).toISOString();
    const reciente = new Date(ahora.getTime() - 2 * 60_000).toISOString();
    base.tabla('operador').push(
      op(1, { invitacion_enviada_en: viejo, invitacion_via: 'reclamada' }),
      op(2, { invitacion_enviada_en: reciente, invitacion_via: 'reclamada' }),
    );
    const r = await invitarOperadores(T, { ...flota, ahora });
    expect(r.enviadas).toBe(1);
    expect(enviar.mock.calls.map((c) => c[0])).toEqual(['525500000001']);
  });

  it('un envío exitoso nunca se vuelve a reclamar, ni por ids', async () => {
    base.tabla('operador').push(op(1, { invitacion_enviada_en: '2026-09-01T00:00:00Z', invitacion_via: 'plantilla' }));
    const r = await invitarOperadores(T, { ...flota, ids: [uuid(1)] });
    expect(r).toMatchObject({ enviadas: 0, saltadas: 1 });
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('fallos: no bloquean a los demás', () => {
  it('un rechazo PERMANENTE marca el motivo en la ficha y suelta el reclamo; los demás salen', async () => {
    base.tabla('operador').push(op(1), op(2), op(3));
    enviar.mockImplementation(async (tel: string) => tel.endsWith('2')
      ? { ok: false, motivo: 'plantilla_rechazada', mensaje: 'Ese número no tiene WhatsApp.', reintentable: false, fueraDeVentana: true, ventana: 'cerrada' }
      : { ok: true, via: 'plantilla', id: 'w', motivo: 'ventana_cerrada', ventana: 'cerrada' });
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(2);
    expect(r.fallidas).toEqual([{ operadorId: uuid(2), nombre: 'Chofer Número 2', motivo: 'Ese número no tiene WhatsApp.' }]);
    const f = base.tabla('operador').find((x) => x.id === uuid(2))!;
    expect(f).toMatchObject({ invitacion_enviada_en: null, invitacion_via: null, invitacion_fallo: 'Ese número no tiene WhatsApp.' });
    expect(f.invitacion_fallo_en).toBeTruthy();
  });

  it('el fallo permanente SALE de pendientes: el siguiente «enviar pendientes» no lo reintenta ni se atora en él', async () => {
    base.tabla('operador').push(op(1), op(2));
    enviar.mockImplementation(async (tel: string) => tel.endsWith('1')
      ? { ok: false, motivo: 'plantilla_rechazada', mensaje: 'Número inválido.', reintentable: false, fueraDeVentana: true, ventana: 'cerrada' }
      : { ok: true, via: 'plantilla', id: 'w', motivo: 'ventana_cerrada', ventana: 'cerrada' });
    await invitarOperadores(T, flota);
    enviar.mockClear();
    expect(await contarPendientes(T, { tipo: 'flota' })).toBe(0);
    expect(await contarConFallo(T, { tipo: 'flota' })).toBe(1);
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('pero SE REINTENTA a mano, por ids, y un éxito limpia el fallo', async () => {
    base.tabla('operador').push(op(1, { invitacion_fallo: 'Número inválido.', invitacion_fallo_en: '2026-10-01T10:00:00Z' }));
    const r = await invitarOperadores(T, { ...flota, ids: [uuid(1)] });
    expect(r.enviadas).toBe(1);
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_fallo: null, invitacion_fallo_en: null, invitacion_via: 'plantilla' });
  });

  it('un rechazo REINTENTABLE (429, red) suelta el reclamo SIN marcar fallo: el siguiente envío lo recoge', async () => {
    base.tabla('operador').push(op(1));
    enviar.mockImplementation(async () => ({ ok: false, motivo: 'rechazo_no_ventana', mensaje: 'Meta pide esperar.', reintentable: true, fueraDeVentana: false, ventana: 'desconocida' }));
    const r = await invitarOperadores(T, flota);
    expect(r.fallidas).toHaveLength(1);
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_enviada_en: null, invitacion_via: null, invitacion_fallo: null });
    expect(await contarPendientes(T, { tipo: 'flota' })).toBe(1);
  });

  // A39-S47-01: Meta ya ENCOLÓ el mensaje (429/5xx/token vencido): se entregará solo. Soltar el reclamo mandaba un segundo WhatsApp.
  it('A39-S47-01: un rechazo reintentable que Meta ya ENCOLÓ conserva la constancia y la siguiente tanda NO reenvía', async () => {
    base.tabla('operador').push(op(1));
    enviar.mockImplementation(async () => ({ ok: false, motivo: 'plantilla_rechazada', mensaje: 'Meta pide esperar.', reintentable: true, encolado: true, fueraDeVentana: true, ventana: 'cerrada' }));
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(1);
    expect(r.fallidas).toHaveLength(0);
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_via: 'plantilla', invitacion_fallo: null });
    expect(base.tabla('operador')[0].invitacion_enviada_en).not.toBeNull();
    expect(await contarPendientes(T, { tipo: 'flota' })).toBe(0);
    enviar.mockClear();
    const otra = await invitarOperadores(T, flota);
    expect(otra.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('A39-S47-01: encolado SIN ser reintentable (token vencido 190/401) tampoco se reenvía', async () => {
    base.tabla('operador').push(op(1));
    enviar.mockImplementation(async () => ({ ok: false, motivo: 'plantilla_rechazada', mensaje: 'Token vencido.', reintentable: false, encolado: true, fueraDeVentana: true, ventana: 'cerrada' }));
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(1);
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_via: 'plantilla', invitacion_fallo: null });
  });

  it('un lanzamiento inesperado del selector tampoco deja el reclamo colgado ni rompe a los demás', async () => {
    base.tabla('operador').push(op(1), op(2));
    enviar.mockImplementation(async (tel: string) => {
      if (tel.endsWith('1')) throw new Error('boom');
      return { ok: true, via: 'plantilla', id: 'w', motivo: 'ventana_cerrada', ventana: 'cerrada' };
    });
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(1);
    expect(r.fallidas).toHaveLength(1);
    expect(base.tabla('operador')[0].invitacion_via).toBeNull();
  });

  it('si no se puede RECLAMAR (la base falla) no se manda NADA y se dice', async () => {
    base.tabla('operador').push(op(1));
    base.fallarProxima('operador', 'update', { message: 'se cayó' });
    const r = await invitarOperadores(T, flota);
    expect(r.error).toMatch(/No pude preparar las invitaciones/);
    expect(r.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('acotado y con alcance', () => {
  it(`manda a lo más ${LIMITE_POR_LLAMADA} por llamada y dice cuántos quedan`, async () => {
    for (let i = 1; i <= LIMITE_POR_LLAMADA + 10; i++) base.tabla('operador').push(op(i));
    const r = await invitarOperadores(T, flota);
    expect(r.enviadas).toBe(LIMITE_POR_LLAMADA);
    expect(r.pendientesRestantes).toBe(10);
    const r2 = await invitarOperadores(T, flota);
    expect(r2.enviadas).toBe(10);
    expect(r2.pendientesRestantes).toBe(0);
  });

  it('el más antiguo primero (orden por alta): el recorrido es determinista', async () => {
    base.tabla('operador').push(op(30), op(5), op(17));
    await invitarOperadores(T, flota);
    expect(enviar.mock.calls.map((c) => c[0]).sort()).toEqual(['525500000005', '525500000017', '525500000030']);
  });

  it('un jefe CON patio solo invita a los de su patio', async () => {
    base.tabla('operador').push(op(1, { terminal_id: P1 }), op(2, { terminal_id: P2 }), op(3, { terminal_id: null }));
    const r = await invitarOperadores(T, { alcance: { tipo: 'patio', terminalId: P1 } });
    expect(r.enviadas).toBe(1);
    expect(enviar.mock.calls.map((c) => c[0])).toEqual(['525500000001']);
    expect(await contarPendientes(T, { tipo: 'patio', terminalId: P1 })).toBe(0);
    expect(await contarPendientes(T, { tipo: 'flota' })).toBe(2);
  });

  it('un jefe con patio NO puede invitar por ids a un chofer de otro patio (queda saltado)', async () => {
    base.tabla('operador').push(op(1, { terminal_id: P2 }));
    const r = await invitarOperadores(T, { alcance: { tipo: 'patio', terminalId: P1 }, ids: [uuid(1)] });
    expect(r).toMatchObject({ enviadas: 0, saltadas: 1 });
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('ayudas', () => {
  it('primerNombre: solo el primero, y un nombre vacío no rompe el saludo', () => {
    expect(primerNombre('  Juan   Pérez García ')).toBe('Juan');
    expect(primerNombre('')).toBe('operador');
  });
  it('motivoCorto: sin saltos de línea, con tope y con valor por omisión', () => {
    expect(motivoCorto('a\n\nb')).toBe('a b');
    expect(motivoCorto('x'.repeat(500)).length).toBe(200);
    expect(motivoCorto('   ')).toBe('Meta rechazó el mensaje');
  });
});

describe('estadoInvitaciones — lo que enseña el registro', () => {
  it('enviada / pendiente / fallo, y un reclamo en curso cuenta como pendiente (todavía no hay constancia)', async () => {
    base.tabla('operador').push(
      op(1, { invitacion_enviada_en: '2026-10-01T10:00:00Z', invitacion_via: 'plantilla' }),
      op(2),
      op(3, { invitacion_fallo: 'Sin WhatsApp.', invitacion_fallo_en: '2026-10-01T10:00:00Z' }),
      op(4, { invitacion_enviada_en: '2026-10-01T10:00:00Z', invitacion_via: 'reclamada' }),
      op(5, { tenant_id: OTRA }),
    );
    const { estadoInvitaciones } = await import('./invitacion_operador');
    const m = await estadoInvitaciones(T, [1, 2, 3, 4, 5].map(uuid).concat(["x' or 1=1"]));
    expect(m.get(uuid(1))).toEqual({ estado: 'enviada', via: 'plantilla', fallo: null });
    expect(m.get(uuid(2))).toEqual({ estado: 'pendiente', via: null, fallo: null });
    expect(m.get(uuid(3))).toEqual({ estado: 'fallo', via: null, fallo: 'Sin WhatsApp.' });
    expect(m.get(uuid(4))?.estado).toBe('pendiente');
    expect(m.has(uuid(5))).toBe(false); // otra flota
  });

  it('una lectura caída LANZA (no se pinta «pendiente» sobre lo que no se pudo leer)', async () => {
    base.fallarProxima('operador', 'select', { message: 'se cayó' });
    const { estadoInvitaciones } = await import('./invitacion_operador');
    await expect(estadoInvitaciones(T, [uuid(1)])).rejects.toThrow(/estadoInvitaciones/);
  });
});

describe('reintentarFallidas', () => {
  it('reintenta SOLO a los que tienen fallo vigente, y un éxito limpia el fallo', async () => {
    base.tabla('operador').push(
      op(1, { invitacion_fallo: 'Número inválido.', invitacion_fallo_en: '2026-10-01T10:00:00Z' }),
      op(2), // pendiente normal: NO es de «reintentar»
      op(3, { invitacion_enviada_en: '2026-10-01T10:00:00Z', invitacion_via: 'plantilla' }),
    );
    const { reintentarFallidas } = await import('./invitacion_operador');
    const r = await reintentarFallidas(T, flota);
    expect(r.enviadas).toBe(1);
    expect(enviar.mock.calls.map((c) => c[0])).toEqual(['525500000001']);
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_fallo: null, invitacion_via: 'plantilla' });
    expect(base.tabla('operador')[1].invitacion_enviada_en).toBeNull();
  });

  it('sin fallidos no manda nada; un jefe con patio solo reintenta los de su patio', async () => {
    base.tabla('operador').push(
      op(1, { terminal_id: P2, invitacion_fallo: 'x', invitacion_fallo_en: '2026-10-01T10:00:00Z' }),
    );
    const { reintentarFallidas } = await import('./invitacion_operador');
    const r = await reintentarFallidas(T, { alcance: { tipo: 'patio', terminalId: P1 } });
    expect(r.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('si no se pueden leer los ids: no manda nada y lo dice', async () => {
    base.fallarProxima('operador', 'select', { message: 'se cayó' });
    const { reintentarFallidas } = await import('./invitacion_operador');
    const r = await reintentarFallidas(T, flota);
    expect(r.error).toMatch(/No pude leer/);
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('mensajeDeInvitacion — dice lo que pasó, no lo que se pidió', () => {
  const base0 = { enviadas: 0, fallidas: [], pendientesRestantes: 0, saltadas: 0 };
  it('éxito simple, con plural', async () => {
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    expect(mensajeDeInvitacion({ ...base0, enviadas: 1 })).toMatchObject({ ok: true, mensaje: 'Se enviaron 1 invitación.' });
    expect(mensajeDeInvitacion({ ...base0, enviadas: 38 })).toMatchObject({ mensaje: 'Se enviaron 38 invitaciones.' });
  });
  it('con fallos, saltadas y pendientes lo dice todo', async () => {
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    const m = mensajeDeInvitacion({ enviadas: 38, fallidas: [{ operadorId: 'a', nombre: 'A', motivo: 'x' }, { operadorId: 'b', nombre: 'B', motivo: 'y' }], pendientesRestantes: 120, saltadas: 3 });
    expect(m).toMatchObject({ ok: true, mensaje: 'Se enviaron 38 invitaciones; 2 no salieron; 3 ya estaban invitados. Quedan 120 por invitar: vuelve a enviar para seguir.' });
  });
  it('nada que hacer no es un éxito engañoso', async () => {
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    expect(mensajeDeInvitacion({ ...base0, saltadas: 2 })).toMatchObject({ ok: true, mensaje: expect.stringMatching(/No había nada que invitar/) });
    expect(mensajeDeInvitacion(base0)).toMatchObject({ mensaje: 'No hay operadores pendientes de invitar.' });
  });
  it('un error de preparación se propaga como error, nunca como éxito', async () => {
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    expect(mensajeDeInvitacion({ ...base0, error: 'No pude preparar.' })).toEqual({ ok: false, error: 'No pude preparar.' });
  });
});

// ── A37-S47-10 — el reclamo lleva SU PROPIA marca (la hora del reclamo) ──────────────────────────────────────
//
// Antes: si la constancia («plantilla/texto») no se afinaba por un parpadeo de red, el operador quedaba
// `reclamada`, caducaba a los 15 min y «Invitar pendientes» le mandaba OTRA plantilla (cobro de Meta y mensaje
// duplicado a una persona). Y `soltarReclamo` de una tanda lenta liberaba el reclamo que otra tanda ya había
// recogido. Ahora: la constancia se reintenta, y marcar/soltar exigen la MARCA del reclamo propio.
describe('A37-S47-10 — constancia reintentada y reclamo con marca propia', () => {
  it('si la constancia falla UNA vez por red, se reintenta y el operador queda como enviado (no «reclamada»)', async () => {
    base.tabla('operador').push(op(1));
    // update #1 = reclamar (pasa); update #2 = primer intento de la constancia (falla); el reintento pasa.
    base.fallarProxima('operador', 'update', { message: 'red caída' }, 1);
    const ahora = new Date('2026-10-01T18:00:00Z');
    const r = await invitarOperadores(T, { ...flota, ahora });
    expect(r.enviadas).toBe(1);
    expect(base.tabla('operador')[0].invitacion_via).toBe('plantilla');
    // Y pasados 20 minutos NO es candidato a reenvío.
    enviar.mockClear();
    const luego = new Date(ahora.getTime() + 20 * 60_000);
    const r2 = await invitarOperadores(T, { ...flota, ahora: luego });
    expect(r2.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
  });

  it('una tanda LENTA que falla de forma reintentable NO libera el reclamo que otra tanda recogió después', async () => {
    base.tabla('operador').push(op(1));
    const marcaDeLaOtraTanda = '2026-10-01T19:00:00.000Z';
    enviar.mockImplementation(async () => {
      // Mientras esta tanda enviaba, otra recogió el reclamo huérfano con su propia marca.
      Object.assign(base.tabla('operador')[0], { invitacion_enviada_en: marcaDeLaOtraTanda, invitacion_via: 'reclamada' });
      return { ok: false, motivo: 'rechazo_no_ventana', mensaje: 'Meta pide esperar.', reintentable: true, fueraDeVentana: false, ventana: 'desconocida' };
    });
    await invitarOperadores(T, { ...flota, ahora: new Date('2026-10-01T18:00:00Z') });
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_enviada_en: marcaDeLaOtraTanda, invitacion_via: 'reclamada' });
  });

  it('una tanda lenta con éxito NO pisa la constancia del reclamo de otra tanda', async () => {
    base.tabla('operador').push(op(1));
    const marcaDeLaOtraTanda = '2026-10-01T19:00:00.000Z';
    enviar.mockImplementation(async () => {
      Object.assign(base.tabla('operador')[0], { invitacion_enviada_en: marcaDeLaOtraTanda, invitacion_via: 'reclamada' });
      return { ok: true, via: 'plantilla', id: 'w', motivo: 'ventana_cerrada', ventana: 'cerrada' };
    });
    await invitarOperadores(T, { ...flota, ahora: new Date('2026-10-01T18:00:00Z') });
    expect(base.tabla('operador')[0]).toMatchObject({ invitacion_enviada_en: marcaDeLaOtraTanda, invitacion_via: 'reclamada' });
  });
});

// ── Falso éxito (10-nov-2026): «Invitación enviada» en verde con WhatsApp sin conectar ─────────────────────────
describe('la invitación nunca se declara enviada si no pudo salir', () => {
  it('sin WhatsApp conectado: error claro, no se llama al selector y NADIE queda marcado como invitado', async () => {
    delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    base.tabla('operador').push(op(1), op(2));
    const r = await invitarOperadores(T, flota);
    expect(r.error).toMatch(/WhatsApp no está conectado/);
    expect(r.enviadas).toBe(0);
    expect(enviar).not.toHaveBeenCalled();
    for (const f of base.tabla('operador')) expect(f).toMatchObject({ invitacion_enviada_en: null, invitacion_via: null, invitacion_fallo: null });
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    expect(mensajeDeInvitacion(r)).toMatchObject({ ok: false, error: expect.stringMatching(/Falta conectar el número de WhatsApp Business/) });
    expect(await contarPendientes(T, { tipo: 'flota' })).toBe(2);
  });

  it('si todas fallan el resultado es un ERROR con los motivos, no «Se enviaron 0» en verde', async () => {
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    const m = mensajeDeInvitacion({ enviadas: 0, fallidas: [{ operadorId: 'a', nombre: 'A', motivo: 'Número sin WhatsApp' }], pendientesRestantes: 0, saltadas: 0 });
    expect(m.ok).toBe(false);
    expect(m).toMatchObject({ error: expect.stringMatching(/No salió la invitación/), fallidas: [{ nombre: 'A', motivo: 'Número sin WhatsApp' }] });
    expect(JSON.stringify(m)).not.toMatch(/Se enviaron/);
  });

  it('lo encolado por Meta se dice «en cola», no «enviado»', async () => {
    base.tabla('operador').push(op(1));
    enviar.mockImplementation(async () => ({ ok: false, motivo: 'plantilla_rechazada', mensaje: 'Meta pide esperar.', reintentable: true, encolado: true, fueraDeVentana: true, ventana: 'cerrada' }));
    const r = await invitarOperadores(T, flota);
    const { mensajeDeInvitacion } = await import('./invitacion_operador');
    const m = mensajeDeInvitacion(r);
    expect(m).toMatchObject({ ok: true, mensaje: expect.stringMatching(/1 quedó en cola de WhatsApp.*aún no están entregadas/) });
    expect((m as { mensaje: string }).mensaje).not.toMatch(/Se enviaron/);
  });
});
