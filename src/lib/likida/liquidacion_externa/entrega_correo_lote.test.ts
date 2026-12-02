import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  procesarEntregasCorreo, armarCorreoLoteRh, nombresAdjuntosLote, idLoteDeFila, ESPERA_LOTE_MS, MAX_ADJUNTOS_LOTE, REMITENTE_LOTE_RH,
  type DependenciasEntregaCorreo, type ContextoLiquidacion,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, type ConfigCorreo, type EntregaCorreo } from './repo_correo';
import { remitenteCompletoValido, type ResultadoEnvio } from '@/lib/correo/enviar';

// ═══════════════════════════════════════════════════════════════════════════
// LOTE DE RH (28-nov-2026): un correo por corrida y por buzón, con todos los Excel. Datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const TENANT = '11111111-1111-4111-8111-111111111111';
const BYTES = new Uint8Array([80, 75, 3, 4, 9, 9, 9]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const AHORA = new Date('2026-11-28T20:30:00.000Z');
const HACE_20_MIN = new Date(AHORA.getTime() - 20 * 60_000).toISOString();

function rh(n: number, correo = 'nomina.prueba@ejemplo.test', extra: Partial<EntregaCorreo> = {}): EntregaCorreo {
  return {
    id: `e-${correo[0]}-${n}`, tenantId: TENANT, liquidacionExternaId: `liq-${n}`, generacion: 1, rol: 'rh', correo,
    estado: 'enviando', intentos: 0, proximoIntentoEn: HACE_20_MIN, claimToken: `tok-${correo[0]}-${n}`, claimExpiraEn: null,
    resendId: null, ultimoError: null, disparo: 'auto', xlsxRuta: `${TENANT}/externas/${n}.xlsx`, xlsxSha256: SHA,
    enviadaEn: null, entregadaEn: null, rebotadaEn: null, creadaEn: HACE_20_MIN, ...extra,
  };
}

const ctxDe = (liq: string): ContextoLiquidacion => {
  const n = Number(liq.replace('liq-', ''));
  return {
    claveExterna: `BIT-${9000 + n}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: String(9000 + n),
    operadorNombre: n === 2 || n === 3 ? 'OPERADOR REPETIDO' : `OPERADOR ${n}`,
  };
};

function montar(cola: EntregaCorreo[], resultado: ResultadoEnvio = { ok: true, id: 're_lote' }, config: Partial<ConfigCorreo> = {}) {
  const envios: Array<{ para: string | string[]; asunto: string; parrafos: string[]; op: Parameters<DependenciasEntregaCorreo['enviar']>[2] }> = [];
  const enviadas: string[] = [];
  const reprogramadas: Array<{ id: string; proximo: Date; intentos: number }> = [];
  const fallidas: string[] = [];
  let descargas = 0;
  const deps: DependenciasEntregaCorreo = {
    ahora: () => AHORA,
    enviar: async (para, correo, op) => { envios.push({ para, asunto: correo.asunto, parrafos: correo.parrafos, op }); return resultado; },
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'buzon@ejemplo.test', ...config }),
    reclamar: async (limite) => cola.slice(0, limite),
    leerContexto: async (_t, liq) => ctxDe(liq),
    descargarXlsx: async () => { descargas += 1; return BYTES; },
    marcarEnviada: async (_t, id) => { enviadas.push(id); return true; },
    marcarFallida: async (_t, id) => { fallidas.push(id); return true; },
    reprogramar: async (_t, id, _tok, intentos, proximo) => { reprogramadas.push({ id, proximo, intentos }); return true; },
    liquidacionEnviada: async () => true,
    registrarEvento: async () => undefined,
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    agruparRh: true,
  };
  return { deps, envios, enviadas, reprogramadas, fallidas, descargas: () => descargas };
}

beforeEach(() => vi.clearAllMocks());

/** Los correos que llevan Excel (la copia de la oficina es un aviso sin adjuntos, C10). */
const conAdjuntos = <T extends { op: { adjuntos?: unknown[] } }>(xs: T[]): T[] => xs.filter((x) => (x.op.adjuntos ?? []).length > 0);

describe('lote de RH: un correo por corrida y por buzón', () => {
  it('3 buzones × 4 desgloses ⇒ UN correo a los 3 con 4 Excel, desde ventas@, respuesta al «Responder a» de la flota y copia SIN adjuntos', async () => {
    const buzones = ['a.prueba@ejemplo.test', 'b.prueba@ejemplo.test', 'c.prueba@ejemplo.test'];
    const cola = buzones.flatMap((b) => [1, 2, 3, 4].map((n) => rh(n, b)));
    const m = montar(cola);
    const r = await procesarEntregasCorreo(m.deps);
    expect(conAdjuntos(m.envios)).toHaveLength(1);
    const e = conAdjuntos(m.envios)[0]!;
    expect(e.para).toEqual(buzones);
    expect(e.op.adjuntos).toHaveLength(4);
    expect(e.op.remitenteCorreo).toBe(REMITENTE_LOTE_RH);
    // C10 (auditoría 30-nov-2026): la respuesta va a la flota y la nómina ya no se copia oculta a ventas@: la copia es un aviso.
    expect(e.op.replyTo).toBe('buzon@ejemplo.test');
    expect(e.op.bcc).toBeUndefined();
    expect(m.envios.find((x) => (x.op.adjuntos ?? []).length === 0)?.para).toEqual([REMITENTE_LOTE_RH]);
    expect(e.asunto).toMatch(/^Desgloses de pago — 4 bitácoras/);
    // 1-dic-2026: plantilla SOBRIA (sin logos) en el correo y en la copia, para que Gmail no lo mande a Promociones.
    for (const x of m.envios) {
      expect(x.op.sobrio).toBe(true);
      expect(x.op.corporativo).toBeUndefined();
    }
    // Las 12 entregas (4 desgloses × 3 buzones) quedan enviadas; cada una con su propio id (ver «resend_id único»).
    expect(m.enviadas).toHaveLength(12);
    expect(r).toMatchObject({ enviadas: 12, correosLote: 1, fallidas: 0 });
    expect(m.descargas()).toBe(4);
  });

  it('caso del CI (C24): 3 buzones × 31 desgloses ⇒ UN correo con nómina + UNA copia sin adjuntos; 93 filas, resend_id único', async () => {
    const buzones = ['rh.uno@ejemplo.test', 'rh.dos@ejemplo.test', 'rh.tres@ejemplo.test'];
    const cola = buzones.flatMap((b, k) => Array.from({ length: 31 }, (_, n) => rh(n + 1, b, { id: `e-${k}-${n + 1}`, claimToken: `tok-${k}-${n + 1}` })));
    const m = montar(cola, { ok: true, id: 're_c24' });
    // Doble fiel del índice único `liquidacion_entrega_correo_resend_id_unico` (0787): un id repetido se rechaza.
    const ids = new Map<string, string>();
    m.deps.marcarEnviada = async (_t, id, _tok, resendId) => {
      if (ids.has(resendId!)) throw new Error('duplicate key value violates unique constraint "liquidacion_entrega_correo_resend_id_unico"');
      ids.set(resendId!, id);
      return true;
    };
    m.deps.masNuevaRhEnCola = async () => HACE_20_MIN;
    const r = await procesarEntregasCorreo(m.deps);
    const nomina = conAdjuntos(m.envios);
    expect(nomina).toHaveLength(1);
    expect([...(nomina[0]!.para as string[])].sort()).toEqual([...buzones].sort());
    expect(nomina[0]!.op.adjuntos).toHaveLength(31);
    const copias = m.envios.filter((x) => (x.op.adjuntos ?? []).length === 0);
    expect(copias.map((x) => x.para)).toEqual([[REMITENTE_LOTE_RH]]);
    expect(copias[0]!.asunto.startsWith('[Copia] ')).toBe(true);
    expect(m.envios).toHaveLength(2);
    expect(ids.size).toBe(93);
    expect(new Set(ids.values()).size).toBe(93);
    expect(r).toMatchObject({ enviadas: 93, correosLote: 1, fallidas: 0, errores: 0 });
  });

  it('el mismo operador con dos bitácoras: ambos archivos llevan el número de bitácora', async () => {
    const m = montar([1, 2, 3].map((n) => rh(n)));
    await procesarEntregasCorreo(m.deps);
    const nombres = (m.envios[0]?.op.adjuntos ?? []).map((a) => a.filename).sort();
    expect(nombres).toEqual(['OPERADOR 1.xlsx', 'OPERADOR REPETIDO - bitacora 9002.xlsx', 'OPERADOR REPETIDO - bitacora 9003.xlsx']);
  });

  it('la corrida sigue llegando (entrega de hace 2 min) ⇒ no sale nada: espera ESPERA_LOTE_MS desde la más nueva, sin gastar intento', async () => {
    const reciente = new Date(AHORA.getTime() - 2 * 60_000).toISOString();
    const m = montar([rh(1), rh(2, undefined, { creadaEn: reciente })]);
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.envios).toEqual([]);
    expect(m.reprogramadas).toHaveLength(2);
    expect(m.reprogramadas[0]?.proximo.getTime()).toBe(new Date(reciente).getTime() + ESPERA_LOTE_MS);
    expect(m.reprogramadas.every((x) => x.intentos === 0)).toBe(true);
    expect(r.esperandoLote).toBe(2);
  });

  it('envío apagado ⇒ nada sale y nada gasta intento', async () => {
    const m = montar([rh(1), rh(2)], { ok: true, id: 'x' }, { activa: false });
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.envios).toEqual([]);
    expect(r.apagada).toBe(2);
  });

  it('dominio sin verificar (403) ⇒ todo el lote espera como «no configurado», sin gastar intento', async () => {
    const m = montar([rh(1), rh(2)], { ok: false, motivo: 'rechazado', detalle: 'domain not verified', status: 403 });
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.enviadas).toEqual([]);
    expect(r.sinConfigurar).toBe(2);
    expect(m.reprogramadas.every((x) => x.intentos === 0)).toBe(true);
  });

  it('429 ⇒ cada entrega del lote vuelve a la cola con un intento más', async () => {
    const m = montar([rh(1), rh(2)], { ok: false, motivo: 'rechazado', detalle: 'HTTP 429', status: 429 });
    const r = await procesarEntregasCorreo(m.deps);
    expect(r.reintentar).toBe(2);
    expect(m.reprogramadas.every((x) => x.intentos === 1)).toBe(true);
  });

  it('una corrida más grande que MAX_ADJUNTOS_LOTE sale en partes, todas en la misma pasada', async () => {
    const total = MAX_ADJUNTOS_LOTE + 5;
    const m = montar(Array.from({ length: total }, (_, i) => rh(i + 10)));
    await procesarEntregasCorreo(m.deps);
    expect(conAdjuntos(m.envios)).toHaveLength(2);
    expect(conAdjuntos(m.envios)[0]?.asunto).toMatch(/parte 1 de 2/);
    expect(m.enviadas).toHaveLength(total);
  });

  it('las entregas que no son de RH siguen saliendo una por una', async () => {
    const m = montar([rh(1), { ...rh(5), id: 'op-5', rol: 'operador', correo: 'op.prueba@ejemplo.test' }]);
    await procesarEntregasCorreo(m.deps);
    expect(conAdjuntos(m.envios)).toHaveLength(2);
    expect(m.envios.find((e) => e.para === 'op.prueba@ejemplo.test')?.op.adjuntos).toHaveLength(1);
    expect(conAdjuntos(m.envios).find((e) => e.para !== 'op.prueba@ejemplo.test')?.op.bcc).toBeUndefined();
  });

  it('con `remitente_correo` en la configuración, el lote sale desde ese correo (la respuesta va al «Responder a» de la flota)', async () => {
    const m = montar([rh(1)], { ok: true, id: 'x' }, { remitenteCorreo: 'ventas@mail.ejemplo.test' });
    await procesarEntregasCorreo(m.deps);
    expect(m.envios[0]?.op.remitenteCorreo).toBe('ventas@mail.ejemplo.test');
    expect(m.envios[0]?.op.replyTo).toBe('buzon@ejemplo.test');
  });

  it('sin `agruparRh` (comportamiento anterior) ⇒ un correo por entrega', async () => {
    const m = montar([rh(1), rh(2)]);
    await procesarEntregasCorreo({ ...m.deps, agruparRh: false });
    expect(m.envios).toHaveLength(2);
  });
});

describe('contenido y remitente del lote', () => {
  it('asunto y cuerpo sin importes; lista las bitácoras', () => {
    const items = [1, 2].map((n) => ({ ctx: ctxDe(`liq-${n}`), bitacora: String(9000 + n) }));
    const c = armarCorreoLoteRh(items, AHORA);
    expect(c.asunto).toBe('Desgloses de pago — 2 bitácoras — 28 nov');
    expect(c.parrafos.join(' ')).toContain('9001, 9002');
    expect(`${c.asunto} ${c.parrafos.join(' ')}`).not.toMatch(/\$|\d+\.\d{2}/);
  });

  it('nombres únicos aunque se repita el operador', () => {
    const items = [2, 3].map((n) => ({ ctx: ctxDe(`liq-${n}`), bitacora: String(9000 + n) }));
    expect(new Set(nombresAdjuntosLote(items)).size).toBe(2);
  });

  it('el remitente completo solo se acepta en el dominio de envío o su dominio padre', () => {
    expect(remitenteCompletoValido('ventas@likida.ai', 'mail.likida.ai')).toBe('ventas@likida.ai');
    expect(remitenteCompletoValido('ventas@mail.likida.ai', 'mail.likida.ai')).toBe('ventas@mail.likida.ai');
    expect(remitenteCompletoValido('ventas@otra-empresa.test', 'mail.likida.ai')).toBeNull();
    expect(remitenteCompletoValido('ventas@ai', 'mail.likida.ai')).toBeNull();
    expect(remitenteCompletoValido('ventas@likida.ai', undefined)).toBeNull();
  });
});

describe('incidente del 30-nov-2026: correo repetido cada 5 min y corrida partida', () => {
  it('resend_id único: con un índice único simulado, las 93 filas quedan anotadas en UNA pasada y UN correo', async () => {
    const buzones = ['a.prueba@ejemplo.test', 'b.prueba@ejemplo.test', 'c.prueba@ejemplo.test'];
    const cola = buzones.flatMap((b) => Array.from({ length: 31 }, (_, i) => rh(i + 1, b)));
    const m = montar(cola, { ok: true, id: 're_lote' });
    const usados = new Set<string>();
    const ids: string[] = [];
    m.deps.marcarEnviada = async (_t, id, _tok, resendId) => {
      if (usados.has(resendId)) throw new Error('duplicate key value violates unique constraint "liquidacion_entrega_correo_resend_id_unico"');
      usados.add(resendId); ids.push(resendId); m.enviadas.push(id); return true;
    };
    const r = await procesarEntregasCorreo(m.deps);
    expect(conAdjuntos(m.envios)).toHaveLength(1);
    expect(conAdjuntos(m.envios)[0]?.op.adjuntos).toHaveLength(31);
    expect(m.enviadas).toHaveLength(93);
    expect(r).toMatchObject({ enviadas: 93, errores: 0, correosLote: 1 });
    // C03 (30-nov-2026): TODAS las filas llevan `<id>/<fila>`; el webhook las casa por prefijo.
    expect(ids.every((x) => x.startsWith('re_lote/'))).toBe(true);
  });

  it('una anotación que falla no deja a las demás sin anotar', async () => {
    const m = montar([1, 2, 3].map((n) => rh(n)));
    m.deps.marcarEnviada = async (_t, id) => { if (id === 'e-n-2') throw new Error('red'); m.enviadas.push(id); return true; };
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.enviadas).toEqual(['e-n-1', 'e-n-3']);
    // C04: la fila sin anotar se cuenta aparte para que el cron alerte (conserva la marca del lote: no sale con otra llave).
    expect(r).toMatchObject({ enviadas: 2, sinAnotar: 1, correosLote: 1 });
  });

  it('corrida en dos tandas: lo reclamado ya cumplió la espera pero hay una entrega más nueva en cola ⇒ espera a esa', async () => {
    const enCola = new Date(AHORA.getTime() - 3 * 60_000).toISOString();
    const m = montar([rh(1), rh(2)]);
    m.deps.masNuevaRhEnCola = async () => enCola;
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.envios).toEqual([]);
    expect(r.esperandoLote).toBe(2);
    expect(m.reprogramadas.every((x) => x.proximo.getTime() === new Date(enCola).getTime() + ESPERA_LOTE_MS)).toBe(true);
  });

  it('si la cola no se puede leer, el lote NO sale con lo reclamado: falla cerrado y espera (C04, auditoría 30-nov-2026)', async () => {
    const m = montar([rh(1)]);
    m.deps.masNuevaRhEnCola = async () => { throw new Error('base caída'); };
    const r = await procesarEntregasCorreo(m.deps);
    expect(m.envios).toHaveLength(0);
    expect(r.esperandoLote).toBe(1);
  });

  it('el id por fila cabe en la columna (≤ 200) y es distinto por fila', () => {
    expect(idLoteDeFila('re_x', 'a')).toBe('re_x/a');
    expect(idLoteDeFila('r'.repeat(190), '1234567890abc').length).toBe(200);
    expect(idLoteDeFila('re_x', 'a')).not.toBe(idLoteDeFila('re_x', 'b'));
  });
});

describe('bitácora liberada tras revisión («Necesitan atención», 30-nov-2026)', () => {
  it('un lote con solo liberadas lo dice en el asunto y en el cuerpo', () => {
    const c = armarCorreoLoteRh([{ ctx: ctxDe('liq-1'), bitacora: '9001', liberada: true }], AHORA);
    expect(c.asunto.startsWith('Liberada tras revisión — Desgloses de pago — 1 bitácora')).toBe(true);
    expect(c.parrafos.join(' ')).toContain('LIBERADA tras revisión: 9001');
  });

  it('un lote mezclado lo cuenta en el asunto sin quitar el resto', () => {
    const c = armarCorreoLoteRh([
      { ctx: ctxDe('liq-1'), bitacora: '9001', liberada: true }, { ctx: ctxDe('liq-2'), bitacora: '9002' },
    ], AHORA);
    expect(c.asunto).toBe('Desgloses de pago — 2 bitácoras — 28 nov — 1 liberada tras revisión');
    expect(`${c.asunto} ${c.parrafos.join(' ')}`).not.toMatch(/\$|\d+\.\d{2}/);
  });

  it('la entrega RH creada por «Liberar y enviar» (manual, generación 1) sale marcada; un reenvío (generación > 1) no', async () => {
    const m = montar([rh(1, undefined, { disparo: 'manual' })]);
    await procesarEntregasCorreo(m.deps);
    expect(m.envios[0]?.asunto).toMatch(/^Liberada tras revisión — /);
    const r = montar([rh(2, undefined, { disparo: 'manual', generacion: 2 })]);
    await procesarEntregasCorreo(r.deps);
    expect(r.envios[0]?.asunto).not.toMatch(/Liberada/);
  });
});
