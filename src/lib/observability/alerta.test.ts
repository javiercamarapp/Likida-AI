import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// Auditoría 4, D1 · El canal de alerta al operador del sistema.
//
// Lo que estas pruebas fijan es el CONTRATO del canal, no el correo bonito:
//
//   1. Sin `ALERTA_EMAIL` no se manda nada y NO es un error — es un canal
//      opcional, como Sentry sin DSN.
//   2. Con ella, la misma alerta abierta sale ya, a la hora, a las 6 h y luego
//      cada 24 h. Un cron horario que falla siempre mandaba 24 correos iguales
//      al día, que es cómo se enseña a ignorar el canal.
//   3. Un fallo del envío NUNCA propaga al cron que estaba avisando.
//
// `enviarCorreo` se mockea: aquí se prueba el canal, no Resend.
// ═══════════════════════════════════════════════════════════════════════════

const enviarCorreo = vi.fn();
const correoConfigurado = vi.fn(() => true);
vi.mock('@/lib/correo/enviar', () => ({
  enviarCorreo: (...a: unknown[]) => enviarCorreo(...a),
  correoConfigurado: () => correoConfigurado(),
}));

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
// `redactarTexto` de a mentiras pero con la forma real: lo que se prueba es que
// alerta.ts PASA el detalle por el redactor, no el redactor mismo (ese tiene
// sus pruebas en logger.test.ts).
vi.mock('@/lib/logger', () => ({
  logger,
  redactarTexto: (s: string) => s.replace(/\b\d{10}\b/g, '[TEL]'),
}));

type Correo = { asunto: string; titulo?: string; datos?: Array<[string, string]> };

async function cargar() {
  // Módulo fresco por prueba: el rate limit y el "avisado una vez" viven en
  // memoria del módulo, y una prueba no debe heredar el estado de otra.
  vi.resetModules();
  return import('./alerta');
}

beforeEach(() => {
  enviarCorreo.mockReset().mockResolvedValue({ ok: true, id: 'correo-1' });
  correoConfigurado.mockReset().mockReturnValue(true);
  logger.info.mockClear();
  logger.warn.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('alertaConfigurada', () => {
  it('false sin ALERTA_EMAIL, aunque el correo esté listo', async () => {
    // Vacía explícita: así la prueba no depende de lo que traiga la shell.
    vi.stubEnv('ALERTA_EMAIL', '');
    const { alertaConfigurada } = await cargar();
    expect(alertaConfigurada()).toBe(false);
  });

  it('false con ALERTA_EMAIL pero sin Resend: la alerta no tendría por dónde salir', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    correoConfigurado.mockReturnValue(false);
    const { alertaConfigurada } = await cargar();
    expect(alertaConfigurada()).toBe(false);
  });

  it('true con las dos piezas', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertaConfigurada } = await cargar();
    expect(alertaConfigurada()).toBe(true);
  });
});

describe('alertarOperador — sin ALERTA_EMAIL', () => {
  it('no manda nada, no lanza, y lo dice UNA vez a nivel info', async () => {
    vi.stubEnv('ALERTA_EMAIL', '');
    const { alertarOperador } = await cargar();

    await expect(alertarOperador('cron.purgar', { error: 'x' })).resolves.toBe(false);
    await alertarOperador('cron.purgar', { error: 'x' });

    expect(enviarCorreo).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    const sinConfigurar = logger.info.mock.calls.filter((c) => c[0] === 'alerta.sin_configurar');
    expect(sinConfigurar).toHaveLength(1);
  });
});

describe('alertarOperador — devuelve si el aviso SALIÓ (M5, ronda 19)', () => {
  it('true si el correo salió; false si el piso lo descarta, si el envío se rechaza o si no hay canal', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador } = await cargar();
    expect(await alertarOperador('guardia.x', { codigo: 'a' })).toBe(true);
    expect(await alertarOperador('guardia.x', { codigo: 'a' })).toBe(false); // piso de una hora
    enviarCorreo.mockResolvedValueOnce({ ok: false, motivo: 'rechazado' });
    expect(await alertarOperador('guardia.y', { codigo: 'b' })).toBe(false);
  });
});

