import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  procesarEntregasCorreo, MAX_ADJUNTOS_LOTE, REMITENTE_LOTE_RH, ESPERA_LOTE_MS,
  type DependenciasEntregaCorreo, type ContextoLiquidacion,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, type ConfigCorreo, type EntregaCorreo } from './repo_correo';
import type { ResultadoEnvio } from '@/lib/correo/enviar';

// ═══════════════════════════════════════════════════════════════════════════
// LOTE DE RH POR CORRIDA (auditoría 30-nov-2026, C01/C02/C04/C07/C10). Datos 100 % sintéticos.
//
// El doble imita las restricciones REALES de la base y del proveedor, no las del código que se prueba:
//   · el RPC de reclamo (0787): tope de filas por pasada, orden `proximo_intento_en, id`, lease de 120 s y token por fila;
//   · el índice único de `resend_id` (lanza «duplicate key» como Postgres);
//   · Resend: la `Idempotency-Key` deduplica 24 h (misma llave y mismo cuerpo ⇒ mismo id y NO llega otro correo; misma
//     llave y otro cuerpo ⇒ 409). Cada correo que de verdad sale se anota por buzón y por adjunto.
// ═══════════════════════════════════════════════════════════════════════════

const TENANT = '11111111-1111-4111-8111-111111111111';
const BYTES = new Uint8Array([80, 75, 3, 4, 7, 7, 7]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const T0 = new Date('2026-11-30T20:30:00.000Z');
const LEASE_MS = 120_000;
const BUZONES = ['a.rh@ejemplo.test', 'b.rh@ejemplo.test', 'c.rh@ejemplo.test'];

interface Fila extends EntregaCorreo { claimExpira: number | null }

function crearBase() {
  const filas: Fila[] = [];
  const resendUnico = new Set<string>();
  const nueva = (n: number, correo: string, creada: Date, extra: Partial<EntregaCorreo> = {}): Fila => ({
    id: randomUUID(), tenantId: TENANT, liquidacionExternaId: `liq-${n}`, generacion: 1, rol: 'rh', correo, estado: 'pendiente',
    intentos: 0, proximoIntentoEn: creada.toISOString(), claimToken: null, claimExpiraEn: null, claimExpira: null, resendId: null,
    ultimoError: null, disparo: 'auto', xlsxRuta: `${TENANT}/externas/${n}.xlsx`, xlsxSha256: SHA, enviadaEn: null, entregadaEn: null,
    rebotadaEn: null, creadaEn: creada.toISOString(), ...extra,
  });
  const lista = (f: Fila, ahora: Date) =>
    (f.estado === 'pendiente' && new Date(f.proximoIntentoEn).getTime() <= ahora.getTime())
    || (f.estado === 'enviando' && f.claimExpira !== null && f.claimExpira <= ahora.getTime());
  const tomar = (f: Fila, token: string, ahora: Date) => {
    f.estado = 'enviando'; f.claimToken = token; f.claimExpira = ahora.getTime() + LEASE_MS; f.claimExpiraEn = new Date(f.claimExpira).toISOString();
  };
  const soltar = (f: Fila) => { f.claimToken = null; f.claimExpira = null; f.claimExpiraEn = null; };
  const copia = (f: Fila): EntregaCorreo => ({ ...f });
  const ponerResend = (f: Fila, id: string) => {
    if (resendUnico.has(id)) throw new Error('duplicate key value violates unique constraint "liquidacion_entrega_correo_resend_id_unico"');
    resendUnico.add(id); f.resendId = id;
  };
  return {
    filas, nueva,
    reclamar: async (limite: number, ahora: Date): Promise<EntregaCorreo[]> => {
      const elegidas = filas.filter((f) => lista(f, ahora))
        .sort((x, y) => x.proximoIntentoEn.localeCompare(y.proximoIntentoEn) || x.id.localeCompare(y.id)).slice(0, limite);
      for (const f of elegidas) tomar(f, randomUUID(), ahora);
      return elegidas.map(copia);
    },
    reclamarColaRh: async (tenantId: string, ahora: Date): Promise<EntregaCorreo[]> => {
      const token = randomUUID();
      const elegidas = filas.filter((f) => f.tenantId === tenantId && f.rol === 'rh' && lista(f, ahora));
      for (const f of elegidas) tomar(f, token, ahora);
      return elegidas.map(copia);
    },
    leerEntregasRh: async (tenantId: string, liqs: string[]): Promise<EntregaCorreo[]> =>
      filas.filter((f) => f.tenantId === tenantId && f.rol === 'rh' && liqs.includes(f.liquidacionExternaId)).map(copia),
    marcarLotePrevio: async (_t: string, xs: Array<{ id: string; claimToken: string }>, marca: string): Promise<number> => {
      let n = 0;
      for (const x of xs) {
        const f = filas.find((y) => y.id === x.id && y.estado === 'enviando' && y.claimToken === x.claimToken);
        if (f) { f.ultimoError = marca; n += 1; }
      }
      return n;
    },
    anotarLote: async (_t: string, xs: Array<{ id: string; claimToken: string }>, resendId: string, ahora: Date): Promise<number> => {
      // Una sola sentencia: o todas las filas de la llamada o ninguna (el índice único se revisa antes de escribir).
      const objetivo = xs.map((x) => filas.find((y) => y.id === x.id && y.estado === 'enviando' && y.claimToken === x.claimToken)).filter((f): f is Fila => !!f);
      const ids = objetivo.map((f) => `${resendId}/${f.id}`);
      if (ids.some((i) => resendUnico.has(i)) || new Set(ids).size !== ids.length) throw new Error('duplicate key value violates unique constraint "liquidacion_entrega_correo_resend_id_unico"');
      objetivo.forEach((f, k) => { ponerResend(f, ids[k]!); f.estado = 'enviada'; f.enviadaEn = ahora.toISOString(); f.ultimoError = null; soltar(f); });
      return objetivo.length;
    },
    marcarEnviada: async (_t: string, id: string, tok: string, resendId: string, ahora: Date): Promise<boolean> => {
      const f = filas.find((y) => y.id === id && y.estado === 'enviando' && y.claimToken === tok);
      if (!f) return false;
      ponerResend(f, resendId); f.estado = 'enviada'; f.enviadaEn = ahora.toISOString(); f.ultimoError = null; soltar(f);
      return true;
    },
    marcarFallida: async (_t: string, id: string, tok: string | null, error: string): Promise<boolean> => {
      const f = filas.find((y) => y.id === id && (y.estado === 'enviando' || y.estado === 'pendiente') && (!tok || y.claimToken === tok));
      if (!f) return false;
      f.estado = 'fallida'; f.ultimoError = error; soltar(f);
      return true;
    },
    reprogramar: async (_t: string, id: string, tok: string, intentos: number, proximo: Date, error: string | null): Promise<boolean> => {
      const f = filas.find((y) => y.id === id && y.estado === 'enviando' && y.claimToken === tok);
      if (!f) return false;
      f.estado = 'pendiente'; f.intentos = intentos; f.proximoIntentoEn = proximo.toISOString(); f.ultimoError = error; soltar(f);
      return true;
    },
  };
}

/** Resend falso con idempotencia de 24 h. `llegadas` = lo que de verdad aterriza en cada buzón (buzón → adjuntos). */
function crearResend() {
  const llaves = new Map<string, { cuerpo: string; id: string }>();
  const correos: Array<{ para: string[]; asunto: string; adjuntos: string[]; op: Parameters<DependenciasEntregaCorreo['enviar']>[2] }> = [];
  let falla: ((n: number) => ResultadoEnvio | 'acepta_y_pierde' | null) | null = null;
  let n = 0;
  const enviar: DependenciasEntregaCorreo['enviar'] = async (para, correo, op) => {
    n += 1;
    const forzado = falla?.(n) ?? null;
    if (forzado && forzado !== 'acepta_y_pierde') return forzado;
    const dest = Array.isArray(para) ? para : [para];
    const adjuntos = (op.adjuntos ?? []).map((a) => a.filename);
    const cuerpo = JSON.stringify({ dest, asunto: correo.asunto, parrafos: correo.parrafos, adjuntos });
    const llave = op.idempotencyKey;
    if (llave && llaves.has(llave)) {
      const previa = llaves.get(llave)!;
      if (previa.cuerpo !== cuerpo) return { ok: false, motivo: 'rechazado', status: 409, detalle: 'invalid_idempotent_request' };
      return forzado === 'acepta_y_pierde' ? { ok: false, motivo: 'red', detalle: 'timeout' } : { ok: true, id: previa.id };
    }
    const id = `re_${String(n).padStart(4, '0')}`;
    if (llave) llaves.set(llave, { cuerpo, id });
    correos.push({ para: dest, asunto: correo.asunto, adjuntos, op });
    return forzado === 'acepta_y_pierde' ? { ok: false, motivo: 'red', detalle: 'timeout' } : { ok: true, id };
  };
  /** Cuántas veces recibió cada buzón cada adjunto (los correos de copia sin adjuntos no cuentan). */
  const recibido = (): Map<string, number> => {
    const m = new Map<string, number>();
    for (const c of correos) for (const b of c.para) for (const a of c.adjuntos) m.set(`${b}|${a}`, (m.get(`${b}|${a}`) ?? 0) + 1);
    return m;
  };
  return { enviar, correos, recibido, fallar: (f: typeof falla) => { falla = f; } };
}

const ctxDe = (liq: string): ContextoLiquidacion => {
  const n = Number(liq.replace('liq-', ''));
  return { claveExterna: `BIT-${9000 + n}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: String(9000 + n), operadorNombre: `OPERADOR ${n}` };
};

function montar(config: Partial<ConfigCorreo> = {}) {
  const base = crearBase();
  const resend = crearResend();
  let reloj = T0;
  const liquidacionesEnviadas: string[] = [];
  const conPdf = new Set<string>();
  const eventos: Array<{ liq: string; tipo: string; detalle?: Record<string, unknown> }> = [];
  const deps: DependenciasEntregaCorreo = {
    ahora: () => reloj,
    enviar: resend.enviar,
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'respuestas@flota.ejemplo.test', ...config }),
    reclamar: base.reclamar,
    leerContexto: async (_t, liq) => ctxDe(liq),
    descargarXlsx: async () => BYTES,
    marcarEnviada: base.marcarEnviada,
    marcarFallida: base.marcarFallida,
    reprogramar: base.reprogramar,
    liquidacionEnviada: async (_t, liq, _a, op) => {
      if (op?.soloSinPdf && conPdf.has(liq)) return false; // el UPDATE real filtra `pdf_ruta is null`
      liquidacionesEnviadas.push(liq); return true;
    },
    registrarEvento: async (_t, liq, tipo, detalle) => { eventos.push({ liq, tipo, detalle }); },
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    agruparRh: true,
    masNuevaRhEnCola: async () => null,
    reclamarColaRh: base.reclamarColaRh,
    leerEntregasRh: base.leerEntregasRh,
    marcarLotePrevio: base.marcarLotePrevio,
    anotarLote: base.anotarLote,
  };
  /** Corrida que llegó hace 20 min: `n` desgloses × los 3 buzones. */
  const corrida = (desde: number, n: number, llegada = new Date(T0.getTime() - 20 * 60_000)) => {
    for (let i = desde; i < desde + n; i += 1) for (const b of BUZONES) base.filas.push(base.nueva(i, b, llegada));
  };
  const avanzar = (ms: number) => { reloj = new Date(reloj.getTime() + ms); };
  const pasadas = async (k: number, cada = 5 * 60_000) => {
    for (let i = 0; i < k; i += 1) { await procesarEntregasCorreo(deps); avanzar(cada); }
  };
  return { base, resend, deps, corrida, avanzar, pasadas, liquidacionesEnviadas, conPdf, eventos, ahora: () => reloj };
}

const maxRecibido = (m: Map<string, number>) => Math.max(0, ...m.values());

beforeEach(() => vi.clearAllMocks());

describe('C01 · el lote es por corrida y por desglose completo', () => {
  it('3 buzones × 60 desgloses (180 filas, reclamo de 150): cada buzón recibe cada desglose UNA vez y en un solo correo', async () => {
    const m = montar();
    m.corrida(1, 60);
    await m.pasadas(4);
    const r = m.resend.recibido();
    expect(r.size).toBe(180);
    expect(maxRecibido(r)).toBe(1);
    expect(m.resend.correos.filter((c) => c.adjuntos.length > 0)).toHaveLength(1);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
  });

  it('una corrida más grande que MAX_ADJUNTOS_LOTE: las partes se numeran contra la corrida entera, no contra lo reclamado', async () => {
    const m = montar();
    m.corrida(1, MAX_ADJUNTOS_LOTE + 30);
    await m.pasadas(4);
    const conAdjuntos = m.resend.correos.filter((c) => c.adjuntos.length > 0);
    expect(conAdjuntos).toHaveLength(2);
    expect(conAdjuntos.map((c) => c.asunto.match(/parte (\d) de (\d)/)?.slice(1).join('/')).sort()).toEqual(['1/2', '2/2']);
    expect(maxRecibido(m.resend.recibido())).toBe(1);
  });

  it('cada buzón recibe solo los desgloses que tienen fila para él', async () => {
    const m = montar();
    m.corrida(1, 2);
    m.base.filas.push(m.base.nueva(3, BUZONES[0]!, new Date(T0.getTime() - 20 * 60_000)));
    await m.pasadas(2);
    const r = m.resend.recibido();
    expect(r.get(`${BUZONES[1]}|OPERADOR 3.xlsx`)).toBeUndefined();
    expect(r.get(`${BUZONES[0]}|OPERADOR 3.xlsx`)).toBe(1);
    expect(maxRecibido(r)).toBe(1);
  });

  it('un desglose con una fila de RH aún en espera (reintento) no sale partido: espera a su hermana', async () => {
    const m = montar();
    m.corrida(1, 1);
    const hermana = m.base.filas[2]!;
    hermana.proximoIntentoEn = new Date(T0.getTime() + 3 * 60_000).toISOString();
    await procesarEntregasCorreo(m.deps);
    expect(m.resend.correos).toHaveLength(0);
    m.avanzar(5 * 60_000);
    await procesarEntregasCorreo(m.deps);
    expect(m.resend.correos.filter((c) => c.adjuntos.length > 0)).toHaveLength(1);
    expect(m.resend.correos[0]?.para).toEqual(BUZONES);
  });
});

describe('C02 · lote persistente, anotación atómica, envío ambiguo y venceEn', () => {
  it('la anotación falla después de que el proveedor aceptó ⇒ al vencer el lease NO sale otro correo', async () => {
    const m = montar();
    m.corrida(1, 4);
    // Falla la PRIMERA anotación, sea la del lote entero o la de una fila suelta.
    let fallos = 1;
    const anotar = m.deps.anotarLote!;
    const marcar = m.deps.marcarEnviada;
    m.deps.anotarLote = async (...a) => { if (fallos-- > 0) throw new Error('statement timeout'); return anotar(...a); };
    m.deps.marcarEnviada = async (...a) => { if (fallos-- > 0) throw new Error('statement timeout'); return marcar(...a); };
    await procesarEntregasCorreo(m.deps);
    m.avanzar(LEASE_MS + 1_000);
    await m.pasadas(3);
    expect(maxRecibido(m.resend.recibido())).toBe(1);
    expect(m.base.filas.some((f) => f.estado === 'pendiente' || f.estado === 'enviando')).toBe(false);
  });

  it('la función muere entre el envío y la anotación (sin anotar nada) ⇒ la siguiente pasada no duplica', async () => {
    const m = montar();
    m.corrida(1, 3);
    const cuelga = <T,>(): Promise<T> => new Promise<T>(() => undefined);
    m.deps.anotarLote = async () => cuelga<number>();
    m.deps.marcarEnviada = async () => cuelga<boolean>();
    void procesarEntregasCorreo(m.deps);
    await new Promise((r) => setTimeout(r, 20));
    m.deps.anotarLote = m.base.anotarLote;
    m.deps.marcarEnviada = m.base.marcarEnviada;
    m.avanzar(LEASE_MS + 1_000);
    await m.pasadas(2);
    expect(maxRecibido(m.resend.recibido())).toBe(1);
  });

  it('timeout de red con el correo aceptado ⇒ el reintento usa la MISMA llave y el mismo cuerpo: no llega otro correo', async () => {
    const m = montar();
    m.corrida(1, 2);
    m.resend.fallar((n) => (n === 1 ? 'acepta_y_pierde' : null));
    await m.pasadas(6);
    expect(maxRecibido(m.resend.recibido())).toBe(1);
    expect(m.base.filas.every((f) => f.estado === 'enviada')).toBe(true);
  });

  it('envío ambiguo con la llave ya vencida (más de 23 h) ⇒ «sin confirmar», decide una persona', async () => {
    const m = montar();
    m.corrida(1, 2);
    m.resend.fallar(() => ({ ok: false, motivo: 'red', detalle: 'timeout' }));
    await procesarEntregasCorreo(m.deps);
    m.resend.fallar(null);
    m.avanzar(24 * 3_600_000);
    const r = await procesarEntregasCorreo(m.deps);
    expect(r.sinConfirmar).toBe(6);
    expect(m.resend.correos).toHaveLength(0);
    expect(m.base.filas.every((f) => f.estado === 'fallida' && /sin confirmar/.test(f.ultimoError ?? ''))).toBe(true);
  });

  it('venceEn de la corrida ya agotado ⇒ no sale nada y nadie gasta intento', async () => {
    const m = montar();
    m.corrida(1, 2);
    const r = await procesarEntregasCorreo(m.deps, undefined, m.ahora().getTime() - 1);
    expect(m.resend.correos).toHaveLength(0);
    expect(m.base.filas.every((f) => f.estado === 'pendiente' && f.intentos === 0)).toBe(true);
    expect(r.enviadas).toBe(0);
  });

  it('todas las filas del lote quedan con `<id>/<fila>` (el webhook las casa por prefijo) y en una sola anotación', async () => {
    const m = montar();
    m.corrida(1, 3);
    const llamadas: number[] = [];
    const anotar = m.deps.anotarLote!;
    m.deps.anotarLote = async (t, xs, id, a) => { llamadas.push(xs.length); return anotar(t, xs, id, a); };
    await procesarEntregasCorreo(m.deps);
    expect(llamadas).toEqual([9]);
    const id = m.resend.correos[0] ? 're_0001' : '';
    expect(m.base.filas.every((f) => f.resendId === `${id}/${f.id}`)).toBe(true);
  });
});

describe('C04 · fusible y detector de reenvíos', () => {
  it('un desglose que ya salió a RH (fila hermana enviada) NO vuelve a salir: «sin confirmar» y se cuenta para la alerta', async () => {
    const m = montar();
    m.corrida(1, 2);
    const enviada = m.base.filas.find((f) => f.liquidacionExternaId === 'liq-1')!;
    enviada.estado = 'enviada'; enviada.resendId = 're_viejo/x';
    const r = await procesarEntregasCorreo(m.deps);
    const recibidos = m.resend.recibido();
    expect([...recibidos.keys()].some((k) => k.endsWith('OPERADOR 1.xlsx'))).toBe(false);
    expect(recibidos.size).toBe(3);
    expect(r.duplicadosDetenidos).toBe(1);
    expect(m.base.filas.filter((f) => f.liquidacionExternaId === 'liq-1' && f.estado === 'fallida')).toHaveLength(2);
  });

  it('la cola no se puede leer ⇒ falla CERRADO: el lote espera, no sale con lo reclamado', async () => {
    const m = montar();
    m.corrida(1, 2);
    m.deps.masNuevaRhEnCola = async () => { throw new Error('base caída'); };
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.resend.correos).toHaveLength(0);
    expect(m.base.filas.every((f) => f.estado === 'pendiente' && f.intentos === 0)).toBe(true);
    expect(r.esperandoLote).toBe(6);
  });

  it('enviado pero sin anotar ⇒ se cuenta aparte (`sinAnotar`) para que el cron alerte', async () => {
    const m = montar();
    m.corrida(1, 2);
    m.deps.anotarLote = async () => 0;
    const r = await procesarEntregasCorreo(m.deps);
    expect(r.sinAnotar).toBe(6);
  });

  it('la espera del lote se sigue midiendo contra la entrega más nueva en cola', async () => {
    const m = montar();
    m.corrida(1, 2);
    const enCola = new Date(T0.getTime() - 3 * 60_000).toISOString();
    m.deps.masNuevaRhEnCola = async () => enCola;
    await procesarEntregasCorreo(m.deps);
    expect(m.resend.correos).toHaveLength(0);
    expect(m.base.filas.every((f) => f.proximoIntentoEn === new Date(new Date(enCola).getTime() + ESPERA_LOTE_MS).toISOString())).toBe(true);
  });
});

describe('C07 · la liquidación pasa a «enviada» cuando su entrega de RH sale', () => {
  it('cada desglose del correo aceptado transiciona su liquidación y registra el evento con canal y rol', async () => {
    const m = montar();
    m.corrida(1, 3);
    await procesarEntregasCorreo(m.deps);
    expect(m.liquidacionesEnviadas.sort()).toEqual(['liq-1', 'liq-2', 'liq-3']);
    expect(m.eventos.filter((e) => e.tipo === 'enviada')).toHaveLength(3);
    expect(m.eventos[0]?.detalle).toMatchObject({ canal: 'correo', rol: 'rh' });
  });

  it('revisión 30-nov-2026: con canal «ambos» la liquidación CON PDF NO se cierra por el lote de RH (el operador la espera por WhatsApp)', async () => {
    // `trabajoPendiente` solo excluye a las flotas de canal `correo`: en `ambos` la liquidación `pendiente` con PDF es el trabajo de
    // WhatsApp al operador. Si el correo a RH la pasara a `enviada`, el operador no recibiría su desglose ni se reintentaría.
    const m = montar({ canal: 'ambos' });
    m.conPdf.add('liq-1').add('liq-2');
    m.corrida(1, 2);
    await procesarEntregasCorreo(m.deps);
    expect(m.liquidacionesEnviadas).toEqual([]);
    expect(m.eventos.filter((e) => e.tipo === 'enviada')).toHaveLength(0);
  });

  it('re-auditoría 1-dic-2026: con canal «ambos» la liquidación SIN PDF (WhatsApp la aparta) sí se cierra, pidiendo el filtro sin PDF', async () => {
    const m = montar({ canal: 'ambos' });
    const opciones: Array<{ soloSinPdf?: boolean } | undefined> = [];
    const original = m.deps.liquidacionEnviada;
    m.deps.liquidacionEnviada = async (t, l, a, op) => { opciones.push(op); return original(t, l, a, op); };
    m.conPdf.add('liq-2');
    m.corrida(1, 2);
    await procesarEntregasCorreo(m.deps);
    expect(m.liquidacionesEnviadas).toEqual(['liq-1']);
    expect(opciones.every((o) => o?.soloSinPdf === true)).toBe(true);
    expect(m.eventos.filter((e) => e.tipo === 'enviada').map((e) => e.liq)).toEqual(['liq-1']);
  });

  it('con canal «correo» la transición no pide el filtro sin PDF', async () => {
    const m = montar();
    const opciones: Array<{ soloSinPdf?: boolean } | undefined> = [];
    const original = m.deps.liquidacionEnviada;
    m.deps.liquidacionEnviada = async (t, l, a, op) => { opciones.push(op); return original(t, l, a, op); };
    m.corrida(1, 1);
    await procesarEntregasCorreo(m.deps);
    expect(opciones).toEqual([undefined]);
  });

  it('un correo rechazado no transiciona nada', async () => {
    const m = montar();
    m.corrida(1, 1);
    m.resend.fallar(() => ({ ok: false, motivo: 'rechazado', status: 422, detalle: 'invalid' }));
    await procesarEntregasCorreo(m.deps);
    expect(m.liquidacionesEnviadas).toEqual([]);
  });
});

describe('C10 · «Responder a» y copia salen de la configuración de la flota', () => {
  it('el «Responder a» es el de la flota y la nómina NO va en copia oculta: la copia es un aviso SIN adjuntos', async () => {
    const m = montar({ remitenteCorreo: 'envios@flota.ejemplo.test' });
    m.corrida(1, 2);
    await procesarEntregasCorreo(m.deps);
    const lote = m.resend.correos.find((c) => c.adjuntos.length > 0)!;
    expect(lote.op.replyTo).toBe('respuestas@flota.ejemplo.test');
    expect(lote.op.bcc ?? []).toEqual([]);
    const copia = m.resend.correos.find((c) => c.adjuntos.length === 0)!;
    expect(copia.para).toEqual(['envios@flota.ejemplo.test']);
    expect(copia.op.adjuntos ?? []).toEqual([]);
  });

  it('sin configuración de respuesta ni remitente ⇒ ventas@ por omisión (respuesta y copia)', async () => {
    const m = montar({ responderA: null, remitenteCorreo: null });
    m.corrida(1, 1);
    await procesarEntregasCorreo(m.deps);
    const lote = m.resend.correos.find((c) => c.adjuntos.length > 0)!;
    expect(lote.op.replyTo).toBe(REMITENTE_LOTE_RH);
    expect(m.resend.correos.find((c) => c.adjuntos.length === 0)?.para).toEqual([REMITENTE_LOTE_RH]);
  });
});
