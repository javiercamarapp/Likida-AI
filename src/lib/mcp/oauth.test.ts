import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// EL MOTOR OAUTH DEL MCP, CONTRA UN SUPABASE FALSO.
//
// Mismo criterio que `portal_pago_lectura.test.ts`: no se prueba que un
// insert inserte (eso probaría el mock) — se prueban las DECISIONES:
//
//   · PKCE es S256 y el vector de prueba del RFC 7636 cuadra;
//   · un código expirado, con verifier malo o con otra redirect_uri se niega
//     SIEMPRE con el mismo texto (no se regala cuál mitad falló);
//   · el REUSO de un código o de un refresco ya rotado llega a la función de
//     la base que revoca la familia;
//   · «la base no contestó» es `no_disponible`, JAMÁS `no_valido` — un bache
//     de red no puede hacer que Claude tire un token bueno;
//   · las redirect_uris: https exacto, loopback con puerto libre, y nada de
//     esquemas custom ni credenciales incrustadas.
//   · AUDITORÍA 21 (modelo de datos), ALTO: `validarAcceso` revalida contra
//     el `app_user` embebido en la MISMA fila — un token cuya identidad
//     congelada ya no cuadra con `app_user` (tenant o rol distinto, o la fila
//     ni siquiera vino) se niega, aunque no esté ni expirado ni revocado.
// ═══════════════════════════════════════════════════════════════════════════

const sbMock = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => sbMock() }));
vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

import { hashDeLlave } from '@/lib/auth/llave-api';
import { logger } from '@/lib/logger';
import { reiniciarAvisosAcotados } from '@/lib/seguridad/aviso_acotado_webhook';
import {
  retoS256, redirectUriAceptable, redirectUriRegistrada,
  canjearCodigo, refrescarTokens, validarAcceso, registrarCliente, leerCliente,
  estadoInicialDe, redirectUriDeConfianza, decidirCliente, listarClientesPendientes,
  revocarAccesosMcpDeUsuario, limpiarAltasAutomaticas, listarClientesAprobados,
  CALLBACKS_CONOCIDOS, TOPE_PENDIENTES, TOPE_APROBADOS_POR_HORA,
  PREFIJO_CODIGO, PREFIJO_ACCESO, PREFIJO_REFRESCO,
} from './oauth';

type Resultado = { data: unknown; error: { message: string } | null };
const OK = (data: unknown): Resultado => ({ data, error: null });
const FALLA = (message = 'la base no contestó'): Resultado => ({ data: null, error: { message } });
/** Para `.select(col, { count: 'exact', head: true })`: sin esto `cadena()`
 *  devuelve `{data, error}` SIN `count`, y `contarTokensVivos` leería
 *  `undefined` y lanzaría — que es justo lo que hay que poder simular aparte
 *  (ver el caso "si no se puede contar..." más abajo). */
type ResultadoConteo = Resultado & { count: number };
const CONTEO = (count: number): ResultadoConteo => ({ data: null, error: null, count });

/** Cadena PostgREST falsa: todo método devuelve la cadena, await → resultado. */
function cadena(resultado: Resultado): unknown {
  const p = Promise.resolve(resultado);
  const proxy: unknown = new Proxy({}, {
    get(_t, prop) {
      if (typeof prop === 'symbol') return undefined;
      if (prop === 'then') return p.then.bind(p);
      if (prop === 'catch') return p.catch.bind(p);
      if (prop === 'finally') return p.finally.bind(p);
      return () => proxy;
    },
  });
  return proxy;
}

/** Respuestas por tabla, consumidas en orden; la última se repite. Y, por
 *  RPC (`porRpc`): la emisión y la revocación son funciones de la base (1053);
 *  su comportamiento real se prueba en `supabase/tests/1053_…sql`. */
function conTablas(porTabla: Record<string, Resultado[]>, porRpc: Record<string, Resultado[]> = {}) {
  const usados: Record<string, number> = {};
  const usadosRpc: Record<string, number> = {};
  const llamadas: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const tablas: string[] = [];
  sbMock.mockReturnValue({
    from(tabla: string) {
      tablas.push(tabla);
      const r = porTabla[tabla];
      if (!r) return cadena(OK([]));
      const i = usados[tabla] ?? 0;
      usados[tabla] = i + 1;
      return cadena(r[Math.min(i, r.length - 1)]);
    },
    rpc(fn: string, args: Record<string, unknown>) {
      llamadas.push({ fn, args });
      const r = porRpc[fn];
      if (!r) return cadena(OK('ok'));
      const i = usadosRpc[fn] ?? 0;
      usadosRpc[fn] = i + 1;
      return cadena(r[Math.min(i, r.length - 1)]);
    },
  });
  return { llamadas, tablas };
}

beforeEach(() => {
  sbMock.mockReset();
});

const FUTURO = new Date(Date.now() + 60_000).toISOString();
const PASADO = new Date(Date.now() - 60_000).toISOString();

// Vector de prueba de PKCE del RFC 7636 (apéndice B).
const VERIFIER_RFC = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const CHALLENGE_RFC = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

const CODIGO = `${PREFIJO_CODIGO}abcdefghijklmnopqrstuvwxyz0123456789ABCDEF`;

function filaCodigo(extra: Record<string, unknown> = {}) {
  return {
    id: 'cod-1', cliente_id: 'cli-1', user_id: 'u-1', user_email: null,
    tenant_id: 't-1', rol: 'contador', redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    code_challenge: CHALLENGE_RFC, resource: null, familia: 'fam-1',
    expira_en: FUTURO, usado_en: null,
    cliente: { estado: 'aprobado', estado_por: 'sa-1' },
    ...extra,
  };
}

describe('retoS256', () => {
  it('cuadra con el vector del RFC 7636', () => {
    expect(retoS256(VERIFIER_RFC)).toBe(CHALLENGE_RFC);
  });
});

describe('redirectUriAceptable', () => {
  it('acepta https y loopback http; rechaza lo demás', () => {
    expect(redirectUriAceptable('https://claude.ai/api/mcp/auth_callback')).toBe(true);
    expect(redirectUriAceptable('http://localhost:33418/callback')).toBe(true);
    expect(redirectUriAceptable('http://127.0.0.1/cb')).toBe(true);
    // Un host normal sin TLS no protege el código en tránsito.
    expect(redirectUriAceptable('http://ejemplo.com/cb')).toBe(false);
    // El vector clásico de intercepción en móvil.
    expect(redirectUriAceptable('myapp://callback')).toBe(false);
    // Credenciales incrustadas: no.
    expect(redirectUriAceptable('https://user:pass@claude.ai/cb')).toBe(false);
    expect(redirectUriAceptable('no-es-una-url')).toBe(false);
  });
});

describe('redirectUriRegistrada', () => {
  const registradas = ['https://claude.ai/api/mcp/auth_callback', 'http://localhost/callback'];

  it('exacta para https: un sufijo o query de más NO pasa', () => {
    expect(redirectUriRegistrada('https://claude.ai/api/mcp/auth_callback', registradas)).toBe(true);
    expect(redirectUriRegistrada('https://claude.ai/api/mcp/auth_callback2', registradas)).toBe(false);
    expect(redirectUriRegistrada('https://claude.ai/api/mcp/auth_callback?x=1', registradas)).toBe(false);
    expect(redirectUriRegistrada('https://claude.evil/api/mcp/auth_callback', registradas)).toBe(false);
  });

  it('loopback: el puerto es libre (RFC 8252 §7.3), la ruta no', () => {
    expect(redirectUriRegistrada('http://localhost:49152/callback', registradas)).toBe(true);
    expect(redirectUriRegistrada('http://localhost:49152/otra', registradas)).toBe(false);
    // El puerto libre es SOLO para loopback: un https con otro puerto no pasa.
    expect(redirectUriRegistrada('https://claude.ai:8443/api/mcp/auth_callback', registradas)).toBe(false);
  });
});