describe('alertarOperador — el piso de una hora por evento', () => {
  it('manda la primera; la segunda del MISMO evento dentro de la hora NO', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador } = await cargar();

    await alertarOperador('cron.purgar', { error: 'relation does not exist', codigo: '42P01' });
    await alertarOperador('cron.purgar', { error: 'relation does not exist', codigo: '42P01' });

    expect(enviarCorreo).toHaveBeenCalledTimes(1);
    expect(enviarCorreo.mock.calls[0][0]).toBe('javier@likida.ai');
    expect((enviarCorreo.mock.calls[0][1] as Correo).asunto).toBe('[Likida] Falló cron.purgar');
  });

  it('pasada la hora, el mismo evento vuelve a avisar', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-14T09:00:00Z'));
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador, PISO_ALERTA_MS } = await cargar();

    await alertarOperador('cron.purgar', { error: 'x' });
    vi.setSystemTime(new Date(Date.now() + PISO_ALERTA_MS + 1));
    await alertarOperador('cron.purgar', { error: 'x' });

    expect(enviarCorreo).toHaveBeenCalledTimes(2);
  });

  it('eventos DISTINTOS no comparten el piso: cada cron tiene su propio canal', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador } = await cargar();

    await alertarOperador('cron.purgar', { error: 'x' });
    await alertarOperador('cron.facturar', { error: 'y' });

    expect(enviarCorreo).toHaveBeenCalledTimes(2);
  });
});

describe('la misma alerta abierta se espacia: 1 h, 6 h, 24 h', () => {
  const H = 3_600_000;
  const correr = async (horas: number[], texto: (i: number) => string = () => 'x') => {
    vi.useFakeTimers();
    vi.stubEnv('ALERTA_EMAIL', 'operador@example.com');
    const { alertarOperador } = await cargar();
    const t0 = Date.parse('2026-08-14T09:00:00Z');
    const salieron: number[] = [];
    for (const [i, h] of horas.entries()) {
      vi.setSystemTime(new Date(t0 + h * H));
      if (await alertarOperador('cron.ejemplo', { error: texto(i) })) salieron.push(h);
    }
    return salieron;
  };

  it('un cron horario que falla tres días manda 5 correos, no 73', async () => {
    expect(await correr(Array.from({ length: 73 }, (_, i) => i))).toEqual([0, 1, 7, 31, 55]);
  });
  it('un cron diario avisa todos los días aunque arranque unos minutos antes', async () => {
    expect(await correr([0, 23.95, 47.9, 71.85, 95.8])).toEqual([0, 23.95, 47.9, 71.85, 95.8]);
  });
  it('si el error cambia, avisa de inmediato; si solo cambian milisegundos o ids, no', async () => {
    expect(await correr([0, 1, 2, 2.1, 2.2], (i) => (i < 3 ? `tardó ${1200 + i}ms en req-a${i}f` : 'permiso denegado'))).toEqual([0, 1, 2.1]);
  });
  it('si dejó de fallar un rato y vuelve, avisa de inmediato y la escalera empieza de nuevo', async () => {
    // Falla 0-3 h, sana 4 y 5, vuelve a las 6: es otro incidente aunque el siguiente peldaño fuera a las 7.
    expect(await correr([0, 1, 2, 3, 6, 6.5, 7])).toEqual([0, 1, 6, 7]);
  });
  it('un error que cambia de texto en cada llamada se detiene en cinco por hora; incidentes distintos no se estorban', async () => {
    const letras = 'abcdefghij'.split('');
    expect(await correr(letras.map((_, i) => i * 0.01), (i) => `falla ${letras[i]}`)).toHaveLength(5);
    const { alertarOperador } = await cargar();
    let n = 0;
    for (let i = 0; i < 8; i++) if (await alertarOperador('cron.ejemplo', { error: 'x', viaje: `10000000-0000-4000-8000-00000000000${i}` })) n++;
    expect(n).toBe(8);
  });
  it('dos avisos de la misma corrida no hacen creer que se repite cada minuto', async () => {
    expect(await correr([0, 0.01, 1, 1.01, 2, 2.01, 3])).toEqual([0, 1]);
  });
});

