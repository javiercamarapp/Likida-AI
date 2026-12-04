import { describe, it, expect, vi } from 'vitest';
import { crearServidorTmsFalso, comoHttpDeConector } from './falso/servidor';
import type { LiquidacionSintetica } from './falso/datos';
import { CONFIG_API_DESGLOSE } from '../../liquidacion_externa/desglose_tms_supuesto';
import { claveDeBitacora } from '../../liquidacion_externa/desglose_contrato';
import type { CursorDesglose } from '../../liquidacion_externa/desglose_puerto';
import type { ResultadoDesglose } from '../../liquidacion_externa/desglose_recibir';
import { MAX_FILAS } from './mapeo';
import { pullDesgloses, MAX_RELECTURA_PENDIENTES_DIAS, TOPE_RELECTURA, TOPE_RELECTURA_AMPLIADA, type DependenciasPull } from '../../liquidacion_externa/pull_desglose';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const { crearLectorDesglosesTms } = await import('./lector_desgloses');
const { SesionTms } = await import('./sesion');

// ═══════════════════════════════════════════════════════════════════════════
// R4-T1 / F14: la relectura AMPLIADA del pull (14 días por una póliza tardía) con una flota GRANDE no puede agotar el presupuesto de la
// pasada. `pullDesgloses` llama a `listar` ~16 veces por pasada (relectura de hasta 1 500 filas en páginas de 100 + lo nuevo) y cada
// llamada volvía a pedir al TMS la ventana entera: con R filas en 14 días la pasada «leía» 16·R − 12 000 y con R > ~3 250 rebasaba el tope
// de 40 000 EN CADA PASADA: el cursor no avanzaba y la flota no recibía nada nuevo hasta el aviso de atasco (6 h). Todo sintético.
// ═══════════════════════════════════════════════════════════════════════════

const AHORA = Date.parse('2026-10-15T18:00:00.000Z');
const DIA = 86_400_000;
const CURSOR_DESDE = Date.parse('2026-10-14T20:00:00.000Z');
const id = (n: number): string => `B-${String(n).padStart(6, '0')}`;
const fila = (n: number, de: number): LiquidacionSintetica => ({
  operador: 'Operador Ejemplo', operador_numero: 'E-1', unidad: '526', bitacora: id(n), de: new Date(de).toISOString(), a: '2026-10-14T20:00:00.000Z',
  dias: 6, poliza: `P-${n}`, tipo_operador: 'foraneo', terminal: 'T1', percepciones: [{ concepto: 'Sueldo', valor: 100 }], deducciones: [],
  desglose: { texto: 'x', renglones: 1 }, enviado: false,
});

/** Una flota con `viejas` bitácoras ya procesadas repartidas en los 14 días ANTERIORES al cursor y `nuevas` posteriores a él. */
function flota(viejas: number, nuevas: number) {
  const filas: LiquidacionSintetica[] = [];
  for (let i = 1; i <= viejas; i++) filas.push(fila(i, CURSOR_DESDE - MAX_RELECTURA_PENDIENTES_DIAS * DIA + Math.floor((i * MAX_RELECTURA_PENDIENTES_DIAS * DIA) / viejas)));
  for (let j = 1; j <= nuevas; j++) filas.push(fila(viejas + j, CURSOR_DESDE + j * 60_000));
  // La última vieja cae EXACTAMENTE en el cursor: lo nuevo es estrictamente posterior a `(desde, id)`.
  const cursor: CursorDesglose = { desde: new Date(CURSOR_DESDE).toISOString(), despuesDe: claveDeBitacora('T1', id(viejas)) };
  return { filas, cursor, viejas };
}