describe('canjearCodigo', () => {
  it('canje limpio: UNA función de la base marca usado y emite; a ella solo viajan los hashes', async () => {
    const { llamadas, tablas } = conTablas({ mcp_oauth_codigo: [OK(filaCodigo())] });
    const r = await canjearCodigo(CODIGO, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.tokens.acceso.startsWith(PREFIJO_ACCESO)).toBe(true);
    expect(r.tokens.refresco.startsWith(PREFIJO_REFRESCO)).toBe(true);
    expect(r.tokens.expiraEnSegundos).toBeGreaterThan(0);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]).toMatchObject({
      fn: 'mcp_oauth_canjear_codigo',
      args: { p_codigo: 'cod-1', p_acceso_hash: hashDeLlave(r.tokens.acceso), p_refresco_hash: hashDeLlave(r.tokens.refresco) },
    });
    // F106: ninguna escritura suelta sobre los tokens, que es lo que dejaba nacer un par después de la revocación.
    expect(tablas).not.toContain('mcp_oauth_token');
  });

  it('F106: si la base dice que ya no procede (revocado, usado, cuenta no vigente) no hay tokens y el texto es el de siempre', async () => {
    for (const motivo of ['reuso', 'no_vigente', 'no_valido', null, true]) {
      conTablas({ mcp_oauth_codigo: [OK(filaCodigo())] }, { mcp_oauth_canjear_codigo: [OK(motivo)] });
      expect(await canjearCodigo(CODIGO, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC))
        .toEqual({ ok: false, error: 'no_valido', detalle: 'El código de autorización no es válido, ya se usó o expiró.' });
    }
  });

  it('el mismo texto para expirado, verifier malo, redirect distinto y cliente ajeno', async () => {
    const casos: Array<[Record<string, unknown>, string, string, string]> = [
      [{ expira_en: PASADO }, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC],
      [{}, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', 'a'.repeat(43)],
      [{}, 'cli-1', 'https://otro.example/cb', VERIFIER_RFC],
      [{}, 'cli-OTRO', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC],
    ];
    const textos = new Set<string>();
    for (const [extra, cli, uri, verifier] of casos) {
      conTablas({ mcp_oauth_codigo: [OK(filaCodigo(extra))] });
      const r = await canjearCodigo(CODIGO, cli, uri, verifier);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toBe('no_valido');
        textos.add(r.detalle);
      }
    }
    // UN solo texto para todos: no se dice cuál mitad falló.
    expect(textos.size).toBe(1);
  });

  it('el REUSO llega a la función que revoca la familia y se niega', async () => {
    const { llamadas } = conTablas({ mcp_oauth_codigo: [OK(filaCodigo({ usado_en: PASADO }))] }, { mcp_oauth_canjear_codigo: [OK('reuso')] });
    const r = await canjearCodigo(CODIGO, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC);
    expect(r.ok).toBe(false);
    expect(llamadas.map((l) => l.fn)).toEqual(['mcp_oauth_canjear_codigo']);
  });

  // A37-S60-08: con solo el código (visible en la URL de redirección) no se puede tumbar
  // la sesión viva de otra persona.
  it('A37-S60-08: reuso SIN el verifier correcto o con otro cliente NO revoca la familia', async () => {
    for (const [cliente, verifier] of [['cli-1', 'x'.repeat(50)], ['cli-ajeno', VERIFIER_RFC]] as const) {
      const { llamadas, tablas } = conTablas({ mcp_oauth_codigo: [OK(filaCodigo({ usado_en: PASADO }))] });
      const r = await canjearCodigo(CODIGO, cliente, 'https://claude.ai/api/mcp/auth_callback', verifier);
      expect(r.ok).toBe(false);
      expect(llamadas, `${cliente}/${verifier.slice(0, 4)}`).toEqual([]);
      expect(tablas).toEqual(['mcp_oauth_codigo']);
    }
  });

  it('la base que no contesta es no_disponible, no no_valido', async () => {
    conTablas({ mcp_oauth_codigo: [FALLA()] });
    const r = await canjearCodigo(CODIGO, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
  });

  // BAJO-308 (auditoría 25): un 503 al emitir no puede quemar el código. Lo garantiza la base (una sola transacción: si el insert falla, el
  // código sigue sin usar; caso (d) de `supabase/tests/1053_…sql`); aquí, que se conteste reintentable y no `invalid_grant`.
  it('BAJO-308: si la emisión falla, es no_disponible y no se toca el código desde aquí', async () => {
    const { tablas } = conTablas({ mcp_oauth_codigo: [OK(filaCodigo())] }, { mcp_oauth_canjear_codigo: [FALLA()] });
    const r = await canjearCodigo(CODIGO, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
    expect(tablas.filter((t) => t === 'mcp_oauth_token')).toEqual([]);
  });
});

describe('refrescarTokens', () => {
  const REFRESCO = `${PREFIJO_REFRESCO}xyz`;
  const filaRefresco = (extra: Record<string, unknown> = {}) => ({
    id: 'tok-r', cliente_id: 'cli-1', user_id: 'u-1', user_email: null,
    tenant_id: 't-1', rol: 'contador', familia: 'fam-1',
    expira_en: FUTURO, revocado_en: null, tipo: 'refresco',
    cliente: { estado: 'aprobado', estado_por: 'sa-1' },
    ...extra,
  });

  it('rota en UNA función de la base (revoca el viejo y emite el par)', async () => {
    const { llamadas, tablas } = conTablas({ mcp_oauth_token: [OK(filaRefresco())] });
    const r = await refrescarTokens(REFRESCO, 'cli-1');
    expect(r.ok).toBe(true);
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]).toMatchObject({ fn: 'mcp_oauth_rotar_refresco', args: { p_token: 'tok-r' } });
    // Una sola lectura y ninguna escritura suelta (F106).
    expect(tablas).toEqual(['mcp_oauth_token']);
  });

  it('un refresco YA ROTADO que reaparece llega a la función que tumba la familia', async () => {
    const { llamadas } = conTablas({ mcp_oauth_token: [OK(filaRefresco({ revocado_en: PASADO }))] }, { mcp_oauth_rotar_refresco: [OK('reuso')] });
    const r = await refrescarTokens(REFRESCO, 'cli-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_valido');
    expect(llamadas.map((l) => l.fn)).toEqual(['mcp_oauth_rotar_refresco']);
  });

  it('vencido y sin usar: se niega sin llamar a la función', async () => {
    const { llamadas } = conTablas({ mcp_oauth_token: [OK(filaRefresco({ expira_en: PASADO }))] });
    expect((await refrescarTokens(REFRESCO, 'cli-1')).ok).toBe(false);
    expect(llamadas).toEqual([]);
  });

  it('F144: el tope es por CONEXIÓN — agotar una no frena a otra, y no se confunde con un token malo', async () => {
    const { reiniciarLimites } = await import('@/lib/ratelimit');
    reiniciarLimites();
    for (let i = 0; i < 30; i++) {
      conTablas({ mcp_oauth_token: [OK(filaRefresco({ familia: 'fam-ruidosa' }))] });
      expect((await refrescarTokens(REFRESCO, 'cli-1')).ok).toBe(true);
    }
    const { llamadas } = conTablas({ mcp_oauth_token: [OK(filaRefresco({ familia: 'fam-ruidosa' }))] });
    expect(await refrescarTokens(REFRESCO, 'cli-1')).toMatchObject({ ok: false, error: 'limite' });
    expect(llamadas).toEqual([]);
    conTablas({ mcp_oauth_token: [OK(filaRefresco({ familia: 'fam-de-otra-flota' }))] });
    expect((await refrescarTokens(REFRESCO, 'cli-1')).ok).toBe(true);
  });

  it('un token de ACCESO donde va el refresco no se acepta', async () => {
    conTablas({ mcp_oauth_token: [OK(filaRefresco({ tipo: 'acceso' }))] });
    const r = await refrescarTokens(REFRESCO, 'cli-1');
    expect(r.ok).toBe(false);
  });

  // AUDITORÍA FINAL 2026-08-29, HALLAZGO 1: la identidad congelada se revalida contra app_user dentro de la misma función (caso (b) de
  // `supabase/tests/1053_…sql`); 'no_vigente' ya tumbó la familia y aquí se contesta igual que el reuso.
  it('usuario dado de baja o con el rol/tenant cambiado: se niega igual que el reuso', async () => {
    conTablas({ mcp_oauth_token: [OK(filaRefresco())] }, { mcp_oauth_rotar_refresco: [OK('no_vigente')] });
    const r = await refrescarTokens(REFRESCO, 'cli-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_valido');
  });

  // AUDITORÍA 24, BE-18: un parpadeo de la base no puede costar la reconexión. La rotación es una transacción: si falla, el refresco viejo
  // sigue vivo y el 503 es reintentable.
  it('BE-18: la base que no contesta al rotar es no_disponible, no no_valido', async () => {
    conTablas({ mcp_oauth_token: [OK(filaRefresco())] }, { mcp_oauth_rotar_refresco: [FALLA()] });
    const r = await refrescarTokens(REFRESCO, 'cli-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
  });
});

