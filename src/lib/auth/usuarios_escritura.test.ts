// ═══════════════════════════════════════════════════════════════════════════
// GESTIÓN DEL EQUIPO (auditoría 24, SEG-1 / H5).
//
// Lo que se fija NO es que el mock de Supabase funcione: es lo que el motor
// le MANDA y a qué reacciona —
//   · todo UPDATE va anclado a `tenant_id` y comprueba filas devueltas;
//   · la baja escribe `activo=false` + sello + BAN en Auth + bitácora;
//   · nadie se toca a sí mismo, ni al superadmin, ni al último dueño;
//   · un ban que falla se DICE (`sesionRevocada:false`), no se finge.
//
// AUDITORÍA ADVERSARIAL (21-oct-2026), HALLAZGO ALTO #2 — TOCTOU: el recuento
// del «último dueño activo» y el UPDATE de la fila ya NO son dos consultas
// separadas desde este módulo; son UNA llamada a la RPC atómica
// (`equipo_cambiar_rol` / `equipo_desactivar_usuario`, migración 0845) que
// hace las dos cosas en la MISMA transacción, bajo un candado por tenant. Lo
// que este archivo fija de ese cierre:
//   · cambiarRolUsuario/desactivarUsuario YA NO hacen su propio SELECT de
//     conteo — un solo SELECT (leerObjetivo) y una sola llamada a `rpc`;
//   · la RPC se llama con tenant, usuario, rol ACTUAL leído y (para la baja)
//     el actor — la base decide 'ok' | 'ultimo_dueno' | 'conflicto';
//   · dos llamadas que «se traslapan» (simuladas con Promise.allSettled,
//     dejando que la RPC — que en la base real se serializa con el candado —
//     responda 'ok' a una y 'ultimo_dueno' a la otra) nunca producen DOS
//     bajas/degradaciones exitosas sobre los dos únicos dueños. La prueba de
//     que el candado de Postgres de verdad serializa dos SESIONES
//     concurrentes (no solo que este módulo propaga bien lo que la RPC
//     contesta) vive en `supabase/tests/0846_equipo_candado_ultimo_dueno_
//     concurrencia.sh`, contra Postgres real — un mock de un solo hilo no
//     puede demostrar una condición de carrera de dos transacciones.
// ═══════════════════════════════════════════════════════════════════════════
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Registro = {
  tabla: string; op: string | null; payload: unknown;
  eq: Array<[string, unknown]>; neq: Array<[string, unknown]>; select: string | null; head: boolean;
};
type Respuesta = { data?: unknown; error?: { message: string } | null; count?: number | null };

const llamadas: Registro[] = [];
const colas = new Map<string, Respuesta[]>();

function contestar(tabla: string): Respuesta {
  const cola = colas.get(tabla) ?? [];
  const r = cola.length > 1 ? cola.shift() : cola[0];
  return r ?? { data: null, error: null };
}

function builder(tabla: string) {
  const r: Registro = { tabla, op: null, payload: null, eq: [], neq: [], select: null, head: false };
  llamadas.push(r);
  const b: Record<string, unknown> = {};
  b.update = (p: unknown) => { r.op = 'update'; r.payload = p; return b; };
  b.select = (cols: string, opts?: { head?: boolean }) => { r.select = cols; r.head = !!opts?.head; if (!r.op) r.op = 'select'; return b; };
  b.eq = (c: string, v: unknown) => { r.eq.push([c, v]); return b; };
  b.neq = (c: string, v: unknown) => { r.neq.push([c, v]); return b; };
  b.is = (c: string, v: unknown) => { r.eq.push([`${c} is`, v]); return b; };
  b.not = (c: string, op: string, v: unknown) => { r.neq.push([`${c} ${op}`, v]); return b; };
  b.order = () => b;
  b.limit = () => b;
  b.maybeSingle = async () => contestar(tabla);
  b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
    Promise.resolve(contestar(tabla)).then(res, rej);
  return b;
}

vi.mock('@/lib/likida/conectores/cofre', async (i) => ({ ...(await i<object>()), cifrar: () => 'cifrado' }));
const updateUserById = vi.fn(async (..._a: unknown[]): Promise<{ error: { message: string } | null }> => ({ error: null }));
// SEC-3 (auditoría 25, MEDIO, re-auditoría): `revocar_mcp_oauth_usuario` —
// la RPC hermana de `mcp_oauth_usuario_vigente` (0265) que tumba de un tiro
// TODOS los tokens MCP vivos de un usuario en su tenant.
const rpc = vi.fn(async (..._a: unknown[]): Promise<{ data?: unknown; error: { message: string } | null }> => ({ data: 0, error: null }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (t: string) => builder(t),
    auth: { admin: { updateUserById: (...a: unknown[]) => updateUserById(...a) } },
    rpc: (...a: unknown[]) => rpc(...a),
  }),
}));
const anotarBitacora = vi.fn(async () => true);
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: (...a: unknown[]) => anotarBitacora(...(a as [])) }));
const enviarCorreo = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ ok: true, id: 'm-1' }));
vi.mock('@/lib/correo/enviar', () => ({ enviarCorreo: (...a: unknown[]) => enviarCorreo(...(a as [])) }));
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger }));
const registrarCambioRol = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/lib/seguridad/registro_acceso', () => ({ registrarCambioRol: (...a: unknown[]) => registrarCambioRol(...a) }));

const {
  cambiarRolUsuario, desactivarUsuario, reactivarUsuario, reenviarAcceso, enviarCorreoDeAcceso, cerrarSesionesUsuario,
  BAN_PERMANENTE,
} = await import('./usuarios_escritura');
const { integracionesPorDecidir } = await import('./revocacion');
const { DatoInvalido } = await import('@/lib/likida/errores');