describe('alertarOperador — el canal nunca tumba al cron', () => {
  it('si enviarCorreo revienta, no propaga: queda un warn y se sigue', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    enviarCorreo.mockRejectedValue(new Error('fetch failed'));
    const { alertarOperador } = await cargar();

    await expect(alertarOperador('cron.escalar', { error: 'x' })).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('alerta.fallo', expect.objectContaining({ evento: 'cron.escalar' }));
  });

  it('si Resend rechaza (resultado !ok), queda constancia sin lanzar', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    enviarCorreo.mockResolvedValue({ ok: false, motivo: 'rechazado', detalle: 'HTTP 422' });
    const { alertarOperador } = await cargar();

    await expect(alertarOperador('cron.escalar', { error: 'x' })).resolves.toBe(false);
    expect(logger.warn).toHaveBeenCalledWith('alerta.no_salio', expect.objectContaining({ motivo: 'rechazado' }));
  });
});

describe('alertarOperador — el detalle viaja redactado', () => {
  it('un teléfono en el detalle no llega crudo a Resend', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador } = await cargar();

    await alertarOperador('cron.escalar', { error: 'no se pudo avisar al 9993700779' });

    const correo = enviarCorreo.mock.calls[0][1] as Correo;
    const datos = JSON.stringify(correo.datos);
    expect(datos).not.toContain('9993700779');
    expect(datos).toContain('[TEL]');
  });
});