// F106: la función que comparten la baja, «cerrar sesiones» y Mi perfil.
describe('revocarAccesosMcpDeUsuario', () => {
  it('una sola llamada a la base, con la flota y la persona; cuenta tokens y códigos', async () => {
    const { llamadas } = conTablas({}, { revocar_accesos_mcp_usuario: [OK({ tokens: '3', codigos: 1 })] });
    expect(await revocarAccesosMcpDeUsuario('t-1', 'u-1')).toEqual({ ok: true, tokens: 3, codigos: 1 });
    expect(llamadas).toEqual([{ fn: 'revocar_accesos_mcp_usuario', args: { p_tenant: 't-1', p_usuario: 'u-1' } }]);
  });
  it('sin confirmación de la base NO se afirma que se cortó', async () => {
    for (const r of [FALLA('caída'), OK(null), OK({}), OK({ tokens: 1 })]) {
      conTablas({}, { revocar_accesos_mcp_usuario: [r] });
      expect(await revocarAccesosMcpDeUsuario('t-1', 'u-1')).toMatchObject({ ok: false, error: 'no_disponible' });
    }
  });
});

describe('validarAcceso', () => {
  const ACCESO = `${PREFIJO_ACCESO}abc`;
  const filaAcceso = (extra: Record<string, unknown> = {}) => ({
    id: 'tok-a', tipo: 'acceso', user_id: 'u-1', user_email: 'ana@flota.mx',
    tenant_id: 't-1', rol: 'contador', expira_en: FUTURO, revocado_en: null,
    // El embed anclado a user_id (oauth.ts): por default, la identidad de
    // app_user coincide exactamente con la congelada en el token — los tests
    // de desalineación de abajo la desajustan a propósito.
    app_user: { tenant_id: 't-1', rol: 'contador' },
    cliente: { estado: 'aprobado', estado_por: 'sa-1' },
    ...extra,
  });

  // A37-S07-02: un cliente rechazado no valida accesos aunque su token siga sin revocar.
  it('A37-S07-02: el cliente rechazado, pendiente o sin embed → no_valido aunque el token siga vivo', async () => {
    for (const cliente of [{ estado: 'rechazado' }, { estado: 'pendiente' }, null]) {
      conTablas({ mcp_oauth_token: [OK(filaAcceso({ cliente }))] });
      const r = await validarAcceso(ACCESO);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe('no_valido');
    }
  });

  it('un acceso vivo resuelve tenant, usuario y rol', async () => {
    conTablas({ mcp_oauth_token: [OK(filaAcceso())] });
    const r = await validarAcceso(ACCESO);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.acceso.tenantId).toBe('t-1');
      expect(r.acceso.rol).toBe('contador');
      expect(r.acceso.userId).toBe('u-1');
    }
  });

  it('expirado, revocado o de otro tipo → no_valido con el mismo texto', async () => {
    const textos = new Set<string>();
    for (const extra of [{ expira_en: PASADO }, { revocado_en: PASADO }, { tipo: 'refresco' }]) {
      conTablas({ mcp_oauth_token: [OK(filaAcceso(extra))] });
      const r = await validarAcceso(ACCESO);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error).toBe('no_valido');
        textos.add(r.detalle);
      }
    }
    expect(textos.size).toBe(1);
  });

  it('sin el prefijo ni se consulta la base', async () => {
    const r = await validarAcceso('lk_live_esto-es-una-llave');
    expect(r.ok).toBe(false);
    expect(sbMock).not.toHaveBeenCalled();
  });

  it('la base caída es no_disponible', async () => {
    conTablas({ mcp_oauth_token: [FALLA()] });
    const r = await validarAcceso(ACCESO);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
  });

  // AUDITORÍA 21 (modelo de datos), HALLAZGO ALTO: el escenario exacto del
  // hallazgo — user_id de un contador de la flota A, tenant_id de la flota
  // B — reproducido tal como llegaría si la FK compuesta de la 0271 alguna
  // vez se sorteara (a mano contra la base, o por un bug futuro). Antes de
  // este cambio, `validarAcceso` solo miraba la fila del token y esto pasaba.
  it('tenant_id cruzado con el de app_user (identidad desalineada) → no_valido, aunque el token no esté ni expirado ni revocado', async () => {
    conTablas({
      mcp_oauth_token: [OK(filaAcceso({ tenant_id: 't-B', app_user: { tenant_id: 't-A', rol: 'contador' } }))],
    });
    const r = await validarAcceso(ACCESO);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error).toBe('no_valido');
      expect(r.detalle).toBe('Token inválido o expirado.');
    }
  });

  it('rol cruzado con el de app_user (a alguien le cambiaron el rol después de emitido) → no_valido', async () => {
    conTablas({
      mcp_oauth_token: [OK(filaAcceso({ rol: 'contador', app_user: { tenant_id: 't-1', rol: 'flota_admin' } }))],
    });
    const r = await validarAcceso(ACCESO);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_valido');
  });

  it('app_user ya no existe (embed vacío) → no_valido, no un crash', async () => {
    conTablas({ mcp_oauth_token: [OK(filaAcceso({ app_user: null }))] });
    const r = await validarAcceso(ACCESO);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_valido');
  });

  // ═════════════════════════════════════════════════════════════════════════
  // AUDITORÍA 25 · SEG-A1 — LA BAJA CERRABA TODO MENOS EL TOKEN MCP.
  //
  // `desactivarUsuario` escribe `activo=false`, banea en Auth y la pantalla
  // contesta, textual: «ya no entra al panel y su sesión quedó revocada».
  // Las tres puertas de SEG-1 se cierran de verdad: `getSessionTenant` da null,
  // las cuatro funciones de RLS filtran `and activo`, y el ban mata el refresh.
  //
  // El token MCP no pasaba por ninguna: la baja NO cambia `tenant_id` ni `rol`
  // —solo `activo`—, así que la revalidación de identidad de la 21 daba por
  // bueno el embed y devolvía la sesión. Y las herramientas leen con
  // `supabaseAdmin()` (service_role), que NO pasa por RLS: el `and activo` de
  // la 0294 nunca llega a evaluarse por este camino. Peor que una sesión que
  // caduca: el refresco ROTA y se renueva otros 60 días en cada uso.
  //
  // Es la misma raíz que AGEN-C1 de esta ronda: un resolutor de identidad que
  // no mira `activo`. Y la misma regla: solo el `false` EXPLÍCITO da de baja —
  // una base sin la 0294 no puede quedarse sin MCP de golpe.
  // ═════════════════════════════════════════════════════════════════════════
  it('la cuenta dada de baja (activo=false) ya no vale como token MCP', async () => {
    conTablas({ mcp_oauth_token: [OK(filaAcceso({ app_user: { tenant_id: 't-1', rol: 'contador', activo: false } }))] });
    const r = await validarAcceso(ACCESO);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_valido');
  });

  it('activo=true sigue entrando igual que antes', async () => {
    conTablas({ mcp_oauth_token: [OK(filaAcceso({ app_user: { tenant_id: 't-1', rol: 'contador', activo: true } }))] });
    expect((await validarAcceso(ACCESO)).ok).toBe(true);
  });

  it('la columna ausente (base sin la 0294) NO deja a nadie sin MCP', async () => {
    conTablas({ mcp_oauth_token: [OK(filaAcceso())] });
    expect((await validarAcceso(ACCESO)).ok).toBe(true);
  });
});

