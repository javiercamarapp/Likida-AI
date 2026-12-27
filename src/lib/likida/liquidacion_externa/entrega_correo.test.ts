import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { logger } from '@/lib/logger';

import {
  procesarEntregasCorreo, esperaCuota, armarCorreoDesglose, enmascararCorreo, esperaCorreoMs, inicioVentanaHoy, llaveIdempotencia,
  rangoCorto, MAX_INTENTOS_CORREO,
  type DependenciasEntregaCorreo,
} from './entrega_correo';
import { CONFIG_CORREO_POR_DEFECTO, type ConfigCorreo, type EntregaCorreo } from './repo_correo';
import type { ResultadoEnvio } from '@/lib/correo/enviar';

// ═══════════════════════════════════════════════════════════════════════════
// LA ENTREGA DEL DESGLOSE POR CORREO, con dobles (sin Resend, sin base).
// Datos 100 % sintéticos: bitácora 1228, flota «Flota Prueba», importes inventados.
// ═══════════════════════════════════════════════════════════════════════════

const TENANT = '11111111-1111-4111-8111-111111111111';
const LIQ = '22222222-2222-4222-8222-222222222222';
const BYTES = new Uint8Array([80, 75, 3, 4, 1, 2, 3, 250, 251, 252]);
const SHA = createHash('sha256').update(BYTES).digest('hex');
// 2026-10-14 18:30 UTC = 12:30 en México (sin horario de verano desde 2022).
const AHORA = new Date('2026-10-14T18:30:00.000Z');
const TOTAL_SINTETICO = 7345.67;

function entrega(extra: Partial<EntregaCorreo> = {}): EntregaCorreo {
  return {
    id: 'e-1', tenantId: TENANT, liquidacionExternaId: LIQ, generacion: 1, rol: 'operador', correo: 'ana.prueba@ejemplo.test',
    estado: 'enviando', intentos: 0, proximoIntentoEn: '2026-10-14T18:00:00.000Z', claimToken: 'tok-1', claimExpiraEn: '2026-10-14T18:32:00.000Z',
    resendId: null, ultimoError: null, disparo: 'auto', xlsxRuta: `${TENANT}/x.xlsx`, xlsxSha256: SHA,
    enviadaEn: null, entregadaEn: null, rebotadaEn: null, creadaEn: '2026-10-14T17:00:00.000Z', ...extra,
  };
}

interface Estado {
  cola: EntregaCorreo[];
  llamadasEnviar: Array<{ para: string; asunto: string; parrafos: string[]; op: Parameters<DependenciasEntregaCorreo['enviar']>[2] }>;
  enviadas: Array<{ id: string; resendId: string }>;
  fallidas: Array<{ id: string; error: string }>;
  reprogramadas: Array<{ id: string; intentos: number; proximo: Date; error: string | null }>;
  liquidacionEnviada: number;
  eventos: string[];
  excepciones: Array<{ tipo: string; detalle: Record<string, unknown> }>;
}

