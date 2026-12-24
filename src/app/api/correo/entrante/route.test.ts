import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'node:crypto';

// ── Dobles ─────────────────────────────────────────────────────────────────
// El de supabase es una cadena mínima: lo único que importa aquí es QUÉ pide la
// ruta y en qué ORDEN, no cómo responde PostgREST.
let flotaDevuelta: { id: string; rfc: string | null } | null = { id: 't-1', rfc: 'AAA010101AAA' };
let errorFlota: { message: string } | null = null;
let errorDedup: { code?: string; message: string } | null = null;
let errorBorrado: { message: string } | null = null;
/** El perfil de la flota (mig. 0770): `null` = sin fila = comportamiento de siempre. */
let perfilDevuelto: string | null = null;
const tablasTocadas: string[] = [];
// F6: la respuesta de campaña corre con la función REAL (`procesarRespuestaCampana`); el doble de la base solo contesta lo
// justo y ANOTA lo que se le pide (altas en el historial y borrados), y sus dos efectos externos —suprimir y avisar al
// operador— son dobles para poder afirmar que NO ocurrieron.
const TABLAS_DE_CAMPANA = new Set(['prospecto', 'prospecto_persona', 'prospecto_correo', 'prospecto_toque', 'prospecto_dossier', 'cola_aprobacion', 'prospecto_contacto', 'correo_respuesta_pendiente']);
const insertsCampana: Array<{ tabla: string; payload: Record<string, unknown> }> = [];
const borradosCampana: string[] = [];
/** El prospecto que el doble «encuentra» para el remitente (cada prueba puede cambiarlo). */
let prospectoCampana = 'p-1';
function constructorCampana(tabla: string) {
  let op: 'select' | 'update' | 'delete' = 'select';
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => b, eq: () => b, ilike: () => b, is: () => b, or: () => b, limit: () => b, order: () => b, not: () => b, gte: () => b,
    upsert: (payload: Record<string, unknown>) => { insertsCampana.push({ tabla, payload }); return b; },
    insert: (payload: Record<string, unknown>) => { insertsCampana.push({ tabla, payload }); return b; },
    update: () => { op = 'update'; return b; },
    delete: () => { op = 'delete'; return b; },
    then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve().then(() => {
        if (op === 'delete') borradosCampana.push(tabla);
        return tabla === 'prospecto' && op === 'select' ? { data: prospectoCampana ? [{ id: prospectoCampana }] : [], error: null } : { data: [], error: null };
      }).then(res, rej),
  });
  return b;
}
const suprimirMock = vi.fn(async (_correo: string, _motivo: string) => ({ ok: true as const }));
const alertaMock = vi.fn(async (_evento: string, _ctx: unknown) => {});
// `correo_procesado` CON ESTADO: el RPC imita el lease durable. La entrega
// concurrente recibe `busy` (503), no el falso 200 que perdió el correo A/B.
const correosRegistrados = new Set<string>();
const borrados: string[] = [];
const rpcs: string[] = [];
/** El kill switch (0110), con el módulo `interruptores` REAL: la ruta lo
 *  consulta antes de consumir el correo, y este doble programa la fila —
 *  incluida la lectura reventada, que por fail-closed vale como apagado. */
let interruptorResp: { data: { apagado: boolean } | null; error: { message: string } | null } = { data: null, error: null };

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc(nombre: string, args: Record<string, unknown>) {
      rpcs.push(nombre);
      const emailId = String(args.p_email_id ?? '');
      if (nombre === 'reclamar_correo') {
        if (errorDedup) return Promise.resolve({ data: null, error: errorDedup });
        if (correosRegistrados.has(emailId)) {
          return Promise.resolve({ data: [{ resultado: 'applied', token: null }], error: null });
        }
        correosRegistrados.add(emailId);
        return Promise.resolve({ data: [{ resultado: 'claimed', token: `claim:${emailId}` }], error: null });
      }
      if (nombre === 'finalizar_correo') {
        if (errorBorrado) return Promise.resolve({ data: false, error: errorBorrado });
        if (!args.p_ok) { correosRegistrados.delete(emailId); borrados.push(emailId); }
        return Promise.resolve({ data: true, error: null });
      }
      return Promise.resolve({ data: null, error: { message: `rpc inesperada: ${nombre}` } });
    },
    from(tabla: string) {
      tablasTocadas.push(tabla);
      if (TABLAS_DE_CAMPANA.has(tabla)) return constructorCampana(tabla);
      if (tabla === 'tenant_perfil') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: perfilDevuelto ? { perfil: perfilDevuelto } : null, error: null }) }) }) };
      }
      if (tabla === 'interruptor') {
        return { select: () => ({ eq: () => ({ maybeSingle: async () => interruptorResp }) }) };
      }
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: flotaDevuelta, error: errorFlota }) }),
        }),
      };
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/agentes/enviador', async (orig) => ({ ...(await orig<typeof import('@/lib/likida/agentes/enviador')>()), suprimirCorreoConfirmado: suprimirMock }));
vi.mock('@/lib/observability/alerta', async (orig) => ({ ...(await orig<typeof import('@/lib/observability/alerta')>()), alertarOperador: alertaMock }));
// F9: un limitador de ventana fija DE VERDAD (cuenta por llave y niega al pasar el límite), con la CONSULTA que no cobra
// (`limiteAgotado`) y la IP de cada petición controlable. `cobros` anota cada llave que se COBRÓ, en orden.
// R3-9: HONRA `fallaCerrado` como el real (`decidirRateLimit`, ratelimit.ts) cuando Redis está configurado y se cae a media
// petición: sin la opción el default es CERRADO (niega) y con `fallaCerrado: false` degrada al conteo local. El doble anterior
// ignoraba las opciones y por eso ninguna prueba notaba si una ruta dejaba de pedir `{ fallaCerrado: false }`.
const cuentasLimite = new Map<string, number>();
const cobros: string[] = [];
let ipActual = '1.2.3.4';
/** `true` = Redis configurado pero no responde. */
let redisCaido = false;
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (clave: string, limite: number, _ventanaMs?: number, opciones?: { fallaCerrado?: boolean }) => {
    cobros.push(clave);
    if (redisCaido && (opciones?.fallaCerrado ?? true)) return false;
    const n = (cuentasLimite.get(clave) ?? 0) + 1;
    cuentasLimite.set(clave, n);
    return n <= limite;
  },
  // La consulta nunca cobra y, sin Redis, cuenta el respaldo local: abierta (`false`) mientras no haya hits locales.
  limiteAgotado: async (clave: string, limite: number) => (cuentasLimite.get(clave) ?? 0) >= limite,
  clientIp: () => ipActual,
}));
// CT-SEG-11: la firma que no verifica deja evento de seguridad; el doble solo registra que se llamó (y con qué motivo).
const firmasInvalidas: string[] = [];
vi.mock('@/lib/seguridad/registro_acceso', () => ({ registrarFirmaCorreoInvalida: async (_req: Request, motivo: string) => { firmasInvalidas.push(motivo); } }));
// La INGESTA (xml/pdf/zip, `buzon/ingesta.ts`) tiene su propia prueba E2E con dobles; aquí se prueba el
// WEBHOOK (firma, flota por destinatario, descarga con topes, claim del correo). El doble clasifica por
// contenido, como lo haría la ingesta de verdad: un CFDI se guarda, un archivo desconocido se ignora, y
// un fallo transitorio (`caidas`) se programa por prueba.
let caidasDeIngesta = 0;
const recibidosPorIngesta: Array<{ nombre: string; bytes: number }> = [];
const descartesRegistrados: Array<{ nombre: string; motivo: string }> = [];
let fallaRegistroDescarte = false;
vi.mock('@/lib/likida/buzon/servicio', () => ({
  registrarAdjuntoDescartado: async (_t: string, _e: string, nombre: string, motivo: string) => {
    if (fallaRegistroDescarte) throw new Error('base caída');
    descartesRegistrados.push({ nombre, motivo });
  },
  atenderAdjuntosBuzon: async (_ctx: unknown, adjuntos: Array<{ nombre: string; bytes: Uint8Array }>) => {
    const r = { guardadas: 0, duplicadas: 0, revision: 0, rechazadas: 0, ignoradas: 0, caidas: caidasDeIngesta, documentos: [] };
    for (const a of adjuntos) {
      recibidosPorIngesta.push({ nombre: a.nombre, bytes: a.bytes.length });
      if (Buffer.from(a.bytes).toString('utf8').includes('Comprobante')) r.guardadas++; else r.ignoradas++;
    }
    return r;
  },
}));
// La bitácora se anota best-effort al final; el doble solo registra que se llamó.
vi.mock('@/lib/likida/agentes/corridas', () => ({ registrarCorrida: vi.fn(async () => {}) }));

