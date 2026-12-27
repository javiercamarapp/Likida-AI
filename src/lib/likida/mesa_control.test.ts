import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// LA MESA DE CONTROL — lo que más importa:
//  · el orden es severidad y reloj (crítica arriba; dentro de la misma
//    severidad, la MÁS VIEJA primero — la que más lleva esperando);
//  · "detectada por cámara, el chofer no ha reportado" solo cuando es verdad;
//  · tomar el control es un claim: el perdedor recibe QUIÉN la tiene, no un
//    error mudo;
//  · resolver sin nota NO toca la base — sin nota no hay cierre;
//  · reescalar es monótono: bajar no existe, y un nivel inválido no llega a
//    la base.
// ═══════════════════════════════════════════════════════════════════════════

const anotarEventoIncidencia = vi.hoisted(() => vi.fn(async () => 'anotado' as const));
const cerrarCoordinacionesDeIncidencia = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./asistencia_wa', () => ({
  anotarEventoIncidencia,
  cerrarCoordinacionesDeIncidencia,
  TIPOS_ASISTENCIA: ['siniestro', 'robo', 'emergencia_medica', 'varado', 'bloqueo'],
}));

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('./presupuesto', () => ({ acotada: (q: unknown) => q }));
// El único dato que la mesa necesita del escalamiento es el tope de niveles —
// mockearlo recorta el grafo de imports (cobranza, cliente de Meta) que la
// suite no ejercita.
vi.mock('./asistencia_escalamiento', () => ({ NIVEL_MAXIMO: 4 }));

// `traerTodo` por etiqueta: la lista de incidencias y la de eventos llegan de
// aquí — el builder real de paginación no es lo que esta suite prueba.
const tablas = vi.hoisted(() => ({
  incidencias: [] as Array<Record<string, unknown>>,
  eventos: [] as Array<Record<string, unknown>>,
  consultasEventos: 0,
}));
vi.mock('./pg', () => ({
  traerTodo: async (_c: unknown, etiqueta: string) => {
    if (etiqueta === 'mesa.incidencias') return tablas.incidencias;
    if (etiqueta === 'mesa.eventos') { tablas.consultasEventos += 1; return tablas.eventos; }
    return [];
  },
}));

// La "base" de las intervenciones: builder THENABLE (como supabase-js). Los
// UPDATE registran su patch en `updates`; `updateFilas` decide cuántas filas
// "ganó" el UPDATE condicional (el claim). Los SELECT responden por tabla.
const updates = vi.hoisted(() => ({
  incidencia: [] as Array<Record<string, unknown>>,
  filas: [{ id: 'inc-1' }] as Array<Record<string, unknown>>,
  error: null as { message: string } | null,
}));
const selects = vi.hoisted(() => ({
  incidencia: [] as Array<Record<string, unknown>>,
  app_user: [] as Array<Record<string, unknown>>,
  operador: [] as Array<Record<string, unknown>>,
  unidad: [] as Array<Record<string, unknown>>,
  viaje: [] as Array<Record<string, unknown>>,
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const api: any = {};
      for (const m of ['select', 'eq', 'neq', 'in', 'is', 'lt', 'order', 'limit', 'range']) api[m] = () => api;
      let esUpdate = false;
      api.update = (patch: Record<string, unknown>) => {
        esUpdate = true;
        if (tabla === 'incidencia') updates.incidencia.push(patch);
        return api;
      };
      api.then = (res: (v: unknown) => unknown) => {
        if (esUpdate) return res(updates.error ? { data: null, error: updates.error } : { data: updates.filas, error: null });
        const filas = (selects as Record<string, Array<Record<string, unknown>>>)[tabla] ?? [];
        return res({ data: filas, error: null });
      };
      return api;
    },
  }),
}));

import {
  listarMesaAsistencia, tomarControlMesa, resolverDesdeMesa, reescalarDesdeMesa,
} from './mesa_control';

function fila(sobre: Partial<Record<string, unknown>>): Record<string, unknown> {
  return {
    id: 'inc-1', tipo: 'varado', prioridad: 'alta', estado: 'abierta',
    nivel_escalado: 0, abierta_en: '2026-08-27T10:00:00Z', descripcion: null,
    hay_lesionados: null, reconocida_en: null, reconocida_por: null,
    operador_id: null, unidad_id: null, viaje_id: null,
    ...sobre,
  };
}