function montar(resultado: ResultadoEnvio | (() => ResultadoEnvio), config: Partial<ConfigCorreo> = {}, cola: EntregaCorreo[] = [entrega()]) {
  const e: Estado = { cola, llamadasEnviar: [], enviadas: [], fallidas: [], reprogramadas: [], liquidacionEnviada: 0, eventos: [], excepciones: [] };
  const reclamadas = new Set<string>();
  const deps: DependenciasEntregaCorreo = {
    ahora: () => AHORA,
    enviar: async (para, correo, op) => {
      e.llamadasEnviar.push({ para: [para].flat().join(", "), asunto: correo.asunto, parrafos: correo.parrafos, op });
      return typeof resultado === 'function' ? resultado() : resultado;
    },
    leerConfig: async () => ({ ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo', activa: true, responderA: 'nomina@ejemplo.test', ...config }),
    // El claim real: una fila reclamada no la ve otro trabajador.
    reclamar: async (limite) => {
      const mias = e.cola.filter((f) => !reclamadas.has(f.id)).slice(0, limite);
      mias.forEach((f) => reclamadas.add(f.id));
      return mias;
    },
    leerContexto: async () => ({ claveExterna: 'BIT-T01-1228', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' }),
    descargarXlsx: async () => BYTES,
    marcarEnviada: async (_t, id, _tok, resendId) => { e.enviadas.push({ id, resendId }); return true; },
    marcarFallida: async (_t, id, _tok, error) => { e.fallidas.push({ id, error }); return true; },
    reprogramar: async (_t, id, _tok, intentos, proximo, error) => { e.reprogramadas.push({ id, intentos, proximo, error }); return true; },
    liquidacionEnviada: async () => { e.liquidacionEnviada += 1; return true; },
    registrarEvento: async (_t, _l, tipo) => { e.eventos.push(tipo); },
    abrirExcepcion: async (_t, _c, tipo, detalle) => { e.excepciones.push({ tipo, detalle }); return { id: 1, nueva: true }; },
  };
  return { e, deps };
}

beforeEach(() => vi.clearAllMocks());

describe('procesarEntregasCorreo — las seis ramas de ResultadoEnvio', () => {
  it('ok ⇒ entrega enviada con su resend_id y la liquidación pasa a enviada (rol operador)', async () => {
    const { e, deps } = montar({ ok: true, id: 're_123' });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r).toMatchObject({ reclamadas: 1, enviadas: 1, fallidas: 0, reintentar: 0 });
    expect(e.enviadas).toEqual([{ id: 'e-1', resendId: 're_123' }]);
    expect(e.liquidacionEnviada).toBe(1);
    expect(e.eventos).toEqual(['enviada']);
  });

  it('ok de un rol que no es operador ⇒ enviada, pero NO mueve la liquidación', async () => {
    const { e, deps } = montar({ ok: true, id: 're_rh' }, {}, [entrega({ rol: 'rh', correo: 'rh@ejemplo.test' })]);
    await procesarEntregasCorreo(deps, 10);
    expect(e.enviadas).toHaveLength(1);
    expect(e.liquidacionEnviada).toBe(0);
    expect(e.eventos).toEqual([]);
  });

  it('ok sin id de Resend ⇒ se anota un id propio (la columna exige uno) y no se reenvía', async () => {
    const { e, deps } = montar({ ok: true, id: '' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.enviadas[0]?.resendId).toBe('sin-id-e-1');
  });

  it('429 ⇒ vuelve a pendiente con espera de 2 min y un intento más', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 429', status: 429 });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.reintentar).toBe(1);
    expect(e.reprogramadas[0]).toMatchObject({ id: 'e-1', intentos: 1 });
    expect(e.reprogramadas[0]?.proximo.getTime()).toBe(AHORA.getTime() + 2 * 60_000);
    expect(e.enviadas).toEqual([]);
    expect(e.liquidacionEnviada).toBe(0);
  });

  it('5xx ⇒ reintento; el backoff crece 2/4/8/16 min', async () => {
    for (const [previos, minutos] of [[0, 2], [1, 4], [2, 8], [3, 16]] as const) {
      const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 503', status: 503 }, {}, [entrega({ intentos: previos })]);
      await procesarEntregasCorreo(deps, 10);
      expect(e.reprogramadas[0]?.proximo.getTime()).toBe(AHORA.getTime() + minutos * 60_000);
    }
    expect(esperaCorreoMs(1)).toBe(2 * 60_000);
  });

  it('el 5.º intento fallido ⇒ fallida, sin más reintentos', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 500', status: 500 }, {}, [entrega({ intentos: MAX_INTENTOS_CORREO - 1 })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.fallidas).toBe(1);
    expect(e.reprogramadas).toEqual([]);
    expect(e.fallidas[0]?.error).toMatch(/agotó 5 intentos/);
  });

  it('red caída ⇒ reintento marcado como ambiguo (el POST pudo haber entrado)', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'red', detalle: 'timeout' });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.reintentar).toBe(1);
    expect(e.reprogramadas[0]?.error).toMatch(/^ambiguo:/);
  });

  it('4xx del destinatario ⇒ fallida SIN reintento + excepción para la oficina, con el correo enmascarado', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 422', status: 422 });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.fallidas).toBe(1);
    expect(e.reprogramadas).toEqual([]);
    expect(e.excepciones).toHaveLength(1);
    expect(e.excepciones[0]?.tipo).toBe('operador_sin_correo');
    expect(JSON.stringify(e.excepciones[0]?.detalle)).not.toContain('ana.prueba@ejemplo.test');
    expect(e.excepciones[0]?.detalle.correo).toBe('a***@ejemplo.test');
  });

  it('el detalle del proveedor que repite la dirección NO se persiste ni se loguea completo (fallida, excepción y reintento)', async () => {
    const cuerpo = 'Invalid `to` field: ana.prueba@ejemplo.test no es válida';
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: cuerpo, status: 422 });
    await procesarEntregasCorreo(deps, 10);
    expect(JSON.stringify([e.fallidas, e.excepciones])).not.toContain('ana.prueba@ejemplo.test');
    expect(e.fallidas[0]?.error).toContain('a***@ejemplo.test');
    const t = montar({ ok: false, motivo: 'rechazado', detalle: cuerpo, status: 503 });
    await procesarEntregasCorreo(t.deps, 10);
    expect(JSON.stringify(t.e.reprogramadas)).not.toContain('ana.prueba@ejemplo.test');
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain('ana.prueba@ejemplo.test');
  });

  it('el buzón de archivo rebota (422) ⇒ solo esa copia falla: el operador queda enviado y no se abre excepción de coordinador', async () => {
    const cola = [
      entrega({ id: 'e-op', rol: 'operador', correo: 'ana.prueba@ejemplo.test' }),
      entrega({ id: 'e-ar', rol: 'archivo', correo: 'archivo@ejemplo.test' }),
    ];
    const { e, deps } = montar({ ok: true, id: 're_op' }, {}, cola);
    deps.enviar = async (para) => (para === 'archivo@ejemplo.test'
      ? { ok: false, motivo: 'rechazado', detalle: 'HTTP 422', status: 422 }
      : { ok: true, id: 're_op' });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r).toMatchObject({ reclamadas: 2, enviadas: 1, fallidas: 1, errores: 0 });
    expect(e.enviadas).toEqual([{ id: 'e-op', resendId: 're_op' }]);
    expect(e.fallidas.map((f) => f.id)).toEqual(['e-ar']);
    expect(e.liquidacionEnviada).toBe(1);
    expect(e.excepciones).toEqual([]);
  });

  it('el archivo recibe el MISMO adjunto que el operador, con su propia llave de idempotencia', async () => {
    const cola = [entrega({ id: 'e-op' }), entrega({ id: 'e-ar', rol: 'archivo', correo: 'archivo@ejemplo.test' })];
    const { e, deps } = montar({ ok: true, id: 're_1' }, {}, cola);
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar.map((l) => l.para)).toEqual(['ana.prueba@ejemplo.test', 'archivo@ejemplo.test']);
    const [a, b] = e.llamadasEnviar;
    expect(a?.op.adjuntos).toEqual(b?.op.adjuntos);
    expect(a?.op.idempotencyKey).not.toBe(b?.op.idempotencyKey);
    expect(b?.op.idempotencyKey).toMatch(/:archivo$/);
  });

  it('todo desglose pide el dominio de envío dedicado y no lleva baja de campaña', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar[0]?.op.dominioEnvio).toBe('liquidaciones');
    expect(e.llamadasEnviar[0]?.op.listaBajaUrl).toBeUndefined();
  });

  it('rechazo local sin status (destinatario no válido) ⇒ fallida sin reintento', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'Sin destinatarios válidos.' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.fallidas).toHaveLength(1);
    expect(e.reprogramadas).toEqual([]);
  });

  it('sin_configurar ⇒ no gasta intento, queda pendiente y se cuenta como «correo no configurado» (jamás enviada)', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'sin_configurar' }, {}, [entrega({ intentos: 2 })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.sinConfigurar).toBe(1);
    expect(r.enviadas).toBe(0);
    expect(e.reprogramadas[0]).toMatchObject({ intentos: 2, error: 'correo no configurado' });
    expect(e.liquidacionEnviada).toBe(0);
    expect(e.enviadas).toEqual([]);
  });

  it('401/403 (llave o dominio sin verificar) no es culpa del destinatario: no gasta intento ni falla la fila', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 403', status: 403 }, {}, [entrega({ intentos: 1 })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.sinConfigurar).toBe(1);
    expect(r.fallidas).toBe(0);
    expect(e.reprogramadas[0]?.intentos).toBe(1);
    expect(e.excepciones).toEqual([]);
  });
});

