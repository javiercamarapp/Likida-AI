import { beforeEach, describe, expect, it, vi } from 'vitest';

// F124 y F123: lo que se le pide a la base al listar, contar, buscar por id y topar las tareas. El doble guarda la cadena de cada consulta.
type Paso = [string, ...unknown[]];
let consultas: Paso[][] = [];
let responder: (pasos: Paso[]) => { data?: unknown; count?: number | null; error: { code?: string; message: string } | null } = () => ({ data: [], error: null });
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      const pasos: Paso[] = [['from', tabla]];
      consultas.push(pasos);
      const p: unknown = new Proxy({}, {
        get: (_t, k) => k === 'then'
          ? (ok: (v: unknown) => unknown, mal: (e: unknown) => unknown) => Promise.resolve().then(() => responder(pasos)).then(ok, mal)
          : (...a: unknown[]) => { pasos.push([String(k), ...a]); return p; },
      });
      return p;
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, redactarTexto: (s: string) => s }));

const { crearFuentesReales, TOPE_TAREAS_FLOTA_HORA, TOPE_TAREAS_USUARIO_HORA } = await import('./fuentes_reales');
const F = crearFuentesReales();
const fila = (id: string, motivo = 'otro') => ({ id, creada_en: '2026-12-24T10:00:00Z', destino: 'jefe_de_trafico', motivo, viaje_folio: null, resumen: 'x', pedida_por_rol: 'encargado' });
const esUrgentes = (p: Paso[]) => p.some((x) => x[0] === 'eq' && x[1] === 'motivo' && x[2] === 'posible_emergencia');

beforeEach(() => { consultas = []; responder = () => ({ data: [], error: null }); });

describe('F124: la lista de tareas abiertas', () => {
  it('lee las posibles emergencias aparte y las pone arriba, aunque haya muchas tareas más nuevas', async () => {
    responder = (p) => ({ data: esUrgentes(p) ? [fila('e1', 'posible_emergencia')] : [fila('n1'), fila('n2')], error: null });
    const l = await F.escalacionesAbiertas('t1', 21, { rol: 'encargado' });
    expect(l!.map((x) => x.id)).toEqual(['e1', 'n1', 'n2']);
    expect(consultas[1]).toContainEqual(['limit', 20]);
  });

  it('el rol se filtra en la consulta, antes del límite', async () => {
    await F.escalacionesAbiertas('t1', 21, { rol: 'encargado' });
    for (const c of consultas) {
      expect(c).toContainEqual(['not', 'destino', 'in', '(liquidacion,contador)']);
      expect(c).toContainEqual(['not', 'motivo', 'in', '(diferencia_liquidacion,duda_fiscal)']);
    }
    consultas = [];
    await F.escalacionesAbiertas('t1', 21, { rol: 'flota_admin' });
    expect(consultas.flat().some((x) => x[0] === 'not' || x[0] === 'or')).toBe(false);
    consultas = [];
    expect(await F.escalacionesAbiertas('t1', 21, { rol: 'rol_que_no_existe' })).toEqual([]);
    expect(consultas).toEqual([]);
  });

  it('el conteo de avisos lo hace la base, sin tope de filas; sin conteo falla en vez de decir cero', async () => {
    responder = () => ({ count: 137, error: null });
    expect(await F.contarEscalacionesAbiertas('t1', 'encargado')).toBe(137);
    responder = () => ({ count: null, error: null });
    await expect(F.contarEscalacionesAbiertas('t1', 'encargado')).rejects.toThrow();
  });

  it('una tarea se busca por id dentro de la flota y abierta', async () => {
    responder = () => ({ data: [fila('n9')], error: null });
    expect((await F.escalacionAbierta('t1', 'n9'))!.id).toBe('n9');
    expect(consultas[0]).toEqual(expect.arrayContaining([['eq', 'tenant_id', 't1'], ['eq', 'id', 'n9'], ['eq', 'estado', 'abierta']]));
  });
});

describe('F123: cuántas tareas puede dejar el asistente en una hora', () => {
  const pedir = (motivo: 'otro' | 'posible_emergencia') => F.crearEscalacion('t1', { destino: 'mesa_de_control', motivo, viajeFolio: null, resumen: 'algo pasa' }, { rol: 'encargado', usuarioId: 'u1' });
  const inserto = () => consultas.some((c) => c.some((x) => x[0] === 'insert'));
  const conRecientes = (n: number, usuario: string) => {
    responder = (p) => p.some((x) => x[0] === 'insert') ? { data: { id: 'nueva' }, error: null }
      : p.some((x) => x[0] === 'select' && x[1] === 'pedida_por_usuario') ? { data: Array.from({ length: n }, () => ({ pedida_por_usuario: usuario })), error: null }
        : { data: [], error: null };
  };

  it('pasado el tope por usuario o por flota no abre otra; por debajo sí', async () => {
    conRecientes(TOPE_TAREAS_USUARIO_HORA, 'u1');
    expect(await pedir('otro')).toEqual({ estado: 'tope' });
    conRecientes(TOPE_TAREAS_FLOTA_HORA, 'otra-persona');
    expect(await pedir('otro')).toEqual({ estado: 'tope' });
    expect(inserto()).toBe(false);
    conRecientes(TOPE_TAREAS_USUARIO_HORA - 1, 'u1');
    expect((await pedir('otro')).estado).toBe('creada');
  });

  it('una posible emergencia se abre siempre, sin mirar el tope', async () => {
    conRecientes(TOPE_TAREAS_FLOTA_HORA, 'u1');
    expect((await pedir('posible_emergencia')).estado).toBe('creada');
  });

  it('si no se puede contar, la tarea se abre: perder el pase a una persona es peor', async () => {
    responder = (p) => p.some((x) => x[0] === 'insert') ? { data: { id: 'nueva' }, error: null }
      : p.some((x) => x[0] === 'select' && x[1] === 'pedida_por_usuario') ? { error: { code: '57014', message: 'timeout' } } : { data: [], error: null };
    expect((await pedir('otro')).estado).toBe('creada');
  });
});