// ── EL TRANSPORTE DE RED: `httpsPublico`, no `fetch` (AUDITORÍA ADVERSARIAL ───
// ALTO #1, A9-SSRF) ───────────────────────────────────────────────────────────
// La ruta ya no llama a `fetch()` directo para los dos adjuntos de Resend: pasa
// por `httpsPublico` (el mismo wrapper anti-SSRF de `peajes/pull.ts` y
// `conectores/tms/sesion.ts`). El doble de abajo imita el SUBCONJUNTO real que
// la ruta usa — `aceptar` y el tope (`maxBytes`/`maxBytesAbsoluto`) — para que
// las pruebas de tamaño sigan ejercitando la MISMA clasificación (tope de
// archivo vs. fallo de red) que corre en producción, no una reimplementación
// aparte.
vi.mock('@/lib/http/https_publico', () => ({ httpsPublico: vi.fn() }));
const { httpsPublico } = await import('@/lib/http/https_publico');

interface RespSim { estado?: number; headers?: Record<string, string>; cuerpo?: string; bytes?: Uint8Array; lanzar?: boolean }
type PeticionSim = {
  url: string;
  maxBytes?: number;
  maxBytesAbsoluto?: number;
  aceptar?: (estado: number, encabezados: Record<string, string>) => boolean;
};

function stubHttp(resolver: (url: string, timeoutMs: number) => RespSim) {
  vi.mocked(httpsPublico).mockImplementation(async (p: PeticionSim, timeoutMs: number) => {
    const r = resolver(p.url, timeoutMs);
    if (r.lanzar) throw new Error('simulado: la conexión se interrumpió');
    const estado = r.estado ?? 200;
    const encabezados = r.headers ?? {};
    if (p.aceptar && !p.aceptar(estado, encabezados)) {
      return { estado, cuerpo: '', bytes: new Uint8Array(0), encabezados };
    }
    const bytes = r.bytes ?? new TextEncoder().encode(r.cuerpo ?? '');
    const techo = Math.max(1, p.maxBytesAbsoluto ?? 8 * 1024 * 1024);
    const maxBytes = Math.min(p.maxBytes ?? techo, techo);
    const declarado = Number(encabezados['content-length'] ?? 0) || 0;
    if ((declarado > 0 && declarado > maxBytes) || bytes.length > maxBytes) {
      throw new Error(`La respuesta del proveedor supera el límite de ${maxBytes / (1024 * 1024)} MiB.`);
    }
    return { estado, cuerpo: r.cuerpo ?? Buffer.from(bytes).toString('utf8'), bytes, encabezados };
  });
}

const { POST } = await import('./route');
const { logger } = await import('@/lib/logger');
const { reiniciarAvisosAcotados } = await import('@/lib/seguridad/aviso_acotado_webhook');

const SECRETO = 'whsec_' + Buffer.from('secreto-de-webhook-para-pruebas').toString('base64');
const TOKEN = 'abcdefghjkmnpqrstvwxyz23';

function pedir(cuerpo: object, opts: { firmar?: boolean; ts?: number } = {}): Request {
  const texto = JSON.stringify(cuerpo);
  const id = 'msg_1';
  const ts = String(Math.floor((opts.ts ?? Date.now()) / 1000));
  const h = new Headers({ 'content-type': 'application/json' });
  if (opts.firmar !== false) {
    const llave = Buffer.from(SECRETO.slice(6), 'base64');
    const f = createHmac('sha256', llave).update(`${id}.${ts}.${texto}`, 'utf8').digest('base64');
    h.set('svix-id', id); h.set('svix-timestamp', ts); h.set('svix-signature', `v1,${f}`);
  }
  return new Request('https://app.likida.ai/api/correo/entrante', { method: 'POST', headers: h, body: texto });
}

const evento = (extra: Record<string, unknown> = {}) => ({
  type: 'email.received',
  data: {
    email_id: 'em_1',
    from: 'taller@proveedor.mx',
    to: [`f-${TOKEN}@mail.likida.ai`],
    attachments: [{ id: 'att_1', filename: 'factura.xml', content_type: 'application/xml' }],
    ...extra,
  },
});

