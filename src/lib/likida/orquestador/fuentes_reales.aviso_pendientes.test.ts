import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// F94 (antes R09-4): el reparto por flota lo hace la base (1064). Esta prueba fija que el código pide la función con el tope por flota y que
// ya no lee un número fijo de filas para repartirlas después; el reparto se ejercita contra Postgres en
// supabase/tests/1063_propuesta_de_pago_y_avisos_por_turnos.sql.
const rpcs: Array<[string, unknown]> = [];
const tablas: string[] = [];
let respuesta: { data: unknown; error: { code: string; message: string } | null } = { data: [], error: null };
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (t: string) => { tablas.push(t); throw new Error('no se lee la tabla directo'); },
    rpc: async (fn: string, args: unknown) => { rpcs.push([fn, args]); return respuesta; },
  }),
}));

const { puertoCicloVivoReal } = await import('./fuentes_reales');
const { TOPE_AVISOS_POR_FLOTA_Y_CORRIDA } = await import('./aviso_escalacion');
const { MOTIVO_EMERGENCIA } = await import('./escalamiento');

beforeEach(() => { rpcs.length = 0; tablas.length = 0; respuesta = { data: [], error: null }; });

describe('pendientesDeAviso: ninguna flota acapara la corrida', () => {
  it('pide el reparto a la base, conserva su orden y dice cuáles son urgentes', async () => {
    respuesta = { data: [{ tenant_id: 'b', id: 'e1', urgente: true }, { tenant_id: 'a', id: 'n1', urgente: false }], error: null };
    expect(await puertoCicloVivoReal().pendientesDeAviso(40)).toEqual([{ tenantId: 'b', id: 'e1', urgente: true }, { tenantId: 'a', id: 'n1', urgente: false }]);
    expect(rpcs).toEqual([['orquestador_avisos_pendientes', { p_limite: 40, p_por_flota: TOPE_AVISOS_POR_FLOTA_Y_CORRIDA }]]);
    expect(tablas).toEqual([]);
  });

  it('el motivo urgente del código es el mismo que el de la migración', () => {
    expect(readFileSync('supabase/migrations/1064_f94_avisos_pendientes_por_turnos.sql', 'utf8')).toContain(`e.motivo = '${MOTIVO_EMERGENCIA}'`);
  });
});
