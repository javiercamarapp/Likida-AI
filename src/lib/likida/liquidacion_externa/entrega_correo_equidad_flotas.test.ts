import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  procesarEntregasCorreo, repartirPorFlota, marcaLote, llaveLote, leerMarcaLote, armarCorreoLoteRh, LIMITE_POR_PASADA, MAX_ADJUNTOS_LOTE,
  RESERVA_DESCARGA_MS, ESPERA_APLAZADA_MS,
  type DependenciasEntregaCorreo, type ContextoLiquidacion,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, TOPE_COLA_RH_POR_PASADA, type EntregaCorreo } from './repo_correo';
import type { ResultadoEnvio } from '@/lib/correo/enviar';

// ═══════════════════════════════════════════════════════════════════════════
// F15 (escaneo Claude Security, 2-dic-2026): UNA flota con miles de entregas viejas no puede dejar sin correo a las demás.
//
//   · el tope de entregas sueltas por pasada se reparte por TURNOS entre las flotas (no «las primeras 25 del reclamo»);
//   · el reloj de la pasada se reparte entre las flotas con RH (la de menos trabajo primero) y la fase de descargas lo respeta: lo que
//     no alcanza vuelve a la cola SIN gastar intento, y lo ya descargado SÍ sale (antes se descargaba todo, se cortaba antes de enviar y la
//     pasada siguiente repetía lo mismo: nunca salía nada);
//   · soltar lo no hecho es una petición por flota y por tanda, no una por fila.
//
// El doble de la base imita las restricciones REALES (reclamo con lease y token, índice único de `resend_id`) y el de Resend la idempotencia
// de 24 h por llave. El reloj es de mentira: las descargas y los envíos lo adelantan, así que «el reloj se acaba» es determinista. Todo
// sintético: ningún nombre, correo ni importe reales.
// ═══════════════════════════════════════════════════════════════════════════