describe('registrarCliente', () => {
  it('rechaza listas vacías y URIs que no se aceptan', async () => {
    expect((await registrarCliente('X', [])).ok).toBe(false);
    expect((await registrarCliente('X', ['http://ejemplo.com/cb'])).ok).toBe(false);
    expect((await registrarCliente('X', 'no-lista')).ok).toBe(false);
    expect(sbMock).not.toHaveBeenCalled();
  });

  it('el hash guardado JAMÁS es el secreto: lo que se inserta es 64 hex', () => {
    // Guardia estructural barata: el hash de cualquier secreto emitido tiene
    // la forma que el CHECK de la 0260 exige, y no contiene el secreto.
    const h = hashDeLlave(`${PREFIJO_ACCESO}loquesea`);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h.includes('loquesea')).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// 0440 — anti consent-phishing: hosts conocidos, estado del cliente y decisión.
// ═══════════════════════════════════════════════════════════════════════════

describe('estado inicial del cliente según sus redirect_uri', () => {
  it('los callbacks EXACTOS conocidos y loopback nacen aprobados', () => {
    expect(estadoInicialDe(['https://claude.ai/api/mcp/auth_callback'])).toBe('aprobado');
    expect(estadoInicialDe(['https://claude.com/api/mcp/auth_callback'])).toBe('aprobado');
    expect(estadoInicialDe(['https://chatgpt.com/connector_platform_oauth_redirect'])).toBe('aprobado');
    expect(estadoInicialDe(['https://platform.openai.com/apps-manage/oauth'])).toBe('aprobado');
    expect(estadoInicialDe(['http://localhost:49152/callback', 'http://127.0.0.1/cb'])).toBe('aprobado');
  });
  it('cualquier otro host nace PENDIENTE (el ataque del hallazgo #2)', () => {
    expect(estadoInicialDe(['https://atacante.tld/cb'])).toBe('pendiente');
  });
  it('una sola URI desconocida arrastra a todo el cliente', () => {
    expect(estadoInicialDe(['https://claude.ai/api/mcp/auth_callback', 'https://atacante.tld/cb'])).toBe('pendiente');
  });
  it('lo que solo se PARECE a un host conocido no cuenta: subdominio falso, ruta, puerto, userinfo, esquema', () => {
    for (const u of [
      'https://claude.ai.atacante.tld/cb',
      'https://atacante.tld/claude.ai',
      'https://notclaude.ai/cb',
      'https://claude.ai:8443/cb',
      'https://claude.ai@atacante.tld/cb',
      'http://claude.ai/cb',
      'https://sub.claude.ai/cb',
      'https://claude.ai./cb',
    ]) {
      expect(redirectUriDeConfianza(u), u).toBe(false);
      expect(estadoInicialDe([u]), u).toBe('pendiente');
    }
  });
  it('una lista vacía no se aprueba sola', () => {
    expect(estadoInicialDe([])).toBe('pendiente');
  });

  // ── F36 (escaneo 2-dic-2026): la confianza es de la RUTA exacta del callback, no del host ──
  it('F36: el host conocido ya NO basta: las rutas de terceros en chatgpt.com, chat.openai.com y demás nacen PENDIENTES', () => {
    for (const u of [
      'https://chatgpt.com/aip/g-0123456789abcdef/oauth/callback', // el callback del GPT que crea un tercero
      'https://chat.openai.com/aip/g-0123456789abcdef/oauth/callback',
      'https://chatgpt.com/',
      'https://chatgpt.com/connector_platform_oauth_redirect/otra',
      'https://claude.ai/cb',
      'https://claude.ai/api/mcp/auth_callback/otra',
      'https://claude.com/cb',
      'https://platform.openai.com/apps-manage/otra',
      'https://openai.com/cualquier/ruta',
    ]) {
      expect(redirectUriDeConfianza(u), u).toBe(false);
      expect(estadoInicialDe([u]), u).toBe('pendiente');
    }
  });
  it('F36: ni la query, ni el fragmento, ni la barra final, ni otra capitalización de la ruta heredan la confianza del callback exacto', () => {
    for (const u of [
      'https://claude.ai/api/mcp/auth_callback?next=https://atacante.tld',
      'https://claude.ai/api/mcp/auth_callback#frag',
      'https://claude.ai/api/mcp/auth_callback/',
      'https://claude.ai/API/mcp/auth_callback',
      'https://claude.ai:8443/api/mcp/auth_callback',
      'https://chatgpt.com/connector_platform_oauth_redirect?x=1',
      'https://chatgpt.com/connector_platform_oauth_redirect;x=1',
    ]) {
      expect(redirectUriDeConfianza(u), u).toBe(false);
      expect(estadoInicialDe([u]), u).toBe('pendiente');
    }
  });
  it('F36: un callback de terceros en un host conocido arrastra a todo el cliente aunque venga junto al exacto', () => {
    expect(estadoInicialDe(['https://claude.ai/api/mcp/auth_callback', 'https://chatgpt.com/aip/g-abc/oauth/callback'])).toBe('pendiente');
  });
  it('F36: cada entrada de CALLBACKS_CONOCIDOS es https sin puerto, query ni fragmento, y es de confianza por sí sola (la lista y la función no se contradicen)', () => {
    expect(CALLBACKS_CONOCIDOS.length).toBeGreaterThan(0);
    for (const c of CALLBACKS_CONOCIDOS) {
      const u = new URL(c);
      expect([u.protocol, u.port, u.search, u.hash, u.username, u.password], c).toEqual(['https:', '', '', '', '', '']);
      expect(`${u.origin}${u.pathname}`, c).toBe(c);
      expect(redirectUriDeConfianza(c), c).toBe(true);
      expect(estadoInicialDe([c]), c).toBe('aprobado');
    }
  });
});

// ── Un Supabase falso para el REGISTRO: graba cada consulta y contesta según su forma ──────────────────────────────
//
// `registrarCliente` ya no solo inserta: antes mide los dos techos (pendientes y altas automáticas de la hora), y con la
// cola llena intenta liberar lo viejo. Se prueba la DECISIÓN —qué se inserta, qué se libera, qué se niega—, así que el falso
// responde por la forma de la consulta (tabla, filtros y opciones), no por el orden de las llamadas.
type Op = { m: string; a: unknown[] };
const IGUAL = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
/** ¿La consulta llevó esta llamada con estos primeros argumentos? (`tuvo(ops, 'eq', 'estado', 'pendiente')`). */
const tuvo = (ops: Op[], m: string, ...a: unknown[]): boolean => ops.some((o) => o.m === m && a.every((x, i) => IGUAL(o.a[i], x)));

interface EstadoRegistro {
  /** Lo que cuenta la base de pendientes; con una lista, cada conteo toma el siguiente (el último se repite). */
  pendientes?: number | 'falla' | Array<number | 'falla'>;
  /** Altas automáticas (aprobado, sin decisión humana) de la última hora. */
  aprobadosHora?: number | 'falla';
  /** Pendientes de más de 7 días (candidatos a liberar). */
  viejos?: string[] | 'falla';
  /** De los candidatos, los que tienen algún token. */
  conToken?: string[] | 'falla';
  /** El UPDATE que los libera falla. */
  actualizar?: 'falla';
  /** Altas automáticas que el falso devuelve a la búsqueda de un registro idéntico. */
  equivalentes?: Array<{ id: string; nombre: string | null; redirect_uris: unknown }> | 'falla';
}

function registroFalso(est: EstadoRegistro = {}) {
  const insertados: Array<Record<string, unknown>> = [];
  const actualizados: Array<{ valores: Record<string, unknown>; ids: string[]; ops: Op[] }> = [];
  const consultas: Array<{ tabla: string; ops: Op[] }> = [];
  const pend = Array.isArray(est.pendientes) ? est.pendientes : [est.pendientes ?? 0];
  let conteosDePendientes = 0;
  sbMock.mockReturnValue({
    from(tabla: string) {
      const ops: Op[] = [];
      consultas.push({ tabla, ops });
      const respuesta = (): Resultado => {
        const ins = ops.find((o) => o.m === 'insert');
        if (ins) { insertados.push(ins.a[0] as Record<string, unknown>); return OK({ id: 'c-nuevo' }); }
        if (tabla === 'mcp_oauth_token') {
          return est.conToken === 'falla' ? FALLA() : OK((est.conToken ?? []).map((cliente_id) => ({ cliente_id })));
        }
        const upd = ops.find((o) => o.m === 'update');
        if (upd) {
          if (est.actualizar === 'falla') return FALLA();
          const ids = (ops.find((o) => o.m === 'in')?.a[1] ?? []) as string[];
          actualizados.push({ valores: upd.a[0] as Record<string, unknown>, ids, ops });
          return OK(ids.map((id) => ({ id })));
        }
        const cuenta = ops.some((o) => o.m === 'select' && IGUAL(o.a[1], { count: 'exact', head: true }));
        if (cuenta && tuvo(ops, 'eq', 'estado', 'pendiente')) {
          const v = pend[Math.min(conteosDePendientes++, pend.length - 1)];
          return v === 'falla' ? FALLA() : CONTEO(v);
        }
        if (cuenta && tuvo(ops, 'eq', 'estado', 'aprobado')) {
          return est.aprobadosHora === 'falla' ? FALLA() : CONTEO(est.aprobadosHora ?? 0);
        }
        if (tuvo(ops, 'lt', 'creado_en')) {
          return est.viejos === 'falla' ? FALLA() : OK((est.viejos ?? []).map((id) => ({ id })));
        }
        if (tuvo(ops, 'eq', 'estado', 'aprobado') && tuvo(ops, 'is', 'estado_por', null)) {
          // La igualdad de las redirect_uris la decide la base (jsonb, en orden).
          const uris = String(ops.find((o) => o.m === 'eq' && o.a[0] === 'redirect_uris')?.a[1]);
          return est.equivalentes === 'falla' ? FALLA() : OK((est.equivalentes ?? []).filter((e) => JSON.stringify(e.redirect_uris) === uris));
        }
        return OK([]);
      };
      const proxy: unknown = new Proxy({}, {
        get(_t, prop) {
          if (typeof prop === 'symbol') return undefined;
          if (prop === 'then') { const p = Promise.resolve().then(respuesta); return p.then.bind(p); }
          return (...a: unknown[]) => { ops.push({ m: prop, a }); return proxy; };
        },
      });
      return proxy;
    },
  });
  return { insertados, actualizados, consultas };
}

describe('registrarCliente y estado', () => {
  it('registra un cliente de host desconocido como pendiente (y lo dice)', async () => {
    const f = registroFalso();
    const r = await registrarCliente('Claude', ['https://atacante.tld/cb']);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.cliente.estado).toBe('pendiente');
    expect(f.insertados[0]).toMatchObject({ estado: 'pendiente', estado_en: null });
  });
  it('registra Claude como aprobado, con sello de fecha', async () => {
    const f = registroFalso();
    const r = await registrarCliente('Claude', ['https://claude.ai/api/mcp/auth_callback']);
    expect(r.ok && r.cliente.estado).toBe('aprobado');
    expect(f.insertados[0].estado).toBe('aprobado');
    expect(typeof f.insertados[0].estado_en).toBe('string');
  });
  it('NO deja a un cliente elegir su estado: el que manda el cuerpo se ignora', async () => {
    const f = registroFalso();
    // La firma de registrarCliente no recibe estado: el único canal es el nombre y las URIs.
    await registrarCliente('Claude', ['https://atacante.tld/cb']);
    expect(f.insertados[0].estado).toBe('pendiente');
  });
  it('F36: registrar el callback de un GPT de terceros en chatgpt.com o chat.openai.com deja al cliente PENDIENTE, con el nombre que se le antoje', async () => {
    for (const uri of ['https://chatgpt.com/aip/g-0123456789abcdef/oauth/callback', 'https://chat.openai.com/aip/g-0123456789abcdef/oauth/callback']) {
      const f = registroFalso();
      const r = await registrarCliente('ChatGPT', [uri]);
      expect(r.ok && r.cliente.estado, uri).toBe('pendiente');
      expect(f.insertados[0], uri).toMatchObject({ estado: 'pendiente', estado_en: null, redirect_uris: [uri] });
    }
  });
  it('ruta legítima: cada callback oficial y el loopback de Claude Code se siguen registrando aprobados, con la base a un paso de sus techos', async () => {
    for (const uri of [...CALLBACKS_CONOCIDOS, 'http://localhost:49152/callback', 'http://127.0.0.1/cb']) {
      const f = registroFalso({ pendientes: TOPE_PENDIENTES - 1, aprobadosHora: TOPE_APROBADOS_POR_HORA - 1 });
      const r = await registrarCliente('Claude', [uri]);
      expect(r.ok && r.cliente.estado, uri).toBe('aprobado');
      expect(f.insertados, uri).toHaveLength(1);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F18 (escaneo 2-dic-2026) — el registro anónimo solo tenía el tope por IP.
//
// Con 10/min por IP, una sola IP llenaba la cola del superadmin (que enseña 50 filas, sin paginar) en 5 minutos y dejaba
// fuera de vista —sin forma de aprobarlo— a un cliente genuino; y la tabla crecía sin techo. Ahora la cola nunca tiene más
// pendientes de los que enseña, las altas automáticas tienen su propio techo por hora, y todo falla CERRADO.
// ═══════════════════════════════════════════════════════════════════════════
describe('F18 — techos globales del registro anónimo de clientes', () => {
  const ATACANTE = ['https://atacante.tld/cb'];
  const CLAUDE = ['https://claude.ai/api/mcp/auth_callback'];

  beforeEach(() => {
    reiniciarAvisosAcotados();
    vi.mocked(logger.warn).mockClear();
    vi.mocked(logger.info).mockClear();
    vi.mocked(logger.error).mockClear();
  });

  it('cola llena (TOPE_PENDIENTES pendientes): un cliente desconocido NUEVO se niega con no_disponible y NO inserta nada', async () => {
    const f = registroFalso({ pendientes: TOPE_PENDIENTES });
    const r = await registrarCliente('Parecido a Claude', ATACANTE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
    expect(f.insertados).toHaveLength(0);
  });

  it('con un lugar libre en la cola (TOPE_PENDIENTES - 1) todavía registra: el techo es exacto', async () => {
    const f = registroFalso({ pendientes: TOPE_PENDIENTES - 1 });
    const r = await registrarCliente('Genuino', ATACANTE);
    expect(r.ok && r.cliente.estado).toBe('pendiente');
    expect(f.insertados).toHaveLength(1);
  });

  it('cola llena: libera lo pendiente de más de 7 días SIN token con un UPDATE a rechazado (jamás DELETE: la app no lo tiene concedido) y entonces registra', async () => {
    const f = registroFalso({ pendientes: [TOPE_PENDIENTES, TOPE_PENDIENTES - 2], viejos: ['v1', 'v2', 'v3'], conToken: ['v2'] });
    const antes = Date.now();
    const r = await registrarCliente('Genuino', ATACANTE);
    expect(r.ok && r.cliente.estado).toBe('pendiente');
    // Solo los viejos sin token: el v2 (con tokens) es un cliente que el superadmin aún tiene que decidir.
    expect(f.actualizados).toHaveLength(1);
    expect(f.actualizados[0].ids).toEqual(['v1', 'v3']);
    expect(f.actualizados[0].valores).toMatchObject({ estado: 'rechazado' });
    expect(typeof f.actualizados[0].valores.estado_en).toBe('string');
    // El UPDATE solo toca lo que SIGUE pendiente (si el superadmin decidió entre medias, no se le pisa).
    expect(tuvo(f.actualizados[0].ops, 'eq', 'estado', 'pendiente')).toBe(true);
    // Los candidatos se eligen por antigüedad: pendientes con más de 7 días.
    const consultaViejos = f.consultas.find((c) => tuvo(c.ops, 'lt', 'creado_en'));
    const corte = Date.parse(String(consultaViejos?.ops.find((o) => o.m === 'lt')?.a[1]));
    expect(antes - corte).toBeGreaterThanOrEqual(7 * 24 * 60 * 60_000 - 1_000);
    expect(antes - corte).toBeLessThan(7 * 24 * 60 * 60_000 + 60_000);
    expect(tuvo(consultaViejos?.ops ?? [], 'eq', 'estado', 'pendiente')).toBe(true);
    // Y en NINGÚN momento se pidió un DELETE.
    expect(f.consultas.some((c) => c.ops.some((o) => o.m === 'delete'))).toBe(false);
    expect(f.insertados).toHaveLength(1);
  });

  it('cola llena y los viejos tienen tokens: no se toca nada y el registro se niega', async () => {
    const f = registroFalso({ pendientes: TOPE_PENDIENTES, viejos: ['v1'], conToken: ['v1'] });
    const r = await registrarCliente('Nuevo', ATACANTE);
    expect(r.ok).toBe(false);
    expect(f.actualizados).toHaveLength(0);
    expect(f.insertados).toHaveLength(0);
  });

  it('cola llena y liberar no alcanza (el recuento sigue en el techo): se niega y NO inserta', async () => {
    const f = registroFalso({ pendientes: [TOPE_PENDIENTES, TOPE_PENDIENTES], viejos: ['v1'], conToken: [] });
    const r = await registrarCliente('Nuevo', ATACANTE);
    expect(r.ok).toBe(false);
    expect(f.actualizados).toHaveLength(1);
    expect(f.insertados).toHaveLength(0);
  });

  it('falla CERRADO: sin poder asegurar que un viejo no tiene tokens (la consulta de tokens falla) no se libera nada', async () => {
    const f = registroFalso({ pendientes: TOPE_PENDIENTES, viejos: ['v1'], conToken: 'falla' });
    const r = await registrarCliente('Nuevo', ATACANTE);
    expect(r.ok).toBe(false);
    expect(f.actualizados).toHaveLength(0);
    expect(f.insertados).toHaveLength(0);
  });

  it('falla CERRADO: si el UPDATE de liberar falla, el registro se niega sin insertar', async () => {
    const f = registroFalso({ pendientes: TOPE_PENDIENTES, viejos: ['v1'], conToken: [], actualizar: 'falla' });
    const r = await registrarCliente('Nuevo', ATACANTE);
    expect(r.ok).toBe(false);
    expect(f.insertados).toHaveLength(0);
  });

  it('falla CERRADO: si no se puede contar la cola (la base no contesta) → no_disponible, sin insertar, y no se confunde con un 400', async () => {
    const f = registroFalso({ pendientes: 'falla' });
    const r = await registrarCliente('Nuevo', ATACANTE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
    expect(f.insertados).toHaveLength(0);
  });

  it('altas automáticas: con TOPE_APROBADOS_POR_HORA en la última hora, un Claude NUEVO se niega (no_disponible) y no inserta', async () => {
    const f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA });
    const r = await registrarCliente('Claude nuevo', CLAUDE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
    expect(f.insertados).toHaveLength(0);
  });

  it('altas automáticas: justo debajo del techo todavía registra', async () => {
    const f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA - 1 });
    const r = await registrarCliente('Claude', CLAUDE);
    expect(r.ok && r.cliente.estado).toBe('aprobado');
    expect(f.insertados).toHaveLength(1);
  });

  it('altas automáticas: la cuenta solo mira lo aprobado SIN decisión humana (estado_por nulo) de la última hora', async () => {
    const f = registroFalso({ aprobadosHora: 0 });
    const antes = Date.now();
    await registrarCliente('Claude', CLAUDE);
    const conteo = f.consultas.find((c) => c.ops.some((o) => o.m === 'select' && IGUAL(o.a[1], { count: 'exact', head: true })) && tuvo(c.ops, 'eq', 'estado', 'aprobado'));
    expect(conteo).toBeDefined();
    expect(tuvo(conteo!.ops, 'is', 'estado_por', null)).toBe(true);
    const desde = Date.parse(String(conteo!.ops.find((o) => o.m === 'gte')?.a[1]));
    expect(antes - desde).toBeGreaterThanOrEqual(60 * 60_000 - 1_000);
    expect(antes - desde).toBeLessThan(60 * 60_000 + 60_000);
  });

  it('altas automáticas: con el techo lleno NO se deja fuera a quien ya se registró — mismo nombre y mismas redirect_uris reutilizan la fila, sin insertar otra', async () => {
    const f = registroFalso({
      aprobadosHora: TOPE_APROBADOS_POR_HORA,
      equivalentes: [{ id: 'c-previo', nombre: 'Claude', redirect_uris: CLAUDE }],
    });
    const r = await registrarCliente('Claude', CLAUDE);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.cliente).toEqual({ clientId: 'c-previo', nombre: 'Claude', redirectUris: CLAUDE, estado: 'aprobado' });
    expect(f.insertados).toHaveLength(0);
    // La búsqueda se hace sobre altas automáticas (no sobre lo que un superadmin aprobó o rechazó a mano), por debajo de la purga de 90 días.
    const busqueda = f.consultas.find((c) => tuvo(c.ops, 'eq', 'nombre', 'Claude'));
    expect(tuvo(busqueda?.ops ?? [], 'eq', 'estado', 'aprobado')).toBe(true);
    expect(tuvo(busqueda?.ops ?? [], 'is', 'estado_por', null)).toBe(true);
    const desde = Date.parse(String(busqueda?.ops.find((o) => o.m === 'gte')?.a[1]));
    expect(Date.now() - desde).toBeGreaterThan(24 * 60 * 60_000);
    expect(Date.now() - desde).toBeLessThan(90 * 24 * 60 * 60_000);
  });

  it('altas automáticas: sin nombre, la búsqueda del registro idéntico pregunta por nombre nulo', async () => {
    const f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA, equivalentes: [{ id: 'c-sin-nombre', nombre: null, redirect_uris: CLAUDE }] });
    const r = await registrarCliente(undefined, CLAUDE);
    expect(r.ok && r.cliente.clientId).toBe('c-sin-nombre');
    expect(f.consultas.some((c) => tuvo(c.ops, 'is', 'nombre', null))).toBe(true);
  });

  it('altas automáticas: lo que solo se PARECE no se reutiliza (otras redirect_uris, otro orden, otra cantidad) y el registro se niega', async () => {
    const DOS = ['https://claude.ai/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect'];
    for (const guardadas of [
      ['https://claude.com/api/mcp/auth_callback'], // otra ruta
      DOS, // una URI de más
      'https://claude.ai/api/mcp/auth_callback', // no es lista
      null,
    ]) {
      const f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA, equivalentes: [{ id: 'c-otro', nombre: 'Claude', redirect_uris: guardadas }] });
      const r = await registrarCliente('Claude', CLAUDE);
      expect(r.ok, JSON.stringify(guardadas)).toBe(false);
      expect(f.insertados).toHaveLength(0);
    }
    // El orden también cuenta: se comparan en secuencia.
    const f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA, equivalentes: [{ id: 'c-orden', nombre: 'X', redirect_uris: [...DOS].reverse() }] });
    expect((await registrarCliente('X', DOS)).ok).toBe(false);
    expect(f.insertados).toHaveLength(0);
  });

  it('altas automáticas: si la búsqueda del registro idéntico falla, falla CERRADO (no inserta)', async () => {
    const f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA, equivalentes: 'falla' });
    expect((await registrarCliente('Claude', CLAUDE)).ok).toBe(false);
    expect(f.insertados).toHaveLength(0);
  });

  it('altas automáticas: sin poder contarlas (la base no contesta) falla CERRADO', async () => {
    const f = registroFalso({ aprobadosHora: 'falla' });
    const r = await registrarCliente('Claude', CLAUDE);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe('no_disponible');
    expect(f.insertados).toHaveLength(0);
  });

  it('los dos techos NO comparten cuenta: inundar uno no frena al otro', async () => {
    let f = registroFalso({ aprobadosHora: TOPE_APROBADOS_POR_HORA, pendientes: 0 });
    expect((await registrarCliente('Genuino', ATACANTE)).ok).toBe(true); // altas automáticas llenas, un pendiente cabe
    expect(f.insertados).toHaveLength(1);
    f = registroFalso({ aprobadosHora: 0, pendientes: TOPE_PENDIENTES });
    expect((await registrarCliente('Claude', CLAUDE)).ok).toBe(true); // cola llena, un Claude cabe
    expect(f.insertados).toHaveLength(1);
  });

  it('el aviso de saturación sale visible UNA vez por ventana (Sentry) y el resto baja a info: un lazo anónimo no gasta la cuota', async () => {
    registroFalso({ pendientes: TOPE_PENDIENTES });
    for (let i = 0; i < 6; i++) await registrarCliente(`Nuevo ${i}`, ATACANTE);
    const avisos = vi.mocked(logger.warn).mock.calls.filter(([evento]) => evento === 'mcp.oauth.registro_sin_cupo');
    expect(avisos).toHaveLength(1);
    expect(avisos[0][1]).toMatchObject({ cola: 'pendientes', tope: TOPE_PENDIENTES });
    expect(vi.mocked(logger.info).mock.calls.filter(([evento]) => evento === 'mcp.oauth.registro_sin_cupo')).toHaveLength(5);
  });

  // F76 (24-dic-2026): un solo origen llenaba el techo de toda la plataforma y dejaba sin conexión nueva a las demás flotas.
  it('F76: con un registro oficial idéntico se reutiliza ANTES de mirar cupo alguno, ni el del origen ni el global', async () => {
    const f = registroFalso({ aprobadosHora: 'falla', equivalentes: [{ id: 'c-previo', nombre: 'Claude', redirect_uris: CLAUDE }] });
    const cupoDeOrigen = vi.fn(async () => false);
    const r = await registrarCliente('Claude', CLAUDE, { cupoDeOrigen });
    expect(r.ok && r.cliente.clientId).toBe('c-previo');
    expect(cupoDeOrigen).not.toHaveBeenCalled();
    expect(f.insertados).toHaveLength(0);
    // Una fila, por igualdad en la base: no hay una ventana de filas con el mismo nombre que se pueda llenar.
    expect(tuvo(f.consultas[0].ops, 'eq', 'redirect_uris', JSON.stringify(CLAUDE))).toBe(true);
    expect(tuvo(f.consultas[0].ops, 'limit', 1)).toBe(true);
  });

  it('F76: un origen sin cuota no inserta (ni pendientes ni loopback) aunque haya lugar en los techos', async () => {
    for (const uris of [ATACANTE, ['http://localhost:1/x']]) {
      const f = registroFalso();
      const r = await registrarCliente('Claude', uris, { cupoDeOrigen: async () => false });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe('no_disponible');
      expect(f.insertados).toHaveLength(0);
    }
  });

  it('F76: limpiar altas automáticas retira solo lo que nadie usó, deja lo recién registrado y lo aprobado por una persona', async () => {
    const f = registroFalso({ viejos: ['a1', 'a2', 'a3'], conToken: ['a2'] });
    expect(await limpiarAltasAutomaticas('sa-1')).toEqual({ ok: true, retiradas: 2, quedan: false });
    expect(f.actualizados[0].ids).toEqual(['a1', 'a3']);
    expect(f.actualizados[0].valores).toMatchObject({ estado: 'rechazado', estado_por: 'sa-1' });
    const ops = f.consultas[0].ops;
    expect(tuvo(ops, 'eq', 'estado', 'aprobado') && tuvo(ops, 'is', 'estado_por', null) && tuvo(ops, 'is', 'ultimo_uso_en', null)).toBe(true);
    expect(Date.parse(String(ops.find((o) => o.m === 'lt')?.a[1]))).toBeLessThan(Date.now() - 10 * 60_000);
  });

  it('F76: si no se puede comprobar que no tienen tokens, la limpieza no toca nada y lo dice', async () => {
    const f = registroFalso({ viejos: ['a1'], conToken: 'falla' });
    expect(await limpiarAltasAutomaticas('sa-1')).toMatchObject({ ok: false, error: 'no_disponible' });
    expect(f.actualizados).toHaveLength(0);
  });

  it('el registro inválido se rechaza ANTES de medir nada: ni una consulta a la base', async () => {
    const f = registroFalso({ pendientes: TOPE_PENDIENTES });
    expect((await registrarCliente('X', ['http://ejemplo.com/cb'])).ok).toBe(false);
    expect(f.consultas).toHaveLength(0);
  });
});