describe('procesarEntregasCorreo — interruptor «Activar el envío» (A35-A1-04)', () => {
  it('activa=false ⇒ NO envía ni descarga el Excel; reprograma sin gastar intento y lo cuenta como apagada', async () => {
    // La pantalla promete «Apagado, no sale ningún correo aunque haya desgloses listos»: durante el alta ya hay contactos
    // reales cargados y el integrador prueba `POST /desgloses`; nada debe salir hasta que alguien lo encienda.
    const { e, deps } = montar({ ok: true, id: 're_no_debe_salir' }, { activa: false }, [entrega({ intentos: 2 })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.enviadas).toBe(0);
    expect(r.apagada).toBe(1);
    expect(r.fallidas).toBe(0);
    expect(e.enviadas).toEqual([]);
    expect(e.liquidacionEnviada).toBe(0);
    expect(e.reprogramadas).toHaveLength(1);
    expect(e.reprogramadas[0]).toMatchObject({ id: 'e-1', intentos: 2 });
    expect(e.reprogramadas[0]?.proximo.getTime()).toBeGreaterThan(AHORA.getTime());
  });

  it('A37-S49-01: la flota apagada espera HORAS (no 15 min) para no acaparar la cola global', async () => {
    const { e, deps } = montar({ ok: true, id: 'x' }, { activa: false });
    await procesarEntregasCorreo(deps, 10);
    expect(e.reprogramadas[0]?.proximo.getTime()).toBeGreaterThanOrEqual(AHORA.getTime() + 3_600_000);
  });

  it('A37-S49-02: las esperas no renuevan el reloj de la llave de idempotencia (se mide desde el primer ambiguo)', async () => {
    // Ambiguo a las 10:00 de ayer; la flota apagó el envío y `proximo_intento_en` se renovó hace 15 min.
    const ya = entrega({ ultimoError: 'ambiguo: [desde 2026-10-13T16:00:00.000Z] timeout', proximoIntentoEn: '2026-10-14T18:15:00.000Z' });
    const { e, deps } = montar({ ok: true, id: 'x' }, {}, [ya]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.sinConfirmar).toBe(1);
  });

  it('A37-S49-02: un primer ambiguo graba su instante y un fallo posterior lo conserva', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'red', detalle: 'timeout' });
    await procesarEntregasCorreo(deps, 10);
    const err = e.reprogramadas[0]?.error ?? '';
    expect(err).toBe(`ambiguo: [desde ${AHORA.toISOString()}] timeout`);
    const { e: e2, deps: d2 } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 503', status: 503 }, {}, [entrega({ ultimoError: err, intentos: 1 })]);
    await procesarEntregasCorreo(d2, 10);
    expect(e2.reprogramadas[0]?.error).toBe(`ambiguo: [desde ${AHORA.toISOString()}] HTTP 503`);
  });

  it('activa=true ⇒ sigue enviando igual (el interruptor encendido no cambia nada)', async () => {
    const { e, deps } = montar({ ok: true, id: 're_ok' }, { activa: true });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.enviadas).toBe(1);
    expect(r.apagada).toBe(0);
    expect(e.llamadasEnviar).toHaveLength(1);
  });

  it('A37-A1-04: activa pero SIN «Responder a» ⇒ no sale ningún correo (la promesa «responde a este correo» sería falsa), sin gastar intento', async () => {
    const { e, deps } = montar({ ok: true, id: 're_x' }, { activa: true, responderA: null });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.sinConfigurar).toBe(1);
    expect(r.enviadas).toBe(0);
    expect(e.reprogramadas).toHaveLength(1);
    expect(e.reprogramadas[0].intentos).toBe(0);
    expect(e.fallidas).toEqual([]);
  });

  it('sin fila de config (valor por defecto, activa=false) ⇒ tampoco envía', async () => {
    const { e, deps } = montar({ ok: true, id: 're_x' }, { ...CONFIG_CORREO_POR_DEFECTO, canal: 'correo' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
  });
});