beforeEach(() => {
  tablas.incidencias = [];
  tablas.eventos = [];
  tablas.consultasEventos = 0;
  updates.incidencia = [];
  updates.error = null;
  updates.filas = [{ id: 'inc-1' }];
  selects.incidencia = [];
  selects.app_user = [];
  selects.operador = [];
  selects.unidad = [];
  selects.viaje = [];
  anotarEventoIncidencia.mockClear();
  cerrarCoordinacionesDeIncidencia.mockClear();
});

describe('listarMesaAsistencia — orden y verdad', () => {
  it('crítica arriba; dentro de la misma severidad, la más vieja primero', async () => {
    tablas.incidencias = [
      fila({ id: 'a', prioridad: 'alta', abierta_en: '2026-08-27T09:00:00Z' }),
      fila({ id: 'b', prioridad: 'critica', abierta_en: '2026-08-27T11:00:00Z' }),
      fila({ id: 'c', prioridad: 'critica', abierta_en: '2026-08-27T08:00:00Z' }),
    ];
    const r = await listarMesaAsistencia('t1');
    expect(r.map((i) => i.id)).toEqual(['c', 'b', 'a']);
  });

  it('«detectada por cámara, el chofer no ha reportado» SOLO cuando nació de cámara y el chofer sigue callado', async () => {
    tablas.incidencias = [fila({ id: 'a' }), fila({ id: 'b' }), fila({ id: 'c' })];
    tablas.eventos = [
      // a: nació por cámara y nadie más habló → soloCamara.
      { incidencia_id: 'a', tipo: 'abierta_por_camara', detalle: null, created_at: '2026-08-27T10:00:00Z' },
      // b: nació por cámara PERO el chofer ya escribió → ya no es "no ha reportado".
      { incidencia_id: 'b', tipo: 'abierta_por_camara', detalle: null, created_at: '2026-08-27T10:00:00Z' },
      { incidencia_id: 'b', tipo: 'mensaje_adicional', detalle: { texto: 'estoy bien' }, created_at: '2026-08-27T10:05:00Z' },
      // c: la abrió el chofer → jamás.
      { incidencia_id: 'c', tipo: 'abierta', detalle: null, created_at: '2026-08-27T10:00:00Z' },
    ];
    const r = await listarMesaAsistencia('t1');
    const por = new Map(r.map((i) => [i.id, i]));
    expect(por.get('a')?.soloCamara).toBe(true);
    expect(por.get('b')?.soloCamara).toBe(false);
    expect(por.get('c')?.soloCamara).toBe(false);
  });

  it('sin operador el rótulo es null — la condición se dice, no se inventa un chofer', async () => {
    tablas.incidencias = [fila({ id: 'a', operador_id: null, unidad_id: 'u-9' })];
    selects.unidad = [{ id: 'u-9', numero_economico: 'T-12', placas: 'ABC-123' }];
    const r = await listarMesaAsistencia('t1');
    expect(r[0].operadorNombre).toBeNull();
    expect(r[0].unidadRotulo).toBe('T-12 · ABC-123');
  });
});

const INC = '10000000-0000-4000-8000-000000000001';

describe('tomarControlMesa — el claim de la mesa', () => {
  it('el ganador reconoce, pasa a en_proceso y deja su fila en el expediente', async () => {
    const r = await tomarControlMesa('t1', INC, 'u-yo');
    expect('ok' in r).toBe(true);
    const patch = updates.incidencia[0];
    expect(patch.reconocida_por).toBe('u-yo');
    expect(patch.estado).toBe('en_proceso');
    expect(patch.responsable).toBe('u-yo');
    expect(anotarEventoIncidencia).toHaveBeenCalledWith('t1', INC, 'control_tomado', { por: 'u-yo', desde: 'mesa' });
  });

  it('el perdedor recibe QUIÉN la tiene — y no anota nada en el expediente', async () => {
    updates.filas = []; // el UPDATE condicional no ganó ninguna fila
    selects.incidencia = [{ estado: 'en_proceso', reconocida_por: 'u-otra' }];
    selects.app_user = [{ nombre: 'Karla' }];
    const r = await tomarControlMesa('t1', INC, 'u-yo');
    expect('error' in r && r.error).toBe('Ya la está atendiendo Karla.');
    expect(anotarEventoIncidencia).not.toHaveBeenCalled();
  });
});