beforeEach(async () => {
  // RES-19: `leerInterruptor` cachea 5 s por instancia y este archivo usa el
  // módulo REAL con una respuesta distinta por prueba — sin tirar la caché, la
  // lectura de una contestaría por la siguiente.
  (await import('@/lib/likida/interruptores')).olvidarInterruptores();
  vi.clearAllMocks();
  process.env.RESEND_WEBHOOK_SECRET = SECRETO;
  process.env.RESEND_EMAIL_DOMAIN = 'mail.likida.ai';
  process.env.RESEND_API_KEY = 'llave';
  flotaDevuelta = { id: 't-1', rfc: 'AAA010101AAA' };
  cuentasLimite.clear(); cobros.length = 0; ipActual = '1.2.3.4'; redisCaido = false; reiniciarAvisosAcotados();
  insertsCampana.length = 0; borradosCampana.length = 0; prospectoCampana = 'p-1';
  errorFlota = null; errorDedup = null; errorBorrado = null;
  interruptorResp = { data: null, error: null }; // sin fila = ENCENDIDO
  perfilDevuelto = null;
  (await import('@/lib/auth/perfil_tenant')).reiniciarCachePerfil();
  tablasTocadas.length = 0;
  caidasDeIngesta = 0;
  recibidosPorIngesta.length = 0;
  descartesRegistrados.length = 0; fallaRegistroDescarte = false;
  rpcs.length = 0;
  correosRegistrados.clear();
  borrados.length = 0;
  stubHttp((url) => {
    if (url.includes('/attachments/')) {
      return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
    }
    return { cuerpo: '<Comprobante/>' };
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F9 (escaneo de seguridad, 2-dic-2026): el cupo ya no es de la IP compartida de Resend.
//
// TODA entrega real sale de la misma IP de Resend, y cualquiera puede mandar correo a cualquier dirección del dominio:
// cada uno llega como webhook BIEN FIRMADO. Antes todos gastaban UNA cubeta por IP (60/min) cobrada ANTES de la firma, y
// las facturas, la carta porte, los peajes y las BAJAS de todas las flotas recibían 429. Ahora: antes de la firma solo se
// CONSULTA (sin cobrar) si esa IP ya falló demasiadas firmas; el cupo real se cobra después, por buzón.
// ═══════════════════════════════════════════════════════════════════════════
const basura = (i: number) => evento({ email_id: `em_basura_${i}`, to: [`alguien${i}@mail.likida.ai`], attachments: [] });

describe('F9 — antes de la firma solo se corta a la IP que ya falló firmas', () => {
  it('300 correos basura FIRMADOS desde la misma IP no le dan 429 a la factura legítima', async () => {
    for (let i = 0; i < 300; i++) {
      const r = await POST(pedir(basura(i)));
      expect(r.status, `basura #${i}`).toBe(200);
    }
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, guardadas: 1 });
  });

  it('una IP que ya falló 30 firmas se corta con 429 SIN tocar la base y sin más eventos de seguridad', async () => {
    firmasInvalidas.length = 0;
    const estados: number[] = [];
    for (let i = 0; i < 45; i++) estados.push((await POST(pedir(evento(), { firmar: false }))).status);
    expect(estados.slice(0, 30).every((e) => e === 401), 'las primeras 30 se rechazan por la firma').toBe(true);
    expect(estados.slice(30).every((e) => e === 429), 'de la 31 en adelante, cortadas').toBe(true);
    expect(firmasInvalidas, 'el registro del evento también queda acotado').toHaveLength(30);
    expect(tablasTocadas).toEqual([]);
  });

  it('el aviso visible (Sentry) de una firma inválida sale UNA vez por ventana; el resto baja a info', async () => {
    for (let i = 0; i < 25; i++) await POST(pedir(evento(), { firmar: false }));
    const avisos = vi.mocked(logger.warn).mock.calls.filter((c) => c[0] === 'correo_entrante.firma');
    expect(avisos).toHaveLength(1);
    expect(logger.info).toHaveBeenCalledWith('correo_entrante.firma', expect.objectContaining({ motivo: 'faltan_cabeceras' }));
  });

  it('el corte es por IP: la entrega firmada de otra IP sigue entrando', async () => {
    for (let i = 0; i < 35; i++) await POST(pedir(evento(), { firmar: false }));
    expect((await POST(pedir(evento(), { firmar: false }))).status).toBe(429);
    ipActual = '5.6.7.8';
    expect((await POST(pedir(evento()))).status).toBe(200);
  });

  it('la entrega firmada NO gasta el cupo de fallos de su IP', async () => {
    for (let i = 0; i < 20; i++) await POST(pedir(basura(i)));
    expect(cobros.filter((c) => c.startsWith('correo-entrante:firma-invalida:'))).toEqual([]);
  });

  it('un cuerpo que no cabe (413) cuenta como intento fallido de esa IP', async () => {
    const grande = () => new Request('https://app.likida.ai/api/correo/entrante', { method: 'POST', body: 'x'.repeat(300 * 1024) });
    for (let i = 0; i < 30; i++) expect((await POST(grande())).status).toBe(413);
    expect((await POST(grande())).status).toBe(429);
  });
});

// R3-9 (escaneo de seguridad, 2-dic-2026): el doble de `rateLimit` ignoraba las opciones, así que NINGUNA prueba notaba si el
// cobro de firmas inválidas dejaba de pedir `{ fallaCerrado: false }`. Con Redis configurado y caído, sin esa opción el cobro
// se NIEGA (default cerrado) y la firma inválida dejaba de registrar su evento y su aviso en silencio. Aquí el doble honra la
// opción y simula Redis caído (`redisCaido`): con la opción, degrada al conteo local; sin ella, niega.
describe('R3-9 — con Redis caído, la firma inválida sigue contestando 401 y dejando su evento', () => {
  it('Redis caído: una firma inválida contesta 401 (no 429) y SIGUE registrando su evento de seguridad', async () => {
    redisCaido = true;
    firmasInvalidas.length = 0;
    const r = await POST(pedir(evento(), { firmar: false }));
    expect(r.status).toBe(401);
    expect(firmasInvalidas, 'sin `fallaCerrado: false` el cobro se negaba y el evento se perdía').toEqual(['faltan_cabeceras']);
    expect(logger.warn, 'el primer aviso de la ventana es el visible').toHaveBeenCalledWith('correo_entrante.firma', expect.objectContaining({ motivo: 'faltan_cabeceras' }));
    expect(tablasTocadas, 'no debió tocar la base').toEqual([]);
  });

  it('Redis caído: el cuerpo que no cabe contesta 413 (no 429) y su aviso sigue saliendo', async () => {
    redisCaido = true;
    const r = await POST(new Request('https://app.likida.ai/api/correo/entrante', { method: 'POST', body: 'x'.repeat(300 * 1024) }));
    expect(r.status).toBe(413);
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.cuerpo_excede', expect.anything());
  });

  it('Redis caído: el freno por IP degrada al conteo local y SIGUE cortando a la IP que falla firmas (31.ª en adelante, 429)', async () => {
    redisCaido = true;
    firmasInvalidas.length = 0;
    const estados: number[] = [];
    for (let i = 0; i < 35; i++) estados.push((await POST(pedir(evento(), { firmar: false }))).status);
    expect(estados.slice(0, 30).every((e) => e === 401)).toBe(true);
    expect(estados.slice(30).every((e) => e === 429)).toBe(true);
    expect(firmasInvalidas).toHaveLength(30);
  });

  it('el cobro de fallos pasa de verdad por el limitador: con Redis sano deja el mismo evento (control de la prueba)', async () => {
    firmasInvalidas.length = 0;
    expect((await POST(pedir(evento(), { firmar: false }))).status).toBe(401);
    expect(firmasInvalidas).toEqual(['faltan_cabeceras']);
    expect(cobros).toEqual(['correo-entrante:firma-invalida:1.2.3.4']);
  });

  it('Redis caído: la entrega LEGÍTIMA de una flota sí recibe 429 (default cerrado) y el correo NO se consume: Resend reintenta', async () => {
    redisCaido = true;
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(429);
    expect(rpcs, 'el 429 llega antes del claim: nada quedó consumido').not.toContain('reclamar_correo');
    redisCaido = false;
    expect((await POST(pedir(evento()))).status, 'con Redis de vuelta, el reintento entra').toBe(200);
  });
});

describe('F9 — el cupo real sale del buzón, con la firma ya válida', () => {
  const factura = (i: number, token: string = TOKEN) => evento({ email_id: `em_f${i}`, to: [`f-${token}@mail.likida.ai`] });

  it('un buzón que pasa de 60 correos por minuto recibe 429 sin consumir el correo, y otro buzón no se entera', async () => {
    for (let i = 0; i < 60; i++) expect((await POST(pedir(factura(i)))).status, `correo #${i}`).toBe(200);
    const rpcsAntes = rpcs.length;
    expect((await POST(pedir(factura(60)))).status).toBe(429);
    expect(rpcs.length, 'el 429 llega ANTES del claim: Resend reintenta y no se pierde').toBe(rpcsAntes);
    // Otra flota (otro id de tenant, otro token), misma IP de Resend.
    flotaDevuelta = { id: 't-2', rfc: 'BBB010101BBB' };
    expect((await POST(pedir(factura(61, 'b'.repeat(TOKEN.length))))).status).toBe(200);
  });

  it('el cupo se cobra por el id de la flota, nunca por la IP de Resend', async () => {
    await POST(pedir(evento()));
    expect(cobros).toEqual(['correo-entrante:flota:t-1']);
  });

  it('el correo sin adjuntos (un «gracias») no gasta el cupo del buzón', async () => {
    for (let i = 0; i < 100; i++) await POST(pedir(evento({ email_id: `em_g${i}`, attachments: [] })));
    expect(cobros).toEqual([]);
    expect((await POST(pedir(evento()))).status).toBe(200);
  });

  it('el correo a un buzón que no existe no cobra ningún cupo y avisa UNA vez por ventana', async () => {
    for (let i = 0; i < 50; i++) await POST(pedir(basura(i)));
    flotaDevuelta = null;
    for (let i = 0; i < 50; i++) await POST(pedir(evento({ email_id: `em_d${i}` })));
    expect(cobros).toEqual([]);
    const avisos = (nombre: string) => vi.mocked(logger.warn).mock.calls.filter((c) => c[0] === nombre).length;
    expect(avisos('correo_entrante.sin_buzon')).toBe(1);
    expect(avisos('correo_entrante.buzon_desconocido')).toBe(1);
  });

  it('el buzón de campaña (abierto a cualquiera) tiene su cubeta: su basura no le quita cupo a las flotas', async () => {
    const respuesta = (i: number) => evento({ email_id: `em_c${i}`, from: `x${i}@lead.mx`, to: ['avisos@mail.likida.ai'], subject: 'Hola', text: 'sí, llámame', attachments: [] });
    prospectoCampana = '';
    let negadas = 0;
    for (let i = 0; i < 130; i++) if ((await POST(pedir(respuesta(i)))).status === 429) negadas++;
    expect(negadas, 'tope de 120 respuestas por minuto').toBe(10);
    expect((await POST(pedir(evento()))).status, 'la flota sigue entrando').toBe(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F6 (escaneo de seguridad, 2-dic-2026): el `From` de una respuesta no prueba quién la escribió.
//
// La firma Svix prueba que Resend nos entregó el evento, no quién escribió el correo. Una BAJA por respuesta suprimía la
// dirección PARA SIEMPRE y borraba los datos del prospecto con solo conocer su correo. Ahora solo actúa con el remitente
// VERIFICADO: el `authentication.dmarc` 'pass' que calcula el servidor receptor del proveedor, o la liga de baja firmada de
// nuestro propio correo. Si no, queda en revisión (R3-1: ya NO se lee ningún `Authentication-Results`, que escribe el remitente;
// R3-3: con aviso propio por prospecto). Estas pruebas corren la `procesarRespuestaCampana` REAL: lo que se afirma es que NO se
// suprimió ni se borró nada. El webhook no trae `authentication` ni el cuerpo: la ruta los pide a la API de correos recibidos
// (F100, abajo); aquí el evento los trae puestos o el doble de esa API no contesta un JSON.
// ═══════════════════════════════════════════════════════════════════════════
describe('F6 — una BAJA por respuesta solo actúa con el remitente verificado', () => {
  const OK_DEL_PROVEEDOR = { spf: 'pass', dkim: 'pass', dmarc: 'pass' };
  // Lo que un atacante pega en SU mensaje (cabeceras o cuerpo) para hacerse pasar por la víctima.
  const FORJADA = 'x; dkim=pass header.d=empresa.mx; spf=pass smtp.mailfrom=empresa.mx; dmarc=pass header.from=empresa.mx';
  const baja = (extra: Record<string, unknown> = {}) => evento({
    email_id: 'em_baja', from: 'Persona <persona@empresa.mx>', to: ['avisos@mail.likida.ai'], subject: 'BAJA', text: 'BAJA', attachments: [], ...extra,
  });
  const secretoAntes = process.env.LIKIDA_BAJA_SECRET;
  beforeEach(() => { process.env.LIKIDA_BAJA_SECRET = 'secreto-de-prueba-suficientemente-largo'; });
  afterEach(() => {
    if (secretoAntes === undefined) delete process.env.LIKIDA_BAJA_SECRET; else process.env.LIKIDA_BAJA_SECRET = secretoAntes;
  });
  const avisosDeBajaSinVerificar = () => alertaMock.mock.calls.filter((c) => c[0] === 'campania.baja_sin_verificar');

  it('un From falsificado (sin autenticación) pide BAJA: NO suprime, NO borra; queda en revisión manual y a la vista', async () => {
    const r = await POST(pedir(baja()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, campana: 'baja_sin_verificar', revision_manual: true });
    expect(suprimirMock).not.toHaveBeenCalled();
    expect(borradosCampana).toEqual([]);
    // F92: ya no entra al historial (eso detenía los seguimientos); espera en la lista por confirmar, sin nada de lo que escribió el remitente.
    expect(insertsCampana).toEqual([{ tabla: 'correo_respuesta_pendiente', payload: { correo: 'persona@empresa.mx', tipo: 'baja', verificacion: 'sin_informacion', email_id: 'em_baja' } }]);
    // El operador se entera con un aviso PROPIO (R3-3), con el prospecto, y no con el de una respuesta común.
    expect(alertaMock).toHaveBeenCalledWith('campania.baja_sin_verificar', expect.objectContaining({ codigo: 'campania_baja_sin_verificar', prospectoId: 'p-1' }), expect.anything());
    expect(alertaMock).not.toHaveBeenCalledWith('campania.respuesta', expect.anything());
    expect(cobros, 'el cupo de la cubeta de campaña y el tope por hora de estos avisos').toEqual([expect.stringMatching(/^correo-entrante:campana:de:[0-9a-f]{16}$/), 'correo-entrante:campana', 'campania:baja_sin_verificar:avisos']);
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.baja_sin_verificar', expect.objectContaining({ emailId: 'em_baja', motivo: 'sin_informacion' }));
    expect(JSON.stringify(alertaMock.mock.calls), 'la dirección del remitente no viaja al aviso').not.toContain('persona@empresa.mx');
  });

  it('el authentication del proveedor con dmarc «pass»: la BAJA actúa como siempre', async () => {
    const r = await POST(pedir(baja({ authentication: OK_DEL_PROVEEDOR })));
    const cuerpo = await r.json();
    expect(cuerpo).toMatchObject({ ok: true, campana: 'baja_registrada' });
    expect(cuerpo).not.toHaveProperty('revision_manual');
    expect(suprimirMock).toHaveBeenCalledWith('persona@empresa.mx', 'baja pedida (respuesta de campaña)');
    expect(borradosCampana).toEqual(expect.arrayContaining(['prospecto_persona', 'prospecto_correo', 'cola_aprobacion']));
    expect(insertsCampana[0].payload).toMatchObject({ resumen: 'Pidió BAJA' });
    expect(alertaMock).toHaveBeenCalledWith('campania.respuesta', expect.objectContaining({ codigo: 'campania_baja' }));
    expect(avisosDeBajaSinVerificar(), 'una BAJA verificada no es una BAJA sin verificar').toEqual([]);
    expect(cobros, 'y no gasta el tope de avisos de BAJA sin verificar').not.toContain('campania:baja_sin_verificar:avisos');
  });

  // N-2: con dmarc «pass» el From ambiguo NO autoriza. «<persona@empresa.mx@evil.com>»: la lectura tolerante daba «persona@empresa.mx»;
  // con dos direcciones en ángulo, la estricta lee la última y `procesarRespuestaCampana` (tolerante) suprimiría la primera.
  it.each(['<persona@empresa.mx@evil.com>', '<persona@empresa.mx> <atacante@evil.mx>'])(
    'N-2: el From %j con dmarc «pass» NO suprime ni borra: queda en revisión manual', async (from) => {
      const r = await POST(pedir(baja({ from, authentication: OK_DEL_PROVEEDOR })));
      expect(await r.json()).toMatchObject({ ok: true, campana: 'baja_sin_verificar', revision_manual: true });
      expect(suprimirMock).not.toHaveBeenCalled();
      expect(borradosCampana).toEqual([]);
    },
  );

  it('un dmarc que no es «pass» (gray: sin política o p=none) NO basta: el proveedor sí dijo algo y el motivo es «rechazado»', async () => {
    const r = await POST(pedir(baja({ authentication: { spf: 'pass', dkim: 'pass', dmarc: 'gray' } })));
    expect(await r.json()).toMatchObject({ campana: 'baja_sin_verificar', revision_manual: true });
    expect(suprimirMock).not.toHaveBeenCalled();
    expect(borradosCampana).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.baja_sin_verificar', expect.objectContaining({ motivo: 'rechazado' }));
  });

  it('fail, PASS en mayúsculas, SPF/DKIM sin dmarc, o un authentication que no es objeto: tampoco verifican', async () => {
    for (const authentication of [{ dmarc: 'fail' }, { dmarc: 'PASS' }, { spf: 'pass', dkim: 'pass' }, 'dmarc=pass', ['pass'], true, null]) {
      const r = await POST(pedir(baja({ authentication })));
      expect(await r.json(), JSON.stringify(authentication)).toMatchObject({ campana: 'baja_sin_verificar', revision_manual: true });
    }
    expect(suprimirMock).not.toHaveBeenCalled();
    expect(borradosCampana).toEqual([]);
  });

  it('R3-1: un Authentication-Results FORJADO por el remitente (cabeceras en lista o mapa, o pegado en el cuerpo) NO verifica a nadie', async () => {
    const forjados = [
      { headers: [{ name: 'Authentication-Results', value: FORJADA }] },
      { headers: [{ name: 'Authentication-Results', value: 'mx.resend.com; spf=fail' }, { name: 'Authentication-Results', value: FORJADA }] },
      { headers: { 'authentication-results': FORJADA } },
      { text: `BAJA\nAuthentication-Results: ${FORJADA}` },
      { html: `<p>BAJA</p><p>Authentication-Results: ${FORJADA}</p>`, text: '' },
    ];
    for (const extra of forjados) {
      const r = await POST(pedir(baja(extra)));
      expect(await r.json(), JSON.stringify(extra)).toMatchObject({ campana: 'baja_sin_verificar', revision_manual: true });
    }
    expect(suprimirMock, 'ninguna cabecera que escribe el remitente suprime a nadie').not.toHaveBeenCalled();
    expect(borradosCampana).toEqual([]);
  });

  it('la liga de baja FIRMADA de nuestro correo, citada en la respuesta, prueba al remitente', async () => {
    const { urlBaja } = await import('@/lib/correo/baja');
    const liga = urlBaja('persona@empresa.mx');
    expect(liga).toBeTruthy();
    const r = await POST(pedir(baja({ text: `BAJA\n\n> Darte de baja: ${liga}` })));
    expect(await r.json()).toMatchObject({ ok: true, campana: 'baja_registrada' });
    expect(suprimirMock).toHaveBeenCalledTimes(1);
  });

  it('la liga firmada para OTRA dirección no sirve: el atacante solo tiene la suya', async () => {
    const { urlBaja } = await import('@/lib/correo/baja');
    const r = await POST(pedir(baja({ text: `BAJA\n\n> Darte de baja: ${urlBaja('atacante@otro.mx')}` })));
    expect(await r.json()).toMatchObject({ campana: 'baja_sin_verificar', revision_manual: true });
    expect(suprimirMock).not.toHaveBeenCalled();
  });

  it('R3-3: dos BAJAS sin verificar de prospectos distintos dejan dos avisos, cada uno con SU prospecto (el piso es por prospecto)', async () => {
    prospectoCampana = 'p-uno';
    await POST(pedir(baja()));
    prospectoCampana = 'p-dos';
    await POST(pedir(baja({ from: 'Otra <otra@empresa.mx>' })));
    expect(avisosDeBajaSinVerificar().map((c) => (c[1] as { prospectoId: string }).prospectoId)).toEqual(['p-uno', 'p-dos']);
    expect(insertsCampana.map((i) => i.payload.correo)).toEqual(['persona@empresa.mx', 'otra@empresa.mx']);
    expect(suprimirMock).not.toHaveBeenCalled();
  });

  it('R3-3: pasado el tope por hora, las BAJAS sin verificar siguen quedando por confirmar pero el aviso es UNO agregado, no uno por prospecto', async () => {
    const { TOPE_AVISOS_BAJA_SIN_VERIFICAR_HORA: tope } = await import('@/lib/correo/respuesta_campana');
    for (let i = 0; i < tope + 3; i++) {
      prospectoCampana = `p-${i}`;
      const r = await POST(pedir(baja({ from: `Persona ${i} <persona${i}@empresa.mx>` })));
      expect(r.status, `BAJA #${i}`).toBe(200);
    }
    const detalles = avisosDeBajaSinVerificar().map((c) => (c[1] as { codigo: string }).codigo);
    expect(detalles.filter((c) => c === 'campania_baja_sin_verificar')).toHaveLength(tope);
    expect(detalles.filter((c) => c === 'campania_baja_sin_verificar_tope'), 'tras el tope, el aviso agregado (que el piso de la alerta reduce a uno por hora)').toHaveLength(3);
    expect(insertsCampana, 'ninguna baja se pierde').toHaveLength(tope + 3);
    expect(suprimirMock).not.toHaveBeenCalled();
    expect(borradosCampana).toEqual([]);
  });

  it('F92: una respuesta que NO pide la baja solo entra al historial (y detiene los seguimientos) con el remitente verificado', async () => {
    const sin = await POST(pedir(baja({ subject: 'Re: propuesta', text: 'sí, llámame mañana' })));
    expect(await sin.json()).toMatchObject({ ok: true, campana: 'respuesta_sin_verificar', revision_manual: true });
    expect(insertsCampana.map((i) => i.tabla)).toEqual(['correo_respuesta_pendiente']);
    expect(alertaMock).toHaveBeenCalledWith('campania.respuesta', expect.objectContaining({ codigo: 'campania_respuesta_sin_verificar', prospectoId: 'p-1' }));

    insertsCampana.length = 0;
    const r = await POST(pedir(baja({ subject: 'Re: propuesta', text: 'sí, llámame mañana', authentication: OK_DEL_PROVEEDOR })));
    expect(insertsCampana.map((i) => i.tabla)).toEqual(['prospecto_contacto']);
    const cuerpo = await r.json();
    expect(cuerpo).toMatchObject({ ok: true, campana: 'respuesta_registrada' });
    expect(cuerpo).not.toHaveProperty('revision_manual');
    expect(suprimirMock).not.toHaveBeenCalled();
    expect(alertaMock).toHaveBeenCalledWith('campania.respuesta', expect.objectContaining({ codigo: 'campania_respuesta' }));
    expect(avisosDeBajaSinVerificar()).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalledWith('correo_entrante.baja_sin_verificar', expect.anything());
  });

  it('el asunto solo pide BAJA y el correo no se pudo leer en Resend: queda en revisión, sin suprimir', async () => {
    const r = await POST(pedir(evento({ email_id: 'em_asunto', from: 'persona@empresa.mx', to: ['avisos@mail.likida.ai'], subject: 'Re: BAJA', attachments: [] })));
    expect(await r.json()).toMatchObject({ ok: true, campana: 'baja_sin_verificar', revision_manual: true });
    expect(suprimirMock).not.toHaveBeenCalled();
    expect(borradosCampana).toEqual([]);
  });
});

describe('F100 — la respuesta de campaña: quién la escribió se pregunta a Resend y nadie gasta la cuota de los demás', () => {
  const respuesta = (extra: Record<string, unknown> = {}) => evento({
    email_id: 'em_r', from: 'persona@empresa.mx', to: ['avisos@mail.likida.ai'], subject: 'Re: hola', text: undefined, attachments: [], ...extra,
  });
  const recibido = (r: RespSim) => stubHttp((url) => (url.includes('/emails/receiving/') ? r : { cuerpo: '{}' }));
  const llenarCubeta = async () => {
    const antes = prospectoCampana;
    prospectoCampana = '';
    for (let i = 0; i < 120; i++) await POST(pedir(respuesta({ email_id: `em_b${i}`, from: `basura${i}@otro.mx` })));
    prospectoCampana = antes; insertsCampana.length = 0;
  };

  it('el cuerpo y la autenticación salen del correo recibido: una BAJA escrita solo en el cuerpo se honra', async () => {
    recibido({ cuerpo: JSON.stringify({ text: 'BAJA por favor', html: null, authentication: { dmarc: 'pass' } }) });
    expect(await (await POST(pedir(respuesta()))).json()).toMatchObject({ campana: 'baja_registrada' });
    expect(suprimirMock).toHaveBeenCalledWith('persona@empresa.mx', expect.any(String));
  });

  it('si Resend tropieza, la respuesta se reintenta (503); una BAJA clara por su asunto no espera y queda por confirmar', async () => {
    recibido({ estado: 500, cuerpo: '' });
    expect((await POST(pedir(respuesta()))).status).toBe(503);
    expect(insertsCampana).toEqual([]);
    expect(await (await POST(pedir(respuesta({ subject: 'BAJA' })))).json()).toMatchObject({ campana: 'baja_sin_verificar' });
    expect(insertsCampana.map((i) => i.payload.tipo)).toEqual(['baja']);
  });

  it('si la llave no puede leer correos recibidos no se reintenta para siempre: queda por confirmar', async () => {
    recibido({ estado: 401, cuerpo: '{}' });
    expect(await (await POST(pedir(respuesta()))).json()).toMatchObject({ campana: 'respuesta_sin_verificar', revision_manual: true });
    // El cuerpo podía pedir la baja: queda marcado como no leído (pausa los envíos) y el operador recibe el aviso, no solo el registro.
    expect(insertsCampana.map((i) => i.payload.tipo)).toEqual(['ilegible']);
    const codigos = alertaMock.mock.calls.map((c) => ((c as unknown[])[1] as { codigo: string }).codigo);
    expect(codigos).toEqual(['correo_recibido_sin_permiso', 'campania_respuesta_ilegible']);
  });

  it('sin permiso de lectura y de alguien que no es prospecto: el operador también se entera', async () => {
    recibido({ estado: 403, cuerpo: '{}' }); prospectoCampana = '';
    expect(await (await POST(pedir(respuesta()))).json()).toMatchObject({ campana: 'respuesta_sin_prospecto' });
    expect(alertaMock).toHaveBeenCalledWith('correo_entrante.recibido_ilegible', expect.objectContaining({ codigo: 'correo_recibido_sin_permiso' }), expect.anything());
  });

  it('un solo remitente no agota la cubeta de todos', async () => {
    recibido({ cuerpo: JSON.stringify({ authentication: { dmarc: 'pass' } }) });
    let negadas = 0;
    for (let i = 0; i < 200; i++) if ((await POST(pedir(respuesta({ email_id: `em_u${i}` })))).status === 429) negadas++;
    expect(negadas).toBe(190);
    expect((await POST(pedir(respuesta({ from: 'otra@empresa.mx' })))).status).toBe(200);
  });

  it('con la cubeta común agotada, un prospecto todavía cabe y un desconocido recibe 429', async () => {
    recibido({ cuerpo: JSON.stringify({ authentication: { dmarc: 'pass' } }) });
    await llenarCubeta();
    expect(await (await POST(pedir(respuesta()))).json()).toMatchObject({ campana: 'respuesta_registrada' });
    prospectoCampana = '';
    expect((await POST(pedir(respuesta({ from: 'nadie@otro.mx' })))).status).toBe(429);
  });

  it('la BAJA de un prospecto no se pierde aunque ya no quede cupo', async () => {
    recibido({ cuerpo: '{}' });
    for (let i = 0; i < 10; i++) await POST(pedir(respuesta({ email_id: `em_p${i}` })));
    insertsCampana.length = 0;
    const r = await POST(pedir(respuesta({ email_id: 'em_ultima', subject: 'BAJA' })));
    expect(r.status).toBe(200);
    expect(insertsCampana).toEqual([{ tabla: 'correo_respuesta_pendiente', payload: expect.objectContaining({ correo: 'persona@empresa.mx', tipo: 'baja' }) }]);
  });
});

describe('la firma se verifica ANTES de leer nada del cuerpo', () => {
  it('sin firma, 401', async () => {
    // Este endpoint es un POST sin autenticar y lo que dispara mete una factura
    // con su RFC y su monto a la contabilidad de un cliente.
    const r = await POST(pedir(evento(), { firmar: false }));
    expect(r.status).toBe(401);
    expect(tablasTocadas, 'no debió tocar la base').toEqual([]);
  });

  it('sin secreto configurado, 401 — no se confía por omisión', async () => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(401);
    expect(tablasTocadas).toEqual([]);
  });

  it('CT-SEG-11: cada rechazo por firma deja evento con el MOTIVO corto y una firma válida no deja ninguno', async () => {
    firmasInvalidas.length = 0;
    await POST(pedir(evento(), { firmar: false }));
    expect(firmasInvalidas).toEqual(['faltan_cabeceras']);
    firmasInvalidas.length = 0;
    await POST(pedir(evento()));
    expect(firmasInvalidas).toEqual([]);
  });

  it('el cuerpo del rechazo NO dice qué falló', async () => {
    // Distinguir "firma inválida" de "fuera de tiempo" le enseñaría a quien lo
    // intenta cómo ajustar su siguiente prueba.
    const t = await (await POST(pedir(evento(), { firmar: false }))).text();
    expect(t).not.toMatch(/tiempo|timestamp|secreto/i);
  });

  it('una firma vieja se rechaza', async () => {
    const r = await POST(pedir(evento(), { ts: Date.now() - 60 * 60_000 }));
    expect(r.status).toBe(401);
  });
});

describe('la flota sale del DESTINATARIO, nunca del remitente', () => {
  it('con buzón válido resuelve y procesa', async () => {
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, guardadas: 1 });
  });

  it('un remitente que se hace pasar por otra flota NO cambia nada', async () => {
    // El `from` se falsifica en dos líneas; el token del destinatario no.
    const r = await POST(pedir(evento({ from: `f-${TOKEN}@mail.likida.ai`, to: ['otro@ajeno.com'] })));
    expect(await r.json()).toMatchObject({ ignorado: 'sin_buzon' });
  });

  it('encuentra el buzón cuando va en COPIA (un reenvío)', async () => {
    const r = await POST(pedir(evento({ to: ['contador@flota.com'], cc: [`f-${TOKEN}@mail.likida.ai`] })));
    expect(await r.json()).toMatchObject({ ok: true });
  });

  it('A37-S09-07: dos buzones de flota en To/CC se registran como AMBIGUO, no como «sin buzón»', async () => {
    const otro = 'f-' + 'b'.repeat(TOKEN.length) + '@mail.likida.ai';
    vi.mocked(logger.warn).mockClear();
    const r = await POST(pedir(evento({ to: [`f-${TOKEN}@mail.likida.ai`], cc: [otro] })));
    expect(r.status).toBe(200);
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.buzon_ambiguo', expect.objectContaining({ buzones: 2 }));
    expect(logger.warn).not.toHaveBeenCalledWith('correo_entrante.sin_buzon', expect.anything());
  });

  it('un token que no corresponde a nadie se ignora sin reintentar', async () => {
    flotaDevuelta = null;
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ignorado: 'buzon_desconocido' });
  });

  it('si NO SE PUDO LEER la flota, 503 para que Resend reintente', async () => {
    // Aquí el correo era válido y se perdería: este sí es un fallo nuestro.
    errorFlota = { message: 'red caída' };
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(503);
  });
});

describe('idempotencia: un reintento no duplica la factura', () => {
  it('el segundo intento del MISMO correo se ignora con 200', async () => {
    correosRegistrados.add('em_1');
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ignorado: 'ya_procesado' });
  });

  it('si no se pudo REGISTRAR el correo, 503 — procesar sin marcar duplica', async () => {
    errorDedup = { code: '08006', message: 'conexión perdida' };
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(503);
  });

  it('se registra ANTES de procesar', async () => {
    await POST(pedir(evento()));
    expect(rpcs.indexOf('reclamar_correo')).toBeGreaterThan(-1);
    expect(tablasTocadas.indexOf('tenant')).toBeGreaterThan(-1);
  });

  it('sin llave del canal, 503 SIN consumir el correo', async () => {
    // Si se registrara antes de comprobar la llave, el reintento de Resend
    // chocaría con la llave primaria y saldría "ya_procesado" sin haber
    // guardado nada — el CFDI se perdería para siempre.
    delete process.env.RESEND_API_KEY;
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(503);
    expect(rpcs).not.toContain('reclamar_correo');
  });
});