describe('procesarEntregasCorreo — idempotencia y concurrencia', () => {
  it('dos invocaciones concurrentes ⇒ un solo envío (el claim reparte filas distintas)', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    const [a, b] = await Promise.all([procesarEntregasCorreo(deps, 10), procesarEntregasCorreo(deps, 10)]);
    expect(e.llamadasEnviar).toHaveLength(1);
    expect(a.enviadas + b.enviadas).toBe(1);
    expect(a.reclamadas + b.reclamadas).toBe(1);
  });

  it('la Idempotency-Key es estable entre reintentos y cambia con la generación y el rol', async () => {
    const llaves: string[] = [];
    for (const intentos of [0, 1, 2]) {
      const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 503', status: 503 }, {}, [entrega({ intentos })]);
      await procesarEntregasCorreo(deps, 10);
      llaves.push(e.llamadasEnviar[0]!.op.idempotencyKey!);
    }
    expect(new Set(llaves).size).toBe(1);
    expect(llaves[0]).toBe(`liqcorreo:${LIQ}:g1:operador`);
    expect(llaveIdempotencia({ liquidacionExternaId: LIQ, generacion: 2, rol: 'operador' })).not.toBe(llaves[0]);
    expect(llaveIdempotencia({ liquidacionExternaId: LIQ, generacion: 1, rol: 'rh' })).not.toBe(llaves[0]);
  });

  it('A37-A1-liquidaciones-05: los varios correos de RH NO comparten la Idempotency-Key (hash del correo), el operador conserva la suya', () => {
    const base = { liquidacionExternaId: LIQ, generacion: 1, rol: 'rh' as const };
    const a = llaveIdempotencia({ ...base, correo: 'rh1@ejemplo.test' });
    const b = llaveIdempotencia({ ...base, correo: 'rh2@ejemplo.test' });
    expect(a).not.toBe(b);
    // Mayúsculas y espacios no cambian el destinatario.
    expect(llaveIdempotencia({ ...base, correo: ' RH1@ejemplo.test ' })).toBe(a);
    // Sin el correo en la llave, ni un rastro del correo completo.
    expect(a).not.toContain('rh1@');
    // El operador (un solo correo por generación) mantiene exactamente la llave de siempre: un reintento en vuelo no cambia de llave.
    expect(llaveIdempotencia({ liquidacionExternaId: LIQ, generacion: 1, rol: 'operador', correo: 'ana.prueba@ejemplo.test' })).toBe(`liqcorreo:${LIQ}:g1:operador`);
  });

  it('A37-A1-liquidaciones-05: dos filas de RH de la misma generación salen con llaves distintas', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' }, {}, [
      entrega({ id: 'rh-1', rol: 'rh', correo: 'rh1@ejemplo.test' }),
      entrega({ id: 'rh-2', rol: 'rh', correo: 'rh2@ejemplo.test', claimToken: 'tok-2' }),
    ]);
    await procesarEntregasCorreo(deps, 10);
    const llaves = e.llamadasEnviar.map((l) => l.op.idempotencyKey);
    expect(llaves).toHaveLength(2);
    expect(new Set(llaves).size).toBe(2);
  });

  it('claim vencido que YA trae resend_id ⇒ NO reenvía: fallida «sin confirmar» para decisión humana', async () => {
    const { e, deps } = montar({ ok: true, id: 'otro' }, {}, [entrega({ resendId: 're_previo' })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.sinConfirmar).toBe(1);
    expect(e.fallidas[0]?.error).toMatch(/sin confirmar/);
  });

  it('intento previo ambiguo y llave de Resend ya vencida (>23 h) ⇒ NO reenvía: «sin confirmar»', async () => {
    const vieja = entrega({ ultimoError: 'ambiguo: timeout', proximoIntentoEn: '2026-10-13T12:00:00.000Z' });
    const { e, deps } = montar({ ok: true, id: 'x' }, {}, [vieja]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.sinConfirmar).toBe(1);
  });

  it('intento previo ambiguo pero dentro de la vigencia de la llave ⇒ SÍ reintenta (Resend deduplica)', async () => {
    const reciente = entrega({ ultimoError: 'ambiguo: timeout', proximoIntentoEn: '2026-10-14T18:20:00.000Z', intentos: 1 });
    const { e, deps } = montar({ ok: true, id: 're_x' }, {}, [reciente]);
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toHaveLength(1);
    expect(e.enviadas).toHaveLength(1);
  });

  it('si Resend aceptó pero el lease ya no es nuestro ⇒ no reintenta ni toca la liquidación; se cuenta como error', async () => {
    const { e, deps } = montar({ ok: true, id: 're_z' });
    deps.marcarEnviada = async () => false;
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.errores).toBe(1);
    expect(e.reprogramadas).toEqual([]);
    expect(e.liquidacionEnviada).toBe(0);
  });

  it('un error inesperado en una fila no tumba las demás', async () => {
    const cola = [entrega({ id: 'e-a', claimToken: 't-a' }), entrega({ id: 'e-b', claimToken: 't-b', rol: 'rh', correo: 'rh@ejemplo.test' })];
    const { e, deps } = montar({ ok: true, id: 're_ok' }, {}, cola);
    let n = 0;
    deps.leerContexto = async () => { n += 1; if (n === 1) throw new Error('base caída'); return { claveExterna: 'BIT-T01-1228', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' }; };
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.errores).toBe(1);
    expect(r.enviadas).toBe(1);
    expect(e.enviadas[0]?.id).toBe('e-b');
  });
});

