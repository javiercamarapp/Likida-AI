import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// repo_correo.ts — el correo de LOTE de RH en la base (auditoría 30-nov-2026, C01/C02/C03). Datos 100 % sintéticos.
//
// La base es una tabla en memoria que respeta lo que la base real hace cumplir: el índice único de `resend_id`, los filtros
// `eq/in/like/or` de PostgREST y la transición condicionada por estado. El RPC 1016 se prueba contra Postgres real aparte.
// ═══════════════════════════════════════════════════════════════════════════

type Fila = Record<string, unknown>;
type Op = [string, ...unknown[]];
const tabla: Fila[] = [];
const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
let rpcRespuesta: { data: unknown; error: { message: string; code?: string } | null } = { data: 0, error: null };

const cumple = (f: Fila, ops: Op[]): boolean => ops.every((o) => {
  if (o[0] === 'eq') return f[o[1] as string] === o[2];
  if (o[0] === 'in') return (o[2] as unknown[]).includes(f[o[1] as string]);
  if (o[0] === 'like') {
    // LIKE de Postgres con `\\` como escape: `%` = cualquier cosa, `_` = un carácter, `\\x` = x literal.
    const p = String(o[2]);
    let re = '';
    for (let i = 0; i < p.length; i += 1) {
      const c = p[i]!;
      if (c === '\\') { re += (p[i + 1] ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); i += 1; } else if (c === '%') re += '.*';
      else if (c === '_') re += '.';
      else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${re}$`).test(String(f[o[1] as string] ?? ''));
  }
  return true;
});

function constructor(nombre: string) {
  const ops: Op[] = [];
  let set: Fila | null = null;
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'like', 'or', 'order', 'limit', 'lte', 'lt']) b[m] = (...a: unknown[]) => { ops.push([m, ...a]); return b; };
  b.update = (s: Fila) => { set = s; return b; };
  const resolver = (uno: boolean) => {
    if (nombre !== 'liquidacion_entrega_correo') return { data: uno ? null : [], error: null };
    const hits = tabla.filter((f) => cumple(f, ops));
    if (set) {
      if (set.resend_id && tabla.some((f) => f.resend_id === set!.resend_id && !hits.includes(f))) {
        return { data: null, error: { message: 'duplicate key value violates unique constraint', code: '23505' } };
      }
      for (const f of hits) Object.assign(f, set);
      return { data: hits.map((f) => ({ id: f.id })), error: null };
    }
    return { data: uno ? (hits[0] ?? null) : hits, error: null };
  };
  b.maybeSingle = async () => resolver(true);
  b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(resolver(false)).then(res, rej);
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: constructor, rpc: async (fn: string, args: Record<string, unknown>) => { rpcs.push({ fn, args }); return rpcRespuesta; } }),
}));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const r = await import('./repo_correo');

const T = 'tenant-sintetico-1';
const AHORA = new Date('2026-11-30T21:00:00.000Z');
const fila = (id: string, correo: string, extra: Fila = {}): Fila => ({
  id, tenant_id: T, liquidacion_externa_id: `liq-${id}`, generacion: 1, rol: 'rh', correo, estado: 'enviada', intentos: 0,
  proximo_intento_en: AHORA.toISOString(), claim_token: null, claim_expira_en: null, resend_id: null, ultimo_error: null, disparo: 'auto',
  xlsx_ruta: null, xlsx_sha256: null, enviada_en: AHORA.toISOString(), entregada_en: null, rebotada_en: null, created_at: AHORA.toISOString(), ...extra,
});

beforeEach(() => { tabla.length = 0; rpcs.length = 0; rpcRespuesta = { data: 0, error: null }; });

describe('C03 · el webhook de Resend casa TODAS las filas del correo de lote', () => {
  it('«entregado» del lote ⇒ todas las filas `<id>/<fila>` pasan a entregada (no solo una)', async () => {
    tabla.push(fila('1', 'a.rh@ejemplo.test', { resend_id: 're_lote/1' }), fila('2', 'b.rh@ejemplo.test', { resend_id: 're_lote/2' }),
      fila('3', 'a.rh@ejemplo.test', { resend_id: 're_lote/3' }), fila('9', 'a.rh@ejemplo.test', { resend_id: 're_otro/9' }));
    const res = await r.confirmarEntregaCorreo('re_lote', 'entregada', AHORA);
    expect(res).toMatchObject({ resultado: 'aplicada', rol: 'rh' });
    expect(tabla.filter((f) => f.estado === 'entregada').map((f) => f.id).sort()).toEqual(['1', '2', '3']);
    expect(tabla.find((f) => f.id === '9')?.estado).toBe('enviada');
  });

  it('formato anterior (la fila 1 con el id exacto y las demás con sufijo) también casa completo', async () => {
    tabla.push(fila('1', 'a.rh@ejemplo.test', { resend_id: 're_lote' }), fila('2', 'b.rh@ejemplo.test', { resend_id: 're_lote/2' }));
    await r.confirmarEntregaCorreo('re_lote', 'entregada', AHORA);
    expect(tabla.every((f) => f.estado === 'entregada')).toBe(true);
  });

  it('rebote: se marca SOLO el buzón que rebotó (por dirección), no la fila que quedó primero', async () => {
    tabla.push(fila('1', 'a.rh@ejemplo.test', { resend_id: 're_lote/1' }), fila('2', 'b.rh@ejemplo.test', { resend_id: 're_lote/2' }),
      fila('3', 'b.rh@ejemplo.test', { resend_id: 're_lote/3' }));
    await r.confirmarEntregaCorreo('re_lote', 'rebotada', AHORA, ['B.RH@ejemplo.test']);
    expect(tabla.filter((f) => f.estado === 'rebotada').map((f) => f.id).sort()).toEqual(['2', '3']);
    expect(tabla.find((f) => f.id === '1')?.estado).toBe('enviada');
  });

  it('rebote sin dirección con varios buzones ⇒ no marca a ciegas', async () => {
    tabla.push(fila('1', 'a.rh@ejemplo.test', { resend_id: 're_lote/1' }), fila('2', 'b.rh@ejemplo.test', { resend_id: 're_lote/2' }));
    expect(await r.confirmarEntregaCorreo('re_lote', 'rebotada', AHORA)).toMatchObject({ resultado: 'sin_cambio' });
    expect(tabla.every((f) => f.estado === 'enviada')).toBe(true);
  });

  it('un id que no es de ninguna entrega sigue siendo `sin_entrega`', async () => {
    tabla.push(fila('1', 'a.rh@ejemplo.test', { resend_id: 're_lote/1' }));
    expect(await r.confirmarEntregaCorreo('re_nada', 'entregada', AHORA)).toEqual({ resultado: 'sin_entrega' });
  });
});

describe('C02 · anotación atómica y marca previa del lote', () => {
  it('anotarLoteEnviado llama UNA vez al RPC 1016 con ids y tokens alineados', async () => {
    rpcRespuesta = { data: 3, error: null };
    const n = await r.anotarLoteEnviado(T, [{ id: 'a', claimToken: 'ta' }, { id: 'b', claimToken: 'tb' }, { id: 'c', claimToken: 'tc' }], 're_x', AHORA);
    expect(n).toBe(3);
    expect(rpcs).toEqual([{ fn: 'marcar_lote_correo_enviado', args: { p_tenant: T, p_ids: ['a', 'b', 'c'], p_tokens: ['ta', 'tb', 'tc'], p_resend_id: 're_x', p_ahora: AHORA.toISOString() } }]);
  });

  it('sin la migración 1016 cae a fila por fila con `<id>/<fila>`, respetando el índice único', async () => {
    rpcRespuesta = { data: null, error: { message: 'function does not exist', code: '42883' } };
    tabla.push(fila('a', 'a.rh@ejemplo.test', { estado: 'enviando', claim_token: 'ta' }), fila('b', 'b.rh@ejemplo.test', { estado: 'enviando', claim_token: 'tb' }));
    const n = await r.anotarLoteEnviado(T, [{ id: 'a', claimToken: 'ta' }, { id: 'b', claimToken: 'tb' }], 're_x', AHORA);
    expect(n).toBe(2);
    expect(tabla.map((f) => f.resend_id)).toEqual(['re_x/a', 're_x/b']);
  });

  it('un error de base del RPC LANZA (quien llama cuenta «enviado sin anotar» y no reintenta con otra llave)', async () => {
    rpcRespuesta = { data: null, error: { message: 'statement timeout', code: '57014' } };
    await expect(r.anotarLoteEnviado(T, [{ id: 'a', claimToken: 'ta' }], 're_x', AHORA)).rejects.toThrow(/statement timeout/);
  });

  it('marcarLotePrevio escribe la marca en todas las filas en UN update y solo en las que siguen con su token', async () => {
    tabla.push(fila('a', 'a.rh@ejemplo.test', { estado: 'enviando', claim_token: 'ta' }), fila('b', 'b.rh@ejemplo.test', { estado: 'enviando', claim_token: 'tb' }),
      fila('c', 'c.rh@ejemplo.test', { estado: 'pendiente', claim_token: null }));
    const n = await r.marcarLotePrevio(T, [{ id: 'a', claimToken: 'ta' }, { id: 'b', claimToken: 'tb' }, { id: 'c', claimToken: 'tc' }], 'lote: marca');
    expect(n).toBe(2);
    expect(tabla.map((f) => f.ultimo_error)).toEqual(['lote: marca', 'lote: marca', null]);
  });
});
