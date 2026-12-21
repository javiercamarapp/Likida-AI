import { beforeEach, describe, expect, it, vi } from 'vitest';

// A77-BAK-01: el nombre del operador se lee ANTES de la RPC para poder hallar en
// `regla_disparo.evidencia` el texto que lo cita (A37-S56-06). Esa lectura es la
// ÚNICA de `ejecutarCancelacionArco` cuyo fallo no se decía: `acotada()` resuelve
// su tope POR VALOR (`presupuesto.ts:266-271`, `{data:null,error:{...}}`), así que
// el `try/catch` no se entera, `nombreOperador` queda en `null`, la pasada `ilike`
// se SALTA (`repo.ts:2197`) y la función devuelve `ok:true` SIN `errorEvidencia`.
// El aviso al titular afirma entonces que se sustituyó su nombre sobre una
// evidencia que lo sigue citando en claro. Contrato de la casa, escrito en el
// propio archivo: «no se afirma un borrado que no ocurrió».

type Op = [string, ...unknown[]];
const d = vi.hoisted(() => ({
  rpc: vi.fn(), enviar: vi.fn(),
  llamadas: [] as Array<{ tabla: string; ops: Array<[string, ...unknown[]]> }>,
  solicitud: null as Record<string, unknown> | null,
  operador: null as Record<string, unknown> | null,
  errorNombre: null as { message: string } | null,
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
      // El tope de `acotada` NO lanza: entrega el error como VALOR.
      if (tabla === 'operador' && d.errorNombre) return { data: null, error: d.errorNombre };
      return { data: tabla === 'operador' ? d.operador : d.solicitud, error: null };
    };
    b.then = (res: (v: unknown) => unknown) => res({ data: [], error: null });
    return b;
  },
}) }));
vi.mock('@/lib/meta/client', async (importar) => ({ ...await importar<typeof import('@/lib/meta/client')>(), enviarRespuestaArco: d.enviar }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { ejecutarCancelacionArco } from './repo';

beforeEach(() => {
  vi.clearAllMocks();
  d.llamadas.length = 0;
  d.errorNombre = null;
  d.solicitud = { titular_ref: '5299', tipo: 'cancelacion', titular_user_id: null, operador_id: 'op-1' };
  d.operador = { nombre: 'Operador Sintetico' };
  d.rpc.mockResolvedValue({ data: { ok: true }, error: null });
  d.enviar.mockResolvedValue({ ok: true });
});

const updates = () => d.llamadas.filter((l) => l.tabla === 'regla_disparo' && l.ops.some((o) => o[0] === 'update'));

describe('ejecutarCancelacionArco — nombre del operador ilegible (A77-BAK-01)', () => {
  it('si el nombre no se pudo leer, la pasada por nombre NO corre y la función lo DICE', async () => {
    d.errorNombre = { message: 'sin respuesta en 8000 ms (tope de consulta)' };
    const r = await ejecutarCancelacionArco('t-1', 's-1');

    // La cancelación ya se ejecutó en la RPC: no se deshace.
    expect(r.ok).toBe(true);
    // Sin nombre, solo corre la pasada por `objeto_id`: la que cita el nombre se salta.
    expect(updates()).toHaveLength(1);
    // Y justo por eso tiene que DECIRLO: la evidencia que cite al operador por su
    // nombre sigue en claro. Afirmar lo contrario es la falla que esta prueba cubre.
    expect(r.errorEvidencia, 'la evidencia quedó incompleta y la función la reportó como hecha').toBeTruthy();
    expect(String(r.errorEvidencia)).toMatch(/nombre/i);
  });

  it('con el nombre legible siguen corriendo las dos pasadas y no se reporta error', async () => {
    const r = await ejecutarCancelacionArco('t-1', 's-1');
    expect(r.ok).toBe(true);
    expect(updates()).toHaveLength(2);
    expect(r.errorEvidencia).toBeUndefined();
  });
});
