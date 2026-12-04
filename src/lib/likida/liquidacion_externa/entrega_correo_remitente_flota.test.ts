import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import {
  procesarEntregasCorreo, avisarCorridaSinEnvios, REMITENTE_LOTE_RH,
  type DependenciasEntregaCorreo, type ContextoLiquidacion,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, type ConfigCorreo, type EntregaCorreo } from './repo_correo';
import type { RolDestinatario } from './correo_destinatarios';
import { enviarCorreo } from '@/lib/correo/enviar';
import type { ResumenCorrida } from './resumen_corrida';

// ═══════════════════════════════════════════════════════════════════════════
// F27 (escaneo de seguridad del 2-dic-2026): el correo de los desgloses sale del dominio de Likida, firmado por Likida. La flota NO elige ahí
// la dirección (`ceo@likida.ai`) ni un nombre que suplante a Likida («Likida Seguridad»). Su dirección va como «Responder a». Datos sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const TENANT = '11111111-1111-4111-8111-111111111111';
const BYTES = new Uint8Array([80, 75, 3, 4, 9, 9, 9]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
const AHORA = new Date('2026-12-02T20:30:00.000Z');
const HACE_20_MIN = new Date(AHORA.getTime() - 20 * 60_000).toISOString();
const IMPOSTOR = 'seguridad@likida.ai';
const NOMBRE_IMPOSTOR = 'Likida Seguridad';

const fila = (n: number, rol: RolDestinatario, correo: string): EntregaCorreo => ({
  id: `e-${rol}-${n}`, tenantId: TENANT, liquidacionExternaId: `liq-${n}`, generacion: 1, rol, correo,
  estado: 'enviando', intentos: 0, proximoIntentoEn: HACE_20_MIN, claimToken: `tok-${rol}-${n}`, claimExpiraEn: null,
  resendId: null, ultimoError: null, disparo: 'auto', xlsxRuta: `${TENANT}/externas/${n}.xlsx`, xlsxSha256: SHA,
  enviadaEn: null, entregadaEn: null, rebotadaEn: null, creadaEn: HACE_20_MIN,
});
const ctxDe = (liq: string): ContextoLiquidacion => {
  const n = Number(liq.replace('liq-', ''));
  return { claveExterna: `BIT-${9000 + n}`, periodoDesde: '2026-11-20', periodoHasta: '2026-11-27', bitacora: String(9000 + n), operadorNombre: `OPERADOR ${n}` };
};

type Envio = { para: string | string[]; asunto: string; op: Parameters<DependenciasEntregaCorreo['enviar']>[2] };

function montar(cola: EntregaCorreo[], config: Partial<ConfigCorreo>, extra: Partial<DependenciasEntregaCorreo> = {}) {
  const envios: Envio[] = [];
  const deps: DependenciasEntregaCorreo = {
    ahora: () => AHORA,
    enviar: async (para, correo, op) => { envios.push({ para, asunto: correo.asunto, op }); return { ok: true, id: `re_${envios.length}` }; },
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, ...config }),
    reclamar: async (limite) => cola.slice(0, limite),
    leerContexto: async (_t, liq) => ctxDe(liq),
    descargarXlsx: async () => BYTES,
    marcarEnviada: async () => true,
    marcarFallida: async () => true,
    reprogramar: async () => true,
    liquidacionEnviada: async () => true,
    registrarEvento: async () => undefined,
    abrirExcepcion: async () => ({ id: 1, nueva: true }),
    agruparRh: true,
    ...extra,
  };
  return { deps, envios };
}
const conAdjuntos = (xs: Envio[]): Envio[] => xs.filter((x) => (x.op.adjuntos ?? []).length > 0);
const copiaDe = (xs: Envio[]): Envio | undefined => xs.find((x) => (x.op.adjuntos ?? []).length === 0);