describe('los adjuntos', () => {
  it('un correo SIN adjuntos no es un error — es un humano diciendo gracias', async () => {
    const r = await POST(pedir(evento({ attachments: [] })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ignorado: 'sin_adjuntos' });
  });

  it('ignora tipos que no sabemos leer', async () => {
    const r = await POST(pedir(evento({ attachments: [{ id: 'a', filename: 'foto.jpg' }] })));
    expect(await r.json()).toMatchObject({ ignorado: 'sin_adjuntos' });
  });

  it('un adjunto CORRUPTO no tumba a los demás', async () => {
    // Un correo con varias facturas donde una viene ilegible debe guardar el
    // resto. (El caso "la descarga se cayó" ya no termina aquí: es transitorio
    // y sale por 503 — ver el bloque de la descarga caída, abajo.)
    stubHttp((url) => {
      if (url.includes('att_malo')) return { cuerpo: JSON.stringify({ download_url: 'https://x/malo' }) };
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      if (url.includes('/malo')) return { cuerpo: 'no soy un xml' };
      return { cuerpo: '<Comprobante/>' };
    });
    const r = await POST(pedir(evento({
      attachments: [
        { id: 'att_malo', filename: 'a.xml' },
        { id: 'att_bueno', filename: 'b.xml' },
      ],
    })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ guardadas: 1, ignoradas: 1 });
  });

  it('un XML que no es CFDI se cuenta como ignorado, no como guardado', async () => {
    stubHttp((url) => {
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      return { cuerpo: '<otraCosa/>' };
    });
    const r = await POST(pedir(evento()));
    expect(await r.json()).toMatchObject({ guardadas: 0, ignoradas: 1 });
  });
});