function montar(filas: LiquidacionSintetica[], config = CONFIG_API_DESGLOSE) {
  const servidor = crearServidorTmsFalso({ datos: { liquidaciones: filas, peajes: [], viajes: [], posiciones: [] }, reloj: () => AHORA, vigenciaTokenMs: 3_600_000 });
  const sesion = new SesionTms({
    http: comoHttpDeConector(servidor), base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
    credenciales: { usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, reloj: { ahora: () => AHORA, dormir: async () => undefined },
  });
  return { servidor, lector: crearLectorDesglosesTms({ sesion, ahora: () => AHORA, config }) };
}

function banco(cursor: CursorDesglose | null, viejas: number) {
  const b = { cursor, creadas: [] as string[], idempotentes: 0, guardados: [] as Array<{ cursor?: CursorDesglose | null; exito: boolean }> };
  const deps: DependenciasPull = {
    ahora: () => new Date(AHORA),
    leerEstado: async () => ({ cursor: b.cursor, leidas: 0, importadas: 0, excepciones: 0, ultimoExito: new Date(AHORA - 60_000).toISOString(), ultimaCorrida: null, ultimoError: null }),
    guardarEstado: async (_t, e) => { b.guardados.push({ cursor: e.cursor, exito: e.exito }); if (e.exito && e.cursor !== undefined) b.cursor = e.cursor; },
    recibir: async (_t, d): Promise<ResultadoDesglose> => {
      const k = claveDeBitacora(d.terminal, d.bitacora);
      if (Number(d.bitacora.slice(2)) <= viejas) { b.idempotentes += 1; return { estado: 'idempotente', liquidacionId: `liq-${k}`, claveExterna: k }; }
      b.creadas.push(d.bitacora);
      return { estado: 'creada', liquidacionId: `liq-${k}`, claveExterna: k, entregas: 1, retenida: false, motivos: [], excepciones: [] };
    },
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    excepcionesSinPoliza: async () => new Map(),
    // Una bitácora SIN póliza abierta hace 20 días: la relectura se amplía hasta el piso de 14 días (`MAX_RELECTURA_PENDIENTES_DIAS`).
    desdeSinPolizaMasAntiguo: async () => new Date((cursor ? Date.parse(cursor.desde) : AHORA) - 20 * DIA).toISOString(),
    resolverExcepcion: async () => false,
    entregasDe: async () => [],
  };
  return { b, deps };
}

describe('R4-T1 · la relectura ampliada de una flota grande NO agota el presupuesto de la pasada', () => {
  it('REGRESIÓN: 5 000 bitácoras en 14 días (el máximo que da la configuración por omisión) se leen completas, ~17 llamadas a `listar` y UNA sola lectura real al TMS', async () => {
    const { filas, cursor, viejas } = flota(4_970, 30);
    expect(filas).toHaveLength(5_000);
    const { servidor, lector } = montar(filas);
    const { b, deps } = banco(cursor, viejas);

    const r = await pullDesgloses('t', lector, deps);

    // Antes: error «más datos de los permitidos en esta pasada (tope de 40000 filas)» en la llamada 9 de 17.
    expect({ estado: r.estado, error: r.error }).toEqual({ estado: 'ok', error: undefined });
    expect(r.importadas).toBe(30); // lo NUEVO sí entró: el cursor avanza y la flota deja de atorarse
    expect(b.creadas).toHaveLength(30);
    expect(r.relecturaTruncada).toBe(true); // la relectura de 14 días se acotó a TOPE_RELECTURA_AMPLIADA, como siempre
    expect(r.paginas).toBeGreaterThanOrEqual(Math.ceil(TOPE_RELECTURA_AMPLIADA / 100) + 1);
    expect(b.idempotentes).toBeGreaterThanOrEqual(TOPE_RELECTURA); // y la relectura SÍ ocurrió (no es que no leyera nada)
    expect(servidor.solicitudesDatos).toBe(50); // 5 000 filas / 100 por página = UNA ventana; antes: una ventana por cada `listar`
    expect(b.cursor).not.toEqual(cursor);
  });

  it('el piloto normal no cambia: 48 bitácoras nuevas, una sola petición al TMS, todas importadas', async () => {
    const { filas, cursor, viejas } = flota(2, 48);
    const { servidor, lector } = montar(filas);
    const { b, deps } = banco(cursor, viejas);
    const r = await pullDesgloses('t', lector, deps);
    expect(r.estado).toBe('ok');
    expect(r.importadas).toBe(48);
    expect(b.creadas).toHaveLength(48);
    expect(servidor.solicitudesDatos).toBe(1);
  });

  it('un proveedor HOSTIL con 50 000 filas sigue rebasando el tope de la ventana: error, el cursor intacto y NI UNA fila entregada', async () => {
    const { filas, cursor, viejas } = flota(49_970, 30);
    expect(filas).toHaveLength(50_000);
    // Páginas de 1 000 (el servidor las honra): 11 páginas ya pasan de MAX_FILAS y la lectura se corta sin pedir las 50 restantes.
    const { servidor, lector } = montar(filas, { ...CONFIG_API_DESGLOSE, tamano: 1_000, maxPaginas: 100 });
    const { b, deps } = banco(cursor, viejas);

    const r = await pullDesgloses('t', lector, deps);

    expect(r.estado).toBe('error');
    expect(r.error).toMatch(new RegExp(`tope de ${MAX_FILAS} filas`));
    expect(r.importadas).toBe(0);
    expect(b.creadas).toHaveLength(0);
    expect(b.idempotentes).toBe(0); // ni una fila llegó a `recibir`
    expect(b.cursor).toEqual(cursor); // el cursor sigue donde estaba
    expect(b.guardados.every((g) => g.exito === false && g.cursor === undefined)).toBe(true);
    expect(servidor.solicitudesDatos).toBe(Math.floor(MAX_FILAS / 1_000) + 1); // 11, no 50
  });
});