const TENANT = 't-flota-1';
const U = '11111111-2222-4333-8444-555555555555';
const OTRO = '22222222-2222-4333-8444-555555555555';
const ACTOR = { id: OTRO, email: 'duena@flota.mx' };

const fila = (extra: Record<string, unknown> = {}) =>
  ({ id: U, email: 'conta@flota.mx', nombre: 'Ana', rol: 'contador', activo: true, ...extra });

/** Esa RPC falla; las demás contestan bien. */
function fallaRpc(nombre: string) {
  rpc.mockImplementation(async (...a: unknown[]) => (a[0] === nombre
    ? { data: null, error: { message: 'rpc caída' } }
    : { data: String(a[0]).startsWith('equipo_') ? 'ok' : 2, error: null }));
}
const ingesta = (extra: Record<string, unknown> = {}) => ({
  id: 'k-ing', tenant_id: TENANT, nombre: 'TMS', area: 'ingesta_liquidaciones', ultimo_uso_en: '2026-12-23T18:00:00Z', expira_en: null, ...extra,
});
const nombresRpc = () => rpc.mock.calls.map((c) => c[0]);

function updatesDe(tabla: string) { return llamadas.filter((l) => l.tabla === tabla && l.op === 'update'); }

beforeEach(() => {
  llamadas.length = 0;
  colas.clear();
  updateUserById.mockClear();
  updateUserById.mockResolvedValue({ error: null });
  rpc.mockReset();
  rpc.mockResolvedValue({ data: 2, error: null });
  anotarBitacora.mockClear();
  enviarCorreo.mockClear();
  enviarCorreo.mockResolvedValue({ ok: true, id: 'm-1' });
  logger.error.mockClear();
  registrarCambioRol.mockClear();
});

