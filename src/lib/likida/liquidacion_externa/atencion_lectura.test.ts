import { describe, it, expect, vi, beforeEach } from 'vitest';

// La lectura de la bandeja contra un acceso a datos sustituido (sin base). Datos sintéticos.

const m = vi.hoisted(() => ({
  retenidas: vi.fn(), eventos: vi.fn(), excepciones: vi.fn(), resumen: vi.fn(),
}));
vi.mock('./repo_correo', () => ({
  leerRetenidasAtencion: m.retenidas, leerEventosAtencion: m.eventos, leerExcepcionesAtencion: m.excepciones, leerResumenLiquidaciones: m.resumen,
}));

import { cargarBandeja, contarAtencion, resumirAtencion } from './atencion_lectura';
import { FILTRO_ATENCION_VACIO } from './atencion';
import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';

const T = 'flota-sintetica';
const fila = (id: string, extra: Record<string, unknown> = {}) => ({
  id, claveExterna: `T1|B-${id}`, bitacora: `B-${id}`, operadorId: 'op-1', operadorNombre: 'Operador Sintético', numeroEmpleado: '9001',
  periodoDesde: '2026-11-20', periodoHasta: '2026-11-26', neto: 100, moneda: 'MXN', creadoEn: '2026-11-30T10:00:00Z',
  retenidaMotivo: null, poliza: 'P-1', tipoOperador: 'foraneo', unidad: 'U-1', ...extra,
});

beforeEach(() => {
  m.retenidas.mockResolvedValue(Array.from({ length: 30 }, (_, i) => fila(`r${String(i).padStart(2, '0')}`, { retenidaMotivo: 'El neto es negativo.', creadoEn: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}T10:00:00Z` })));
  m.eventos.mockResolvedValue([
    { id: 1, liquidacionId: 'x1', tipo: 'aviso_oficina', detalle: { accion: 'marca_extraordinaria', motivos: ['neto_alto'], previas: 8 }, creadoEn: '2026-11-30T11:00:00Z' },
    { id: 2, liquidacionId: 'r00', tipo: 'reintento_manual', detalle: { accion: 'atencion_descartar', actor: 'u', nota: 'dup' }, creadoEn: '2026-11-30T12:00:00Z' },
  ]);
  m.excepciones.mockResolvedValue([
    { id: 7, claveExterna: 'T1|B-77', tipo: 'operador_no_encontrado', detalle: { bitacora: 'B-77', motivo: 'no_existe', numeroEmpleado: '123' }, primeraVez: '2026-11-29T10:00:00Z', ultimaVez: '2026-11-29T10:00:00Z', resueltaEn: null },
  ]);
  m.resumen.mockImplementation(async (_t: string, ids: string[]) => ids.map((id) => fila(id)));
});

describe('cargarBandeja', () => {
  it('junta todo, cuenta las abiertas de TODA la flota y pagina de 25 (sin tope: 32 renglones = 2 páginas)', async () => {
    const p1 = await cargarBandeja(T, FILTRO_ATENCION_VACIO, 1);
    expect(p1).toMatchObject({ ok: true, pagina: 1, paginas: 2, filtradas: 30, abiertas: 30, total: 32 });
    if (!p1.ok) throw new Error('x');
    expect(p1.items).toHaveLength(25);
    const p2 = await cargarBandeja(T, FILTRO_ATENCION_VACIO, 2);
    if (!p2.ok) throw new Error('x');
    expect(p2.items).toHaveLength(5);
    // La marca trae su liquidación (que no está retenida) con UNA lectura por ids.
    expect(m.resumen).toHaveBeenCalledWith(T, ['x1']);
  });

  it('todas las lecturas van con el tenant de la sesión', async () => {
    await cargarBandeja(T, FILTRO_ATENCION_VACIO, 1);
    for (const f of [m.retenidas, m.eventos, m.excepciones, m.resumen]) expect(f.mock.calls.every((c) => c[0] === T)).toBe(true);
  });

  it('una lectura caída es { ok: false } (jamás una bandeja vacía) y el contador es null', async () => {
    m.excepciones.mockRejectedValue(new Error('lectura incompleta'));
    expect(await cargarBandeja(T, FILTRO_ATENCION_VACIO, 1)).toEqual({ ok: false });
    expect(await contarAtencion(T)).toBeNull();
  });

  it('el contador de la cabecera cuenta sin revisar + pendientes', async () => {
    expect(await contarAtencion(T)).toBe(30);
  });
});

describe('las cifras de la cabecera y de la bandeja', () => {
  it('resumirAtencion separa lo que espera decisión del histórico omitido, con una sola lectura', async () => {
    m.retenidas.mockClear();
    const antes = await resumirAtencion(T);
    // 30 retenidas menos la descartada; abiertas suma además la excepción, no la que solo es extraordinaria.
    expect(antes).toEqual({ abiertas: 30, retenidasEsperan: 29, retenidasHistoricas: 0 });
    expect(m.retenidas).toHaveBeenCalledTimes(1);
    m.retenidas.mockResolvedValue([fila('h1', { retenidaMotivo: `${MARCA_RETENIDA_OMITIDA} por el corte` }), fila('r1', { retenidaMotivo: 'El neto es negativo.' })]);
    expect((await resumirAtencion(T))?.retenidasHistoricas).toBe(1);
  });

  it('la bandeja trae sin revisar y pendientes; una lectura caída es null, jamás ceros', async () => {
    const b = await cargarBandeja(T, FILTRO_ATENCION_VACIO, 1);
    if (!b.ok) throw new Error('x');
    expect(b.resumen).toEqual({ sinRevisar: 30, pendientes: 0, historicas: 0 });
    m.eventos.mockRejectedValue(new Error('caída'));
    expect(await resumirAtencion(T)).toBeNull();
  });
});