describe('A37-S50-07 — muchas incidencias vivas no tumban la mesa', () => {
  it('los eventos se piden en lotes de ≤100 ids, no en un solo .in() gigante', async () => {
    tablas.incidencias = Array.from({ length: 250 }, (_, i) => fila({ id: `inc-${i}` }));
    tablas.eventos = [];
    tablas.consultasEventos = 0;
    const r = await listarMesaAsistencia('t1');
    expect(r).toHaveLength(250);
    expect(tablas.consultasEventos).toBe(3);
  });
})

describe('resolverDesdeMesa — sin nota no hay cierre', () => {
  it('una nota vacía o de puro aire se rechaza SIN tocar la base', async () => {
    const r = await resolverDesdeMesa('t1', INC, 'u-yo', '   ok  ');
    expect('error' in r).toBe(true);
    expect(updates.incidencia).toHaveLength(0);
    expect(anotarEventoIncidencia).not.toHaveBeenCalled();
  });

  it('con nota real cierra, la nota queda en el expediente y las coordinaciones se cierran (c4-2)', async () => {
    selects.incidencia = [{ estado: 'abierta' }];
    const r = await resolverDesdeMesa('t1', INC, 'u-yo', 'Grúa de López llegó, unidad en el taller.');
    expect('ok' in r).toBe(true);
    expect(updates.incidencia[0].estado).toBe('resuelta');
    expect(anotarEventoIncidencia).toHaveBeenCalledWith('t1', INC, 'resuelta_desde_mesa', {
      por: 'u-yo', nota: 'Grúa de López llegó, unidad en el taller.',
    });
    expect(cerrarCoordinacionesDeIncidencia).toHaveBeenCalledWith('t1', INC, 'resuelta_desde_mesa');
  });

  it('la que ya estaba resuelta lo dice — no finge un segundo cierre', async () => {
    updates.filas = [];
    selects.incidencia = [{ estado: 'abierta' }]; // pierde la carrera DESPUÉS de la lectura previa
    const r = await resolverDesdeMesa('t1', INC, 'u-yo', 'Nota perfectamente válida.');
    expect('error' in r && /ya estaba resuelta/.test(r.error)).toBe(true);
    // La nota SÍ quedó (va antes del cierre desde c4-8): una nota de más es
    // citable; una incidencia "resuelta" sin cómo, no.
    expect(anotarEventoIncidencia).toHaveBeenCalled();
    expect(cerrarCoordinacionesDeIncidencia).not.toHaveBeenCalled();
  });

  // A37-S50-08: nada se anota contra una incidencia ajena, inexistente o ya resuelta.
  it('A37-S50-08: incidencia inexistente o de otro tenant (0 filas): no se anota nada', async () => {
    selects.incidencia = [];
    const r = await resolverDesdeMesa('t1', '99999999-9999-4999-8999-999999999999', 'u-yo', 'Nota perfectamente válida.');
    expect('error' in r && /ya no existe/.test(r.error)).toBe(true);
    expect(anotarEventoIncidencia).not.toHaveBeenCalled();
    expect(updates.incidencia).toHaveLength(0);
  });

  it('A37-S50-08: incidencia ya resuelta: se dice y no se anota', async () => {
    selects.incidencia = [{ estado: 'resuelta' }];
    const r = await resolverDesdeMesa('t1', INC, 'u-yo', 'Nota perfectamente válida.');
    expect('error' in r && /ya estaba resuelta/.test(r.error)).toBe(true);
    expect(anotarEventoIncidencia).not.toHaveBeenCalled();
  });

  it('c4-8: si la nota NO se puede escribir, la incidencia NO se cierra — y se dice', async () => {
    selects.incidencia = [{ estado: 'abierta' }];
    anotarEventoIncidencia.mockResolvedValueOnce('fallo' as never);
    const r = await resolverDesdeMesa('t1', INC, 'u-yo', 'Nota perfectamente válida.');
    expect('error' in r && /sigue abierta/.test(r.error)).toBe(true);
    expect(updates.incidencia).toHaveLength(0); // ni un UPDATE: el cierre sin nota no existe
  });
});