// AUDITORÍA PROD (22-ago-2026), RES-17: el piso de una hora vivía en un Map
// por instancia. Con N instancias calientes, N correos iguales por hora. Ahora
// la decisión es un solo EVAL en Upstash —atómico y compartido— y el Map es el
// respaldo cuando Redis no contesta.
describe('alertarOperador — el piso vive en Redis, compartido entre instancias', () => {
  function redisFalso(decidir: typeof import('./alerta').decidirAlerta) {
    const llaves = new Map<string, import('./alerta').EstadoAlerta>();
    return vi.fn(async (_url: string, init: RequestInit) => {
      const [verbo, script, n, llave, ahora] = JSON.parse(String(init.body)) as [string, string, number, string, string];
      expect(verbo).toBe('EVAL'); expect(n).toBe(1); expect(script).toContain('PEXPIRE');
      const { sale, estado } = decidir(llaves.get(llave) ?? null, Number(ahora));
      llaves.set(llave, estado);
      return new Response(JSON.stringify({ result: sale ? 1 : 0 }), { status: 200 });
    });
  }

  it('dos "instancias" (módulos frescos) con el mismo evento: sale UN correo', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://fake.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok');
    const a = await cargar();
    const fn = redisFalso(a.decidirAlerta);
    vi.stubGlobal('fetch', fn);

    await a.alertarOperador('cron.purgar', { error: 'x' });
    const b = await cargar(); // otra instancia: Map vacío
    await b.alertarOperador('cron.purgar', { error: 'x' });

    expect(enviarCorreo).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(2);
    const cmd = JSON.parse(String((fn.mock.calls[0] as [string, RequestInit])[1].body)) as unknown[];
    expect(cmd[3]).toMatch(/^likida:alerta:esc:cron\.purgar\|/);
  });

  it('si Redis no contesta, cae al Map local y el correo sale igual (nunca silencio, nunca lanza)', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://fake.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('fetch failed'); }));
    const { alertarOperador } = await cargar();

    await alertarOperador('cron.purgar', { error: 'x' });
    await alertarOperador('cron.purgar', { error: 'x' });

    expect(enviarCorreo).toHaveBeenCalledTimes(1); // el Map sigue poniendo el piso
    expect(logger.warn).toHaveBeenCalledWith('alerta.piso_redis_fallo', expect.objectContaining({ evento: 'cron.purgar' }));
  });

  it('sin credenciales no toca la red: el piso es el Map de siempre', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
    const fn = vi.fn();
    vi.stubGlobal('fetch', fn);
    const { alertarOperador } = await cargar();
    await alertarOperador('cron.purgar', { error: 'x' });
    expect(fn).not.toHaveBeenCalled();
    expect(enviarCorreo).toHaveBeenCalledTimes(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA PROD (29-ago-2026) — `alertarHuecoConfiguracion`: el canal para un
// hueco de configuración YA DECLARADO por el propio proceso (no una
// regresión). Fija el defecto que costó ocho correos "Urgente" en doce horas:
// `descarga-sat` sin LIKIDA_SAT_PROVEEDOR mandaba `alertarOperador(...)` en
// cada ping de `/api/health`, con el piso de una hora de siempre.
// ═══════════════════════════════════════════════════════════════════════════
describe('alertarHuecoConfiguracion — el piso es de días, no de una hora', () => {
  it('manda la primera; la segunda del MISMO motivo, minutos después, NO', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion } = await cargar();
    const motivo = 'La descarga masiva no está configurada: falta LIKIDA_SAT_PROVEEDOR en el servidor.';

    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, { cron: 'descarga-sat' });
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, { cron: 'descarga-sat' });

    expect(enviarCorreo).toHaveBeenCalledTimes(1);
    const correo = enviarCorreo.mock.calls[0][1] as Correo & { tono?: string };
    expect(correo.asunto).toBe('[Likida] Configuración pendiente: cron.config_ausente:descarga-sat');
    expect(correo.tono).toBe('atencion');
  });

  it('pasado el piso de `alertarOperador` (una hora) el hueco SIGUE sin repetirse: el piso es más largo', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-29T09:00:00Z'));
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion, PISO_ALERTA_MS } = await cargar();
    const motivo = 'La descarga masiva no está configurada: falta LIKIDA_SAT_PROVEEDOR en el servidor.';

    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, {});
    // Ocho correos en doce horas es justo el ritmo que este piso corta: una
    // hora después (el piso viejo de `alertarOperador`) sigue sin repetirse.
    vi.setSystemTime(new Date(Date.now() + PISO_ALERTA_MS + 1));
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, {});

    expect(enviarCorreo).toHaveBeenCalledTimes(1);
  });

  it('pasado su propio piso (una semana) sí vuelve a avisar', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-29T09:00:00Z'));
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion, PISO_ALERTA_CONFIG_MS } = await cargar();
    const motivo = 'La descarga masiva no está configurada: falta LIKIDA_SAT_PROVEEDOR en el servidor.';

    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, {});
    vi.setSystemTime(new Date(Date.now() + PISO_ALERTA_CONFIG_MS + 1));
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, {});

    expect(enviarCorreo).toHaveBeenCalledTimes(2);
  });

  it('CT-DAT-12: 660 pings de /api/health = UNA sola ida a Redis por llave y piso (no una por ping)', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'tok');
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ result: 'OK' }) }));
    vi.stubGlobal('fetch', fetchMock);
    const { alertarHuecoConfiguracion } = await cargar();
    const motivo = 'falta LIKIDA_SAT_PROVEEDOR en el servidor.';
    for (let i = 0; i < 660; i++) await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', motivo, { cron: 'descarga-sat' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(enviarCorreo).toHaveBeenCalledTimes(1);
    // Otro hueco (otra llave) sí pregunta: el atajo es por llave, no global.
    await alertarHuecoConfiguracion('cron.config_ausente:peajes', 'falta otra variable', {});
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('el asunto dice «Configuración pendiente», nunca «Falló»: no es una falla (23-oct-2026)', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion } = await cargar();
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_PROVEEDOR', {});
    const correo = enviarCorreo.mock.calls[0][1] as Correo;
    expect(correo.asunto).toMatch(/Configuración pendiente/);
    expect(correo.asunto).not.toMatch(/Falló/);
    expect(correo.titulo).toMatch(/Configuración pendiente/);
  });

  it('un motivo que solo cambia en números/fechas (reintento 3 → 4, hora distinta) es el MISMO hueco: un solo aviso', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-20T09:00:00Z'));
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion } = await cargar();
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_PROVEEDOR (último intento 2026-10-20T09:00:00Z, 3 de 5)', {});
    vi.setSystemTime(new Date('2026-10-23T09:00:00Z'));
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_PROVEEDOR (último intento 2026-10-23T09:00:00Z, 4 de 5)', {});
    expect(enviarCorreo).toHaveBeenCalledTimes(1);
  });

  it('pero otra variable faltante con dígito (X_1 → X_2) SÍ es otro hueco', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion } = await cargar();
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_LLAVE_1', {});
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_LLAVE_2', {});
    expect(enviarCorreo).toHaveBeenCalledTimes(2);
  });

  it('si el motivo CAMBIA, es información nueva y avisa aunque el piso del motivo viejo siga vivo', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion } = await cargar();

    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_PROVEEDOR', {});
    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_URL', {});

    expect(enviarCorreo).toHaveBeenCalledTimes(2);
  });

  it('no comparte piso con `alertarOperador`: un hueco declarado no bloquea ni hereda el canal urgente', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador, alertarHuecoConfiguracion } = await cargar();

    await alertarHuecoConfiguracion('cron.config_ausente:descarga-sat', 'falta LIKIDA_SAT_PROVEEDOR', {});
    await alertarOperador('cron.estado_no_ok', { error: 'runner (fallo)' });

    expect(enviarCorreo).toHaveBeenCalledTimes(2);
    const asuntos = enviarCorreo.mock.calls.map((c) => (c[1] as Correo).asunto);
    expect(asuntos).toContain('[Likida] Falló cron.estado_no_ok');
    expect(asuntos).toContain('[Likida] Configuración pendiente: cron.config_ausente:descarga-sat');
  });

  it('sin ALERTA_EMAIL no manda nada y no lanza', async () => {
    vi.stubEnv('ALERTA_EMAIL', '');
    const { alertarHuecoConfiguracion } = await cargar();
    await expect(alertarHuecoConfiguracion('cron.config_ausente:x', 'no está configurado', {})).resolves.toBeUndefined();
    expect(enviarCorreo).not.toHaveBeenCalled();
  });

  it('el motivo viaja redactado, igual que el detalle', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarHuecoConfiguracion } = await cargar();
    await alertarHuecoConfiguracion('cron.config_ausente:x', 'no configurado, avisar al 9993700779', {});
    const correo = enviarCorreo.mock.calls[0][1] as Correo;
    expect(JSON.stringify(correo.datos)).not.toContain('9993700779');
  });
});

describe('alertarOperador — aviso informativo (no es una falla)', () => {
  it('con texto informativo el asunto no dice «Falló» y el tono es neutral; sin él sigue igual', async () => {
    vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
    const { alertarOperador } = await cargar();
    await alertarOperador('cron.vigilancia-normativa.hallazgos', { codigo: 'x' }, {
      asunto: '[Likida] Vigilancia normativa: 5 publicaciones del DOF o del SAT por revisar',
      titulo: '5 publicaciones por revisar', avance: 'No es una falla', parrafos: ['Lectura humana.'],
    });
    const correo = enviarCorreo.mock.calls[0][1] as Correo & { tono?: string };
    expect(correo.asunto).not.toMatch(/Falló/);
    expect(correo.tono).toBe('neutral');
    await alertarOperador('cron.purgar', { error: 'x' });
    const falla = enviarCorreo.mock.calls[1][1] as Correo & { tono?: string };
    expect(falla.asunto).toBe('[Likida] Falló cron.purgar');
    expect(falla.tono).toBe('urgente');
  });
});