const INUNDADA = '15150000-0000-4000-8000-0000000000aa';
const NORMAL = '15150000-0000-4000-8000-0000000000bb';
const TERCERA = '15150000-0000-4000-8000-0000000000cc';
const BYTES = new Uint8Array([80, 75, 3, 4, 7, 7, 7]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const T0 = new Date('2026-12-03T20:30:00.000Z');
const LEASE_MS = 120_000;
const BUZONES = (p: string): string[] => [`${p}1.rh@ejemplo.test`, `${p}2.rh@ejemplo.test`, `${p}3.rh@ejemplo.test`];
const BUZONES_DE: Record<string, string[]> = { [INUNDADA]: BUZONES('a'), [NORMAL]: BUZONES('b'), [TERCERA]: BUZONES('c') };
const HACE = (min: number): Date => new Date(T0.getTime() - min * 60_000);

interface Fila extends EntregaCorreo { claimExpira: number | null }

function crearBase() {
  const filas: Fila[] = [];
  const resendUnico = new Set<string>();
  const conteo = { reprogramar: 0, reprogramarLote: 0, filasEnLote: [] as number[] };
  let seq = 0;
  const nueva = (tenantId: string, liq: string, rol: EntregaCorreo['rol'], correo: string, creada: Date, extra: Partial<EntregaCorreo> = {}): Fila => {
    seq += 1;
    return {
      id: `e-${String(seq).padStart(6, '0')}`, tenantId, liquidacionExternaId: liq, generacion: 1, rol, correo, estado: 'pendiente',
      intentos: 0, proximoIntentoEn: creada.toISOString(), claimToken: null, claimExpiraEn: null, claimExpira: null, resendId: null,
      ultimoError: null, disparo: 'auto', xlsxRuta: `${tenantId}/externas/${liq}.xlsx`, xlsxSha256: SHA, enviadaEn: null, entregadaEn: null,
      rebotadaEn: null, creadaEn: creada.toISOString(), ...extra,
    };
  };
  const lista = (f: Fila, ahora: Date) =>
    (f.estado === 'pendiente' && new Date(f.proximoIntentoEn).getTime() <= ahora.getTime())
    || (f.estado === 'enviando' && f.claimExpira !== null && f.claimExpira <= ahora.getTime());
  const tomar = (f: Fila, token: string, ahora: Date) => {
    f.estado = 'enviando'; f.claimToken = token; f.claimExpira = ahora.getTime() + LEASE_MS; f.claimExpiraEn = new Date(f.claimExpira).toISOString();
  };
  const soltar = (f: Fila) => { f.claimToken = null; f.claimExpira = null; f.claimExpiraEn = null; };
  const copia = (f: Fila): EntregaCorreo => ({ ...f });
  const antiguedad = (x: Fila, y: Fila) => x.proximoIntentoEn.localeCompare(y.proximoIntentoEn) || x.id.localeCompare(y.id);
  const ponerResend = (f: Fila, id: string) => {
    if (resendUnico.has(id)) throw new Error('duplicate key value violates unique constraint "liquidacion_entrega_correo_resend_id_unico"');
    resendUnico.add(id); f.resendId = id;
  };
  const propia = (f: Fila | undefined, tok: string | null): f is Fila => !!f && f.estado === 'enviando' && f.claimToken === tok;
  return {
    filas, nueva, conteo,
    /** El reclamo global como lo hace la RPC 1036: por turnos entre flotas, `for update skip locked`, token por fila. */
    reclamar: async (limite: number, ahora: Date): Promise<EntregaCorreo[]> => {
      const porFlota = new Map<string, Fila[]>();
      for (const f of filas.filter((x) => lista(x, ahora)).sort(antiguedad)) porFlota.set(f.tenantId, [...(porFlota.get(f.tenantId) ?? []), f]);
      const conTurno = [...porFlota.values()].flatMap((xs) => xs.map((f, i) => ({ f, turno: i + 1 })));
      conTurno.sort((a, b) => a.turno - b.turno || antiguedad(a.f, b.f));
      const elegidas = conTurno.slice(0, limite).map((x) => x.f);
      for (const f of elegidas) tomar(f, randomUUID(), ahora);
      return elegidas.map(copia);
    },
    /** La cola `rh` de la flota como la reclama `reclamarColaRhFlota`: un token, ACOTADA a `TOPE_COLA_RH_POR_PASADA`, las de un lote marcado primero. */
    reclamarColaRh: async (tenantId: string, ahora: Date): Promise<EntregaCorreo[]> => {
      const token = randomUUID();
      const porLlegada = (x: Fila, y: Fila) => x.creadaEn.localeCompare(y.creadaEn) || x.liquidacionExternaId.localeCompare(y.liquidacionExternaId) || x.id.localeCompare(y.id);
      const listas = filas.filter((f) => f.tenantId === tenantId && f.rol === 'rh' && lista(f, ahora)).sort(porLlegada);
      const marcadas = listas.filter((f) => (f.ultimoError ?? '').startsWith('lote:'));
      const elegidas = [...new Set([...marcadas, ...listas])].slice(0, TOPE_COLA_RH_POR_PASADA);
      for (const f of elegidas) tomar(f, token, ahora);
      return elegidas.map(copia);
    },
    leerEntregasRh: async (tenantId: string, liqs: string[]): Promise<EntregaCorreo[]> =>
      filas.filter((f) => f.tenantId === tenantId && f.rol === 'rh' && liqs.includes(f.liquidacionExternaId)).map(copia),
    marcarLotePrevio: async (_t: string, xs: Array<{ id: string; claimToken: string }>, marca: string): Promise<number> => {
      let n = 0;
      for (const x of xs) { const f = filas.find((y) => y.id === x.id); if (propia(f, x.claimToken)) { f.ultimoError = marca; n += 1; } }
      return n;
    },
    anotarLote: async (_t: string, xs: Array<{ id: string; claimToken: string }>, resendId: string, ahora: Date): Promise<number> => {
      const objetivo = xs.map((x) => filas.find((y) => y.id === x.id)).filter((f, k): f is Fila => propia(f, xs[k]!.claimToken));
      const ids = objetivo.map((f) => `${resendId}/${f.id}`);
      if (ids.some((i) => resendUnico.has(i))) throw new Error('duplicate key value violates unique constraint "liquidacion_entrega_correo_resend_id_unico"');
      objetivo.forEach((f, k) => { ponerResend(f, ids[k]!); f.estado = 'enviada'; f.enviadaEn = ahora.toISOString(); f.ultimoError = null; soltar(f); });
      return objetivo.length;
    },
    marcarEnviada: async (_t: string, id: string, tok: string, resendId: string, ahora: Date): Promise<boolean> => {
      const f = filas.find((y) => y.id === id);
      if (!propia(f, tok)) return false;
      ponerResend(f, resendId); f.estado = 'enviada'; f.enviadaEn = ahora.toISOString(); f.ultimoError = null; soltar(f);
      return true;
    },
    marcarFallida: async (_t: string, id: string, tok: string | null, error: string): Promise<boolean> => {
      const f = filas.find((y) => y.id === id && (y.estado === 'enviando' || y.estado === 'pendiente') && (!tok || y.claimToken === tok));
      if (!f) return false;
      f.estado = 'fallida'; f.ultimoError = error; soltar(f);
      return true;
    },
    /** Una petición por fila (la liberación de siempre). */
    reprogramar: async (_t: string, id: string, tok: string, intentos: number, proximo: Date, error: string | null): Promise<boolean> => {
      conteo.reprogramar += 1;
      const f = filas.find((y) => y.id === id);
      if (!propia(f, tok)) return false;
      f.estado = 'pendiente'; f.intentos = intentos; f.proximoIntentoEn = proximo.toISOString(); f.ultimoError = error; soltar(f);
      return true;
    },
    /** La liberación en lote (`reprogramarEntregasEnLote`): no toca `intentos`; `error` indefinido deja el `ultimo_error`. */
    reprogramarLote: async (_t: string, xs: Array<{ id: string; claimToken: string }>, proximo: Date, error?: string | null): Promise<number> => {
      conteo.reprogramarLote += 1; conteo.filasEnLote.push(xs.length);
      let n = 0;
      for (const x of xs) {
        const f = filas.find((y) => y.id === x.id);
        if (!propia(f, x.claimToken)) continue;
        f.estado = 'pendiente'; f.proximoIntentoEn = proximo.toISOString(); if (error !== undefined) f.ultimoError = error; soltar(f); n += 1;
      }
      return n;
    },
  };
}

/** Resend falso con idempotencia de 24 h. `recibido()` = cuántas veces llegó cada adjunto a cada buzón. */
function crearResend() {
  const llaves = new Map<string, { cuerpo: string; id: string }>();
  const correos: Array<{ para: string[]; asunto: string; adjuntos: string[]; llave: string | undefined }> = [];
  let n = 0;
  const enviar: DependenciasEntregaCorreo['enviar'] = async (para, correo, op): Promise<ResultadoEnvio> => {
    n += 1;
    const dest = Array.isArray(para) ? para : [para];
    const adjuntos = (op.adjuntos ?? []).map((a) => a.filename);
    const cuerpo = JSON.stringify({ dest, asunto: correo.asunto, parrafos: correo.parrafos, adjuntos });
    const llave = op.idempotencyKey;
    if (llave && llaves.has(llave)) {
      const previa = llaves.get(llave)!;
      return previa.cuerpo !== cuerpo ? { ok: false, motivo: 'rechazado', status: 409, detalle: 'invalid_idempotent_request' } : { ok: true, id: previa.id };
    }
    const id = `re_${String(n).padStart(4, '0')}`;
    if (llave) llaves.set(llave, { cuerpo, id });
    correos.push({ para: dest, asunto: correo.asunto, adjuntos, llave });
    return { ok: true, id };
  };
  const recibido = (): Map<string, number> => {
    const m = new Map<string, number>();
    for (const c of correos) for (const b of c.para) for (const a of c.adjuntos) m.set(`${b}|${a}`, (m.get(`${b}|${a}`) ?? 0) + 1);
    return m;
  };
  return { enviar, correos, recibido };
}

const ctxDe = (liq: string): ContextoLiquidacion => {
  const clave = liq.replace('liq-', '');
  return { claveExterna: `BIT-${clave}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: clave, operadorNombre: `OPERADOR ${clave}` };
};

interface Opciones { costoDescargaMs?: number; costoEnvioMs?: number; conLote?: boolean }

function montar({ costoDescargaMs = 0, costoEnvioMs = 0, conLote = true }: Opciones = {}) {
  const base = crearBase();
  const resend = crearResend();
  let reloj = T0;
  let descargas = 0;
  const avanzar = (ms: number) => { reloj = new Date(reloj.getTime() + ms); };
  const deps: DependenciasEntregaCorreo = {
    ahora: () => reloj,
    enviar: async (para, correo, op) => { avanzar(costoEnvioMs); return resend.enviar(para, correo, op); },
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'respuestas@flota.ejemplo.test' }),
    reclamar: base.reclamar,
    leerContexto: async (_t, liq) => ctxDe(liq),
    descargarXlsx: async () => { descargas += 1; avanzar(costoDescargaMs); return BYTES; },
    marcarEnviada: base.marcarEnviada,
    marcarFallida: base.marcarFallida,
    reprogramar: base.reprogramar,
    ...(conLote ? { reprogramarLote: base.reprogramarLote } : {}),
    liquidacionEnviada: async () => true,
    registrarEvento: async () => undefined,
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    agruparRh: true,
    masNuevaRhEnCola: async () => null,
    reclamarColaRh: base.reclamarColaRh,
    leerEntregasRh: base.leerEntregasRh,
    marcarLotePrevio: base.marcarLotePrevio,
    anotarLote: base.anotarLote,
  };
  /** `n` desgloses de una flota, uno por cada buzón de RH, llegados hace `hace` min. */
  const corrida = (tenantId: string, prefijo: string, desde: number, n: number, hace = 20) => {
    for (let i = desde; i < desde + n; i += 1) for (const b of BUZONES_DE[tenantId]) base.filas.push(base.nueva(tenantId, `liq-${prefijo}${i}`, 'rh', b, HACE(hace)));
  };
  const pasada = (venceEn?: number, limite?: number) => procesarEntregasCorreo(deps, limite, venceEn);
  return { base, resend, deps, corrida, avanzar, pasada, descargas: () => descargas, ahora: () => reloj };
}

const maxRecibido = (m: Map<string, number>) => Math.max(0, ...m.values());
const deFlota = (filas: Fila[], t: string) => filas.filter((f) => f.tenantId === t);

beforeEach(() => vi.clearAllMocks());

describe('F15 · repartirPorFlota: el tope se reparte por turnos entre las flotas', () => {
  const f = (tenantId: string, n: number) => ({ tenantId, n });

  it('con UNA sola flota devuelve exactamente las primeras `tope`, en el orden del reclamo (cero cambio)', () => {
    const xs = Array.from({ length: 40 }, (_, i) => f('A', i));
    expect(repartirPorFlota(xs, 25)).toEqual(xs.slice(0, 25));
    expect(repartirPorFlota(xs.slice(0, 10), 25)).toEqual(xs.slice(0, 10));
  });

  it('con varias, la primera de cada flota, luego la segunda de cada una…', () => {
    const [a1, a2, a3, a4, b1, b2, c1] = [f('A', 1), f('A', 2), f('A', 3), f('A', 4), f('B', 1), f('B', 2), f('C', 1)];
    expect(repartirPorFlota([a1, a2, a3, a4, b1, b2, c1], 5)).toEqual([a1, b1, c1, a2, b2]);
  });

  it('la flota inundada (miles de filas primero) no deja sin turno a las demás; lo que a una le sobra lo aprovechan las otras', () => {
    const xs = [...Array.from({ length: 1_000 }, (_, i) => f('A', i)), ...Array.from({ length: 10 }, (_, i) => f('B', i)), ...Array.from({ length: 10 }, (_, i) => f('C', i))];
    const r = repartirPorFlota(xs, 25);
    expect(r).toHaveLength(25);
    const por = (t: string) => r.filter((x) => x.tenantId === t).length;
    expect([por('A'), por('B'), por('C')]).toEqual([9, 8, 8]);
    // Dentro de cada flota, en el orden del reclamo.
    expect(r.filter((x) => x.tenantId === 'B').map((x) => x.n)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const chica = repartirPorFlota([...Array.from({ length: 30 }, (_, i) => f('A', i)), f('B', 0), f('B', 1)], 8);
    expect([chica.filter((x) => x.tenantId === 'A').length, chica.filter((x) => x.tenantId === 'B').length]).toEqual([6, 2]);
  });

  it('nunca devuelve más de `tope`, ni repite filas, ni inventa: tope 0 o lista vacía ⇒ []', () => {
    const xs = [f('A', 1), f('B', 1), f('A', 2)];
    expect(repartirPorFlota(xs, 0)).toEqual([]);
    expect(repartirPorFlota([], 25)).toEqual([]);
    const r = repartirPorFlota(xs, 100);
    expect(r).toHaveLength(3);
    expect(new Set(r).size).toBe(3);
  });
});

describe('F15 · las entregas sueltas: el tope de la pasada se reparte entre flotas', () => {
  it('una flota con 40 sueltas viejas primero NO deja sin su turno a la otra: sale parte de cada una y el resto vuelve a la cola sin gastar intento', async () => {
    const m = montar();
    for (let i = 0; i < 40; i += 1) m.base.filas.push(m.base.nueva(INUNDADA, `liq-a${i}`, 'operador', `op.a${i}@ejemplo.test`, HACE(60)));
    for (let i = 0; i < 10; i += 1) m.base.filas.push(m.base.nueva(NORMAL, `liq-b${i}`, 'operador', `op.b${i}@ejemplo.test`, HACE(5)));
    // El reclamo del doble es el equitativo; aquí se prueba LO QUE HACE LA PASADA con un reclamo que trae a las dos flotas en cualquier orden.
    m.deps.reclamar = async (limite, ahora) => {
      const orden = [...m.base.filas.filter((f) => f.tenantId === INUNDADA), ...m.base.filas.filter((f) => f.tenantId === NORMAL)].slice(0, limite);
      for (const f of orden) { f.estado = 'enviando'; f.claimToken = `tok-${f.id}`; f.claimExpira = ahora.getTime() + LEASE_MS; }
      return orden.map((f) => ({ ...f }));
    };
    const r = await m.pasada();
    expect(r.reclamadas).toBe(50);
    expect(r.enviadas).toBe(LIMITE_POR_PASADA);
    const propias = (t: string) => deFlota(m.base.filas, t);
    // Las 10 de la flota normal salieron (en HEAD las 25 eran todas de la inundada); las otras 15 son de la inundada.
    expect(propias(NORMAL).filter((f) => f.estado === 'enviada')).toHaveLength(10);
    expect(propias(INUNDADA).filter((f) => f.estado === 'enviada')).toHaveLength(15);
    // Lo que no cupo vuelve a `pendiente`, sin gastar intento y sin lease.
    const devueltas = propias(INUNDADA).filter((f) => f.estado === 'pendiente');
    expect(devueltas).toHaveLength(25);
    expect(devueltas.every((f) => f.intentos === 0 && f.claimToken === null)).toBe(true);
    expect(m.base.filas.some((f) => f.estado === 'enviando')).toBe(false);
  });

  it('lo que no cupo se suelta en UNA petición por flota (con `reprogramarLote`); sin ella, fila por fila como siempre', async () => {
    const m = montar();
    for (let i = 0; i < 60; i += 1) m.base.filas.push(m.base.nueva(INUNDADA, `liq-a${i}`, 'operador', `op.a${i}@ejemplo.test`, HACE(60)));
    await m.pasada();
    expect(m.base.conteo.reprogramarLote).toBe(1);
    expect(m.base.conteo.filasEnLote).toEqual([60 - LIMITE_POR_PASADA]);
    expect(m.base.conteo.reprogramar).toBe(0);

    const s = montar({ conLote: false });
    for (let i = 0; i < 60; i += 1) s.base.filas.push(s.base.nueva(INUNDADA, `liq-a${i}`, 'operador', `op.a${i}@ejemplo.test`, HACE(60)));
    await s.pasada();
    expect(s.base.conteo.reprogramar).toBe(60 - LIMITE_POR_PASADA);
    expect(s.base.filas.filter((f) => f.estado === 'pendiente' && f.intentos === 0)).toHaveLength(60 - LIMITE_POR_PASADA);
  });

  it('si soltar el excedente falla, la pasada NO se cae y lo que sí cabía sale (la fila suelta vuelve sola al vencer su lease)', async () => {
    const m = montar();
    for (let i = 0; i < 40; i += 1) m.base.filas.push(m.base.nueva(INUNDADA, `liq-a${i}`, 'operador', `op.a${i}@ejemplo.test`, HACE(60)));
    m.deps.reprogramarLote = async () => { throw new Error('canceling statement due to statement timeout'); };
    const r = await m.pasada();
    expect(r.enviadas).toBe(LIMITE_POR_PASADA);
    expect(r.errores).toBe(0);
  });
});

describe('F15 · el reloj de la pasada: las descargas lo respetan y la flota chica no espera a la inundada', () => {
  it('flota INUNDADA (120 desgloses, no caben en el reloj) + flota NORMAL (18): la normal sale PRIMERO y completa; de la inundada sale lo que cabe y el resto espera sin gastar intento', async () => {
    const m = montar({ costoDescargaMs: 400, costoEnvioMs: 300 });
    m.corrida(INUNDADA, 'a', 1, 120, 25);
    m.corrida(NORMAL, 'b', 1, 18, 20);
    const r = await m.pasada();

    // La flota normal (54 filas, 18 desgloses) salió completa en esta pasada, en UN correo por buzón.
    const normales = deFlota(m.base.filas, NORMAL);
    expect(normales.every((f) => f.estado === 'enviada')).toBe(true);
    const recibidoB = [...m.resend.recibido()].filter(([k]) => k.startsWith('b'));
    expect(recibidoB).toHaveLength(54);
    expect(recibidoB.every(([, n]) => n === 1)).toBe(true);

    // De la inundada salió lo que cupo: más de nada y menos que todo. Lo demás espera: `pendiente`, intentos intactos, sin marca.
    const inundadas = deFlota(m.base.filas, INUNDADA);
    const enviadas = inundadas.filter((f) => f.estado === 'enviada');
    const esperando = inundadas.filter((f) => f.estado === 'pendiente');
    expect(enviadas.length).toBeGreaterThan(0);
    expect(esperando.length).toBeGreaterThan(0);
    expect(enviadas.length + esperando.length).toBe(360);
    expect(esperando.every((f) => f.intentos === 0 && f.ultimoError === null && f.claimToken === null)).toBe(true);
    // No se descargó lo que no iba a caber (antes se descargaban los 138 desgloses y no salía nada).
    expect(m.descargas()).toBeLessThan(138);
    // Contabilidad: nada se perdió ni quedó «enviando».
    expect(r.enviadas + (r.aplazadasPorTiempo ?? 0)).toBe(r.reclamadas);
    expect(r.aplazadasPorTiempo).toBe(esperando.length);
    expect(m.base.filas.some((f) => f.estado === 'enviando')).toBe(false);
    expect(r.errores).toBe(0);
    // Soltar a 192 filas fue en lote: una petición por flota, no una por fila.
    expect(m.base.conteo.reprogramar).toBe(0);
  });

  it('la inundada termina en las pasadas siguientes: TODO sale UNA vez (misma llave, cero duplicados), sin gastar un solo intento ni dejar «sin confirmar»', async () => {
    const m = montar({ costoDescargaMs: 400, costoEnvioMs: 300 });
    m.corrida(INUNDADA, 'a', 1, 120, 25);
    m.corrida(NORMAL, 'b', 1, 18, 20);
    for (let i = 0; i < 6 && m.base.filas.some((f) => f.estado !== 'enviada'); i += 1) { await m.pasada(); m.avanzar(5 * 60_000); }
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
    expect(m.base.filas.every((f) => f.intentos === 0)).toBe(true);
    expect(m.base.filas.every((f) => f.resendId !== null && f.resendId.includes('/'))).toBe(true);
    const r = m.resend.recibido();
    expect(r.size).toBe(360 + 54);
    expect(maxRecibido(r)).toBe(1);
  });

  it('un reloj que ya no alcanza ni para empezar: no se descarga NADA y todo se suelta sin gastar intento, en lote', async () => {
    const m = montar({ costoDescargaMs: 400 });
    m.corrida(INUNDADA, 'a', 1, 30, 25);
    const r = await m.pasada(T0.getTime() + 5_000);
    expect(m.descargas()).toBe(0);
    expect(m.resend.correos).toHaveLength(0);
    expect(r.enviadas).toBe(0);
    expect(r.aplazadasPorTiempo).toBe(90);
    expect(m.base.filas.every((f) => f.estado === 'pendiente' && f.intentos === 0 && f.claimToken === null)).toBe(true);
    expect(m.base.conteo.reprogramar).toBe(0);
    expect(m.base.conteo.filasEnLote.reduce((a, b) => a + b, 0)).toBe(90);
  });

  it('sin `reprogramarLote` el aplazamiento sigue funcionando fila por fila (mismas garantías)', async () => {
    const m = montar({ costoDescargaMs: 400, conLote: false });
    m.corrida(INUNDADA, 'a', 1, 10, 25);
    const r = await m.pasada(T0.getTime() + 5_000);
    expect(m.descargas()).toBe(0);
    expect(r.aplazadasPorTiempo).toBe(30);
    expect(m.base.conteo.reprogramar).toBe(30);
    expect(m.base.filas.every((f) => f.estado === 'pendiente' && f.intentos === 0)).toBe(true);
  });

  it('el reloj queda justo: los desgloses de un correo YA MARCADO se descargan siempre y salen idénticos; los nuevos esperan su turno', async () => {
    const m = montar();
    const marcados = [1, 2, 3].map((i) => `liq-a${i}`);
    const buzones = BUZONES_DE[INUNDADA];
    const llave = llaveLote(INUNDADA, marcados.map((l) => `${l}:g1`), buzones);
    const marca = marcaLote(HACE(30), llave, 1, 1);
    for (const liq of marcados) for (const b of buzones) m.base.filas.push(m.base.nueva(INUNDADA, liq, 'rh', b, HACE(40), { ultimoError: marca }));
    m.corrida(INUNDADA, 'a', 4, 2, 20);
    // 9 s de reloj: alcanza para enviar (8 s) pero no para EMPEZAR otra descarga (10 s).
    const r = await m.pasada(T0.getTime() + 9_000);
    const conAdjuntos = m.resend.correos.filter((c) => c.adjuntos.length > 0);
    expect(conAdjuntos).toHaveLength(1);
    expect(conAdjuntos[0].llave).toBe(llave);
    expect(conAdjuntos[0].adjuntos).toHaveLength(3);
    expect(r.sinConfirmar).toBe(0);
    expect(r.enviadas).toBe(9);
    const nuevos = m.base.filas.filter((f) => !marcados.includes(f.liquidacionExternaId));
    expect(nuevos).toHaveLength(6);
    expect(nuevos.every((f) => f.estado === 'pendiente' && f.intentos === 0 && f.ultimoError === null)).toBe(true);
    expect(r.aplazadasPorTiempo).toBe(6);
  });

  it('tres flotas con RH: ninguna se queda sin su turno y cada llave sale una sola vez', async () => {
    const m = montar({ costoDescargaMs: 300, costoEnvioMs: 300 });
    m.corrida(INUNDADA, 'a', 1, 100, 30);
    m.corrida(NORMAL, 'b', 1, 12, 20);
    m.corrida(TERCERA, 'c', 1, 12, 20);
    await m.pasada();
    // Las dos chicas salen completas ya en la primera pasada.
    for (const t of [NORMAL, TERCERA]) expect(deFlota(m.base.filas, t).every((f) => f.estado === 'enviada')).toBe(true);
    for (let i = 0; i < 6 && m.base.filas.some((f) => f.estado !== 'enviada'); i += 1) { m.avanzar(5 * 60_000); await m.pasada(); }
    expect(m.base.filas.every((f) => f.estado === 'enviada' && f.intentos === 0)).toBe(true);
    expect(maxRecibido(m.resend.recibido())).toBe(1);
  });
});

describe('F15 · la ruta legítima no cambia', () => {
  it('una sola flota con una corrida típica (48 bitácoras = 144 filas) sale en UN correo por conjunto de buzones, sin aplazar nada ni contar nada nuevo', async () => {
    const m = montar({ costoDescargaMs: 150, costoEnvioMs: 300 });
    m.corrida(NORMAL, 'b', 1, 48, 20);
    const r = await m.pasada();
    expect(r.enviadas).toBe(144);
    expect(r.errores).toBe(0);
    expect('aplazadasPorTiempo' in r).toBe(false);
    const conAdjuntos = m.resend.correos.filter((c) => c.adjuntos.length > 0);
    expect(conAdjuntos).toHaveLength(1);
    expect(conAdjuntos[0].adjuntos).toHaveLength(48);
    expect(conAdjuntos[0].para).toEqual(BUZONES_DE[NORMAL]);
    expect(m.base.filas.every((f) => f.estado === 'enviada' && f.intentos === 0)).toBe(true);
    expect(maxRecibido(m.resend.recibido())).toBe(1);
    expect(m.base.conteo.reprogramar + m.base.conteo.reprogramarLote).toBe(0);
  });

  it('la carga única de 447 bitácoras de UNA flota (1,341 filas de RH; el tope por pasada la parte en dos) termina en pocas pasadas, cada desglose una vez y en partes de a lo más 60', async () => {
    const m = montar({ costoDescargaMs: 40, costoEnvioMs: 300 });
    m.corrida(NORMAL, 'b', 1, 447, 30);
    for (let i = 0; i < 8 && m.base.filas.some((f) => f.estado !== 'enviada'); i += 1) { await m.pasada(); m.avanzar(5 * 60_000); }
    expect(m.base.filas.every((f) => f.estado === 'enviada' && f.intentos === 0)).toBe(true);
    const r = m.resend.recibido();
    expect(r.size).toBe(1_341);
    expect(maxRecibido(r)).toBe(1);
    expect(Math.max(...m.resend.correos.map((c) => c.adjuntos.length))).toBeLessThanOrEqual(MAX_ADJUNTOS_LOTE);
  });

  it('una flota con la que sobra reloj no cambia: lo que antes salía en una pasada, sale en la misma (sin reloj extra)', async () => {
    const m = montar({ costoDescargaMs: 400, costoEnvioMs: 300 });
    m.corrida(NORMAL, 'b', 1, 60, 20); // 60 × 0.4 s = 24 s de descargas: cabe en el presupuesto de 40 s con margen para enviar
    const r = await m.pasada();
    expect(r.enviadas).toBe(180);
    expect('aplazadasPorTiempo' in r).toBe(false);
  });
});

describe('R4-T3 · un reparto por turnos que falló (1036) se cuenta en el resumen de la pasada', () => {
  it('si el reclamo avisa `repartoFallo`, el resumen trae `reclamoEquitativoFallo: 1` y el correo SIGUE saliendo; sin aviso el campo no aparece', async () => {
    const m = montar();
    m.corrida(NORMAL, 'b', 1, 2, 20);
    m.deps.reclamar = async (limite, ahora) => ({ filas: await m.base.reclamar(limite, ahora), repartoFallo: true });
    const r = await m.pasada();
    expect(r.reclamoEquitativoFallo).toBe(1);
    expect(r.enviadas).toBe(6); // 2 desgloses × 3 buzones: nada se detiene
    expect(r.errores).toBe(0);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);

    const s = montar();
    s.corrida(NORMAL, 'b', 1, 2, 20);
    const limpio = await s.pasada(); // el reclamo de siempre devuelve un arreglo plano
    expect(limpio.enviadas).toBe(6);
    expect('reclamoEquitativoFallo' in limpio).toBe(false);

    const t = montar();
    t.corrida(NORMAL, 'b', 1, 2, 20);
    t.deps.reclamar = async (limite, ahora) => ({ filas: await t.base.reclamar(limite, ahora) }); // objeto sin la marca
    expect('reclamoEquitativoFallo' in (await t.pasada())).toBe(false);
  });
});

describe('R4-T5 · «parte i de N» solo cuando esta pasada lleva la corrida completa', () => {
  const conAdjuntos = (m: ReturnType<typeof montar>, desde = 0) => m.resend.correos.slice(desde).filter((c) => c.adjuntos.length > 0);
  /** Corre pasadas hasta que todo salió y devuelve los asuntos de cada una. */
  async function correrHasta(m: ReturnType<typeof montar>, maximo = 12): Promise<string[][]> {
    const porPasada: string[][] = [];
    for (let i = 0; i < maximo && m.base.filas.some((f) => f.estado !== 'enviada'); i += 1) {
      const antes = m.resend.correos.length;
      await m.pasada();
      porPasada.push(conAdjuntos(m, antes).map((c) => c.asunto));
      m.avanzar(5 * 60_000);
    }
    return porPasada;
  }

  it('la corrida cabe entera en la pasada (2 partes): «parte 1 de 2» y «parte 2 de 2», como siempre', async () => {
    const m = montar();
    m.corrida(NORMAL, 'b', 1, MAX_ADJUNTOS_LOTE + 5, 20);
    await m.pasada();
    const asuntos = conAdjuntos(m).map((c) => c.asunto);
    expect(asuntos).toHaveLength(2);
    expect(asuntos[0]).toMatch(/ \(parte 1 de 2\)$/);
    expect(asuntos[1]).toMatch(/ \(parte 2 de 2\)$/);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
  });

  it('una corrida que NO cabe en una pasada (descargas lentas aplazan parte) no dice «de N»: el total de una pasada lo contradeciría la siguiente', async () => {
    const m = montar({ costoDescargaMs: 400, costoEnvioMs: 300 });
    m.corrida(NORMAL, 'b', 1, 130, 30); // 130 desgloses × 3 buzones; 60 por correo
    const porPasada = await correrHasta(m);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
    expect(porPasada.length).toBeGreaterThan(1); // no cupo en UNA pasada
    expect(porPasada[0].length).toBeGreaterThan(1); // la primera sacó varias partes…
    // …y ninguna dice un total («de N») que la pasada siguiente pueda contradecir; sí el ordinal dentro de la pasada.
    expect(porPasada.flat().filter((a) => / de \d+\)$/.test(a))).toEqual([]);
    expect(porPasada[0].map((a) => /\(parte (\d+)\)$/.exec(a)?.[1])).toEqual(porPasada[0].map((_, i) => String(i + 1)));
    expect(maxRecibido(m.resend.recibido())).toBe(1); // cada desglose a cada buzón, una sola vez
  });

  it('el reloj alcanza para descargar todo pero NO para enviar todas las partes con su margen: tampoco dice «de N» (la parte que se corte saldría renumerada)', async () => {
    // Cada parte cuesta 4 s de envío + 4 s de la copia a la oficina (también sale por `enviar`): 8 s por parte.
    const m = montar({ costoDescargaMs: 150, costoEnvioMs: 4_000 });
    m.corrida(NORMAL, 'b', 1, 130, 30); // 130 × 0.15 s = 19.5 s de descargas: ninguna se aplaza; 3 partes × 8 s no caben en los 20.5 s que quedan
    const antes = m.resend.correos.length;
    const r = await m.pasada();
    expect(r.aplazadasPorTiempo).toBeGreaterThan(0); // la tercera parte se cortó por reloj
    const primera = conAdjuntos(m, antes).map((c) => c.asunto);
    expect(primera).toHaveLength(2);
    expect(primera[0]).toMatch(/ \(parte 1\)$/);
    expect(primera[1]).toMatch(/ \(parte 2\)$/);
    const resto = await correrHasta(m);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
    expect([...primera, ...resto.flat()].filter((a) => / de \d+\)$/.test(a))).toEqual([]);
  });

  it('cola sin reclamar (el reclamo de la cola llegó a su tope) o lectura de la cola caída: tampoco hay total', async () => {
    const m = montar();
    m.corrida(NORMAL, 'b', 1, MAX_ADJUNTOS_LOTE + 5, 20);
    m.deps.reclamarColaRh = async (t, ahora) => { const f = await m.base.reclamarColaRh(t, ahora); return [...f, ...Array.from({ length: Math.max(0, TOPE_COLA_RH_POR_PASADA - f.length) }, () => f[0])]; };
    await m.pasada();
    expect(conAdjuntos(m).map((c) => c.asunto).every((a) => / \(parte \d\)$/.test(a))).toBe(true);

    const c = montar();
    c.corrida(NORMAL, 'b', 1, MAX_ADJUNTOS_LOTE + 5, 20);
    c.deps.reclamarColaRh = async () => { throw new Error('cola RH no disponible'); };
    await c.pasada();
    const asuntos = conAdjuntos(c).map((x) => x.asunto);
    expect(asuntos.length).toBeGreaterThan(0);
    expect(asuntos.some((a) => / de \d+\)$/.test(a))).toBe(false);
  });

  it('un correo ya marcado «parte i/0» se repite IDÉNTICO (con su rótulo sin total) y con su misma llave', async () => {
    const m = montar();
    const marcados = [1, 2, 3].map((i) => `liq-a${i}`);
    const buzones = BUZONES_DE[INUNDADA];
    const llave = llaveLote(INUNDADA, marcados.map((l) => `${l}:g1`), buzones);
    const marca = marcaLote(HACE(30), llave, 2, 0);
    expect(leerMarcaLote(marca)).toMatchObject({ parte: 2, partes: 0 });
    for (const liq of marcados) for (const b of buzones) m.base.filas.push(m.base.nueva(INUNDADA, liq, 'rh', b, HACE(40), { ultimoError: marca }));
    await m.pasada();
    const enviados = conAdjuntos(m);
    expect(enviados).toHaveLength(1);
    expect(enviados[0].llave).toBe(llave);
    expect(enviados[0].asunto).toMatch(/ \(parte 2\)$/);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
  });

  it('armarCorreoLoteRh: `partes = 0` rotula «(parte i)»; `partes > 1`, «(parte i de N)»; una sola, sin rótulo', () => {
    const items = [{ ctx: ctxDe('liq-1'), bitacora: '1' }];
    expect(armarCorreoLoteRh(items, T0, 2, 0).asunto).toMatch(/ \(parte 2\)$/);
    expect(armarCorreoLoteRh(items, T0, 2, 0).parrafos[0]).toContain('(parte 2)');
    expect(armarCorreoLoteRh(items, T0, 2, 3).asunto).toMatch(/ \(parte 2 de 3\)$/);
    expect(armarCorreoLoteRh(items, T0, 1, 1).asunto).not.toMatch(/parte/);
    expect(armarCorreoLoteRh(items, T0).asunto).not.toMatch(/parte/);
  });
});

describe('R4-T6 · lo aplazado por reloj vuelve a la cola a los 60 s y la reserva de descarga es margen de envío + holgura', () => {
  it('los plazos tienen nombre y conservan su valor (sin cambios de comportamiento): aplazar = 60 s; reserva de descarga = 10 s (8 s de margen de envío + 2 s de holgura)', () => {
    expect(ESPERA_APLAZADA_MS).toBe(60_000);
    expect(RESERVA_DESCARGA_MS).toBe(10_000);
  });

  it('las filas aplazadas quedan con `proximo_intento_en` = inicio de la pasada + ESPERA_APLAZADA_MS, sin gastar intento', async () => {
    const m = montar({ costoDescargaMs: 400 });
    m.corrida(INUNDADA, 'a', 1, 10, 25);
    await m.pasada(T0.getTime() + 5_000); // ni para empezar una descarga: todo se aplaza
    expect(m.base.filas.every((f) => f.estado === 'pendiente' && f.intentos === 0)).toBe(true);
    expect(m.base.filas.every((f) => f.proximoIntentoEn === new Date(T0.getTime() + ESPERA_APLAZADA_MS).toISOString())).toBe(true);
  });

  it('con RESERVA_DESCARGA_MS de reloj se descarga; con un milisegundo menos no se empieza otra descarga', async () => {
    const dentro = montar({ costoDescargaMs: 100 });
    dentro.corrida(INUNDADA, 'a', 1, 2, 25);
    await dentro.pasada(T0.getTime() + RESERVA_DESCARGA_MS);
    expect(dentro.descargas()).toBeGreaterThan(0);
    const fuera = montar({ costoDescargaMs: 100 });
    fuera.corrida(INUNDADA, 'a', 1, 2, 25);
    await fuera.pasada(T0.getTime() + RESERVA_DESCARGA_MS - 1);
    expect(fuera.descargas()).toBe(0);
  });
});