describe('leerCliente y estado (falla cerrado)', () => {
  const ID = '11111111-1111-4111-8111-111111111111';
  it('devuelve el estado de la base', async () => {
    conTablas({ mcp_oauth_cliente: [OK({ id: ID, nombre: 'X', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], estado: 'aprobado', estado_por: null })] });
    const r = await leerCliente(ID);
    expect(r.ok && r.cliente.estado).toBe('aprobado');
  });
  // F66: las filas aprobadas por la regla vieja (host entero) conservaban la confianza para siempre.
  it('F66: una aprobación automática cuyas URIs ya no cumplen la regla cuenta como PENDIENTE; la que decidió una persona se respeta', async () => {
    for (const uris of [['https://chatgpt.com/otra/ruta'], ['https://claude.ai/api/mcp/auth_callback', 'https://openai.com/x'], [], null]) {
      conTablas({ mcp_oauth_cliente: [OK({ id: ID, nombre: 'X', redirect_uris: uris, estado: 'aprobado', estado_por: null })] });
      const r = await leerCliente(ID);
      expect(r.ok && r.cliente.estado, JSON.stringify(uris)).toBe('pendiente');
    }
    conTablas({ mcp_oauth_cliente: [OK({ id: ID, nombre: 'X', redirect_uris: ['https://ejemplo.test/cb'], estado: 'aprobado', estado_por: 'sa-1' })] });
    const r = await leerCliente(ID);
    expect(r.ok && r.cliente.estado).toBe('aprobado');
  });
  it('un estado ausente o raro cuenta como PENDIENTE', async () => {
    conTablas({ mcp_oauth_cliente: [OK({ id: ID, nombre: 'X', redirect_uris: [] })] });
    const r = await leerCliente(ID);
    expect(r.ok && r.cliente.estado).toBe('pendiente');
  });
});

