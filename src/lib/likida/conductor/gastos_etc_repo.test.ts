import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

type Respuesta = { data?: unknown; error?: { message: string; code?: string } | null };
interface Registro { tabla: string; ops: Array<[string, ...unknown[]]> }
const registros: Registro[] = [];
let respuestas: Respuesta[] = [];
const rpcs: Array<[string, unknown]> = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: async (nombre: string, args: unknown) => { rpcs.push([nombre, args]); return respuestas.shift() ?? { data: null, error: null }; },
    from: (tabla: string) => {
      const reg: Registro = { tabla, ops: [] };
      registros.push(reg);
      const proxy: unknown = new Proxy({}, {
        get: (_t, prop: string) => {
          if (prop === 'then') return (res: (r: Respuesta) => unknown) => res(respuestas.shift() ?? { data: [], error: null });
          return (...args: unknown[]) => { if (prop !== 'abortSignal') reg.ops.push([prop, ...args]); return proxy; };
        },
      });
      return proxy;
    },
  }),
}));

const repo = await import('./repo');
const { atenderGastosOficina } = await import('./repo_validacion');

beforeEach(() => { registros.length = 0; rpcs.length = 0; respuestas = []; });

const AHORA = new Date('2026-12-24T18:00:00.000Z');
const FALTA = { message: 'relation "public.viaje_gastos_respuesta" does not exist', code: '42P01' };
const CAIDA = { message: 'connection reset', code: '08006' };

describe('1043 · gastos/ETC (repo real, base simulada)', () => {
  it('guardar pasa por la función que verifica flota, viaje y operador, y devuelve su desenlace', async () => {
    for (const data of ['guardado', 'ya_respondio', 'no_encontrado'] as const) {
      respuestas = [{ data, error: null }];
      expect(await repo.guardarRespuestaGastos('t1', 'v1', 'o1', 'si', AHORA)).toBe(data);
    }
    expect(rpcs[0]).toEqual(['responder_gastos_viaje', { p_tenant: 't1', p_viaje: 'v1', p_operador: 'o1', p_respuesta: 'si', p_ahora: AHORA.toISOString() }]);
  });

  it('sin la 1043 dice «sin_almacen»; con la base caída o una respuesta rara, «fallo»: nunca finge que guardó', async () => {
    respuestas = [{ data: null, error: { message: 'Could not find the function public.responder_gastos_viaje', code: 'PGRST202' } }];
    expect(await repo.guardarRespuestaGastos('t1', 'v1', 'o1', 'si', AHORA)).toBe('sin_almacen');
    respuestas = [{ data: null, error: CAIDA }];
    expect(await repo.guardarRespuestaGastos('t1', 'v1', 'o1', 'si', AHORA)).toBe('fallo');
    respuestas = [{ data: null, error: null }];
    expect(await repo.guardarRespuestaGastos('t1', 'v1', 'o1', 'si', AHORA)).toBe('fallo');
  });

  it('el reclamo del aviso se gana una vez, dentro de la flota y solo si pidió y nadie lo atendió', async () => {
    respuestas = [{ data: [{ viaje_id: 'v1' }], error: null }, { data: [], error: null }, { data: null, error: CAIDA }];
    expect(await repo.reclamarAvisoGastos('t1', 'v1', AHORA)).toBe('ganado');
    expect(await repo.reclamarAvisoGastos('t1', 'v1', AHORA)).toBe('perdido');
    expect(await repo.reclamarAvisoGastos('t1', 'v1', AHORA)).toBe('fallo');
    for (const op of [['eq', 'tenant_id', 't1'], ['eq', 'respuesta', 'si'], ['is', 'aviso_reclamado_en', null], ['is', 'atendido_en', null]]) expect(registros[0].ops).toContainEqual(op);
  });

  it('pendientes: solo «sí» sin atender de esa flota; sin la 1043 no hay ninguno y una caída se propaga', async () => {
    respuestas = [{ data: [{ viaje_id: 'v1', respondido_en: '2026-12-24T17:00:00.000Z', aviso_ok: false }], error: null }];
    expect(await repo.leerGastosPendientes('t1', ['v1'])).toEqual([{ viajeId: 'v1', desde: '2026-12-24T17:00:00.000Z', avisoOk: false }]);
    for (const op of [['eq', 'tenant_id', 't1'], ['eq', 'respuesta', 'si'], ['is', 'atendido_en', null]]) expect(registros[0].ops).toContainEqual(op);
    respuestas = [{ data: null, error: FALTA }];
    expect(await repo.leerGastosPendientes('t1', ['v1'])).toEqual([]);
    respuestas = [{ data: null, error: CAIDA }];
    await expect(repo.leerGastosPendientes('t1', ['v1'])).rejects.toThrow();
  });

  it('atender deja firma, motivo y hora; quien llega segundo recibe false y una caída es null', async () => {
    respuestas = [{ data: [{ viaje_id: 'v1' }], error: null }, { data: [], error: null }, { data: null, error: CAIDA }];
    const actor = { usuarioId: 'u1', email: 'jefe@flota.mx' };
    expect(await atenderGastosOficina('t1', 'v1', actor, 'vale generado', AHORA)).toBe(true);
    expect(registros[0].ops[0]).toEqual(['update', { atendido_en: AHORA.toISOString(), atendido_por: 'u1', atendido_email: 'jefe@flota.mx', atendido_motivo: 'vale generado' }]);
    expect(registros[0].ops).toContainEqual(['eq', 'tenant_id', 't1']);
    expect(await atenderGastosOficina('t1', 'v1', actor, 'vale generado', AHORA)).toBe(false);
    expect(await atenderGastosOficina('t1', 'v1', actor, 'vale generado', AHORA)).toBeNull();
  });
});
