import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Sin perfiles de tenant (0770): este archivo prueba el cron de siempre. El filtro por perfil tiene
// su propia prueba (src/app/api/cron/perfil_crons.test.ts).
// `tenantsConPerfil` es un `vi.fn` (y no una flecha fija) para el bloque de abajo (AUDITORÍA A8,
// hallazgo 2): necesita poder devolver una flota con perfil en UNA prueba sin afectar a las demás.
const { tenantsConPerfil } = vi.hoisted(() => ({ tenantsConPerfil: vi.fn(async () => new Set<string>()) }));
vi.mock('@/lib/auth/perfil_tenant', () => ({
  tenantsConPerfilASaltar: async () => new Set<string>(),
  tenantsConPerfil: (...a: unknown[]) => tenantsConPerfil(...(a as [])),
}));

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 3, OP-C1 (CRÍTICO): este cron respondía 200 con un motor entero
// reventado — así acumuló ~216 corridas "verdes" mientras el embed roto de
// la 0075 tumbaba la escalación cada hora. Estas pruebas fijan el contrato:
// motor caído = 500 (la plataforma cuenta el cron como FALLIDO); los dos
// motores corren AUNQUE el primero truene.
// ═══════════════════════════════════════════════════════════════════════════

const escalarViajesSinAceptar = vi.fn();
const ejecutarCobranzaGlobal = vi.fn();

vi.mock('@/lib/likida/escalar_viaje', () => ({
  escalarViajesSinAceptar: (...a: unknown[]) => escalarViajesSinAceptar(...a),
  // ESC-3: el cron reparte su reloj entre los dos motores con esta constante.
  PLAZO_ESCALACION_MS: 40_000,
}));
// FASE 6: los relojes legales corren dentro de este cron. Aquí se doblan
// en cero para que las pruebas del reparto del reloj y los interruptores
// sigan midiendo SOLO a sus dos motores — los relojes tienen su propia
// suite (relojes_legales.test.ts).
// AUDITORÍA 24 (BE-7): son `vi.fn` para poder mirar el reloj que reciben y
// para colgar uno en la prueba del techo duro.
const avisarRelojesLegales = vi.fn(async (..._a: unknown[]) => ({ revisadas: 0, avisadas: 0, fallos: 0, cortadasPorReloj: 0 }));
const avisarVencimientos = vi.fn(async (..._a: unknown[]) => ({ candidatos: 0, avisados: 0, fallos: 0, cortadosPorReloj: 0 }));
vi.mock('@/lib/likida/relojes_legales', () => ({
  avisarRelojesLegales: (...a: unknown[]) => avisarRelojesLegales(...a),
  avisarVencimientos: (...a: unknown[]) => avisarVencimientos(...a),
}));
vi.mock('@/lib/likida/agentes/cobranza', () => ({
  ejecutarCobranzaGlobal: (...a: unknown[]) => ejecutarCobranzaGlobal(...a),
}));
// A19 (0229): el cuarto barrido — las reglas que la flota declaró. Se dobla en
// cero por lo mismo que los relojes: aquí se mide el reparto del reloj y los
// interruptores de los DOS motores, no el vigilante (que tiene su propia
// suite, reglas/vigilante.test.ts).
const correrOrquestadorVivo = vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ barrido: { flotas: 0, abiertas: 0, cerradas: 0, fallos: 0, cortadoPorReloj: false }, avisos: 'no_disponible', fallos: 0 }));
vi.mock('@/lib/likida/orquestador/correr_vivo', () => ({
  correrOrquestadorVivo: (...a: unknown[]) => correrOrquestadorVivo(...(a as [])),
}));
const vigilarReglas = vi.fn(async (): Promise<Record<string, unknown>> => ({ reglas: 0, disparadas: 0, avisos: 0, fallos: 0 }));
vi.mock('@/lib/likida/reglas/vigilante', () => ({
  vigilarReglas: (...a: unknown[]) => vigilarReglas(...(a as [])),
}));
// 19-oct-2026: el sexto barrido — `avisoHuerfanos` (primer emisor real). Se
// dobla en cero por lo mismo que reglas/orquestador: aquí se mide el reparto
// del reloj y los interruptores, no el motor (que tiene su propia suite,
// avisar_huerfanos.test.ts).
const avisarHuerfanosPendientes = vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ conPendientes: 0, avisados: 0, fallos: 0 }));
vi.mock('@/lib/likida/avisar_huerfanos', () => ({
  avisarHuerfanosPendientes: (...a: unknown[]) => avisarHuerfanosPendientes(...(a as [])),
}));
const escalarSlasVencidos = vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ vencidos: 0, escalados: 0, yaAvisados: 0, sinSalir: 0 }));
vi.mock('@/lib/likida/soporte-avisos', () => ({
  escalarSlasVencidos: (...a: unknown[]) => escalarSlasVencidos(...(a as [])),
}));
// 0323: el mismo cron horario hospeda el barrido durable de Cal.com para no
// sumar otra invocación facturable ni depender de reintentos del proveedor.
const ejecutarMantenimientoCalcom = vi.fn(async () => ({
  configured: true, completa: true, provisionado: false, revisadas: 0,
  cortadasPorReloj: 0,
  ledger: { configured: true, revisados: 0, recuperados: 0, restantes: 0 },
}));
vi.mock('@/lib/llm/saldo', () => ({ revisarSaldoIa: vi.fn(async () => ({ estado: 'ok', restanteUsd: 50 })) }));
vi.mock('@/lib/admin/calcom', () => ({
  ejecutarMantenimientoCalcom: (...a: unknown[]) => ejecutarMantenimientoCalcom(...(a as [])),
}));
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), excepcion: vi.fn(async () => {}) };
vi.mock('@/lib/logger', () => ({ logger }));

// El canal de alerta al operador (auditoría 4, D1) se mockea: aquí se prueba
// que el cron LO DISPARA al fallar, no el canal mismo (ese vive en
// observability/alerta.test.ts).
const alertarOperador = vi.fn(async () => {});
vi.mock('@/lib/observability/alerta', () => ({
  alertarOperador: (...a: unknown[]) => alertarOperador(...(a as [])),
}));

// El kill switch (0110). Default: sin fila = encendido (false) — así TODAS
// las pruebas existentes prueban de paso que sin interruptor el cron corre.
const estaApagado = vi.fn(async (nombre: string) => nombre === '__ninguno_apagado__');
/** AUDITORÍA 18 (A17): los crons leen `leerInterruptor`, que distingue
 *  apagado de ILEGIBLE. `estaApagado` sigue siendo la palanca de las pruebas
 *  viejas (true = apagado); `ilegibles` marca qué lecturas fallan. */