describe('0530 — PDF y zip entran al buzón, con su propio tope', () => {
  const adjuntos = (...n: string[]) => ({ attachments: n.map((filename, i) => ({ id: `att_${i}`, filename })) });
  const stub = (cuerpoDe: (url: string) => RespSim) => stubHttp((url) => {
    const m = url.match(/att_(\d)/);
    if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: `https://x/d${m ? m[1] : '0'}` }) };
    return cuerpoDe(url);
  });

  it('un PDF y un zip ya no se descartan por extensión: llegan a la ingesta como BYTES', async () => {
    stub(() => ({ bytes: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0xff, 0xfe]) }));
    const r = await POST(pedir(evento(adjuntos('a.pdf', 'b.zip'))));
    expect(r.status).toBe(200);
    expect(recibidosPorIngesta.map((x) => [x.nombre, x.bytes])).toEqual([['a.pdf', 6], ['b.zip', 6]]);
  });

  it('un PDF de 8 MB pasa (el tope de pdf/zip es 12 MB); un XML de 8 MB no (el suyo sigue en 4 MB)', async () => {
    stub(() => ({ bytes: new Uint8Array(8 * 1024 * 1024), headers: { 'content-length': String(8 * 1024 * 1024) } }));
    const r = await POST(pedir(evento(adjuntos('grande.pdf', 'grande.xml'))));
    expect(r.status).toBe(200);
    expect(recibidosPorIngesta.map((x) => x.nombre)).toEqual(['grande.pdf']);
    expect(await r.json()).toMatchObject({ ignoradas: 2 });
  });

  it('el total del correo está acotado (30 MB): el adjunto que lo pasa se ignora, no se materializa', async () => {
    stub(() => ({ bytes: new Uint8Array(11 * 1024 * 1024) }));
    await POST(pedir(evento(adjuntos('1.zip', '2.zip', '3.zip', '4.zip'))));
    expect(recibidosPorIngesta).toHaveLength(2);
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.correo_gigante', expect.anything());
  });

  it('un fallo TRANSITORIO de la ingesta (base, visión) = 503 y el correo se libera para reintentar', async () => {
    stub(() => ({ cuerpo: '<Comprobante/>' }));
    caidasDeIngesta = 1;
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(503);
    expect(borrados).toEqual(['em_1']);
  });

  it('la respuesta trae el desglose nuevo (duplicadas, revisión, rechazadas) además de guardadas e ignoradas', async () => {
    const r = await POST(pedir(evento()));
    expect(await r.json()).toMatchObject({ ok: true, guardadas: 1, ignoradas: 0, duplicadas: 0, revision: 0, rechazadas: 0 });
  });
});