describe('procesarEntregasCorreo — contenido del correo', () => {
  it('asunto y cuerpo no contienen importes, ni el nombre de la flota, ni el correo del destinatario', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    await procesarEntregasCorreo(deps, 10);
    const l = e.llamadasEnviar[0]!;
    const todo = `${l.asunto}\n${l.parrafos.join('\n')}`;
    expect(l.asunto).toBe('Desglose de pago — bitácora 1228 — 9 al 14 oct');
    expect(l.parrafos).toHaveLength(2);
    expect(todo).not.toMatch(/\$/);
    expect(todo).not.toMatch(/\d[.,]\d{2}\b/);
    expect(todo).not.toContain(String(TOTAL_SINTETICO));
    expect(todo.toLowerCase()).not.toContain('flota prueba');
    expect(todo).not.toContain('ejemplo.test');
    expect(l.op.corporativo).toBeDefined();
    expect(l.op.sobrio).toBeUndefined();
  });

  it('corporativo: lleva el logo y la razón social de la flota que entrega leerMarca', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    const logo = { base64: 'QUJD', contentType: 'image/png', nombre: 'cliente.png' };
    await procesarEntregasCorreo({ ...deps, leerMarca: async () => ({ logo, nombre: 'Flota Prueba SA' }) }, 10);
    expect(e.llamadasEnviar[0]!.op.corporativo).toEqual({ logoCliente: logo, nombreCliente: 'Flota Prueba SA' });
  });

  it('si leer la marca falla, el desglose sale igual, solo con el logo de Likida', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    await procesarEntregasCorreo({ ...deps, leerMarca: async () => { throw new Error('storage caído'); } }, 10);
    expect(e.enviadas).toHaveLength(1);
    expect(e.llamadasEnviar[0]!.op.corporativo).toEqual({});
  });

  it('datos y archivo: bitácora, periodo y nombre del adjunto, sin importes', async () => {
    const { deps } = montar({ ok: true, id: 're_1' });
    let visto: import('@/lib/correo/plantilla').Correo | null = null;
    await procesarEntregasCorreo({ ...deps, enviar: async (_p, c) => { visto = c; return { ok: true, id: 're_1' }; } }, 10);
    const c = visto as unknown as import('@/lib/correo/plantilla').Correo;
    expect(c.rotulo).toBe('Liquidación de viaje');
    expect(c.datos).toEqual([['Bitácora', '1228'], ['Periodo', expect.any(String)]]);
    expect(c.archivo?.nombre).toBe('desglose-1228.xlsx');
    expect(c.nota).toBe('Si algo no coincide, responde a este correo.');
    expect(JSON.stringify(c)).not.toMatch(/\$|\d[.,]\d{2}\b/);
  });

  it('el adjunto es el base64 de los MISMOS bytes del Storage, con nombre y tipo de xlsx', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    await procesarEntregasCorreo(deps, 10);
    const adj = e.llamadasEnviar[0]!.op.adjuntos!;
    expect(adj).toHaveLength(1);
    expect(adj[0]!.filename).toBe('desglose-1228.xlsx');
    expect(adj[0]!.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(Buffer.from(adj[0]!.content, 'base64').equals(Buffer.from(BYTES))).toBe(true);
  });

  it('remitente y responder-a vienen de la configuración de la flota', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' }, { remitenteNombre: 'Nómina Prueba', responderA: 'nomina@ejemplo.test' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar[0]!.op).toMatchObject({ remitenteNombre: 'Nómina Prueba', replyTo: 'nomina@ejemplo.test' });
  });

  it('un Excel cuya huella no coincide NO se envía', async () => {
    const { e, deps } = montar({ ok: true, id: 'x' }, {}, [entrega({ xlsxSha256: 'a'.repeat(64) })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.fallidas).toBe(1);
  });

  it('entrega sin ruta del Excel ⇒ fallida, sin enviar', async () => {
    const { e, deps } = montar({ ok: true, id: 'x' }, {}, [entrega({ xlsxRuta: null })]);
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(e.fallidas).toHaveLength(1);
  });

  it('si no se puede descargar el Excel ⇒ reintento (cuenta intento), no «enviada»', async () => {
    const { e, deps } = montar({ ok: true, id: 'x' });
    deps.descargarXlsx = async () => { throw new Error('storage caído'); };
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.reintentar).toBe(1);
    expect(e.llamadasEnviar).toEqual([]);
  });
});