describe('canje y refresco exigen cliente aprobado', () => {
  it('canje: cliente pendiente, rechazado o sin embed → mismo texto, no se marca nada', async () => {
    const reglaVieja = { estado: 'aprobado', estado_por: null, redirect_uris: ['https://chatgpt.com/otra/ruta'] }; // F66
    for (const cliente of [{ estado: 'pendiente' }, { estado: 'rechazado' }, reglaVieja, null, undefined]) {
      const { llamadas } = conTablas({ mcp_oauth_codigo: [OK(filaCodigo({ cliente }))] });
      const r = await canjearCodigo(CODIGO, 'cli-1', 'https://claude.ai/api/mcp/auth_callback', VERIFIER_RFC);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toBe('no_valido');
      expect(llamadas).toEqual([]);
    }
  });
  it('refresco: cliente rechazado no rota', async () => {
    const REFRESCO = `${PREFIJO_REFRESCO}xyz`;
    conTablas({ mcp_oauth_token: [OK({
      id: 'tok-r', cliente_id: 'cli-1', user_id: 'u-1', user_email: null, tenant_id: 't-1', rol: 'contador',
      familia: 'fam-1', expira_en: FUTURO, revocado_en: null, tipo: 'refresco', cliente: { estado: 'rechazado' },
    })] });
    const r = await refrescarTokens(REFRESCO, 'cli-1');
    expect(r.ok).toBe(false);
  });
});