describe('el tope de tamaño del adjunto (4 MB, el mismo del panel)', () => {
  it('un adjunto que DECLARA más del tope se ignora por tamaño y los demás siguen', async () => {
    // El corte por `content-length` declarado evita materializar el cuerpo.
    stubHttp((url) => {
      if (url.includes('att_gordo')) return { cuerpo: JSON.stringify({ download_url: 'https://x/gordo' }) };
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      if (url.includes('/gordo')) {
        return { cuerpo: '<Comprobante/>', headers: { 'content-length': String(5 * 1024 * 1024) } };
      }
      return { cuerpo: '<Comprobante/>' };
    });
    const r = await POST(pedir(evento({
      attachments: [
        { id: 'att_gordo', filename: 'estado enorme.xml' },
        { id: 'att_bueno', filename: 'factura.xml' },
      ],
    })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ guardadas: 1, ignoradas: 1 });
    // Fallo PERMANENTE: el correo queda consumido, no se libera nada.
    expect(borrados).toEqual([]);
    // Y el descarte es VISIBLE en el log, con nombre saneado y tamaño.
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.adjunto_gigante', expect.objectContaining({
      archivo: 'estado enorme.xml',
      bytes: 5 * 1024 * 1024,
    }));
  });

  it('un chunked que no declara tamaño se corta por el largo real leído', async () => {
    // Una transferencia chunked no trae content-length: `httpsPublico` corta la conexión en vuelo al pasarse
    // del tope (igual que antes hacía el doble chequeo de `leerCuerpo`, api/v1/_escritura.ts).
    stubHttp((url) => {
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      return { cuerpo: '<Comprobante/>' + 'x'.repeat(4 * 1024 * 1024) };
    });
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ guardadas: 0, ignoradas: 1 });
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.adjunto_gigante', expect.anything());
  });
});