describe('procesarEntregasCorreo — ventana de envío (hora de México)', () => {
  it('antes de enviar_desde_hora no envía: libera la fila a la hora de apertura sin gastar intento', async () => {
    const { e, deps } = montar({ ok: true, id: 'x' }, { enviarDesdeHora: 14 }, [entrega({ intentos: 1 })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
    expect(r.fueraDeVentana).toBe(1);
    expect(e.reprogramadas[0]?.intentos).toBe(1);
    expect(e.reprogramadas[0]?.proximo.toISOString()).toBe('2026-10-14T20:00:00.000Z'); // 14:00 en México
  });

  it('después de la hora sí envía', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' }, { enviarDesdeHora: 12 });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toHaveLength(1);
  });

  it('sin hora configurada ⇒ inmediato', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' }, { enviarDesdeHora: null });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toHaveLength(1);
  });

  it('usa el día de México, no el de UTC: 03:00 UTC del día 15 sigue siendo el 14 allá', () => {
    const d = inicioVentanaHoy(new Date('2026-10-15T03:00:00.000Z'), 12);
    expect(d?.toISOString()).toBe('2026-10-14T18:00:00.000Z');
    expect(inicioVentanaHoy(AHORA, 24)).toBeNull();
    expect(inicioVentanaHoy(AHORA, null)).toBeNull();
  });
});