const ilegibles = new Set<string>();
// c5-CRON: fallos TRANSITORIOS — la primera lectura sale ilegible y la
// segunda (el reintento del cron) ya contesta.
const ilegiblesUnaVez = new Set<string>();
vi.mock('@/lib/likida/interruptores', () => ({
  leerInterruptor: async (nombre: string) => {
    if (ilegiblesUnaVez.has(nombre)) { ilegiblesUnaVez.delete(nombre); return 'ilegible'; }
    return ilegibles.has(nombre) ? 'ilegible' : (await estaApagado(nombre)) ? 'apagado' : 'encendido';
  },
}));

// El latido (RES-7) se prueba en src/lib/admin/salud.test.ts; aquí se mockea
// para que la racha de cortes (RES-6) sea observable sin tocar la base.
const registrarLatido = vi.fn(async () => {});
let latidoPrevio: { ultimoLatido: string; estado: string; detalle: Record<string, unknown> } | null = null;
vi.mock('@/lib/admin/salud', () => ({
  registrarLatido: (...a: unknown[]) => registrarLatido(...(a as [])),
  leerLatido: async () => latidoPrevio,
  puertaCron: async (_c: string, req: Request) =>
    req.headers.get('authorization') === 'Bearer secreto-de-prueba' ? null : new Response(null, { status: 401 }),
}));

process.env.CRON_SECRET = 'secreto-de-prueba';
const { GET } = await import('./route');

const peticion = (auth?: string) => new Request('http://likida.test/api/cron/escalar', {
  headers: auth ? { authorization: auth } : {},
}) as never;

