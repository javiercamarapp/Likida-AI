import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mig. 1040: qué filtra cada lectura y qué manda cada escritura. La base es un doble que anota la consulta. Datos sintéticos.
type Op = [string, ...unknown[]];
let ops: Op[] = [];
let respuesta: { data: unknown; error: unknown; count?: number } = { data: [], error: null, count: 0 };
function consulta(): Record<string, unknown> {
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'upsert', 'delete', 'eq', 'or', 'is', 'in', 'not', 'gte', 'lte', 'lt', 'order', 'range', 'limit', 'maybeSingle']) b[m] = (...a: unknown[]) => { ops.push([m, ...a]); return b; };
  b.then = (res: (v: unknown) => unknown) => Promise.resolve(respuesta).then(res);
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({
  from: (t: string) => { ops.push(['from', t]); return consulta(); },
  rpc: (...a: unknown[]) => { ops.push(['rpc', ...a]); return consulta(); },
}) }));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => null }));

const repo = await import('./repo');
const rc = await import('./repo_correo');
beforeEach(() => { ops = []; respuesta = { data: [], error: null, count: 0 }; });
const columnas = () => String(ops.find((o) => o[0] === 'select')?.[1]);
const AHORA = new Date('2026-12-15T18:00:00Z');

describe('lo que no cuenta no se lee', () => {
  it('Pregúntale y quien no las pida: sin reemplazadas ni canceladas', async () => {
    await repo.filasParaAnalisis('t-1');
    expect(ops).toContainEqual(['eq', 'tenant_id', 't-1']);
    expect(ops).toContainEqual(['is', 'fuera_de_totales', null]);
    expect(columnas()).toContain('conceptos');
  });
  it('el análisis acota por fechas en la base y recibe aparte las canceladas, nunca las reemplazadas', async () => {
    await repo.filasParaAnalisis('t-1', new Set(), { desde: '2026-12-01', hasta: '2026-12-31', conCanceladas: true });
    expect(ops).toContainEqual(['gte', 'periodo_hasta', '2026-12-01']);
    expect(ops).toContainEqual(['lte', 'periodo_hasta', '2026-12-31']);
    expect(ops).toContainEqual(['or', 'fuera_de_totales.is.null,fuera_de_totales.eq.cancelada']);
  });
  it('el cuadre no baja conceptos ni operadores, y sus cifras son las mismas', async () => {
    const fila = {
      id: 'l-1', clave_externa: 'A', operador_id: 'o', periodo_hasta: '2026-12-05', created_at: '2026-12-06T18:00:00Z', total: 90.5, moneda: 'MXN', estado: 'enviada',
      enviada_en: null, fuera_de_totales: null, liquidacion_desglose: { tipo_operador: 'local', retenida_motivo: null, decision_final: null }, liquidacion_entrega_correo: [{ estado: 'entregada' }],
    };
    respuesta = { data: [fila], error: null, count: 1 };
    const [ligera] = await repo.filasParaAnalisis('t-1', new Set(), { detalle: false });
    expect(columnas()).not.toMatch(/conceptos|operador:/);
    const [completa] = await repo.filasParaAnalisis('t-1');
    expect(ligera).toEqual({ ...completa, conceptos: [], operador: null });
    expect(ligera).toMatchObject({ neto: 90.5, grupo: 'enviada' });
  });
  it.each([
    ['las retenidas de la bandeja', () => rc.leerRetenidasAtencion('t-1')],
    ['lo que llegó hoy', () => rc.leerLlegadasDesde('t-1', '2026-12-15T06:00:00Z')],
    ['la exportación', () => repo.listarParaExportacion('t-1', {}, 10)],
  ])('%s', async (_n, leer) => {
    await leer();
    expect(ops).toContainEqual(['eq', 'tenant_id', 't-1']);
    expect(ops).toContainEqual(['is', 'fuera_de_totales', null]);
  });
});

describe('versiones y cancelación', () => {
  it('ordena de la original a la más nueva, también pasada la décima, y busca solo en la flota', async () => {
    respuesta = { data: ['B-R10', 'B', 'B-R2'].map((c) => ({ id: c, clave_externa: c })), error: null };
    expect((await repo.versionesDe('t-1', 'B-R2')).map((v) => v.claveExterna)).toEqual(['B', 'B-R2', 'B-R10']);
    expect(ops).toContainEqual(['eq', 'tenant_id', 't-1']);
  });
  it('cancelar pasa por la función de la base; un error o una respuesta rara lanzan', async () => {
    respuesta = { data: { resultado: 'cancelada', omitidas: 2, salieron: 1, enCurso: 0 }, error: null };
    expect(await repo.cancelarLiquidacionExterna('t-1', 'l-1', 'u-1', 'motivo', AHORA)).toEqual({ resultado: 'cancelada', omitidas: 2, salieron: 1, enCurso: 0 });
    expect(ops[0]).toEqual(['rpc', 'cancelar_liquidacion_externa', { p_tenant: 't-1', p_liquidacion: 'l-1', p_actor: 'u-1', p_motivo: 'motivo', p_ahora: AHORA.toISOString() }]);
    respuesta = { data: null, error: null };
    await expect(repo.cancelarLiquidacionExterna('t-1', 'l-1', 'u', 'm', AHORA)).rejects.toThrow();
    respuesta = { data: null, error: { message: 'base caída' } };
    await expect(repo.cancelarLiquidacionExterna('t-1', 'l-1', 'u', 'm', AHORA)).rejects.toThrow();
  });
  it('la propuesta se guarda, lee y borra anclada a la flota; al borrar respeta una más nueva', async () => {
    await rc.guardarPropuestaCorreccion('t-1', 'l-1', { huella: 'h', desglose: { a: 1 }, sistemaOrigen: 'x' }, AHORA);
    expect(ops.find((o) => o[0] === 'upsert')?.[1]).toMatchObject({ tenant_id: 't-1', liquidacion_externa_id: 'l-1', huella: 'h' });
    ops = [];
    await rc.borrarPropuestaCorreccion('t-1', 'l-1', AHORA);
    expect(ops).toContainEqual(['eq', 'tenant_id', 't-1']);
    expect(ops).toContainEqual(['lte', 'recibida_en', AHORA.toISOString()]);
    respuesta = { data: null, error: { message: 'base caída' } };
    await expect(rc.leerPropuestaCorreccion('t-1', 'l-1')).rejects.toThrow();
  });
});