describe('una descarga caída NO consume el correo (F6)', () => {
  const fetchCaido = () => stubHttp((url) => {
    if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
    return { estado: 500, cuerpo: 'resend caído' };
  });

  it('descarga caída → 503 y el claim de correo se libera', async () => {
    // Con la fila puesta, el reintento de Resend saldría "ya_procesado" sin
    // haber guardado nada y ese CFDI no volvería jamás.
    fetchCaido();
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(503);
    expect(borrados).toEqual(['em_1']);
  });

  it('el reintento posterior procesa el correo completo', async () => {
    fetchCaido();
    expect((await POST(pedir(evento()))).status).toBe(503);
    // El reintento de Resend, ya con la red viva: la fila quedó liberada, así
    // que el insert de idempotencia entra de nuevo y el CFDI se guarda.
    stubHttp((url) => {
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      return { cuerpo: '<Comprobante/>' };
    });
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, guardadas: 1 });
  });

  it('contenido basura → 200 ignorado y el correo SÍ queda consumido', async () => {
    // Reintentar un XML que no es CFDI trae el mismo XML: permanente.
    stubHttp((url) => {
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      return { cuerpo: '<otraCosa/>' };
    });
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ guardadas: 0, ignoradas: 1 });
    expect(borrados).toEqual([]);
    // La prueba de que quedó consumido: el mismo correo otra vez es un repetido.
    const r2 = await POST(pedir(evento()));
    expect(await r2.json()).toMatchObject({ ignorado: 'ya_procesado' });
  });

  it('si unos entraron y otro se cayó, TAMBIÉN 503 — el unique por uuid vuelve inofensivo el reintento', async () => {
    // `factura_proveedor` tiene unique(tenant_id, cfdi_uuid) (mig. 0091) y
    // `guardarFacturaProveedor` convierte ese choque en `duplicada`: en el
    // reintento los ya guardados rebotan sin segunda fila y los caídos entran.
    stubHttp((url) => {
      if (url.includes('att_caido')) return { cuerpo: JSON.stringify({ download_url: 'https://x/caido' }) };
      if (url.includes('/attachments/')) return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      if (url.includes('/caido')) return { estado: 500, cuerpo: 'resend caído' };
      return { cuerpo: '<Comprobante/>' };
    });
    const r = await POST(pedir(evento({
      attachments: [
        { id: 'att_bueno', filename: 'a.xml' },
        { id: 'att_caido', filename: 'b.xml' },
      ],
    })));
    expect(r.status).toBe(503);
    expect(borrados).toEqual(['em_1']);
  });

  it('si finalizar el claim falla, 503 igual y log fuerte', async () => {
    fetchCaido();
    errorBorrado = { message: 'conexión perdida' };
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(503);
    expect(borrados).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith('correo_entrante.finalizar_claim', expect.objectContaining({ emailId: 'em_1' }));
  });
});

describe('eventos que no son nuestros', () => {
  it('otro tipo de evento se ignora', async () => {
    const r = await POST(pedir({ type: 'email.delivered', data: {} }));
    expect(await r.json()).toMatchObject({ ignorado: 'otro_evento' });
  });

  it('un evento sin email_id se ignora', async () => {
    const r = await POST(pedir({ type: 'email.received', data: {} }));
    expect(await r.json()).toMatchObject({ ignorado: 'sin_id' });
  });
});