describe('cambiarRolUsuario', () => {
  it('llama a la RPC atómica con tenant, usuario, rol ACTUAL y rol nuevo, y anota de→a en bitácora', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await cambiarRolUsuario(TENANT, U, 'encargado', ACTOR);
    expect(r).toEqual({ de: 'contador', a: 'encargado' });
    expect(rpc).toHaveBeenCalledWith('equipo_cambiar_rol',
      { p_tenant: TENANT, p_usuario: U, p_rol_actual: 'contador', p_rol_nuevo: 'encargado' });
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, accion: 'usuario.rol_cambiado', entidad: 'app_user', entidadId: U, detalle: { de: 'contador', a: 'encargado' } }),
      expect.anything(),
    );
  });

  it('CT-SEG-11: un cambio de rol hecho deja fila de seguridad (quién, a quién, de→a)', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    await cambiarRolUsuario(TENANT, U, 'encargado', ACTOR);
    expect(registrarCambioRol).toHaveBeenCalledWith({ tenantId: TENANT, actorId: ACTOR.id, usuarioId: U, de: 'contador', a: 'encargado' });
  });

  it('CT-SEG-11: un cambio de rol RECHAZADO (último dueño) no deja fila de cambio', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    rpc.mockResolvedValueOnce({ data: 'ultimo_dueno', error: null });
    await expect(cambiarRolUsuario(TENANT, U, 'contador', ACTOR)).rejects.toBeInstanceOf(DatoInvalido);
    expect(registrarCambioRol).not.toHaveBeenCalled();
  });

  it('CT-SEG-23: degradar a un dueno revoca sus llaves vivas (no retiene privilegio)', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    colas.set('tenant_api_key', [{ data: [{ id: 'k1', nombre: 'TMS escritura' }], error: null }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await cambiarRolUsuario(TENANT, U, 'contador', ACTOR);
    expect(r).toEqual({ de: 'flota_admin', a: 'contador', llavesApiRevocadas: ['TMS escritura'], llavesApiSinRevocar: false });
    const u = updatesDe('tenant_api_key');
    expect(u).toHaveLength(1);
    expect(u[0].eq).toEqual(expect.arrayContaining([['tenant_id', TENANT], ['creada_por', U], ['revocada_en is', null]]));
  });

  // F33 (escaneo 2-dic-2026): la degradacion revocaba SOLO el area `administracion` («la unica que escribe»). Pero `resolverLlave` no mira el
  // rol vigente de quien creo la llave: una `dinero` (lee liquidaciones, pagos, exportes), una `operacion` o una `ingesta_liquidaciones`
  // (ESCRIBE desgloses) seguian vivas en manos del ex dueno. La baja (`desactivarUsuario`) ya revocaba todas las areas; la degradacion tambien.
  it('F33: la degradacion revoca las llaves de TODAS las areas (dinero, operacion, ingesta, administracion): el update no filtra por area', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    colas.set('tenant_api_key', [{ data: [
      { id: 'k1', nombre: 'Panel de dinero' }, { id: 'k2', nombre: 'TMS ingesta' }, { id: 'k3', nombre: 'Operacion' }, { id: 'k4', nombre: 'Escritura' },
    ], error: null }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await cambiarRolUsuario(TENANT, U, 'encargado', ACTOR);
    expect(r).toEqual({
      de: 'flota_admin', a: 'encargado', llavesApiSinRevocar: false,
      llavesApiRevocadas: ['Panel de dinero', 'TMS ingesta', 'Operacion', 'Escritura'],
    });
    const u = updatesDe('tenant_api_key');
    expect(u).toHaveLength(1);
    // Ningun filtro por area (ni `.eq('area', …)` ni `.neq`): el alcance lo da solo «las que creo esta persona, vivas, en esta flota».
    expect(u[0].eq.map(([c]) => c)).not.toContain('area');
    expect(u[0].neq).toEqual([]);
    expect(u[0].payload).toEqual({ revocada_en: expect.any(String) });
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'usuario.rol_cambiado', detalle: expect.objectContaining({ llaves_api_revocadas: 4, llaves_api_sin_revocar: false }) }),
      expect.anything(),
    );
  });

  it('F33: solo se revocan las llaves que CREO la persona degradada: la llave de ingesta del TMS que creo otro dueno no se toca', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    colas.set('tenant_api_key', [{ data: [], error: null }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    await cambiarRolUsuario(TENANT, U, 'contador', ACTOR);
    const [u] = updatesDe('tenant_api_key');
    // Ancla a la flota y a la persona: una sola condicion de autoria, la de quien se degrada (nunca la del actor ni «cualquiera»).
    expect(u.eq.filter(([c]) => c === 'creada_por')).toEqual([['creada_por', U]]);
    expect(u.eq.filter(([c]) => c === 'tenant_id')).toEqual([['tenant_id', TENANT]]);
    // Solo las vivas: no se pisa el sello de una ya revocada.
    expect(u.eq).toContainEqual(['revocada_en is', null]);
  });

  it('F33: si la revocacion de llaves falla, el cambio de rol YA quedo hecho y se DICE (llavesApiSinRevocar) y se loguea; no se finge', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    // La primera respuesta es la lista de integraciones (se lee antes de tocar nada); la segunda, el UPDATE que falla.
    colas.set('tenant_api_key', [{ data: [], error: null }, { data: null, error: { message: 'base caida' } }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await cambiarRolUsuario(TENANT, U, 'contador', ACTOR);
    expect(r).toEqual({ de: 'flota_admin', a: 'contador', llavesApiRevocadas: [], llavesApiSinRevocar: true });
    expect(logger.error).toHaveBeenCalledWith('equipo.llaves_api_fallo', expect.objectContaining({ usuario: U }));
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ detalle: expect.objectContaining({ llaves_api_revocadas: 0, llaves_api_sin_revocar: true }) }),
      expect.anything(),
    );
  });

  it('CT-SEG-23: cambiar el rol de quien no es dueno no toca las llaves', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    await cambiarRolUsuario(TENANT, U, 'encargado', ACTOR);
    expect(updatesDe('tenant_api_key')).toHaveLength(0);
  });

  it('rechaza roles fuera del catálogo (superadmin, operador, basura) ANTES de leer nada', async () => {
    // `nomina` (0949) tampoco se asigna desde aquí: solo nace por invitación del dueño a una flota con perfil.
    for (const rol of ['superadmin', 'operador', 'vendedor', 'nomina', 'x']) {
      await expect(cambiarRolUsuario(TENANT, U, rol, ACTOR)).rejects.toBeInstanceOf(DatoInvalido);
    }
    expect(llamadas).toHaveLength(0);
  });

  it('nadie se cambia el rol a sí mismo', async () => {
    await expect(cambiarRolUsuario(TENANT, U, 'contador', { id: U })).rejects.toThrow(/a ti mismo/);
    expect(llamadas).toHaveLength(0);
  });

  it('una cuenta de otra flota (o inexistente) es «no está en tu equipo»: no llama a la RPC', async () => {
    colas.set('app_user', [{ data: null }]);
    await expect(cambiarRolUsuario(TENANT, U, 'encargado', ACTOR)).rejects.toThrow(/no está en tu equipo/);
    expect(rpc).not.toHaveBeenCalled();
    const [lectura] = llamadas;
    expect(lectura.eq).toEqual(expect.arrayContaining([['id', U], ['tenant_id', TENANT]]));
  });

  it('un superadmin no se administra desde el panel del cliente', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'superadmin' }) }]);
    await expect(cambiarRolUsuario(TENANT, U, 'contador', ACTOR)).rejects.toThrow(/de Likida/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('el ÚLTIMO dueño activo no se degrada: la RPC dice "ultimo_dueno" y nadie anota bitácora', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    rpc.mockResolvedValueOnce({ data: 'ultimo_dueno', error: null });
    await expect(cambiarRolUsuario(TENANT, U, 'contador', ACTOR)).rejects.toThrow(/único dueño/);
    expect(rpc).toHaveBeenCalledWith('equipo_cambiar_rol',
      { p_tenant: TENANT, p_usuario: U, p_rol_actual: 'flota_admin', p_rol_nuevo: 'contador' });
    expect(anotarBitacora).not.toHaveBeenCalled();
  });

  it('con otro dueño activo sí se degrada', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    await expect(cambiarRolUsuario(TENANT, U, 'contador', ACTOR)).resolves.toMatchObject({ de: 'flota_admin', a: 'contador' });
  });

  it('"conflicto" (el rol cambió mientras tanto) NO es éxito y no anota bitácora', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'conflicto', error: null });
    await expect(cambiarRolUsuario(TENANT, U, 'encargado', ACTOR)).rejects.toThrow(/cambió mientras tanto/);
    expect(anotarBitacora).not.toHaveBeenCalled();
  });

  it('una cuenta dada de baja no cambia de rol: primero se reactiva (no llega a llamar la RPC)', async () => {
    colas.set('app_user', [{ data: fila({ activo: false }) }]);
    await expect(cambiarRolUsuario(TENANT, U, 'encargado', ACTOR)).rejects.toThrow(/dada de baja/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('un error de lectura LANZA (no es DatoInvalido): la base caída no se disfraza de captura', async () => {
    colas.set('app_user', [{ data: null, error: { message: 'fetch failed' } }]);
    const p = cambiarRolUsuario(TENANT, U, 'encargado', ACTOR);
    await expect(p).rejects.toThrow('fetch failed');
    await expect(p).rejects.not.toBeInstanceOf(DatoInvalido);
  });

  it('un error de la RPC (base caída a medio candado) LANZA — no se disfraza de "último dueño" ni de éxito', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'deadlock detected' } });
    const p = cambiarRolUsuario(TENANT, U, 'contador', ACTOR);
    await expect(p).rejects.toThrow('deadlock detected');
    await expect(p).rejects.not.toBeInstanceOf(DatoInvalido);
    expect(anotarBitacora).not.toHaveBeenCalled();
  });

  // ═══════════════════════════════════════════════════════════════════════
  // HALLAZGO ALTO #2 (TOCTOU) — reproducción con llamadas CONCURRENTES
  // SIMULADAS (Promise.allSettled: las dos invocaciones arrancan en el mismo
  // tick, antes de que ninguna de las dos resuelva su primer await). Dos
  // dueños activos, DOS degradaciones a la vez — una para cada uno,
  // excluyéndose mutuamente. La RPC (que en la base real se serializa con el
  // candado de 0845) contesta 'ok' a la que "gana" el candado y
  // 'ultimo_dueno' a la que llega después y ya ve al otro degradado — nunca
  // las dos 'ok'. Esto fija que ESTE módulo no reintroduce su propio chequeo
  // de conteo (ya no lo tiene: confía entero en lo que la RPC atómica
  // contesta) y que dos llamadas que se traslapan de verdad nunca producen
  // dos bajas exitosas sobre los dos únicos dueños.
  // ═══════════════════════════════════════════════════════════════════════
  it('TOCTOU: dos degradaciones concurrentes sobre los DOS únicos dueños — una pasa, la otra rebota, nunca las dos', async () => {
    const U1 = '33333333-2222-4333-8444-555555555555';
    const U2 = '44444444-2222-4333-8444-555555555555';
    colas.set('app_user', [{ data: fila({ id: U1, rol: 'flota_admin' }) }, { data: fila({ id: U2, rol: 'flota_admin' }) }]);
    rpc.mockImplementationOnce(async () => ({ data: 'ok', error: null }))
      .mockImplementationOnce(async () => ({ data: 'ultimo_dueno', error: null }));

    const [r1, r2] = await Promise.allSettled([
      cambiarRolUsuario(TENANT, U1, 'contador', ACTOR),
      cambiarRolUsuario(TENANT, U2, 'contador', ACTOR),
    ]);

    const resultados = [r1, r2];
    const exitos = resultados.filter((r) => r.status === 'fulfilled');
    const rebotes = resultados.filter((r) => r.status === 'rejected');
    expect(exitos).toHaveLength(1);
    expect(rebotes).toHaveLength(1);
    expect((rebotes[0] as PromiseRejectedResult).reason).toBeInstanceOf(DatoInvalido);
    expect((rebotes[0] as PromiseRejectedResult).reason.message).toMatch(/único dueño/);
    // Solo la que de verdad pasó anota bitácora — la que rebotó no deja un
    // "cambio" falso en el historial.
    expect(anotarBitacora).toHaveBeenCalledTimes(1);
  });
});