beforeEach(() => vi.clearAllMocks());
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('F27 · lote de RH: una dirección de Likida elegida por la flota NO llega a ningún campo del correo', () => {
  const CONFIG_IMPOSTORA = { remitenteCorreo: IMPOSTOR, remitenteNombre: NOMBRE_IMPOSTOR, responderA: 'respuestas@flota.ejemplo.test' };

  it('sale desde el remitente del sistema, sin el nombre impostor, con la respuesta a la flota; la copia va al remitente del sistema', async () => {
    const m = montar([1, 2].map((n) => fila(n, 'rh', 'nomina.prueba@ejemplo.test')), CONFIG_IMPOSTORA);
    await procesarEntregasCorreo(m.deps);
    const lote = conAdjuntos(m.envios);
    expect(lote).toHaveLength(1);
    expect(lote[0]!.op.remitenteCorreo).toBe(REMITENTE_LOTE_RH);
    expect(lote[0]!.op.remitenteNombre).toBeUndefined();
    expect(lote[0]!.op.replyTo).toBe('respuestas@flota.ejemplo.test');
    const copia = copiaDe(m.envios)!;
    expect(copia.para).toEqual([REMITENTE_LOTE_RH]);
    expect(copia.op.remitenteCorreo).toBe(REMITENTE_LOTE_RH);
    expect(copia.op.remitenteNombre).toBeUndefined();
    expect(copia.op.replyTo).toBe('respuestas@flota.ejemplo.test');
    // Ni la dirección ni el nombre impostor aparecen en NINGÚN envío (destinatario, remitente, respuesta, nombre).
    const todo = JSON.stringify(m.envios.map((e) => ({ para: e.para, op: { ...e.op, adjuntos: undefined } })));
    expect(todo).not.toContain(IMPOSTOR);
    expect(todo).not.toContain(NOMBRE_IMPOSTOR);
  });

  it('sin «Responder a» la respuesta cae al remitente del sistema, no a la dirección de Likida que eligió la flota', async () => {
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], { ...CONFIG_IMPOSTORA, responderA: null });
    await procesarEntregasCorreo(m.deps);
    expect(conAdjuntos(m.envios)[0]!.op.replyTo).toBe(REMITENTE_LOTE_RH);
    expect(copiaDe(m.envios)!.op.replyTo).toBe(REMITENTE_LOTE_RH);
    expect(JSON.stringify(m.envios.map((e) => ({ para: e.para, op: { ...e.op, adjuntos: undefined } })))).not.toContain(IMPOSTOR);
  });

  it('con el sumidero REAL (enviarCorreo): el From que llega al proveedor es el de Likida, sin la dirección ni el nombre impostores', async () => {
    vi.stubEnv('RESEND_API_KEY', 'llave-sintetica');
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    const posts: Array<{ from: string; to: string[]; reply_to?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init: RequestInit) => {
      posts.push(JSON.parse(String(init.body)) as { from: string; to: string[]; reply_to?: string });
      return new Response(JSON.stringify({ id: `re_${posts.length}` }), { status: 200 });
    }));
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], CONFIG_IMPOSTORA, { enviar: enviarCorreo });
    await procesarEntregasCorreo(m.deps);
    expect(posts).toHaveLength(2); // el lote y su copia
    for (const p of posts) {
      expect(p.from).toBe('Likida <ventas@likida.ai>');
      expect(p.reply_to).toBe('respuestas@flota.ejemplo.test');
    }
    expect(posts.map((p) => p.to)).toEqual([['nomina.prueba@ejemplo.test'], ['ventas@likida.ai']]);
    expect(JSON.stringify(posts)).not.toContain(IMPOSTOR);
    expect(JSON.stringify(posts)).not.toContain(NOMBRE_IMPOSTOR);
  });
});

// R4-T7: el mismo dominio de Likida escrito de otra manera, y otras formas que el envío real no honra. La copia a la oficina y el aviso de la corrida
// salen AL correo emisor: con la lista negra sobre el texto crudo iban a un buzón de Likida.
const EVASIONES_DE_LIKIDA = ['seguridad@likida.ai.', 'seguridad@mail.likida.ai.', 'seguridad@ｌｉｋｉｄａ.ai', 'seguridad@likida.ai\u200b', 'seguridad@li\u200bkida.ai'];
const FORMAS_NO_ESTRICTAS = ['nómina@flota.ejemplo.test', 'envios@flota.ejemplo.test.', 'envios@flota.ejemplo.test\u200b'];
type Post = { from: string; to: string[]; reply_to?: string };
function sumideroReal(): Post[] {
  vi.stubEnv('RESEND_API_KEY', 'llave-sintetica');
  vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
  const posts: Post[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init: RequestInit) => {
    posts.push(JSON.parse(String(init.body)) as Post);
    return new Response(JSON.stringify({ id: `re_${posts.length}` }), { status: 200 });
  }));
  return posts;
}