describe('el kill switch de agente:proveedores (0110) — Fase 1 del blueprint', () => {
  it('APAGADO: 503 sin consumir el correo — Resend reintenta y el CFDI vuelve al encender', async () => {
    // 503 y NO 200 a propósito (al revés que facturar/cola): un 200 le diría
    // a Resend que no reintente y ese CFDI se perdería para siempre.
    interruptorResp = { data: { apagado: true }, error: null };
    const r = await POST(pedir(evento()));

    expect(r.status).toBe(503);
    expect(tablasTocadas, 'el correo NO debe quedar consumido').not.toContain('correo_procesado');
    expect(correosRegistrados.size).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith('correo_entrante.saltado',
      expect.objectContaining({ emailId: 'em_1', interruptor: 'agente:proveedores' }));
  });

  it('FAIL-CLOSED de verdad: la LECTURA del interruptor falla y tampoco se procesa', async () => {
    // El módulo `interruptores` es el REAL: el error por valor se convierte en
    // apagado con grito en el log. Si alguien lo "normaliza" al patrón del
    // resto del repo (error = encendido), esta prueba cae.
    interruptorResp = { data: null, error: { message: 'fetch failed' } };
    const r = await POST(pedir(evento()));

    expect(r.status).toBe(503);
    expect(correosRegistrados.size).toBe(0);
    expect(logger.error).toHaveBeenCalledWith('interruptores.lectura_fallo',
      expect.objectContaining({ interruptor: 'agente:proveedores' }));
  });

  it('apagado, un correo SIN adjuntos procesables sigue saliendo 200: no hay nada que perder', async () => {
    interruptorResp = { data: { apagado: true }, error: null };
    const r = await POST(pedir(evento({ attachments: [] })));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ignorado: 'sin_adjuntos' });
  });
});

describe('A37-TRANSVERSAL-05 — el buzón de facturas de proveedor bajo el perfil cinco_agentes (módulo en stand-by)', () => {
  it('con perfil: 200 ignorado, SIN consumir el correo ni tocar la ingesta', async () => {
    perfilDevuelto = 'cinco_agentes';
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ignorado: 'modulo_no_incluido' });
    expect(correosRegistrados.size).toBe(0);
    expect(rpcs).not.toContain('reclamar_correo');
    expect(recibidosPorIngesta).toHaveLength(0);
  });

  it('sin perfil: procesa como siempre', async () => {
    const r = await POST(pedir(evento()));
    expect(r.status).toBe(200);
    expect(recibidosPorIngesta).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// EL PRESUPUESTO DE TIEMPO DE LAS DESCARGAS (23-ago-2026)
//
// Las dos peticiones a Resend (ahora por `httpsPublico`, antes `fetch`) no
// tenían timeout. Un proveedor que acepta la conexión y CALLA dejaba la
// función esperando hasta que la mataba la plataforma — y ahí está el daño
// real: al morir no corre el `delete` que libera la fila de dedup, el correo
// queda marcado como procesado sin haberlo sido, y el reintento de Resend sale
// por "ya_procesado". El CFDI se pierde para siempre, en silencio.
//
// `httpsPublico` recibe un `timeoutMs` (el presupuesto que queda de la
// corrida, `restanteMs()`) y es el propio `httpsPublico` quien corta la
// conexión al vencer (ver `https_publico_tls.test.ts`); aquí solo se prueba
// que la ruta SÍ pasa un presupuesto finito —no infinito— y que una descarga
// que se interrumpe (red, timeout) no se lleva el CFDI por delante.
// ═══════════════════════════════════════════════════════════════════════════
describe('una descarga que se cuelga no se lleva el CFDI por delante', () => {
  it('se pasa un presupuesto de tiempo finito (no infinito) a la descarga de metadatos de Resend', async () => {
    let timeoutRecibido: number | undefined;
    stubHttp((url, timeoutMs) => {
      if (url.includes('/attachments/')) {
        timeoutRecibido = timeoutMs;
        return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      }
      return { cuerpo: '<Comprobante/>' };
    });
    await POST(pedir(evento()));
    expect(timeoutRecibido).toBeGreaterThan(0);
    expect(timeoutRecibido).toBeLessThanOrEqual(8_000);
  });

  it('si la descarga se INTERRUMPE (red, timeout), el correo NO queda consumido: 503', async () => {
    // Simula lo que hace el timeout interno de `httpsPublico` al vencer.
    stubHttp((url) => {
      if (url.includes('/attachments/')) {
        return { cuerpo: JSON.stringify({ download_url: 'https://x/y' }) };
      }
      return { lanzar: true };
    });
    const r = await POST(pedir(evento()));
    // 503 y no 200: Resend tiene que volver a entregarlo.
    expect(r.status).toBe(503);
  });
});


describe('A37-S09-03/04 — adjuntos descartados con rastro, tope y descarga en pool', () => {
  const adjuntos = (...n: string[]) => ({ attachments: n.map((filename, i) => ({ id: `att_${i}`, filename })) });

  it('A37-S09-03: un adjunto gigante deja una recepción rechazada visible (no solo un warn)', async () => {
    stubHttp((url) => url.includes('/attachments/')
      ? { cuerpo: JSON.stringify({ download_url: 'https://x/g' }) }
      : { bytes: new Uint8Array(5 * 1024 * 1024), headers: { 'content-length': String(5 * 1024 * 1024) } });
    const r = await POST(pedir(evento(adjuntos('mensual.xml'))));
    expect(r.status).toBe(200);
    expect(descartesRegistrados).toHaveLength(1);
    expect(descartesRegistrados[0]).toMatchObject({ nombre: 'mensual.xml' });
    expect(descartesRegistrados[0].motivo).toMatch(/demasiado grande/);
  });

  it('A37-S09-03: un adjunto sin id deja rastro rechazado', async () => {
    const r = await POST(pedir(evento({ attachments: [{ filename: 'sin_id.xml' }] })));
    expect(r.status).toBe(200);
    expect(descartesRegistrados.map((d) => d.nombre)).toEqual(['sin_id.xml']);
  });

  it('A37-S09-03: si no se puede anotar el descarte, 503 (no se da por procesado un correo sin rastro)', async () => {
    fallaRegistroDescarte = true;
    const r = await POST(pedir(evento({ attachments: [{ filename: 'sin_id.xml' }] })));
    expect(r.status).toBe(503);
    expect(borrados).toEqual(['em_1']);
  });

  it('A37-S09-04: más adjuntos que el tope → se procesan los primeros 60 y el resto queda rechazado con rastro', async () => {
    stubHttp((url) => url.includes('/attachments/')
      ? { cuerpo: JSON.stringify({ download_url: 'https://x/d' }) } : { cuerpo: '<Comprobante/>' });
    const nombres = Array.from({ length: 70 }, (_, i) => `f${i}.xml`);
    const r = await POST(pedir(evento(adjuntos(...nombres))));
    expect(r.status).toBe(200);
    expect(recibidosPorIngesta).toHaveLength(60);
    expect(recibidosPorIngesta[0].nombre).toBe('f0.xml');
    expect(recibidosPorIngesta[59].nombre).toBe('f59.xml');
    expect(descartesRegistrados).toHaveLength(1);
    expect(descartesRegistrados[0].nombre).toBe('(+10 adjuntos omitidos)');
  });

  it('A37-S09-04: la descarga va en pool de 4 (no serial) y conserva el orden del correo', async () => {
    let enVuelo = 0; let maximo = 0;
    vi.mocked(httpsPublico).mockImplementation(async (p: PeticionSim) => {
      enVuelo++; maximo = Math.max(maximo, enVuelo);
      await new Promise((res) => setTimeout(res, 5));
      enVuelo--;
      if (p.url.includes('/attachments/')) {
        return { estado: 200, cuerpo: JSON.stringify({ download_url: 'https://x/d' }), bytes: new Uint8Array(0), encabezados: {} };
      }
      return { estado: 200, cuerpo: '<Comprobante/>', bytes: new TextEncoder().encode('<Comprobante/>'), encabezados: {} };
    });
    const nombres = Array.from({ length: 12 }, (_, i) => `p${i}.xml`);
    const r = await POST(pedir(evento(adjuntos(...nombres))));
    expect(r.status).toBe(200);
    expect(maximo).toBeGreaterThan(1);
    expect(maximo).toBeLessThanOrEqual(4);
    expect(recibidosPorIngesta.map((x) => x.nombre)).toEqual(nombres);
  });
});
