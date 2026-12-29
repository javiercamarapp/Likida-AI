import { beforeEach, describe, expect, it, vi } from 'vitest';

// A37-S56-06: `regla_disparo.evidencia` guarda el nombre del operador en texto
// plano («<nombre> lleva N viajes sin liquidar») y la cancelación ARCO no la
// alcanzaba. Sin migración: tras la RPC, el código reemplaza la evidencia que
// cite al operador (por objeto_id o por su nombre), conservando el sello.

type Op = [string, ...unknown[]];
const d = vi.hoisted(() => ({
  rpc: vi.fn(), enviar: vi.fn(),
  llamadas: [] as Array<{ tabla: string; ops: Array<[string, ...unknown[]]> }>,
  solicitud: null as Record<string, unknown> | null,
  operador: null as Record<string, unknown> | null,
  falla: false, fallaNombre: false, fallaCola: false,
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({
  rpc: d.rpc,
  auth: { admin: { deleteUser: vi.fn(), updateUserById: vi.fn() } },
  from: (tabla: string) => {
    const ll = { tabla, ops: [] as Op[] };
    d.llamadas.push(ll);
    const b: Record<string, unknown> = {};
    for (const m of ['select', 'update', 'eq', 'in', 'is', 'neq', 'ilike', 'order', 'limit']) b[m] = (...a: unknown[]) => { ll.ops.push([m, ...a]); return b; };
    b.maybeSingle = async () => {
      // `acotada` reporta su tope POR VALOR: {data:null, error:{...}}, no lanza.
      if (d.fallaNombre && tabla === 'operador') return { data: null, error: { message: 'sin respuesta en 8000 ms (tope de consulta)' } };
      return { data: tabla === 'operador' ? d.operador : d.solicitud, error: null };
    };
    b.then = (res: (v: unknown) => unknown) => {
      if (d.fallaCola && tabla === 'wa_outbox') return res({ data: null, error: { message: 'cola caída' } });
      if (d.falla && tabla === 'regla_disparo') return res({ data: null, error: { message: 'caído' } });
      return res({ data: [], error: null });
    };
    return b;
  },
}) }));
vi.mock('@/lib/meta/client', async (importar) => ({ ...await importar<typeof import('@/lib/meta/client')>(), enviarRespuestaArco: d.enviar }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { ejecutarCancelacionArco } from './repo';

beforeEach(() => {
  vi.clearAllMocks();
  d.llamadas.length = 0;
  d.falla = false;
  d.fallaNombre = false;
  d.fallaCola = false;
  d.solicitud = { titular_ref: '5299', tipo: 'cancelacion', titular_user_id: null, operador_id: 'op-1' };
  d.operador = { nombre: 'Operador Sintetico' };
  d.rpc.mockResolvedValue({ data: { ok: true }, error: null });
  d.enviar.mockResolvedValue({ ok: true });
});

const updates = () => d.llamadas.filter((l) => l.tabla === 'regla_disparo' && l.ops.some((o) => o[0] === 'update'));

describe('ejecutarCancelacionArco — evidencia de reglas (A37-S56-06)', () => {
  it('anonimiza la evidencia de las filas del operador y las que citan su nombre, sin borrar el sello', async () => {
    const r = await ejecutarCancelacionArco('t-1', 's-1');
    expect(r.ok).toBe(true);
    const ups = updates();
    expect(ups).toHaveLength(2);
    for (const u of ups) {
      const set = u.ops.find((o) => o[0] === 'update')![1] as Record<string, unknown>;
      expect(Object.keys(set)).toEqual(['evidencia']);
      expect(String(set.evidencia)).not.toContain('Sintetico');
      expect(u.ops).toContainEqual(['eq', 'tenant_id', 't-1']);
    }
    expect(ups[0].ops).toContainEqual(['eq', 'objeto', 'operador']);
    expect(ups[0].ops).toContainEqual(['eq', 'objeto_id', 'op-1']);
    expect(ups[1].ops).toContainEqual(['ilike', 'evidencia', '%Operador Sintetico%']);
  });

  it('escapa % y _ del nombre en el patrón', async () => {
    d.operador = { nombre: '100%_Raro' };
    await ejecutarCancelacionArco('t-1', 's-1');
    expect(updates()[1].ops).toContainEqual(['ilike', 'evidencia', '%100\\%\\_Raro%']);
  });

  it('si la RPC se niega no toca la evidencia', async () => {
    d.rpc.mockResolvedValue({ data: { ok: false, motivo: 'ya cerrada' }, error: null });
    await ejecutarCancelacionArco('t-1', 's-1');
    expect(updates()).toHaveLength(0);
  });

  it('un titular de oficina (sin operador_id) no la toca', async () => {
    d.solicitud = { titular_ref: '5299', tipo: 'cancelacion', titular_user_id: 'u-1', operador_id: null };
    await ejecutarCancelacionArco('t-1', 's-1');
    expect(updates()).toHaveLength(0);
  });

  // A84-BAK-01 (REINCIDENTE de la 77): la lectura del NOMBRE también reporta su
  // fallo por valor. Si se descarta, `nombre` queda null, la pasada por nombre se
  // salta en silencio y el titular recibe «se sustituyeron tu nombre y tu
  // teléfono» sobre una fila que lo sigue citando en claro.
  it('si no se pudo LEER el nombre, la pasada por nombre no corre y la cancelación lo DICE', async () => {
    d.fallaNombre = true;
    const r = await ejecutarCancelacionArco('t-1', 's-1');
    expect(r.ok).toBe(true);
    // la pasada por objeto_id sí corre: no depende del nombre.
    expect(updates()).toHaveLength(1);
    expect(updates()[0].ops).toContainEqual(['eq', 'objeto_id', 'op-1']);
    // y NO se afirma en silencio un borrado que no ocurrió.
    expect(r.errorEvidencia).toMatch(/nombre/i);
  });

  it('si falla, la cancelación sigue ok pero lo DICE (errorEvidencia)', async () => {
    d.falla = true;
    const r = await ejecutarCancelacionArco('t-1', 's-1');
    expect(r.ok).toBe(true);
    expect(r.errorEvidencia).toMatch(/caído/);
  });
});

// `wa_outbox` guarda 90 días el número y el texto de cada mensaje y la RPC no la toca: al titular se le decía «se eliminaron tus
// conversaciones» con sus mensajes todavía en la cola, y lo pendiente le seguía llegando.
describe('ejecutarCancelacionArco — cola de salida de WhatsApp', () => {
  const cola = () => d.llamadas.filter((l) => l.tabla === 'wa_outbox');

  it('vacía el número y el texto de lo enviado y detiene lo pendiente, por el teléfono del operador, ANTES de avisarle', async () => {
    d.operador = { nombre: 'Operador Sintetico', telefono: '+52 999 000 0001' };
    d.enviar.mockImplementation(async () => { expect(cola()).toHaveLength(2); return { ok: true }; });
    const r = await ejecutarCancelacionArco('t-1', 's-1');
    expect(r).toMatchObject({ ok: true, avisada: true });
    expect(r.errorMensajes).toBeUndefined();
    const [vivas, enviadas] = cola().map((l) => l.ops);
    expect(vivas[0]).toEqual(['update', { estado: 'dead', payload: { cancelacion_arco: true }, ultimo_error: 'cancelacion_arco' }]);
    expect(vivas).toContainEqual(['neq', 'estado', 'sent']);
    expect(enviadas[0]).toEqual(['update', { payload: { cancelacion_arco: true }, ultimo_error: 'cancelacion_arco' }]);
    expect(enviadas).toContainEqual(['eq', 'estado', 'sent']);
    for (const ops of [vivas, enviadas]) {
      const filtro = ops.find((o) => o[0] === 'in')!;
      expect(filtro[1]).toBe('payload->>to');
      expect(filtro[2]).toEqual(expect.arrayContaining(['529990000001', '5219990000001']));
    }
  });

  it('sin un número utilizable no toca la cola (jamás un UPDATE sin destinatario)', async () => {
    d.solicitud = { ...d.solicitud, titular_ref: null };
    d.operador = { nombre: 'Operador Sintetico', telefono: 'sin-tel:abcdefghijklmnopqrst' };
    await ejecutarCancelacionArco('t-1', 's-1');
    expect(cola()).toHaveLength(0);
  });

  it('si la cola no se pudo vaciar, la cancelación lo DICE (errorMensajes)', async () => {
    d.fallaCola = true;
    d.operador = { nombre: 'Operador Sintetico', telefono: '529990000001' };
    const r = await ejecutarCancelacionArco('t-1', 's-1');
    expect(r).toMatchObject({ ok: true, errorMensajes: 'cola caída' });
    expect(String(d.enviar.mock.calls.at(-1)?.[1])).toMatch(/todavía no se pudieron borrar de la cola/);
  });
});