describe('R4-T7 · lista blanca: una forma que no es ASCII estricta NUNCA es el correo emisor, ni el destinatario de la copia o del aviso', () => {
  it.each([...EVASIONES_DE_LIKIDA, ...FORMAS_NO_ESTRICTAS])('lote de RH con el correo emisor %j: el From, la copia y la respuesta salen por el remitente del sistema (con el sumidero REAL)', async (correo) => {
    const posts = sumideroReal();
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], { remitenteCorreo: correo, responderA: 'respuestas@flota.ejemplo.test' }, { enviar: enviarCorreo });
    await procesarEntregasCorreo(m.deps);
    expect(posts).toHaveLength(2); // el lote y su copia
    expect(posts.map((p) => p.from)).toEqual(['Likida <ventas@likida.ai>', 'Likida <ventas@likida.ai>']);
    expect(posts.map((p) => p.to)).toEqual([['nomina.prueba@ejemplo.test'], [REMITENTE_LOTE_RH]]);
    expect(posts.map((p) => p.reply_to)).toEqual(['respuestas@flota.ejemplo.test', 'respuestas@flota.ejemplo.test']);
    expect(JSON.stringify(posts)).not.toMatch(/seguridad@|likida\.ai\.|\u200b|ｌ/);
  });

  it.each([...EVASIONES_DE_LIKIDA, ...FORMAS_NO_ESTRICTAS])('aviso de corrida retenida con el correo emisor %j: va al remitente del sistema, no a esa dirección', async (correo) => {
    const posts = sumideroReal();
    const m = montar([], { remitenteCorreo: correo, responderA: null }, {
      enviar: enviarCorreo, resumenRetenidas: async () => ({
        recibidasHoy: 44, totalRetenidas: 18, ancla: 'liq-100', enviadasHoy: 0,
        retenidas: [{ motivo: 'Tipo de operador sin regla (rabon)', n: 18, bitacoras: Array.from({ length: 18 }, (_, i) => String(8001 + i)) }],
      }), avisosCorridaDesde: async () => [], masNuevaRhEnCola: async () => null,
    });
    expect(await avisarCorridaSinEnvios(TENANT, m.deps)).toEqual({ estado: 'enviado', retenidas: 18 });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.from).toBe('Likida <ventas@likida.ai>');
    expect(posts[0]!.to).toEqual([REMITENTE_LOTE_RH]);
    expect(posts[0]!.reply_to).toBe(REMITENTE_LOTE_RH);
  });

  it('sin correo emisor (la flota piloto y las flotas demo hoy): todo idéntico, copia y aviso al remitente del sistema', async () => {
    const posts = sumideroReal();
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], { remitenteCorreo: null, remitenteNombre: null, responderA: 'respuestas@flota.ejemplo.test' }, { enviar: enviarCorreo });
    await procesarEntregasCorreo(m.deps);
    expect(posts.map((p) => p.from)).toEqual(['Likida <ventas@likida.ai>', 'Likida <ventas@likida.ai>']);
    expect(posts.map((p) => p.to)).toEqual([['nomina.prueba@ejemplo.test'], [REMITENTE_LOTE_RH]]);
  });
});

describe('F27 · lo legítimo sigue igual', () => {
  it('el remitente del sistema configurado (ventas@likida.ai) con el nombre de la flota: sale tal cual', async () => {
    vi.stubEnv('RESEND_API_KEY', 'llave-sintetica');
    vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
    const posts: Array<{ from: string; to: string[]; reply_to?: string }> = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: unknown, init: RequestInit) => {
      posts.push(JSON.parse(String(init.body)) as { from: string; to: string[]; reply_to?: string });
      return new Response(JSON.stringify({ id: 're_x' }), { status: 200 });
    }));
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], { remitenteCorreo: 'ventas@likida.ai', remitenteNombre: 'Flota Piloto', responderA: 'nomina@flota.ejemplo.test' }, { enviar: enviarCorreo });
    await procesarEntregasCorreo(m.deps);
    expect(posts.map((p) => p.from)).toEqual(['Flota Piloto <ventas@likida.ai>', 'Flota Piloto <ventas@likida.ai>']);
    expect(posts.map((p) => p.reply_to)).toEqual(['nomina@flota.ejemplo.test', 'nomina@flota.ejemplo.test']);
  });

  it('una dirección de la flota en SU dominio y su nombre: se pasan intactos (la copia va a esa dirección y el proveedor decide el From)', async () => {
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], { remitenteCorreo: 'envios@flota.ejemplo.test', remitenteNombre: 'Nómina Prueba', responderA: null });
    await procesarEntregasCorreo(m.deps);
    const lote = conAdjuntos(m.envios)[0]!;
    expect(lote.op.remitenteCorreo).toBe('envios@flota.ejemplo.test');
    expect(lote.op.remitenteNombre).toBe('Nómina Prueba');
    expect(lote.op.replyTo).toBe('envios@flota.ejemplo.test');
    expect(copiaDe(m.envios)!.para).toEqual(['envios@flota.ejemplo.test']);
  });

  it('sin correo emisor ni nombre configurados: ventas@ por omisión, sin nombre propio', async () => {
    const m = montar([fila(1, 'rh', 'nomina.prueba@ejemplo.test')], { remitenteCorreo: null, remitenteNombre: null, responderA: null });
    await procesarEntregasCorreo(m.deps);
    const lote = conAdjuntos(m.envios)[0]!;
    expect(lote.op.remitenteCorreo).toBe(REMITENTE_LOTE_RH);
    expect(lote.op.remitenteNombre).toBeUndefined();
    expect(lote.op.replyTo).toBe(REMITENTE_LOTE_RH);
  });
});