describe('A37-S50-05: no afirma «registrado en el expediente» si el evento no se escribió', () => {
  it('tomar control: la acción se aplicó pero el expediente no se anotó → se dice', async () => {
    anotarEventoIncidencia.mockResolvedValueOnce('fallo' as never);
    const r = await tomarControlMesa('t1', INC, 'u-yo');
    expect('ok' in r).toBe(true);
    const txt = 'ok' in r ? r.ok : '';
    expect(txt).not.toMatch(/quedó registrado en el expediente/);
    expect(txt).toMatch(/NO se anotó en el expediente/);
  });

  it('reescalar: igual', async () => {
    anotarEventoIncidencia.mockResolvedValueOnce('fallo' as never);
    const r = await reescalarDesdeMesa('t1', INC, 'u-yo', 2);
    const txt = 'ok' in r ? r.ok : '';
    expect(txt).not.toMatch(/registrado en el expediente/);
    expect(txt).toMatch(/NO se anotó en el expediente/);
  });
});

describe('reescalarDesdeMesa — monótono, como el claim del cron', () => {
  it('un nivel inválido no llega a la base', async () => {
    for (const nivel of [0, 5, 2.5, NaN]) {
      const r = await reescalarDesdeMesa('t1', INC, 'u-yo', nivel);
      expect('error' in r).toBe(true);
    }
    expect(updates.incidencia).toHaveLength(0);
  });

  it('subir gana y queda en el expediente; "bajar" (0 filas por el lt) se explica', async () => {
    const sube = await reescalarDesdeMesa('t1', INC, 'u-yo', 2);
    expect('ok' in sube).toBe(true);
    expect(updates.incidencia[0].nivel_escalado).toBe(2);
    expect(anotarEventoIncidencia).toHaveBeenCalledWith('t1', INC, 'reescalada_manual', { por: 'u-yo', nivel: 2, desde: 'mesa' });

    anotarEventoIncidencia.mockClear();
    updates.filas = []; // el `lt('nivel_escalado', nivel)` no encontró fila
    const baja = await reescalarDesdeMesa('t1', INC, 'u-yo', 1);
    expect('error' in baja && /solo sube/.test(baja.error)).toBe(true);
    expect(anotarEventoIncidencia).not.toHaveBeenCalled();
  });
});

// F101: el texto de la base trae nombres de tablas y restricciones; se queda en la bitácora técnica.
describe('F101 — la mesa no enseña errores internos ni consulta ids inválidos', () => {
  const INTERNO = 'violates foreign key constraint "incidencia_responsable_fkey"';
  it('ninguna de las tres acciones devuelve el texto de la base', async () => {
    updates.error = { message: INTERNO };
    selects.incidencia = [{ estado: 'abierta' }];
    for (const r of [
      await tomarControlMesa('t1', INC, 'u-yo'),
      await resolverDesdeMesa('t1', INC, 'u-yo', 'Nota perfectamente válida.'),
      await reescalarDesdeMesa('t1', INC, 'u-yo', 2),
    ]) {
      expect('error' in r).toBe(true);
      expect(JSON.stringify(r)).not.toMatch(/constraint|fkey/);
    }
  });

  it('un id que no es UUID se rechaza sin tocar la base', async () => {
    for (const r of [
      await tomarControlMesa('t1', "x' or 1", 'u-yo'),
      await resolverDesdeMesa('t1', '', 'u-yo', 'Nota perfectamente válida.'),
      await reescalarDesdeMesa('t1', '123', 'u-yo', 2),
    ]) expect('error' in r && r.error).toMatch(/ya no existe/);
    expect(updates.incidencia).toHaveLength(0);
    expect(anotarEventoIncidencia).not.toHaveBeenCalled();
  });
});