describe('GET /api/cron/escalar — el cron ya no miente en verde', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    alertarOperador.mockClear();
    logger.error.mockClear();
    logger.warn.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    ejecutarMantenimientoCalcom.mockClear();
  });

  it('con los dos motores sanos responde 200 y no molesta al operador', async () => {
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(alertarOperador).not.toHaveBeenCalled();
    expect(ejecutarMantenimientoCalcom).toHaveBeenCalledTimes(1);
    expect(ejecutarMantenimientoCalcom).toHaveBeenCalledWith(expect.objectContaining({
      callbackUrl: 'https://app.likida.ai/api/webhook/calcom',
      venceEn: expect.any(Number),
    }));
    expect(escalarViajesSinAceptar.mock.invocationCallOrder[0])
      .toBeLessThan(ejecutarMantenimientoCalcom.mock.invocationCallOrder[0]);
    expect(ejecutarCobranzaGlobal.mock.invocationCallOrder[0])
      .toBeLessThan(ejecutarMantenimientoCalcom.mock.invocationCallOrder[0]);
  });

  it('Cal.com parcial cuenta como corte, acumula racha y deja latido parcial', async () => {
    ejecutarMantenimientoCalcom.mockResolvedValueOnce({
      configured: true, completa: false, provisionado: false, revisadas: 1,
      cortadasPorReloj: 1,
      ledger: { configured: true, revisados: 1, recuperados: 0, restantes: 1 },
    });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect((await res.json()).cortadosPorReloj).toBe(1);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', {
      cortesSeguidos: 1, cortados: 1,
    });
  });

  it('si la ESCALACIÓN revienta: 500, el error viaja en el cuerpo, y la cobranza CORRE igual', async () => {
    escalarViajesSinAceptar.mockRejectedValue(new Error('more than one relationship'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    const cuerpo = await res.json();
    expect(String((cuerpo.aceptacion as { error?: string }).error)).toContain('relationship');
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(1);
    expect(cuerpo.comprobacion).toEqual({ tenants: 0, contactados: 0, fallos: [] });
    // D2: el fallo lleva `codigo` estable (discrimina la causa en el
    // fingerprint de Sentry). D1: la alerta al operador se dispara.
    // C28 (30-nov): la excepción viaja ENTERA (con stack) por `logger.excepcion`.
    expect(logger.excepcion).toHaveBeenCalledWith('cron.escalar.falló', expect.any(Error), expect.objectContaining({ codigo: expect.stringMatching(/./) }));
    expect(alertarOperador).toHaveBeenCalledWith('cron.escalar', expect.objectContaining({ codigo: expect.any(String) }));
  });

  it('si la COBRANZA revienta: 500 también, con su propia alerta', async () => {
    ejecutarCobranzaGlobal.mockRejectedValue(new Error('se cayó'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect(alertarOperador).toHaveBeenCalledWith('cron.cobranza', expect.objectContaining({ codigo: expect.any(String) }));
  });

  // AUDITORÍA 30-nov (C28, H16-06): una corrida = un ID de correlación, para
  // agrupar sus líneas de log.
  it('los motores corren dentro de un ID de correlación de la corrida', async () => {
    const { idCorrelacionActual } = await import('@/lib/observability/correlacion');
    let visto: string | undefined;
    escalarViajesSinAceptar.mockImplementation(async () => { visto = idCorrelacionActual(); return { escalados: 0 }; });
    await GET(peticion('Bearer secreto-de-prueba'));
    expect(visto).toMatch(/^rid_[0-9a-f]{12}$/);
  });

  it('sin el secreto correcto no corre nada', async () => {
    const res = await GET(peticion('Bearer equivocado'));
    expect(res.status).toBe(401);
    expect(escalarViajesSinAceptar).not.toHaveBeenCalled();
  });
});

describe('el kill switch (0110)', () => {
  beforeEach(() => {
    // El beforeEach del describe de arriba no alcanza a éste: se re-arman los
    // motores aquí o los conteos arrastran las llamadas de las pruebas previas.
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    logger.warn.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    ilegibles.clear();
  });

  it("con 'global' ILEGIBLE: 500 con `codigo`, y NINGÚN motor corre (A17)", async () => {
    // No es el 200 `saltado` del apagado a propósito: no haber podido leer
    // la palanca es un fallo, y el cron tiene que salir ROJO en Vercel.
    ilegibles.add('global');
    const res = await GET(peticion('Bearer secreto-de-prueba'));

    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ corrio: false, codigo: 'interruptor_ilegible', interruptor: 'global' });
    expect(escalarViajesSinAceptar).not.toHaveBeenCalled();
    expect(ejecutarCobranzaGlobal).not.toHaveBeenCalled();
  });

  it("con 'agente:conductores' ILEGIBLE: la cobranza CORRE, pero la corrida sale 500 (A17)", async () => {
    ilegibles.add('agente:conductores');
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    const cuerpo = await res.json();

    expect(res.status).toBe(500);
    expect(cuerpo.aceptacion).toMatchObject({ codigo: 'interruptor_ilegible', interruptor: 'agente:conductores' });
    expect(escalarViajesSinAceptar).not.toHaveBeenCalled();
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(1);
    expect(cuerpo.comprobacion).toEqual({ tenants: 0, contactados: 0, fallos: [] });
  });

  it("con 'global' apagado: 200 con {saltado}, y NINGÚN motor corre", async () => {
    // 200 y no 500: apagado a propósito no es fallo — un 500 mandaría a
    // alguien a investigar la decisión de Javier como si fuera incidente.
    estaApagado.mockImplementation(async (n: string) => n === 'global');
    const res = await GET(peticion('Bearer secreto-de-prueba'));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ corrio: false, saltado: 'interruptor global' });
    expect(escalarViajesSinAceptar).not.toHaveBeenCalled();
    expect(ejecutarCobranzaGlobal).not.toHaveBeenCalled();
    // Y lo dice en el log: el salto no puede pasar desapercibido.
    expect(logger.warn).toHaveBeenCalledWith('cron.escalar.saltado', { interruptor: 'global' });
  });

  it("con 'agente:cobranza' apagado: la aceptación CORRE, la cobranza salta Y LO DICE", async () => {
    estaApagado.mockImplementation(async (n: string) => n === 'agente:cobranza');
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    const cuerpo = await res.json();

    expect(res.status).toBe(200);
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
    expect(ejecutarCobranzaGlobal).not.toHaveBeenCalled();
    expect(cuerpo.comprobacion).toEqual({ saltado: 'interruptor agente:cobranza' });
    // La aceptación reporta normal: la palanca de cobranza no la toca.
    expect(cuerpo.aceptacion).toEqual({ escalados: 0 });
  });

  it("con 'agente:conductores' apagado: la aceptación salta Y LO DICE, la cobranza CORRE", async () => {
    // Fase 1 del blueprint (15-ago-2026): este interruptor existía en el
    // catálogo (0110) y NINGÚN call site lo preguntaba — apagar al Agente de
    // Conductores no apagaba nada. Ahora sí, y con la misma forma que el de
    // cobranza: 200, `saltado` en el cuerpo, y el otro motor sigue.
    //
    // "No se pudo leer" también detiene el motor, pero por OTRO cable: es
    // la prueba ILEGIBLE de arriba (A17), que sale 500.
    estaApagado.mockImplementation(async (n: string) => n === 'agente:conductores');
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    const cuerpo = await res.json();

    expect(res.status).toBe(200);
    expect(escalarViajesSinAceptar).not.toHaveBeenCalled();
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(1);
    expect(cuerpo.aceptacion).toEqual({ saltado: 'interruptor agente:conductores' });
    expect(logger.warn).toHaveBeenCalledWith('cron.conductores.saltado', { interruptor: 'agente:conductores' });
  });

  it('sin fila (el default del catálogo) el cron corre entero', async () => {
    // `estaApagado` en false ES "sin fila = encendido" — el contrato del
    // default seguro, probado desde el cable.
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(1);
  });

  it('el interruptor se consulta DESPUÉS de la puerta: sin bearer válido ni se lee', async () => {
    // Si se consultara antes, cualquiera sin secreto podría sondear con el
    // reloj si el sistema está apagado.
    await GET(peticion('Bearer equivocado'));
    expect(estaApagado).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// ESC-3 / ESC-4 / RES-6 — el reparto del reloj entre los dos motores, y la
// racha de corridas que dejan trabajo sin hacer.
// ═══════════════════════════════════════════════════════════════════════════
describe('el reloj se reparte y los cortes repetidos se gritan', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0, cortadosPorReloj: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, cortadosPorReloj: 0, fallos: [] });
    alertarOperador.mockClear();
    registrarLatido.mockClear();
    latidoPrevio = null;
    estaApagado.mockReset().mockResolvedValue(false);
  });

  // AUDITORÍA 28 (hallazgo #4): estas pruebas tocan `vigilarReglas` y
  // `correrOrquestadorVivo` directamente (no los dobla ningún otro beforeEach
  // de este describe). Sin este `afterEach` el mock quedaría con un corte
  // distinto de cero para los describes de abajo (BE-7, el orquestador) que
  // SÍ dependen del cero por omisión.
  afterEach(() => {
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 0, disparadas: 0, avisos: 0, fallos: 0, cortadasPorReloj: 0 });
    correrOrquestadorVivo.mockReset().mockResolvedValue({
      barrido: { flotas: 0, abiertas: 0, cerradas: 0, fallos: 0, cortadoPorReloj: false }, avisos: 'no_disponible', fallos: 0,
    });
  });

  it('a cada motor le pasa SU vencimiento, y el de la cobranza es más tarde', async () => {
    await GET(peticion('Bearer secreto-de-prueba'));
    const { venceEn: venceEscalacion } = escalarViajesSinAceptar.mock.calls[0][0] as { venceEn: number };
    const { venceEn: venceCobranza } = ejecutarCobranzaGlobal.mock.calls[0][1] as { venceEn: number };
    expect(venceEscalacion).toBeGreaterThan(Date.now());
    // La escalación cede el resto: si se comiera los 120 s, la cobranza no
    // llegaba ni a leer su cola — cada hora y sin una línea que lo dijera.
    expect(venceCobranza).toBeGreaterThan(venceEscalacion);
  });

  it('una corrida con cortes lo dice y suma a la racha, sin molestar al operador', async () => {
    ejecutarCobranzaGlobal.mockResolvedValue({ tenants: 3, contactados: 5, cortadosPorReloj: 2, fallos: [] });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect((await res.json()).cortadosPorReloj).toBe(2);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', { cortesSeguidos: 1, cortados: 2 });
    expect(alertarOperador).not.toHaveBeenCalled();
  });

  it('TRES corridas seguidas con cortes: el trabajo ya no cabe en la cadencia, y se avisa', async () => {
    latidoPrevio = { ultimoLatido: new Date().toISOString(), estado: 'parcial', detalle: { cortesSeguidos: 2 } };
    ejecutarCobranzaGlobal.mockResolvedValue({ tenants: 9, contactados: 5, cortadosPorReloj: 4, fallos: [] });
    await GET(peticion('Bearer secreto-de-prueba'));
    expect(alertarOperador).toHaveBeenCalledWith('cron.escalar', expect.objectContaining({ codigo: 'corte_por_reloj_repetido' }));
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', { cortesSeguidos: 3, cortados: 4 });
  });

  it('una corrida completa REINICIA la racha: el latido vuelve a `ok` en cero', async () => {
    latidoPrevio = { ultimoLatido: new Date().toISOString(), estado: 'parcial', detalle: { cortesSeguidos: 5 } };
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'ok', { cortesSeguidos: 0, cortados: 0 });
    expect(alertarOperador).not.toHaveBeenCalled();
  });

  // AUDITORÍA 28, HALLAZGO #4: antes de esta corrección, un corte repetido en
  // el vigilante de reglas o en el orquestador vivo NUNCA sumaba a `cortados`
  // — la racha de «tres cortes seguidos» era ciega a esos dos barridos.
  it('un corte del VIGILANTE DE REGLAS (quinto barrido) sí suma a `cortados` y a la racha', async () => {
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 5, disparadas: 0, avisos: 0, fallos: 0, diferidas: 0, cortadasPorReloj: 3 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect((await res.json()).cortadosPorReloj).toBe(3);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', { cortesSeguidos: 1, cortados: 3 });
  });

  it('TRES corridas seguidas con el vigilante de reglas cortado: dispara la alerta igual que los otros motores', async () => {
    latidoPrevio = { ultimoLatido: new Date().toISOString(), estado: 'parcial', detalle: { cortesSeguidos: 2 } };
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 5, disparadas: 0, avisos: 0, fallos: 0, diferidas: 0, cortadasPorReloj: 2 });
    await GET(peticion('Bearer secreto-de-prueba'));
    expect(alertarOperador).toHaveBeenCalledWith('cron.escalar', expect.objectContaining({ codigo: 'corte_por_reloj_repetido' }));
  });

  it('un corte del ORQUESTADOR VIVO (`barrido.cortadoPorReloj`) también suma a `cortados`', async () => {
    correrOrquestadorVivo.mockReset().mockResolvedValue({
      barrido: { flotas: 25, abiertas: 1, cerradas: 0, fallos: 0, cortadoPorReloj: true },
      avisos: 'no_disponible', fallos: 0,
    });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect((await res.json()).cortadosPorReloj).toBe(1);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', { cortesSeguidos: 1, cortados: 1 });
  });

  // OP-C1 (mismo criterio que descarga-sat, health.ts): Cal.com sin API
  // key/webhook secret es un HUECO DE CONFIGURACIÓN declarado, no una
  // regresión — antes ejecutarMantenimientoCalcom lanzaba y esta corrida
  // salía como `fallo` (200 corridas seguidas así degradaban /api/health
  // para siempre, indistinguible de un bug real). Ahora devuelve
  // `configured: false` y el cron lo marca `parcial` con `configAusente`,
  // que `esHuecoDeConfiguracion()` sabe leer para no tumbar el status global.
  it('Cal.com sin configurar: `parcial` con configAusente, NUNCA `fallo` — y sin alertar como si fuera una regresión', async () => {
    ejecutarMantenimientoCalcom.mockResolvedValueOnce({
      configured: false, completa: false, provisionado: false, revisadas: 0,
      cortadasPorReloj: 0, ledger: { configured: false, revisados: 0, recuperados: 0, restantes: 0 },
    });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', {
      cortesSeguidos: 0, cortados: 0, configAusente: true,
      motivo: 'Cal.com no configurado: faltan API key o webhook secret',
      noContratada: true,
    });
    expect(alertarOperador).not.toHaveBeenCalled();
  });

  it('Cal.com con solo UNO de sus dos secretos es configuración a medias: configAusente pero NO noContratada (sigue avisando)', async () => {
    vi.stubEnv('CALCOM_API_KEY', 'una-llave');
    try {
      ejecutarMantenimientoCalcom.mockResolvedValueOnce({
        configured: false, completa: false, provisionado: false, revisadas: 0,
        cortadasPorReloj: 0, ledger: { configured: false, revisados: 0, recuperados: 0, restantes: 0 },
      });
      await GET(peticion('Bearer secreto-de-prueba'));
      expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', expect.objectContaining({ configAusente: true, noContratada: false }));
    } finally { vi.unstubAllEnvs(); }
  });

  // AUDITORÍA 30-nov (C23, causa real del rojo desde el 17-nov): una flota con
  // vencimientos por avisar y sin teléfono de encargado/admin sumaba a
  // `fallos` y dejaba `escalar` en `fallo` (500) cada hora. Es un hueco de
  // configuración: `parcial` + `configAusente` con motivo, 200, sin alerta de
  // regresión (el health lo manda por el canal semanal de huecos).
  it('vencimientos sin destinatario: `parcial` con configAusente y motivo, NUNCA `fallo`', async () => {
    avisarVencimientos.mockResolvedValueOnce({ candidatos: 67, avisados: 0, fallos: 0, cortadosPorReloj: 0, sinDestinatario: 1 } as never);
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', expect.objectContaining({
      configAusente: true,
      noContratada: false,
      motivo: expect.stringContaining('sin teléfono'),
    }));
    expect(alertarOperador).not.toHaveBeenCalled();
  });

  it('Cal.com sin configurar Y un fallo real en otro motor: sigue siendo `fallo` — el hueco declarado no enmascara una regresión', async () => {
    ejecutarMantenimientoCalcom.mockResolvedValueOnce({
      configured: false, completa: false, provisionado: false, revisadas: 0,
      cortadasPorReloj: 0, ledger: { configured: false, revisados: 0, recuperados: 0, restantes: 0 },
    });
    ejecutarCobranzaGlobal.mockRejectedValueOnce(new Error('base caída'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    // AUDITORÍA 30-nov (C23): el latido en `fallo` nombra el motor y su código.
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'fallo', expect.objectContaining({
      cortesSeguidos: 0, cortados: 0,
      codigo: expect.any(String),
      motoresConFallo: [expect.objectContaining({ motor: 'comprobacion', codigo: expect.any(String) })],
    }));
    const detalle = (registrarLatido.mock.calls.at(-1) as unknown as [string, string, Record<string, unknown>])[2];
    expect(detalle.configAusente).toBe(false);
  });

  it('viajes por escalar y ninguno reclamado (la base rechazó las escrituras): `fallo` y aviso, no `ok`', async () => {
    escalarViajesSinAceptar.mockResolvedValueOnce({ revisados: 2, escalados: 0, fallos: ['marcar v1: caída', 'marcar v2: caída'] } as never);
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'fallo', expect.objectContaining({
      motoresConFallo: [{ motor: 'aceptacion', codigo: 'fallos_en_barrido', fallos: 2 }],
    }));
  });

  it('un aviso suelto que no se entregó, con el viaje ya escalado, no pone el cron en rojo', async () => {
    escalarViajesSinAceptar.mockResolvedValueOnce({ revisados: 2, escalados: 2, fallos: ['jefe F-1: teléfono inválido'] } as never);
    expect((await GET(peticion('Bearer secreto-de-prueba'))).status).toBe(200);
  });

  // AUDITORÍA 30-nov (C23): un barrido que devuelve `fallos > 0` solo subía
  // `huboFallo`. El latido decía `{cortados:0,cortesSeguidos:0}` y ni log de
  // error ni alerta: 13 días en rojo sin causa consultable.
  it('un barrido con `fallos > 0` deja en el latido el motor, el código y el motivo, y avisa al operador', async () => {
    vigilarReglas.mockResolvedValueOnce({ reglas: 4, disparadas: 0, avisos: 0, fallos: 2 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'fallo', expect.objectContaining({
      codigo: 'fallos_en_barrido',
      motoresConFallo: [{ motor: 'reglas', codigo: 'fallos_en_barrido', fallos: 2 }],
      motivo: expect.stringContaining('reglas'),
    }));
    expect(logger.error).toHaveBeenCalledWith('cron.reglas.fallos', expect.objectContaining({ fallos: 2, codigo: 'fallos_en_barrido' }));
    expect(alertarOperador).toHaveBeenCalledWith('cron.reglas', expect.objectContaining({ codigo: 'fallos_en_barrido', cron: 'escalar' }));
  });
});