describe('desactivarUsuario — la baja en tres capas', () => {
  it('llama a la RPC atómica (rol ACTUAL + actor) y, si contesta "ok": BAN permanente en Auth + bitácora', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await desactivarUsuario(TENANT, U, ACTOR);
    expect(r).toEqual({ sesionRevocada: true, llavesApiRevocadas: [], llavesApiSinRevocar: false });
    expect(rpc).toHaveBeenCalledWith('equipo_desactivar_usuario',
      { p_tenant: TENANT, p_usuario: U, p_rol_actual: 'contador', p_actor: OTRO });
    expect(updateUserById).toHaveBeenCalledWith(U, { ban_duration: BAN_PERMANENTE });
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'usuario.desactivado', entidadId: U, detalle: { rol: 'contador', sesion_revocada: true, llaves_api_revocadas: 0, llaves_api_sin_revocar: false } }),
      expect.anything(),
    );
  });

  it('si el ban falla, la fila ya quedó de baja (la RPC dijo "ok") pero se DICE (sesionRevocada=false) y queda en log y bitácora', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    updateUserById.mockResolvedValueOnce({ error: { message: 'auth caído' } });
    const r = await desactivarUsuario(TENANT, U, ACTOR);
    expect(r).toMatchObject({ sesionRevocada: false });
    expect(logger.error).toHaveBeenCalledWith('equipo.ban_fallo', expect.objectContaining({ usuario: U }));
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ detalle: expect.objectContaining({ sesion_revocada: false }) }), expect.anything(),
    );
  });

  it('CT-SEG-23: la baja revoca las llaves de API VIVAS que esa persona creó, ancladas a la flota, y lo informa', async () => {
    colas.set('app_user', [{ data: fila() }]);
    colas.set('tenant_api_key', [{ data: [{ id: 'k1', nombre: 'TMS propio' }, { id: 'k2', nombre: 'Tablero' }], error: null }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await desactivarUsuario(TENANT, U, ACTOR);
    expect(r.llavesApiRevocadas).toEqual(['TMS propio', 'Tablero']);
    expect(r.llavesApiSinRevocar).toBe(false);
    const u = updatesDe('tenant_api_key');
    expect(u).toHaveLength(1);
    expect(u[0].payload).toEqual({ revocada_en: expect.any(String) });
    expect(u[0].eq).toEqual(expect.arrayContaining([['tenant_id', TENANT], ['creada_por', U], ['revocada_en is', null]]));
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ detalle: expect.objectContaining({ llaves_api_revocadas: 2 }) }), expect.anything(),
    );
  });

  it('CT-SEG-23: si no se pueden revocar las llaves, la baja queda y se DICE (llavesApiSinRevocar) en resultado, log y bitácora', async () => {
    colas.set('app_user', [{ data: fila() }]);
    // La primera respuesta es la lista de integraciones (se lee antes de tocar nada); la segunda, el UPDATE que falla.
    colas.set('tenant_api_key', [{ data: [], error: null }, { data: null, error: { message: 'base caída' } }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    const r = await desactivarUsuario(TENANT, U, ACTOR);
    expect(r.llavesApiSinRevocar).toBe(true);
    expect(r.llavesApiRevocadas).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith('equipo.llaves_api_fallo', expect.objectContaining({ usuario: U }));
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ detalle: expect.objectContaining({ llaves_api_sin_revocar: true }) }), expect.anything(),
    );
  });

  it('nadie se da de baja a sí mismo', async () => {
    await expect(desactivarUsuario(TENANT, U, { id: U })).rejects.toThrow(/a ti mismo/);
    expect(llamadas).toHaveLength(0);
    expect(updateUserById).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('el último dueño activo no se da de baja: la RPC dice "ultimo_dueno" y no toca Auth', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    rpc.mockResolvedValueOnce({ data: 'ultimo_dueno', error: null });
    await expect(desactivarUsuario(TENANT, U, ACTOR)).rejects.toThrow(/único dueño/);
    expect(rpc).toHaveBeenCalledWith('equipo_desactivar_usuario',
      { p_tenant: TENANT, p_usuario: U, p_rol_actual: 'flota_admin', p_actor: OTRO });
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('ya de baja: se rechaza sin llamar a la RPC ni tocar Auth', async () => {
    colas.set('app_user', [{ data: fila({ activo: false }) }]);
    await expect(desactivarUsuario(TENANT, U, ACTOR)).rejects.toThrow(/ya está dada de baja/);
    expect(rpc).not.toHaveBeenCalled();
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('"conflicto" (ya no estaba activa cuando corrió la RPC): ni ban ni bitácora', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'conflicto', error: null });
    await expect(desactivarUsuario(TENANT, U, ACTOR)).rejects.toBeInstanceOf(DatoInvalido);
    expect(updateUserById).not.toHaveBeenCalled();
    expect(anotarBitacora).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  // ═══════════════════════════════════════════════════════════════════════
  // HALLAZGO ALTO #2 (TOCTOU) — misma reproducción que en cambiarRolUsuario,
  // ahora sobre la baja: dos BAJAS concurrentes simuladas sobre los DOS
  // únicos dueños activos de una flota. La RPC (serializada en la base real
  // por el candado de 0845) le dice 'ok' a la que gana el candado y
  // 'ultimo_dueno' a la que llega después — nunca las dos 'ok'. Fija que
  // desactivarUsuario tampoco reintrodujo su propio chequeo de conteo.
  // ═══════════════════════════════════════════════════════════════════════
  it('TOCTOU: dos bajas concurrentes sobre los DOS únicos dueños — una pasa, la otra rebota, nunca las dos', async () => {
    const U1 = '33333333-2222-4333-8444-555555555555';
    const U2 = '44444444-2222-4333-8444-555555555555';
    colas.set('app_user', [{ data: fila({ id: U1, rol: 'flota_admin' }) }, { data: fila({ id: U2, rol: 'flota_admin' }) }]);
    rpc.mockImplementationOnce(async () => ({ data: 'ok', error: null }))
      .mockImplementationOnce(async () => ({ data: 'ultimo_dueno', error: null }));

    const [r1, r2] = await Promise.allSettled([
      desactivarUsuario(TENANT, U1, { id: U2 }),
      desactivarUsuario(TENANT, U2, { id: U1 }),
    ]);

    const resultados = [r1, r2];
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rebotes = resultados.filter((r) => r.status === 'rejected');
    expect(rebotes).toHaveLength(1);
    expect((rebotes[0] as PromiseRejectedResult).reason).toBeInstanceOf(DatoInvalido);
    expect((rebotes[0] as PromiseRejectedResult).reason.message).toMatch(/único dueño/);
  });

  // ═══════════════════════════════════════════════════════════════════════
  // SEC-3 (auditoría 25, MEDIO, re-auditoría). El ban en Auth mata el
  // REFRESH de la cookie del panel, pero un token MCP de acceso sigue vivo
  // hasta 8h y su refresco hasta 60 días (0265) — sin esto, la baja no
  // tumbaba esos tokens de inmediato: dependía de que el próximo refresco
  // topara con `mcp_oauth_usuario_vigente()` (que además, antes de la
  // migración 0318, ni siquiera preguntaba por `activo`).
  // ═══════════════════════════════════════════════════════════════════════
  it('también tumba de un tiro los tokens MCP vivos del usuario (revocar_mcp_oauth_usuario)', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    await desactivarUsuario(TENANT, U, ACTOR);
    expect(rpc).toHaveBeenCalledWith('revocar_mcp_oauth_usuario', { p_tenant: TENANT, p_usuario: U });
  });

  it('si revocar los tokens MCP falla, la baja NO se revierte — se loguea y sigue', async () => {
    colas.set('app_user', [{ data: fila() }]);
    rpc.mockResolvedValueOnce({ data: 'ok', error: null });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'rpc caída' } });
    const r = await desactivarUsuario(TENANT, U, ACTOR);
    expect(r).toMatchObject({ sesionRevocada: true });
    expect(logger.error).toHaveBeenCalledWith('equipo.mcp_revocar_fallo',
      expect.objectContaining({ usuario: U, err: 'rpc caída' }));
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// FASE 1 · SEG-SESIONES (checklist 31 v2 #5): «cerrar todas las sesiones de
// un usuario», el lado ADMIN (sobre OTRO usuario de su mismo tenant) —
// `revocar_sesiones_usuario` (migración 0840, SOLO LOCAL) es la RPC
// hermana de `revocar_mcp_oauth_usuario` (0265), misma firma de llamada
// (service role, anclada a tenant por `leerObjetivo`), con bitácora igual
// que la impersonación.
// ═══════════════════════════════════════════════════════════════════════════
describe('cerrarSesionesUsuario', () => {
  it('ancla la lectura al tenant (rechaza superadmin y cuentas de otra flota) y llama a la RPC con el id correcto', async () => {
    colas.set('app_user', [{ data: fila() }]);
    const r = await cerrarSesionesUsuario(TENANT, U, ACTOR);
    expect(r).toEqual({ sesionesCerradas: true });
    expect(rpc).toHaveBeenCalledWith('revocar_sesiones_usuario', { p_usuario: U });
    const [lectura] = llamadas;
    expect(lectura.eq).toEqual(expect.arrayContaining([['id', U], ['tenant_id', TENANT]]));
  });

  it('anota en bitácora, igual que la impersonación', async () => {
    colas.set('app_user', [{ data: fila() }]);
    await cerrarSesionesUsuario(TENANT, U, ACTOR);
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, accion: 'usuario.sesiones_cerradas', entidad: 'app_user', entidadId: U }),
      expect.anything(),
    );
  });

  it('una cuenta de otra flota (o inexistente) es «no está en tu equipo»: no llama a la RPC', async () => {
    colas.set('app_user', [{ data: null }]);
    await expect(cerrarSesionesUsuario(TENANT, U, ACTOR)).rejects.toThrow(/no está en tu equipo/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('un superadmin no se administra desde el panel del cliente', async () => {
    colas.set('app_user', [{ data: fila({ rol: 'superadmin' }) }]);
    await expect(cerrarSesionesUsuario(TENANT, U, ACTOR)).rejects.toThrow(/de Likida/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('si la RPC falla, se DICE (sesionesCerradas=false) y queda en el log y en la bitácora — no se finge', async () => {
    colas.set('app_user', [{ data: fila() }]);
    fallaRpc('revocar_sesiones_usuario');
    const r = await cerrarSesionesUsuario(TENANT, U, ACTOR);
    expect(r).toEqual({ sesionesCerradas: false });
    expect(logger.error).toHaveBeenCalledWith('equipo.sesiones_cerrar_fallo', expect.objectContaining({ usuario: U }));
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ detalle: expect.objectContaining({ sesiones_cerradas: false }) }), expect.anything(),
    );
  });

  it('un id que no es UUID se rechaza ANTES de leer nada', async () => {
    await expect(cerrarSesionesUsuario(TENANT, 'no-es-uuid', ACTOR)).rejects.toBeInstanceOf(DatoInvalido);
    expect(llamadas).toHaveLength(0);
    expect(rpc).not.toHaveBeenCalled();
  });
});

// Escaneo 24-dic-2026: una sola revocación completa para cierre de sesiones, baja y degradación.
describe('revocación completa', () => {
  it('F10/F11: cerrar sesiones también corta las conexiones MCP; si eso falla no se afirma el cierre', async () => {
    colas.set('app_user', [{ data: fila() }]);
    await cerrarSesionesUsuario(TENANT, U, ACTOR);
    expect(nombresRpc()).toEqual(expect.arrayContaining(['revocar_mcp_oauth_usuario', 'revocar_sesiones_usuario']));
    // Cerrar sesiones no es una baja: la cuenta no se bloquea y sus llaves siguen.
    expect(updateUserById).not.toHaveBeenCalled();
    expect(updatesDe('tenant_api_key')).toHaveLength(0);

    fallaRpc('revocar_mcp_oauth_usuario');
    expect(await cerrarSesionesUsuario(TENANT, U, ACTOR)).toEqual({ sesionesCerradas: false });
    expect(nombresRpc().at(-1)).toBe('revocar_sesiones_usuario'); // el fallo de una no impide la otra
  });

  it('F62: la baja borra las sesiones además del bloqueo, y sin confirmarlo no dice que quedaron revocadas', async () => {
    colas.set('app_user', [{ data: fila() }]);
    fallaRpc('revocar_sesiones_usuario');
    expect(await desactivarUsuario(TENANT, U, ACTOR)).toMatchObject({ sesionRevocada: false });
    expect(updateUserById).toHaveBeenCalledWith(U, { ban_duration: BAN_PERMANENTE });
  });

  it('F62: reactivar borra lo de antes PRIMERO; si no se confirma, la cuenta sigue de baja y bloqueada', async () => {
    for (const nombre of ['revocar_sesiones_usuario', 'revocar_mcp_oauth_usuario']) {
      llamadas.length = 0;
      colas.set('app_user', [{ data: fila({ activo: false }) }, { data: [{ id: U }] }]);
      fallaRpc(nombre);
      await expect(reactivarUsuario(TENANT, U, ACTOR)).rejects.toThrow(/No se reactivó/);
      expect(updatesDe('app_user')).toHaveLength(0);
      expect(updateUserById).not.toHaveBeenCalled();
    }
  });

  it('F11: la baja dice que las conexiones MCP no se cortaron', async () => {
    colas.set('app_user', [{ data: fila() }]);
    fallaRpc('revocar_mcp_oauth_usuario');
    expect(await desactivarUsuario(TENANT, U, ACTOR)).toMatchObject({ mcpSinRevocar: true });
    expect(anotarBitacora).toHaveBeenCalledWith(expect.objectContaining({ detalle: expect.objectContaining({ mcp_sin_revocar: true }) }), expect.anything());
  });

  it('F41/F91: con una integración EN USO y sin decisión no se toca nada, y la lista viaja con su último uso', async () => {
    colas.set('tenant_api_key', [{ data: [ingesta(), ingesta({ id: 'k-per', nombre: 'Tablero', area: 'dinero' })] }]);
    colas.set('gps_push_secreto', [{ data: [{ tenant_id: TENANT, ultima_recepcion_en: '2026-12-24T10:00:00Z' }] }]);
    colas.set('peaje_ingesta_config', [{ data: [{ tenant_id: TENANT }] }]);
    colas.set('peaje_ingesta_archivo', [{ data: null }]);
    for (const accion of [
      () => desactivarUsuario(TENANT, U, ACTOR),
      () => cambiarRolUsuario(TENANT, U, 'contador', ACTOR),
      // Decidir sobre una lista vieja (sin el buzón) tampoco vale: se vuelve a preguntar.
      () => desactivarUsuario(TENANT, U, ACTOR, { vistas: ['llave:k-ing', `gps:${TENANT}`], cortar: [] }),
    ]) {
      colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
      const e = await accion().catch((x: unknown) => x);
      expect(e).toBeInstanceOf(DatoInvalido);
      expect(integracionesPorDecidir(e).integraciones?.map((i) => [i.id, i.ultimoUsoEn])).toEqual([
        ['llave:k-ing', '2026-12-23T18:00:00Z'], [`gps:${TENANT}`, '2026-12-24T10:00:00Z'], [`buzon:${TENANT}`, null],
      ]);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(updateUserById).not.toHaveBeenCalled();
    expect(llamadas.filter((l) => l.op === 'update')).toHaveLength(0);
  });

  it('una cuenta que nunca entró (invitación sin usar) se da de baja o cambia de rol sin preguntar por las integraciones de la flota', async () => {
    fallaRpc('ninguna');
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    colas.set('tenant_api_key', [{ data: [] }]);
    expect((await desactivarUsuario(TENANT, U, ACTOR, 'nunca_entro')).sesionRevocada).toBe(true);
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    colas.set('tenant_api_key', [{ data: [] }]);
    expect((await cambiarRolUsuario(TENANT, U, 'contador', ACTOR, undefined, 'nunca_entro')).a).toBe('contador');
    // Ni se leen ni se tocan los secretos de la flota; sus llaves, si las hubiera, se revocan igual.
    expect(llamadas.some((l) => l.tabla === 'gps_push_secreto' || l.tabla === 'peaje_ingesta_config')).toBe(false);
    expect(updatesDe('tenant_api_key')).toHaveLength(2);
  });

  it('lo que se decide conservar sigue vivo y se dice; las llaves personales caen igual', async () => {
    fallaRpc('ninguna');
    colas.set('app_user', [{ data: fila() }]);
    colas.set('tenant_api_key', [{ data: [ingesta()] }, { data: [{ id: 'k-per', nombre: 'Tablero' }] }]);
    const r = await desactivarUsuario(TENANT, U, ACTOR, { vistas: ['llave:k-ing'], cortar: [] });
    expect(r).toMatchObject({ llavesApiRevocadas: ['Tablero'], integracionesConservadas: ['llave «TMS»'] });
    expect(updatesDe('tenant_api_key')[0].neq).toEqual([['id in', '(k-ing)']]);
    expect(anotarBitacora).toHaveBeenCalledWith(
      expect.objectContaining({ detalle: expect.objectContaining({ integraciones_conservadas: ['llave «TMS»'] }) }), expect.anything());
  });

  it('lo que se decide cortar se corta: la llave entra al mismo UPDATE y el GPS pierde el secreto vigente Y el previo', async () => {
    fallaRpc('ninguna');
    colas.set('app_user', [{ data: fila({ rol: 'flota_admin' }) }]);
    colas.set('tenant_api_key', [{ data: [ingesta()] }, { data: [{ id: 'k-ing', nombre: 'TMS' }] }]);
    colas.set('gps_push_secreto', [{ data: [{ tenant_id: TENANT, ultima_recepcion_en: null }] }, { data: { version: 4 } }, { data: [{ tenant_id: TENANT }] }]);
    const ids = ['llave:k-ing', `gps:${TENANT}`];
    const r = await cambiarRolUsuario(TENANT, U, 'contador', ACTOR, undefined, { vistas: ids, cortar: ids }).catch((e) => e);
    expect(rpc).toHaveBeenCalledWith('equipo_cambiar_rol', expect.anything());
    expect(r).toMatchObject({ llavesApiRevocadas: ['TMS'], integracionesCortadas: ['secreto del GPS'] });
    expect(updatesDe('tenant_api_key')[0].neq).toEqual([]);
    const [gps] = updatesDe('gps_push_secreto');
    expect(gps.payload).toMatchObject({ secreto_previo_cifrado: null, previo_vence_en: null, version: 5 });
    expect(gps.eq).toEqual(expect.arrayContaining([['tenant_id', TENANT], ['version', 4]]));
  });

  it('una llave de ingesta que nadie ha usado, o ya vencida, no es una integración viva: se revoca sin preguntar', async () => {
    fallaRpc('ninguna');
    colas.set('app_user', [{ data: fila() }]);
    colas.set('tenant_api_key', [{ data: [ingesta({ ultimo_uso_en: null }), ingesta({ id: 'k2', expira_en: '2026-01-01T00:00:00Z' })] }, { data: [] }]);
    await expect(desactivarUsuario(TENANT, U, ACTOR)).resolves.toMatchObject({ llavesApiSinRevocar: false });
    expect(updatesDe('tenant_api_key')[0].neq).toEqual([]);
  });

  it('si no se puede leer la lista de integraciones, no se da la baja a ciegas', async () => {
    colas.set('app_user', [{ data: fila() }]);
    colas.set('tenant_api_key', [{ data: null, error: { message: 'base caída' } }]);
    await expect(desactivarUsuario(TENANT, U, ACTOR)).rejects.toThrow('base caída');
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('reactivarUsuario', () => {
  it('activo=true, limpia el sello, levanta el ban y anota', async () => {
    colas.set('app_user', [{ data: fila({ activo: false }) }, { data: [{ id: U }] }]);
    const r = await reactivarUsuario(TENANT, U, ACTOR);
    expect(r).toEqual({ accesoRestaurado: true });
    const [up] = updatesDe('app_user');
    expect(up.payload).toEqual({ activo: true, desactivado_en: null, desactivado_por: null });
    expect(up.eq).toEqual(expect.arrayContaining([['tenant_id', TENANT], ['activo', false]]));
    expect(updateUserById).toHaveBeenCalledWith(U, { ban_duration: 'none' });
    expect(anotarBitacora).toHaveBeenCalledWith(expect.objectContaining({ accion: 'usuario.reactivado' }), expect.anything());
  });

  it('si levantar el ban falla, se dice: la persona sigue sin poder entrar', async () => {
    colas.set('app_user', [{ data: fila({ activo: false }) }, { data: [{ id: U }] }]);
    updateUserById.mockRejectedValueOnce(new Error('timeout'));
    await expect(reactivarUsuario(TENANT, U, ACTOR)).resolves.toEqual({ accesoRestaurado: false });
    expect(logger.error).toHaveBeenCalledWith('equipo.desban_fallo', expect.objectContaining({ err: 'timeout' }));
  });

  it('ya activa: se rechaza', async () => {
    colas.set('app_user', [{ data: fila() }]);
    await expect(reactivarUsuario(TENANT, U, ACTOR)).rejects.toThrow(/ya está activa/);
  });
});

describe('el correo de acceso — avisoInvitacion por fin tiene quien lo emita', () => {
  it('sale de acceso@, con el nombre legible del rol y la flota, y se dice `enviado`', async () => {
    const r = await enviarCorreoDeAcceso('nuevo@flota.mx', 'contador', { flotaNombre: 'Fletes del Golfo', invitaNombre: 'Ana' });
    expect(r).toEqual({ enviado: true });
    const [para, correo, op] = enviarCorreo.mock.calls[0] as [string, { asunto: string; parrafos: string[] }, { remitenteLocal: string }];
    expect(para).toBe('nuevo@flota.mx');
    expect(correo.asunto).toContain('Fletes del Golfo');
    expect(correo.parrafos[0]).toContain('Ana');
    expect(correo.parrafos[0]).toContain('Contador');
    expect(correo.parrafos[0]).not.toContain('contador,');
    expect(op).toEqual({ remitenteLocal: 'acceso' });
  });

  it('sin canal configurado NO es un fallo: motivo sin_configurar, sin log de error', async () => {
    enviarCorreo.mockResolvedValueOnce({ ok: false, motivo: 'sin_configurar' });
    await expect(enviarCorreoDeAcceso('x@flota.mx', 'encargado', { flotaNombre: null, invitaNombre: null }))
      .resolves.toEqual({ enviado: false, motivo: 'sin_configurar' });
  });

  it('un rechazo de Resend es `fallo` y queda en el log', async () => {
    enviarCorreo.mockResolvedValueOnce({ ok: false, motivo: 'rechazado', detalle: '422' });
    await expect(enviarCorreoDeAcceso('x@flota.mx', 'encargado', { flotaNombre: null, invitaNombre: null }))
      .resolves.toEqual({ enviado: false, motivo: 'fallo' });
    expect(logger.warn).toHaveBeenCalledWith('equipo.correo_acceso_fallo', expect.objectContaining({ motivo: 'rechazado' }));
  });

  it('reenviarAcceso: solo a activos, al correo de la FILA (no del formulario), y anota', async () => {
    colas.set('app_user', [{ data: fila() }]);
    const r = await reenviarAcceso(TENANT, U, ACTOR, { flotaNombre: 'F', invitaNombre: 'Ana' });
    expect(r).toEqual({ enviado: true, email: 'conta@flota.mx' });
    expect(enviarCorreo.mock.calls[0][0]).toBe('conta@flota.mx');
    expect(anotarBitacora).toHaveBeenCalledWith(expect.objectContaining({ accion: 'usuario.acceso_reenviado' }), expect.anything());
  });

  it('reenviarAcceso a una cuenta de baja se rechaza sin mandar nada', async () => {
    colas.set('app_user', [{ data: fila({ activo: false }) }]);
    await expect(reenviarAcceso(TENANT, U, ACTOR, { flotaNombre: null, invitaNombre: null })).rejects.toThrow(/dada de baja/);
    expect(enviarCorreo).not.toHaveBeenCalled();
  });

  it('un envío fallido no se anota como reenviado', async () => {
    colas.set('app_user', [{ data: fila() }]);
    enviarCorreo.mockResolvedValueOnce({ ok: false, motivo: 'red', detalle: 'timeout' });
    await expect(reenviarAcceso(TENANT, U, ACTOR, { flotaNombre: null, invitaNombre: null }))
      .resolves.toEqual({ enviado: false, motivo: 'fallo', email: 'conta@flota.mx' });
    expect(anotarBitacora).not.toHaveBeenCalled();
  });
});