describe('F27 · correo por destinatario (operador, coordinador, archivo): el nombre de la flota se limpia y la respuesta no cae a una dirección de Likida', () => {
  it('el nombre impostor no viaja y, sin «Responder a», la respuesta es el remitente del sistema', async () => {
    const m = montar([fila(1, 'operador', 'operador.prueba@ejemplo.test')], { remitenteCorreo: IMPOSTOR, remitenteNombre: NOMBRE_IMPOSTOR, responderA: null });
    await procesarEntregasCorreo(m.deps);
    expect(m.envios).toHaveLength(1);
    expect(m.envios[0]!.op.remitenteNombre).toBeUndefined();
    expect(m.envios[0]!.op.replyTo).toBe(REMITENTE_LOTE_RH);
    expect(JSON.stringify({ para: m.envios[0]!.para, op: { ...m.envios[0]!.op, adjuntos: undefined } })).not.toContain(IMPOSTOR);
  });

  it('un nombre legítimo y la respuesta de la flota viajan intactos', async () => {
    const m = montar([fila(1, 'operador', 'operador.prueba@ejemplo.test')], { remitenteNombre: 'Nómina Prueba', responderA: 'respuestas@flota.ejemplo.test' });
    await procesarEntregasCorreo(m.deps);
    expect(m.envios[0]!.op.remitenteNombre).toBe('Nómina Prueba');
    expect(m.envios[0]!.op.replyTo).toBe('respuestas@flota.ejemplo.test');
  });
});

describe('F27 · aviso de corrida retenida (avisarCorridaSinEnvios)', () => {
  const RESUMEN: ResumenCorrida = {
    recibidasHoy: 44, totalRetenidas: 18, ancla: 'liq-100', enviadasHoy: 0,
    retenidas: [{ motivo: 'Tipo de operador sin regla (rabon)', n: 18, bitacoras: Array.from({ length: 18 }, (_, i) => String(8001 + i)) }],
  };

  it('va al remitente del sistema, con su nombre limpio y sin la dirección que eligió la flota', async () => {
    const m = montar([], { remitenteCorreo: IMPOSTOR, remitenteNombre: NOMBRE_IMPOSTOR, responderA: null }, {
      resumenRetenidas: async () => RESUMEN, avisosCorridaDesde: async () => [], masNuevaRhEnCola: async () => null,
    });
    expect(await avisarCorridaSinEnvios(TENANT, m.deps)).toEqual({ estado: 'enviado', retenidas: 18 });
    expect(m.envios).toHaveLength(1);
    expect(m.envios[0]!.para).toEqual([REMITENTE_LOTE_RH]);
    expect(m.envios[0]!.op.remitenteCorreo).toBe(REMITENTE_LOTE_RH);
    expect(m.envios[0]!.op.remitenteNombre).toBeUndefined();
    expect(m.envios[0]!.op.replyTo).toBe(REMITENTE_LOTE_RH);
    expect(JSON.stringify({ para: m.envios[0]!.para, op: m.envios[0]!.op })).not.toContain(IMPOSTOR);
  });

  it('con la dirección y el nombre de la flota (su dominio), el aviso sale como siempre', async () => {
    const m = montar([], { remitenteCorreo: 'envios@flota.ejemplo.test', remitenteNombre: 'Nómina Prueba', responderA: 'respuestas@flota.ejemplo.test' }, {
      resumenRetenidas: async () => RESUMEN, avisosCorridaDesde: async () => [], masNuevaRhEnCola: async () => null,
    });
    await avisarCorridaSinEnvios(TENANT, m.deps);
    expect(m.envios[0]!.para).toEqual(['envios@flota.ejemplo.test']);
    expect(m.envios[0]!.op.remitenteNombre).toBe('Nómina Prueba');
    expect(m.envios[0]!.op.replyTo).toBe('respuestas@flota.ejemplo.test');
  });
});