describe('c5-CRON — el reintento único ante timeout, solo donde es idempotente', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    alertarOperador.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    ilegibles.clear();
    ilegiblesUnaVez.clear();
  });

  it('el interruptor ilegible UNA vez (la estampida) se reintenta y el cron corre — el fallo 11:07 muere aquí', async () => {
    ilegiblesUnaVez.add('global');
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
  }, 15_000);

  it('un TimeoutError del motor de escalación se reintenta UNA vez (claim-first: lo reclamado no se repite)', async () => {
    escalarViajesSinAceptar
      .mockRejectedValueOnce(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }))
      .mockResolvedValueOnce({ escalados: 2 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(2);
    expect(alertarOperador).not.toHaveBeenCalled();
  }, 15_000);

  it('un error que NO es timeout jamás se reintenta: 500 a la primera', async () => {
    escalarViajesSinAceptar.mockRejectedValue(new Error('column does not exist'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
  });

  it('el timeout del tope de acotada ("sin respuesta en N ms") también cuenta como timeout', async () => {
    ejecutarCobranzaGlobal
      .mockRejectedValueOnce(new Error('ejecutarCobranzaGlobal: sin respuesta en 8000 ms (tope de consulta)'))
      .mockResolvedValueOnce({ tenants: 1, contactados: 1, fallos: [] });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(2);
  }, 15_000);
});