describe('utilidades puras', () => {
  it('enmascara el correo', () => {
    expect(enmascararCorreo('ana.prueba@ejemplo.test')).toBe('a***@ejemplo.test');
    expect(enmascararCorreo('sin-arroba')).toBe('***');
  });

  it('rango corto de fechas', () => {
    expect(rangoCorto('2026-10-09', '2026-10-14')).toBe('9 al 14 oct');
    expect(rangoCorto('2026-09-28', '2026-10-02')).toBe('28 sep al 2 oct');
    expect(rangoCorto('2026-10-09', '2026-10-09')).toBe('9 oct');
    expect(rangoCorto('basura', '2026-10-09')).toBe('');
  });

  it('el nombre del adjunto no deja pasar caracteres de ruta', () => {
    const { nombreAdjunto } = armarCorreoDesglose({ claveExterna: 'BIT-T01-../12/28', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' });
    expect(nombreAdjunto).not.toMatch(/[\\/]/);
    expect(nombreAdjunto.endsWith('.xlsx')).toBe(true);
  });
});


describe('A37-A1-02: el correo de una corrección se rotula CORRECCIÓN', () => {
  it('una clave «-R<n>» lleva CORRECCIÓN en el asunto y avisa que reemplaza al anterior; la normal no', () => {
    const c = armarCorreoDesglose({ claveExterna: 'BIT-T01-1228-R1', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' }).correo;
    expect(c.asunto).toMatch(/^CORRECCIÓN — Desglose de pago — bitácora 1228-R1/);
    expect(c.parrafos[0]).toMatch(/reemplaza al que se envió antes/);
    const n = armarCorreoDesglose({ claveExterna: 'BIT-T01-1228', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' }).correo;
    expect(n.asunto).not.toMatch(/CORRECCIÓN/);
    expect(n.parrafos.join(' ')).not.toMatch(/CORRECCIÓN/);
  });

  it('manda lo guardado, no el texto de la clave: el ordinal 0 no se rotula aunque la clave termine en «-R1»', () => {
    const base = { periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' };
    expect(armarCorreoDesglose({ claveExterna: 'BIT-T01-9-R1', correccionN: 0, ...base }).correo.asunto).not.toMatch(/CORRECCIÓN/);
    expect(armarCorreoDesglose({ claveExterna: 'BIT-T01-9-R1', correccionN: 1, ...base }).correo.asunto).toMatch(/^CORRECCIÓN/);
  });
});

describe('correo del desglose: la etiqueta superior no repite el título', () => {
  it('ni en el envío normal ni en la corrección', () => {
    for (const clave of ['BIT-T01-1228', 'BIT-T01-1228-R1']) {
      const c = armarCorreoDesglose({ claveExterna: clave, bitacora: '1228', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' }).correo;
      expect(c.rotulo).toBeTruthy();
      expect(c.rotulo?.toLowerCase()).not.toBe(c.titulo.toLowerCase());
      expect(c.titulo.toLowerCase()).not.toContain(String(c.rotulo).toLowerCase());
    }
  });
});

describe('A37-A1-liquidaciones-10: la bitácora del asunto sale del desglose, no de una regex sobre la clave', () => {
  const periodo = { periodoDesde: '2026-10-09', periodoHasta: '2026-10-14' };
  it('bitácora «A-123» sin terminal ⇒ «A-123» (la regex la dejaba en «123»)', () => {
    // Clave real que produce `claveDeBitacora(undefined, 'A-123')`: «BIT-A-123».
    const { correo, nombreAdjunto } = armarCorreoDesglose({ claveExterna: 'BIT-A-123', bitacora: 'A-123', ...periodo });
    expect(correo.asunto).toContain('bitácora A-123');
    expect(correo.parrafos.join(' ')).toContain('bitácora A-123');
    expect(nombreAdjunto).toBe('desglose-A-123.xlsx');
  });
  it('terminal «NLD-1» con bitácora «55» ⇒ «55» (la regex daba «1-55»)', () => {
    const { correo } = armarCorreoDesglose({ claveExterna: 'BIT-NLD-1-55', bitacora: '55', ...periodo });
    expect(correo.asunto).toContain('bitácora 55 —');
    expect(correo.asunto).not.toContain('1-55');
  });
  it('clave «LIQ-…» ⇒ la bitácora real, no la clave completa', () => {
    const { correo } = armarCorreoDesglose({ claveExterna: 'LIQ-T01-9001', bitacora: '1228', ...periodo });
    expect(correo.asunto).toContain('bitácora 1228');
    expect(correo.asunto).not.toContain('LIQ-');
  });
  it('una corrección sigue rotulada CORRECCIÓN y muestra la bitácora real', () => {
    const { correo } = armarCorreoDesglose({ claveExterna: 'BIT-T01-1228-R1', bitacora: '1228', ...periodo });
    expect(correo.asunto).toMatch(/^CORRECCIÓN — Desglose de pago — bitácora 1228 —/);
  });
  it('sin la bitácora del desglose (dato no disponible) cae a la regex anterior', () => {
    const { correo } = armarCorreoDesglose({ claveExterna: 'BIT-T01-1228', ...periodo });
    expect(correo.asunto).toContain('bitácora 1228');
  });
});

describe('dirección de respuesta: «Responder a» o, si falta, el correo emisor de la flota (0933)', () => {
  it('sin «Responder a» pero con correo emisor: SÍ sale, con el correo emisor como replyTo', async () => {
    const { e, deps } = montar({ ok: true, id: 're_emisor' }, { responderA: null, remitenteCorreo: 'emisor@ejemplo.test' });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r).toMatchObject({ enviadas: 1, sinConfigurar: 0 });
    expect(e.llamadasEnviar[0]?.op.replyTo).toBe('emisor@ejemplo.test');
  });

  it('el «Responder a» configurado manda sobre el correo emisor', async () => {
    const { e, deps } = montar({ ok: true, id: 're_ra' }, { responderA: 'nomina@ejemplo.test', remitenteCorreo: 'emisor@ejemplo.test' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar[0]?.op.replyTo).toBe('nomina@ejemplo.test');
  });

  it('FAIL-CERRADO: sin ninguno de los dos no se manda NADA, no se gasta intento y la fila espera horas', async () => {
    const { e, deps } = montar({ ok: true, id: 're_x' }, { responderA: null, remitenteCorreo: null });
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r).toMatchObject({ enviadas: 0, sinConfigurar: 1 });
    expect(e.llamadasEnviar).toEqual([]);
    expect(e.reprogramadas[0]).toMatchObject({ id: 'e-1', intentos: 0 });
    expect(e.reprogramadas[0]?.proximo.getTime()).toBeGreaterThan(AHORA.getTime() + 60 * 60_000);
  });

  it('espacios en blanco no cuentan como dirección', async () => {
    const { e, deps } = montar({ ok: true, id: 're_x' }, { responderA: '   ', remitenteCorreo: '  ' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar).toEqual([]);
  });
});

describe('rol «revisor» del modo primer mes (0933)', () => {
  const ctx = { claveExterna: 'BIT-T01-1228', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14', bitacora: '1228' };
  const REVISORES = [{ departamento: 'nomina', correo: 'nomina.rev@ejemplo.test' }, { departamento: 'rh', correo: 'rh.rev@ejemplo.test' }];

  it('copia de revisión (no retenido): asunto «[Revisión] …», dice el departamento y que se envía al operador; sin importes', () => {
    const { correo } = armarCorreoDesglose(ctx, { departamento: 'nomina', retenidoMotivo: null });
    expect(correo.asunto).toBe('[Revisión] Desglose de pago — bitácora 1228 — 9 al 14 oct');
    const texto = correo.parrafos.join(' ');
    expect(texto).toContain('se envía al operador');
    expect(texto).toContain('(nomina)');
    expect(texto).not.toMatch(/\$|\d{3,}\.\d{2}/);
  });

  it('copia de un desglose RETENIDO: asunto «RETENIDO», el motivo y que NO se envió al operador', () => {
    const { correo } = armarCorreoDesglose(ctx, { departamento: 'rh', retenidoMotivo: 'El neto es negativo.' });
    expect(correo.asunto).toBe('[Revisión] RETENIDO — Desglose de pago — bitácora 1228 — 9 al 14 oct');
    const texto = correo.parrafos.join(' ');
    expect(texto).toContain('NO se envió al operador');
    expect(texto).toContain('El neto es negativo.');
  });

  it('sin «revision» el correo es exactamente el de siempre (el operador no ve nada del modo primer mes)', () => {
    const { correo } = armarCorreoDesglose(ctx);
    expect(correo.asunto).toBe('Desglose de pago — bitácora 1228 — 9 al 14 oct');
    expect(correo.parrafos.join(' ')).not.toMatch(/revisi/i);
  });

  it('la entrega al revisor sale con el asunto de revisión y su departamento, y NO mueve la liquidación', async () => {
    const { e, deps } = montar({ ok: true, id: 're_rev' }, { revisores: REVISORES }, [entrega({ rol: 'revisor', correo: 'nomina.rev@ejemplo.test' })]);
    deps.leerContexto = async () => ({ ...ctx, retenidaMotivo: null });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar[0]?.asunto.startsWith('[Revisión] ')).toBe(true);
    expect(e.llamadasEnviar[0]?.parrafos.join(' ')).toContain('(nomina)');
    expect(e.enviadas).toHaveLength(1);
    expect(e.liquidacionEnviada).toBe(0);
  });

  it('con el desglose retenido, el revisor recibe el aviso de «retenido»', async () => {
    const { e, deps } = montar({ ok: true, id: 're_rev' }, { revisores: REVISORES }, [entrega({ rol: 'revisor', correo: 'rh.rev@ejemplo.test' })]);
    deps.leerContexto = async () => ({ ...ctx, retenidaMotivo: 'El tipo de operador no viene en el desglose.' });
    await procesarEntregasCorreo(deps, 10);
    expect(e.llamadasEnviar[0]?.asunto).toContain('RETENIDO');
    expect(e.llamadasEnviar[0]?.parrafos.join(' ')).toContain('NO se envió al operador');
  });

  it('un rebote del revisor NO abre una excepción del operador ni del coordinador: queda fallida y en el log', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'Invalid to: rh.rev@ejemplo.test', status: 422 }, { revisores: REVISORES },
      [entrega({ rol: 'revisor', correo: 'rh.rev@ejemplo.test' })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r.fallidas).toBe(1);
    expect(e.excepciones).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('liqcorreo.revisor_rebotado', expect.not.objectContaining({ correo: 'rh.rev@ejemplo.test' }));
  });

  it('la llave de idempotencia distingue a cada revisor de la misma generación (como RH) y no filtra el correo', () => {
    const a = llaveIdempotencia({ liquidacionExternaId: 'L1', generacion: 1, rol: 'revisor', correo: 'nomina.rev@ejemplo.test' });
    const b = llaveIdempotencia({ liquidacionExternaId: 'L1', generacion: 1, rol: 'revisor', correo: 'rh.rev@ejemplo.test' });
    expect(a).not.toBe(b);
    expect(a).not.toContain('ejemplo');
    expect(llaveIdempotencia({ liquidacionExternaId: 'L1', generacion: 1, rol: 'operador', correo: 'x@ejemplo.test' })).toBe('liqcorreo:L1:g1:operador');
  });
});

describe('la cuota diaria del proveedor', () => {
  const CUOTA: ResultadoEnvio = { ok: false, motivo: 'rechazado', detalle: 'HTTP 429', status: 429, cuota: true };
  const REINICIO = new Date('2026-10-15T00:05:00.000Z');

  it('espera al reinicio SIN gastar intento ni quedar fallida, aunque fuera el último', async () => {
    const { e, deps } = montar(CUOTA, {}, [entrega({ intentos: MAX_INTENTOS_CORREO - 1 })]);
    const r = await procesarEntregasCorreo(deps, 10);
    expect(r).toMatchObject({ sinCuota: 1, fallidas: 0, reintentar: 0, enviadas: 0 });
    expect(e.reprogramadas).toEqual([expect.objectContaining({ intentos: MAX_INTENTOS_CORREO - 1, proximo: REINICIO })]);
    expect(e.fallidas).toEqual([]);
    expect(e.excepciones).toEqual([]);
  });
  it('agotada, el resto de la pasada (sueltas y lote de RH) ya no lo intenta', async () => {
    const cola = [entrega(), entrega({ id: 'e-2', claimToken: 'tok-2' }), entrega({ id: 'e-3', claimToken: 'tok-3', rol: 'rh', correo: 'rh@ejemplo.test' })];
    const { e, deps } = montar(CUOTA, {}, cola);
    deps.agruparRh = true;
    expect(await procesarEntregasCorreo(deps, 10)).toMatchObject({ sinCuota: 3, fallidas: 0 });
    expect(e.llamadasEnviar).toHaveLength(1);
    expect(e.reprogramadas.map((x) => x.id).sort()).toEqual(['e-1', 'e-2', 'e-3']);
  });
  it('en el lote de RH tampoco gasta intento', async () => {
    const { e, deps } = montar(CUOTA, {}, [entrega({ rol: 'rh', correo: 'rh@ejemplo.test' })]);
    deps.agruparRh = true;
    expect(await procesarEntregasCorreo(deps, 10)).toMatchObject({ sinCuota: 1, fallidas: 0 });
    expect(e.reprogramadas.at(-1)).toMatchObject({ intentos: 0, proximo: REINICIO });
  });
  it('una que pudo haber salido no espera más que la vigencia de su llave', () => {
    expect(esperaCuota(AHORA, null)).toEqual(REINICIO);
    const desde = new Date(AHORA.getTime() - 20 * 3600_000);
    expect(esperaCuota(AHORA, desde).getTime()).toBeLessThan(REINICIO.getTime());
    expect(esperaCuota(AHORA, desde).getTime()).toBeGreaterThan(AHORA.getTime());
  });
  it('el 429 por mandar muy rápido sigue reintentando en minutos', async () => {
    const { e, deps } = montar({ ok: false, motivo: 'rechazado', detalle: 'HTTP 429', status: 429 });
    expect(await procesarEntregasCorreo(deps, 10)).toMatchObject({ reintentar: 1 });
    expect(e.reprogramadas[0].proximo.getTime()).toBe(AHORA.getTime() + 2 * 60_000);
  });
  it('cancelada o reemplazada mientras estaba tomada: no se envía', async () => {
    const { e, deps } = montar({ ok: true, id: 're_1' });
    deps.leerContexto = async () => ({ claveExterna: 'BIT-T01-1228', periodoDesde: '2026-10-09', periodoHasta: '2026-10-14', fueraDeTotales: true });
    expect(await procesarEntregasCorreo(deps, 10)).toMatchObject({ enviadas: 0, fallidas: 0 });
    expect(e.llamadasEnviar).toEqual([]);
    expect(e.reprogramadas).toHaveLength(1);
  });
});