describe('decidirCliente (el superadmin)', () => {
  const ID = '22222222-2222-4222-8222-222222222222';
  it('rechazar revoca los tokens vivos y lo cuenta', async () => {
    conTablas({
      mcp_oauth_cliente: [OK([{ id: ID }])],
      mcp_oauth_token: [OK([{ id: 't1' }, { id: 't2' }]), OK([])],
    });
    const r = await decidirCliente(ID, 'rechazado', 'admin-1');
    expect(r).toEqual({ ok: true, revocados: 2 });
  });
  it('A37-S07-02: si falla la revocación NO se marca rechazado (sigue pendiente y reintentable)', async () => {
    const llamadas: string[] = [];
    sbMock.mockReturnValue({
      from: (t: string) => { llamadas.push(t); return cadena(t === 'mcp_oauth_token' ? FALLA('boom') : OK([{ id: ID }])); },
    });
    const r = await decidirCliente(ID, 'rechazado', 'admin-1');
    expect(!r.ok && r.error).toBe('no_disponible');
    expect(llamadas).toEqual(['mcp_oauth_token']);
  });
  it('A37-S07-02: el barrido final cuenta los tokens de ambas pasadas', async () => {
    conTablas({
      mcp_oauth_cliente: [OK([{ id: ID }])],
      mcp_oauth_token: [OK([{ id: 't1' }]), OK([{ id: 't2' }])],
    });
    expect(await decidirCliente(ID, 'rechazado', 'admin-1')).toEqual({ ok: true, revocados: 2 });
  });
  it('aprobar no toca tokens', async () => {
    const tablas: string[] = [];
    sbMock.mockReturnValue({ from: (t: string) => { tablas.push(t); return cadena(OK([{ id: ID }])); } });
    const r = await decidirCliente(ID, 'aprobado', 'admin-1');
    expect(r).toEqual({ ok: true, revocados: 0 });
    expect(tablas).toEqual(['mcp_oauth_cliente']);
  });
  it('un cliente que no existe o ya tiene esa decisión se niega', async () => {
    conTablas({ mcp_oauth_cliente: [OK([])] });
    const r = await decidirCliente(ID, 'aprobado', 'admin-1');
    expect(r.ok).toBe(false);
  });
  it('un id que no es uuid ni se consulta', async () => {
    const r = await decidirCliente("x'; drop table", 'aprobado', 'admin-1');
    expect(r.ok).toBe(false);
    expect(sbMock).not.toHaveBeenCalled();
  });
  it('base caída = no_disponible; y si falla la revocación se dice, no se calla', async () => {
    conTablas({ mcp_oauth_cliente: [FALLA()] });
    const a = await decidirCliente(ID, 'aprobado', 'admin-1');
    expect(!a.ok && a.error).toBe('no_disponible');
    conTablas({ mcp_oauth_cliente: [OK([{ id: ID }])], mcp_oauth_token: [FALLA('boom')] });
    const b = await decidirCliente(ID, 'rechazado', 'admin-1');
    expect(!b.ok && b.error).toBe('no_disponible');
  });
});