// ═══════════════════════════════════════════════════════════════════════════
// A19 (0229) — EL CUARTO BARRIDO: LAS REGLAS DE LA FLOTA.
//
// El vigilante entró a este cron y no a uno propio. Lo que estas pruebas
// fijan es lo mismo que ya se le exige a los otros tres: que corra, que su
// fallo pinte la corrida en 500 (un barrido caído no puede salir verde) y
// que NO le quite el turno a nadie — una regla rota no deja sin escalar los
// viajes de nadie.
// ═══════════════════════════════════════════════════════════════════════════
describe('el vigilante de reglas (A19) corre aquí, y falla como los demás', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    alertarOperador.mockClear();
    logger.error.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 0, disparadas: 0, avisos: 0, fallos: 0 });
  });

  it('se despacha en cada corrida y su resultado viaja en el cuerpo', async () => {
    vigilarReglas.mockResolvedValue({ reglas: 3, disparadas: 1, avisos: 2, fallos: 0 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(vigilarReglas).toHaveBeenCalledTimes(1);
    expect((await res.json()).reglas).toEqual({ reglas: 3, disparadas: 1, avisos: 2, fallos: 0 });
  });

  it('una regla que falló pinta la corrida en 500 — no se sale en verde con un barrido a medias', async () => {
    vigilarReglas.mockResolvedValue({ reglas: 4, disparadas: 0, avisos: 0, fallos: 1 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
  });

  it('si el barrido entero revienta: 500, el error en el cuerpo, y los otros motores CORRIERON igual', async () => {
    vigilarReglas.mockRejectedValue(new Error('reglasActivas: relation does not exist'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    const cuerpo = await res.json();
    expect(String((cuerpo.reglas as { error?: string }).error)).toContain('relation does not exist');
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(1);
    expect(alertarOperador).toHaveBeenCalledWith('cron.reglas', expect.objectContaining({ codigo: expect.stringMatching(/./) }));
  });

  it('con el interruptor global apagado NO corre: no tiene palanca propia porque no es un agente', async () => {
    estaApagado.mockImplementation(async (n: string) => n === 'global');
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(vigilarReglas).not.toHaveBeenCalled();
  });
});

describe('los tickets de soporte con plazo vencido se escalan desde aquí', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    alertarOperador.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
  });
  afterEach(() => { escalarSlasVencidos.mockReset().mockResolvedValue({ vencidos: 0, escalados: 0, yaAvisados: 0, sinSalir: 0 }); });

  it('corre en cada pasada y su resultado viaja en el cuerpo', async () => {
    escalarSlasVencidos.mockResolvedValue({ vencidos: 2, escalados: 1, yaAvisados: 1, sinSalir: 0 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect((await res.json()).slaSoporte).toEqual({ vencidos: 2, escalados: 1, yaAvisados: 1, sinSalir: 0 });
  });

  it('si no se pudo leer la cola: 500 y alerta, no «ningún plazo vencido»', async () => {
    escalarSlasVencidos.mockRejectedValue(new Error('base caída'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect(alertarOperador).toHaveBeenCalledWith('cron.sla_soporte', expect.objectContaining({ error: 'base caída' }));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 19-oct-2026: el sexto barrido, `avisoHuerfanos` — su primer emisor real.
// Mismo criterio que reglas/orquestador: try/catch propio (un fallo no le
// quita el turno a nadie), su fallo pinta la corrida en 500, sin palanca
// propia (la global lo apaga con todo).
// ═══════════════════════════════════════════════════════════════════════════
describe('el aviso de comprobantes huérfanos (avisar_huerfanos) corre aquí, y falla como los demás', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    alertarOperador.mockClear();
    logger.error.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    avisarHuerfanosPendientes.mockReset().mockResolvedValue({ conPendientes: 0, avisados: 0, fallos: 0 });
  });

  // La prueba de `cortadasPorReloj` de más abajo deja este mock con un corte
  // distinto de cero; sin este `afterEach` ese corte se filtraba a BE-7 (que
  // no reinicia `avisarHuerfanosPendientes` en su propio beforeEach).
  afterEach(() => {
    avisarHuerfanosPendientes.mockReset().mockResolvedValue({ conPendientes: 0, avisados: 0, fallos: 0, cortadasPorReloj: 0 });
  });

  it('se despacha en cada corrida y su resultado viaja en el cuerpo', async () => {
    avisarHuerfanosPendientes.mockResolvedValue({ conPendientes: 3, avisados: 1, fallos: 0 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(avisarHuerfanosPendientes).toHaveBeenCalledTimes(1);
    expect((await res.json()).huerfanos).toEqual({ conPendientes: 3, avisados: 1, fallos: 0 });
  });

  it('una flota cuyo aviso no se pudo evaluar pinta la corrida en 500 — no se sale en verde con un barrido a medias', async () => {
    avisarHuerfanosPendientes.mockResolvedValue({ conPendientes: 1, avisados: 0, fallos: 1 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
  });

  it('si el barrido entero revienta: 500, el error en el cuerpo, y los otros motores CORRIERON igual', async () => {
    avisarHuerfanosPendientes.mockRejectedValue(new Error('comprobante_huerfano: relation does not exist'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    const cuerpo = await res.json();
    expect(String((cuerpo.huerfanos as { error?: string }).error)).toContain('relation does not exist');
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
    expect(ejecutarCobranzaGlobal).toHaveBeenCalledTimes(1);
    expect(alertarOperador).toHaveBeenCalledWith('cron.huerfanos', expect.objectContaining({ codigo: expect.stringMatching(/./) }));
  });

  it('con el interruptor global apagado NO corre: no tiene palanca propia porque no es un agente', async () => {
    estaApagado.mockImplementation(async (n: string) => n === 'global');
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(avisarHuerfanosPendientes).not.toHaveBeenCalled();
  });

  // AUDITORÍA 28 (hallazgos #2/#3, corregidos hoy en `avisarHuerfanosPendientes`):
  // ahora que el sexto barrido SÍ cuenta `cortadasPorReloj`, ese número tiene
  // que sumar a la cuenta de `cortados` del cron — el mismo criterio que ya
  // regía para los otros cinco barridos.
  it('un corte del sexto barrido (huérfanos) también suma a `cortados`', async () => {
    avisarHuerfanosPendientes.mockResolvedValue({ conPendientes: 5, avisados: 1, fallos: 0, cortadasPorReloj: 4 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect((await res.json()).cortadosPorReloj).toBe(4);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 24, BE-7 (ALTO): los barridos de después de la cobranza corrían
// sin reloj y el latido era la última línea. Con la cobranza gastando sus
// 105 s, `avisarVencimientos` arrancaba a t=105 mandando WhatsApp y sellando
// después; Vercel mataba la lambda a los 120 s con flotas avisadas sin sello
// (reenvío la hora siguiente) y sin latido («escalar no late», sin causa).
// ═══════════════════════════════════════════════════════════════════════════
describe('BE-7 — los barridos ven el reloj y la corrida tiene techo duro', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0, cortadosPorReloj: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, cortadosPorReloj: 0, fallos: [] });
    avisarRelojesLegales.mockReset().mockResolvedValue({ revisadas: 0, avisadas: 0, fallos: 0, cortadasPorReloj: 0 });
    avisarVencimientos.mockReset().mockResolvedValue({ candidatos: 0, avisados: 0, fallos: 0, cortadosPorReloj: 0 });
    alertarOperador.mockClear();
    registrarLatido.mockClear();
    logger.error.mockClear();
    latidoPrevio = null;
    estaApagado.mockReset().mockResolvedValue(false);
  });

  it('los relojes legales y los vencimientos reciben el MISMO vencimiento que la cobranza', async () => {
    await GET(peticion('Bearer secreto-de-prueba'));
    const { venceEn: venceCobranza } = ejecutarCobranzaGlobal.mock.calls[0][1] as { venceEn: number };
    expect((avisarRelojesLegales.mock.calls[0][1] as { venceEn: number }).venceEn).toBe(venceCobranza);
    expect((avisarVencimientos.mock.calls[0][1] as { venceEn: number }).venceEn).toBe(venceCobranza);
  });

  it('un barrido que cortó por reloj cuenta en la racha y el latido sale `parcial`', async () => {
    avisarVencimientos.mockResolvedValue({ candidatos: 9, avisados: 2, fallos: 0, cortadosPorReloj: 7 });
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect((await res.json()).cortadosPorReloj).toBe(7);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'parcial', { cortesSeguidos: 1, cortados: 7 });
  });

  // HALLAZGO ALTO (21-oct-2026): el aislamiento de "si uno truena, el otro
  // igual intenta" sólo cubría EXCEPCIONES. Un `await` sobre una promesa que
  // nunca resuelve (un `fetch` sin tope, un motor que ignoró su `venceEn`) no
  // lanza — se queda ahí, y la cadena secuencial de `await` de `correrMotores`
  // NUNCA llegaba a los barridos siguientes en esa corrida. Esta prueba ANTES
  // documentaba el hueco (`vigilarReglas`/`correrOrquestadorVivo`/
  // `avisarHuerfanosPendientes` quedaban en `not.toHaveBeenCalled()` hasta que
  // el reloj duro de TODA la corrida, a los 110 s, cortaba por `enVuelo:
  // 'relojes'`). Con el fix, cada barrido tiene SU PROPIO presupuesto —menor
  // que el reloj duro— y al vencer la cadena SIGUE: los tres barridos de
  // después SÍ corren, mucho antes de que el reloj duro de la invocación
  // entre en juego.
  it('si un barrido se cuelga más allá de SU presupuesto individual, los barridos siguientes SÍ corren y el cuerpo nombra qué motor se cortó por timeout individual', async () => {
    vigilarReglas.mockClear();
    correrOrquestadorVivo.mockClear();
    avisarHuerfanosPendientes.mockClear();
    vi.useFakeTimers();
    try {
      // `avisarVencimientos` no contesta nunca. Su presupuesto individual
      // (`PRESUPUESTO_VENCIMIENTOS_MS` = 20 s) es muchísimo menor que el reloj
      // duro de la invocación (110 s): la carrera la gana el presupuesto
      // individual, no `conRelojDuro`.
      avisarVencimientos.mockImplementation(() => new Promise(() => {}));
      const pendiente = GET(peticion('Bearer secreto-de-prueba'));
      await vi.advanceTimersByTimeAsync(21_000);
      const res = await pendiente;
      const cuerpo = await res.json();

      // No fue el reloj duro de toda la corrida el que cortó — fue el
      // presupuesto individual del barrido de vencimientos, y el cuerpo lo
      // nombra en su propio campo.
      expect(cuerpo.corteDuro).toBeUndefined();
      expect(cuerpo.relojes.vencimientos).toMatchObject({ codigo: 'timeout_individual', motor: 'vencimientos' });
      expect(logger.error).toHaveBeenCalledWith('cron.escalar.timeout_individual', expect.objectContaining({ motor: 'vencimientos' }));
      expect(alertarOperador).toHaveBeenCalledWith('cron.escalar', expect.objectContaining({ codigo: 'timeout_individual' }));

      // EL HUECO QUE ESTA PRUEBA DOCUMENTABA: los tres barridos posteriores ya
      // NO se quedan sin turno — corrieron, aunque `avisarVencimientos` nunca
      // haya contestado.
      expect(vigilarReglas).toHaveBeenCalledTimes(1);
      expect(correrOrquestadorVivo).toHaveBeenCalledTimes(1);
      expect(avisarHuerfanosPendientes).toHaveBeenCalledTimes(1);

      // Los motores de antes (aceptación/cobranza) y el de incidencias (que sí
      // contestó) corrieron normal y su parte viaja en el cuerpo.
      expect(cuerpo.aceptacion).toEqual({ escalados: 0, cortadosPorReloj: 0 });
      expect(cuerpo.comprobacion).toEqual({ tenants: 0, contactados: 0, cortadosPorReloj: 0, fallos: [] });
      expect(cuerpo.relojes.incidencias).toEqual({ revisadas: 0, avisadas: 0, fallos: 0, cortadasPorReloj: 0 });

      // Un motor que no contesta es, para el contrato de la ruta (OP-C1), lo
      // mismo que un motor que truena: la corrida pinta 500 y el latido sale
      // `fallo` — no puede salir en verde con un barrido mudo.
      expect(res.status).toBe(500);
      expect(registrarLatido).toHaveBeenCalledTimes(1);
      expect(registrarLatido).toHaveBeenCalledWith('escalar', 'fallo', expect.objectContaining({ cortesSeguidos: 0 }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('con todos los motores a tiempo el techo duro nunca gana: latido `ok` en cero, una sola vez', async () => {
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(registrarLatido).toHaveBeenCalledTimes(1);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'ok', { cortesSeguidos: 0, cortados: 0 });
  });

  it('el latido se escribe aunque la corrida reviente fuera de los try de los motores (finally)', async () => {
    // `leerLatido` sí está protegido; lo que no lo estaba era el cuerpo entero.
    // Un `NextResponse.json` que no puede serializar el resultado es la clase
    // de fallo que antes salía sin latido.
    const ciclico: Record<string, unknown> = {};
    ciclico.yo = ciclico;
    escalarViajesSinAceptar.mockResolvedValue(ciclico);
    await expect(GET(peticion('Bearer secreto-de-prueba'))).rejects.toThrow();
    expect(registrarLatido).toHaveBeenCalledTimes(1);
    expect(registrarLatido).toHaveBeenCalledWith('escalar', 'fallo', { codigo: 'corrida_sin_cerrar' });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// P6 — el orquestador vivo (barrido de salud de los agentes + aviso de tareas escaladas) corre aquí.
// ═══════════════════════════════════════════════════════════════════════════
describe('el orquestador vivo (P6) corre aquí, con su claim, y falla como los demás', () => {
  const ok = { barrido: { flotas: 2, abiertas: 1, cerradas: 0, fallos: 0, cortadoPorReloj: false }, avisos: { revisadas: 1, enviadas: 1, omitidas: 0, reintentables: 0, agotadas: 0, topadas: 0 }, fallos: 0 };
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    alertarOperador.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 0, disparadas: 0, avisos: 0, fallos: 0 });
    correrOrquestadorVivo.mockReset().mockResolvedValue(ok);
  });

  it('se despacha con el reloj de los barridos y su parte viaja en el cuerpo', async () => {
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(correrOrquestadorVivo).toHaveBeenCalledTimes(1);
    expect(correrOrquestadorVivo).toHaveBeenCalledWith(expect.objectContaining({ venceEn: expect.any(Number) }));
    expect((await res.json()).orquestador).toEqual(ok);
  });

  it('una flota que no se pudo barrer pinta la corrida en 500', async () => {
    correrOrquestadorVivo.mockResolvedValue({ ...ok, fallos: 1 });
    expect((await GET(peticion('Bearer secreto-de-prueba'))).status).toBe(500);
  });

  it('si el ciclo revienta: 500, alerta al operador y los otros motores CORRIERON igual', async () => {
    correrOrquestadorVivo.mockRejectedValue(new Error('boom'));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect(escalarViajesSinAceptar).toHaveBeenCalledTimes(1);
    expect(vigilarReglas).toHaveBeenCalledTimes(1);
    expect(alertarOperador).toHaveBeenCalledWith('cron.orquestador', expect.objectContaining({ codigo: expect.stringMatching(/./) }));
  });

  it('con el interruptor global apagado NO corre', async () => {
    estaApagado.mockImplementation(async (n: string) => n === 'global');
    expect((await GET(peticion('Bearer secreto-de-prueba'))).status).toBe(200);
    expect(correrOrquestadorVivo).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA A8 ESCALACIÓN (ALTO, hallazgo 2): el Conductor (A5) se encendió
// para las flotas con perfil `cinco_agentes` el 18-oct-2026 (commit 1395821d5)
// pero la escalación de viaje no aceptado —que es PARTE de A5— seguía
// excluyéndolas. Las secciones de stand-by de este MISMO cron (cobranza,
// relojes legales, reglas) SÍ siguen en «Próximamente» y deben seguir
// pidiendo `tenantsConPerfil()`.
// ═══════════════════════════════════════════════════════════════════════════
describe('AUDITORÍA A8 ESCALACIÓN (hallazgo 2): la escalación del Conductor ya no excluye flotas con perfil', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    avisarRelojesLegales.mockReset().mockResolvedValue({ revisadas: 0, avisadas: 0, fallos: 0, cortadasPorReloj: 0 });
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 0, disparadas: 0, avisos: 0, fallos: 0 });
    alertarOperador.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    // Hay una flota con perfil: si la escalación la sigue excluyendo, este
    // `mockResolvedValue` (no `Once`: lo ven las tres secciones que todavía
    // lo piden) lo delataría en `escalarViajesSinAceptar`.
    tenantsConPerfil.mockReset().mockResolvedValue(new Set(['flota-cinco-agentes']));
  });

  it('escalarViajesSinAceptar NO recibe excluirTenants, aunque exista una flota con perfil', async () => {
    await GET(peticion('Bearer secreto-de-prueba'));
    const opciones = escalarViajesSinAceptar.mock.calls[0][0] as { excluirTenants?: ReadonlySet<string> };
    expect(opciones.excluirTenants ?? new Set()).toEqual(new Set());
  });

  it('la COBRANZA (stand-by) sigue pidiendo tenantsConPerfil() y la recibe como excluirTenants', async () => {
    await GET(peticion('Bearer secreto-de-prueba'));
    const opciones = ejecutarCobranzaGlobal.mock.calls[0][1] as { excluirTenants?: ReadonlySet<string> };
    expect(opciones.excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
  });

  it('los RELOJES LEGALES (stand-by) también siguen pidiendo tenantsConPerfil()', async () => {
    await GET(peticion('Bearer secreto-de-prueba'));
    const opciones = avisarRelojesLegales.mock.calls[0][1] as { excluirTenants?: ReadonlySet<string> };
    expect(opciones.excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
  });

  it('las REGLAS (stand-by) también siguen pidiendo tenantsConPerfil()', async () => {
    await GET(peticion('Bearer secreto-de-prueba'));
    const opciones = (vigilarReglas.mock.calls[0] as unknown as unknown[])[1] as { excluirTenants?: ReadonlySet<string> };
    expect(opciones.excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA del orquestador (hallazgo medio): `tenantsConPerfil()` se llamaba
// 3 VECES por corrida (cobranza, relojes, reglas) para EXACTAMENTE la misma
// consulta, cruda y sin `conReintentoDeTimeout` — la única sin ese reintento
// de los tres barridos que la piden. Estas pruebas fijan el arreglo: se
// cachea dentro de la misma invocación (una sola llamada real cuando sale
// bien) y un timeout transitorio se reintenta igual que ya hacen
// `escalarViajesSinAceptar` y `ejecutarCobranzaGlobal` arriba — no tumba la
// corrida completa.
// ═══════════════════════════════════════════════════════════════════════════
describe('tenantsConPerfil(): cacheada dentro de la corrida y con reintento ante timeout', () => {
  beforeEach(() => {
    escalarViajesSinAceptar.mockReset().mockResolvedValue({ escalados: 0 });
    ejecutarCobranzaGlobal.mockReset().mockResolvedValue({ tenants: 0, contactados: 0, fallos: [] });
    avisarRelojesLegales.mockReset().mockResolvedValue({ revisadas: 0, avisadas: 0, fallos: 0, cortadasPorReloj: 0 });
    avisarVencimientos.mockReset().mockResolvedValue({ candidatos: 0, avisados: 0, fallos: 0, cortadosPorReloj: 0 });
    vigilarReglas.mockReset().mockResolvedValue({ reglas: 0, disparadas: 0, avisos: 0, fallos: 0 });
    alertarOperador.mockClear();
    logger.error.mockClear();
    logger.warn.mockClear();
    estaApagado.mockReset().mockResolvedValue(false);
    tenantsConPerfil.mockReset().mockResolvedValue(new Set(['flota-cinco-agentes']));
  });

  it('se llama UNA sola vez por corrida, aunque la pidan cobranza, relojes Y reglas', async () => {
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    expect(tenantsConPerfil).toHaveBeenCalledTimes(1);
    // y los tres barridos SÍ recibieron el mismo resultado cacheado:
    expect((ejecutarCobranzaGlobal.mock.calls[0][1] as { excluirTenants?: ReadonlySet<string> }).excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
    expect((avisarRelojesLegales.mock.calls[0][1] as { excluirTenants?: ReadonlySet<string> }).excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
    expect(((vigilarReglas.mock.calls[0] as unknown as unknown[])[1] as { excluirTenants?: ReadonlySet<string> }).excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
  });

  it('un timeout transitorio se reintenta UNA vez y la corrida sigue sana (no tumba cobranza, relojes ni reglas)', async () => {
    tenantsConPerfil
      .mockRejectedValueOnce(new Error('tenantsConPerfil: sin respuesta en 8000 ms (tope de consulta)'))
      .mockResolvedValueOnce(new Set(['flota-cinco-agentes']));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(200);
    // Un solo reintento le basta: la segunda llamada ya contesta y se cachea — las tres secciones la usan sin volver a pedirla.
    expect(tenantsConPerfil).toHaveBeenCalledTimes(2);
    expect(alertarOperador).not.toHaveBeenCalled();
    expect((ejecutarCobranzaGlobal.mock.calls[0][1] as { excluirTenants?: ReadonlySet<string> }).excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
  }, 15_000);

  it('si el reintento TAMBIÉN falla, solo la sección que la pidió primero (cobranza) se cae en 500 — relojes y reglas, que llegan después, reintentan fresco y siguen sanos', async () => {
    tenantsConPerfil
      .mockRejectedValueOnce(new Error('tenantsConPerfil: sin respuesta en 8000 ms (tope de consulta)'))
      .mockRejectedValueOnce(new Error('tenantsConPerfil: sin respuesta en 8000 ms (tope de consulta)'))
      .mockResolvedValue(new Set(['flota-cinco-agentes']));
    const res = await GET(peticion('Bearer secreto-de-prueba'));
    expect(res.status).toBe(500);
    expect((await res.json()).comprobacion).toMatchObject({ error: expect.stringMatching(/sin respuesta/) });
    expect(alertarOperador).toHaveBeenCalledWith('cron.cobranza', expect.objectContaining({ codigo: expect.any(String) }));
    // El fallo NO se cachea: relojes y reglas, que llegan después, piden tenantsConPerfil() de nuevo y esta vez sí contesta.
    expect(avisarRelojesLegales.mock.calls[0][1]).toMatchObject({ excluirTenants: new Set(['flota-cinco-agentes']) });
    expect(((vigilarReglas.mock.calls[0] as unknown as unknown[])[1] as { excluirTenants?: ReadonlySet<string> }).excluirTenants).toEqual(new Set(['flota-cinco-agentes']));
  }, 15_000);
});