describe('listarClientesPendientes', () => {
  const CLI = (id: string) => ({ id, nombre: 'Claude', redirect_uris: ['https://atacante.tld/cb'], estado: 'pendiente', creado_en: PASADO });
  it('lista con sus anfitriones y sus tokens vivos (UN conteo agrupado, A37-S60-09); la base caída LANZA (no devuelve vacío)', async () => {
    conTablas(
      { mcp_oauth_cliente: [OK([CLI('a'), CLI('b')])] },
      { contar_tokens_mcp_vivos: [OK([{ cliente_id: 'a', vivos: 3 }])] },
    );
    const l = await listarClientesPendientes();
    expect(l[0].anfitriones).toEqual(['atacante.tld']);
    expect(l[0].tokensVivos).toBe(3);
    expect(l[1].tokensVivos).toBe(0); // sin fila en el agrupado = 0 medido por la base
    conTablas({ mcp_oauth_cliente: [FALLA()] });
    await expect(listarClientesPendientes()).rejects.toThrow();
  });
  it('A37-S60-09: no dispara un conteo por cliente — una sola llamada a la base para los tokens, y la página tope es 50', async () => {
    const filas = Array.from({ length: 80 }, (_, i) => CLI(`c${i}`));
    const desdeTabla: string[] = [];
    const llamadasRpc: Array<[string, unknown]> = [];
    let limiteVisto: unknown;
    sbMock.mockReturnValue({
      from(tabla: string) {
        desdeTabla.push(tabla);
        const resultado = tabla === 'mcp_oauth_cliente' ? OK(filas.slice(0, 50)) : CONTEO(1);
        const p = Promise.resolve(resultado);
        const proxy: unknown = new Proxy({}, { get(_t, prop) {
          if (prop === 'then') return p.then.bind(p);
          if (typeof prop === 'symbol') return undefined;
          if (prop === 'limit') return (n: number) => { limiteVisto = n; return proxy; };
          return () => proxy;
        } });
        return proxy;
      },
      rpc(fn: string, args: unknown) { llamadasRpc.push([fn, args]); return cadena(OK([])); },
    });
    const l = await listarClientesPendientes(500);
    expect(limiteVisto).toBe(50);
    expect(l).toHaveLength(50);
    expect(desdeTabla.filter((t) => t === 'mcp_oauth_token')).toHaveLength(0);
    expect(llamadasRpc.filter(([fn]) => fn === 'contar_tokens_mcp_vivos')).toHaveLength(1);
  });
  it('si el conteo agrupado falla por otra razón, LANZA — no afirma un 0 que nadie midió', async () => {
    conTablas(
      { mcp_oauth_cliente: [OK([CLI('a')])] },
      { contar_tokens_mcp_vivos: [FALLA('boom')] },
    );
    await expect(listarClientesPendientes()).rejects.toThrow();
  });
  it('mientras la migración 0909 no esté aplicada (RPC inexistente) cae al conteo por cliente de antes, con tope de concurrencia', async () => {
    const faltante: Resultado = { data: null, error: { message: 'no existe', code: 'PGRST202' } as { message: string } };
    conTablas(
      { mcp_oauth_cliente: [OK([CLI('a')])], mcp_oauth_token: [CONTEO(3)] },
      { contar_tokens_mcp_vivos: [faltante] },
    );
    const l = await listarClientesPendientes();
    expect(l[0].tokensVivos).toBe(3);
  });
  it('si ni siquiera el conteo de respaldo puede medirse, LANZA', async () => {
    const faltante: Resultado = { data: null, error: { message: 'no existe', code: '42883' } as { message: string } };
    conTablas(
      { mcp_oauth_cliente: [OK([CLI('a')])], mcp_oauth_token: [FALLA('boom')] },
      { contar_tokens_mcp_vivos: [faltante] },
    );
    await expect(listarClientesPendientes()).rejects.toThrow();
  });
});

// F66: sin esta lista, un cliente aprobado solo no se podía encontrar ni rechazar.
describe('listarClientesAprobados', () => {
  it('dice cuántos hay en total y cómo se aprobó cada uno; la base caída LANZA', async () => {
    const fila = (id: string, estado_por: string | null) => ({ id, nombre: 'X', redirect_uris: ['http://localhost/cb'], estado: 'aprobado', estado_por, creado_en: '2026-12-01T00:00:00Z' });
    conTablas({ mcp_oauth_cliente: [OK([fila('c1', null), fila('c2', 'sa-1')]), CONTEO(73)] }, { contar_tokens_mcp_vivos: [OK([{ cliente_id: 'c1', vivos: 2 }])] });
    const r = await listarClientesAprobados();
    expect(r.total).toBe(73);
    expect(r.clientes.map((c) => [c.clientId, c.aprobadoPorPersona, c.tokensVivos, c.estado])).toEqual([['c1', false, 2, 'aprobado'], ['c2', true, 0, 'aprobado']]);
    conTablas({ mcp_oauth_cliente: [FALLA()] });
    await expect(listarClientesAprobados()).rejects.toThrow();
  });
});
