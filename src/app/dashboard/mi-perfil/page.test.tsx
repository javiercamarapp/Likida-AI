import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement } from 'react';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 24 · H16/H17/H36 — mi-perfil dejaba de "fallar cerrado y decirlo"
// en tres lecturas/escrituras de `app_user` que nunca comprobaban `error`:
//
//  · H16 — leer el correo: una base caída se pintaba como "—", el mismo
//    rótulo que una cuenta sin correo (imposible en la práctica, pero el
//    rótulo miente igual sobre la CAUSA).
//  · H17 — subirAvatar: el UPDATE final (avatar_url) podía fallar DESPUÉS de
//    que el archivo ya se subió a Storage, y la pantalla igual redirigía a
//    "ok=avatar" — "Foto de perfil actualizada" con la foto vieja todavía
//    puesta.
//  · H36 — actualizarNombre: mismo patrón, mismo UPDATE sin comprobar.
//
// `redirect()` de Next LANZA (no vuelve) — se imita con el mismo patrón que
// `onboarding_gate.test.tsx` (dígito `NEXT_REDIRECT`). Las server actions son
// closures no exportadas: se extraen del árbol de elementos que el propio
// Server Component devuelve (es una función async normal fuera del bundler
// de Next) y se invocan directo con un FormData de prueba — así se prueba el
// código real, no una copia.
// ═══════════════════════════════════════════════════════════════════════════

class ErrorDeRedirect extends Error {
  digest: string;
  constructor(destino: string) {
    super('NEXT_REDIRECT');
    this.digest = `NEXT_REDIRECT;replace;${destino};307;`;
  }
}
const redirectMock = vi.fn((destino: string) => { throw new ErrorDeRedirect(destino); });
vi.mock('next/navigation', () => ({ redirect: (d: string) => redirectMock(d) }));

let sesion = { userId: 'u-1', tenantId: 't-1', rol: 'flota_admin', nombre: 'Ana', avatarUrl: null as string | null };
vi.mock('@/lib/auth/guard', () => ({ requireSessionTenant: async () => sesion }));
vi.mock('@/lib/auth/visibilidad', () => ({ puedeVerRuta: () => true }));

// MFA (fase 7) — estado configurable por prueba: `inscrito` controla qué
// bloque de /dashboard/mi-perfil se renderiza (y por tanto qué <form> expone
// `hallarAction`).
let mfaEstado: { inscrito: boolean; factorId: string | null; sinVerificar: string[] } =
  { inscrito: false, factorId: null, sinVerificar: [] };
// C16: quién tiene autorizada FUERA DE BANDA la inscripción de su primer factor de superadmin.
const altaFactorAutorizada = new Set<string>();
vi.mock('@/lib/auth/mfa', () => ({
  estadoMfa: async () => mfaEstado,
  MSG_MFA_SUPERADMIN: { inscribir: 'x', retar: 'x', no_verificable: 'x', factor_no_autorizado: 'FACTOR-NO-RECONOCIDO' },
  MSG_PRIMER_FACTOR_SUPERADMIN: 'PRIMER-FACTOR-BLOQUEADO',
  superadminPuedeInscribirPrimerFactor: (userId: string) => altaFactorAutorizada.has(userId),
}));

// N1 (re-auditoría 1-dic): el registro del factor reconocido (tabla `superadmin_factor_aprobado`, service_role).
let registroFactorOk = true;
const registrarFactorAprobado = vi.fn(async (_u: string, _f: string) => registroFactorOk);
// R2 (mig. 1031): la autorización vigente (variable o fila) y su consumo; aquí un solo conjunto cubre ambas vías.
const consumirAltaFactor = vi.fn(async (_u: string) => undefined);
vi.mock('@/lib/auth/superadmin_factor', () => ({
  registrarFactorAprobado: (u: string, f: string) => registrarFactorAprobado(u, f),
  altaFactorAutorizada: async (u: string) => altaFactorAutorizada.has(u),
  consumirAltaFactor: (u: string) => consumirAltaFactor(u),
}));

// HALLAZGO ALTO #1 (auditoría adversarial, 21-oct-2026): `verificarMfa` y
// `quitarMfa` ahora pasan por `dentroDelLimiteMfa` (rateLimit) ANTES de
// tocar `sb2.auth.mfa.*` — se mockea `rateLimit` para controlar el permiso
// por prueba sin depender del Map en memoria real de `ratelimit.ts`.
let limiteMfaPermite = true;
const rateLimitMock = vi.fn(async (_llave: string, _limite: number, _ventanaMs: number) => limiteMfaPermite);
vi.mock('@/lib/ratelimit', () => ({ rateLimit: (...a: [string, number, number]) => rateLimitMock(...a) }));

let signOutResultado: { error: { message: string } | null } = { error: null };
const signOut = vi.fn(async (_opts?: unknown) => signOutResultado);
type ResultadoMfa = { error: { message: string } | null; data?: Record<string, unknown> };
let challengeResultado: ResultadoMfa = { error: null, data: { id: 'reto-1' } };
let verifyResultado: ResultadoMfa = { error: null };
let unenrollResultado: ResultadoMfa = { error: null };
const mfaChallenge = vi.fn(async (_a?: unknown) => challengeResultado);
const mfaVerify = vi.fn(async (_a?: unknown) => verifyResultado);
const mfaUnenroll = vi.fn(async (_a?: unknown) => unenrollResultado);
const mfaEnroll = vi.fn(async (_a?: unknown) => ({ error: null, data: { id: 'f-nuevo', type: 'totp', totp: { qr_code: 'data:qr', secret: 'SECRETO' } } }));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({
    auth: {
      mfa: {
        challenge: (a?: unknown) => mfaChallenge(a),
        verify: (a?: unknown) => mfaVerify(a),
        unenroll: (a?: unknown) => mfaUnenroll(a),
        enroll: (a?: unknown) => mfaEnroll(a),
      },
      signOut: (o?: unknown) => signOut(o),
    },
  }),
}));
let clientesMcp: unknown[] | Error = [];
const revocarMcp = vi.fn(async (_t: string, _u: string) => true);
vi.mock('@/lib/auth/revocacion', () => ({ revocarConexionesMcp: (t: string, u: string) => revocarMcp(t, u) }));
vi.mock('@/lib/mcp/sesiones', () => ({
  listarMisClientesMcp: async () => { if (clientesMcp instanceof Error) throw clientesMcp; return clientesMcp; },
  revocarSesionesMcp: async () => {},
}));
vi.mock('../../admin/mi-perfil/avatar-uploader', () => ({ default: () => null }));
vi.mock('../sufijo', () => ({ sufijoTenant: () => '' }));

// El punto bajo prueba: qué responde `app_user` al SELECT del correo y a los
// dos UPDATE (nombre, avatar_url). Cada test ajusta estos resultados.
let selectResultado: { data: { email: string } | null; error: { message: string } | null } = { data: { email: 'ana@flota.mx' }, error: null };
let updateResultado: { error: { message: string } | null } = { error: null };
const updateLlamadas: Array<Record<string, unknown>> = [];
const removeLlamadas: string[][] = [];

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (_tabla: string) => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => selectResultado }) }),
      update: (valores: Record<string, unknown>) => {
        updateLlamadas.push(valores);
        return { eq: async () => updateResultado };
      },
    }),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        remove: async (rutas: string[]) => { removeLlamadas.push(rutas); return { error: null }; },
        getPublicUrl: () => ({ data: { publicUrl: 'https://storage/avatares/u-1/avatar.png' } }),
      }),
    },
  }),
}));

const { default: MiPerfilFlota } = await import('./page');

/** Camina el árbol de elementos de React devuelto por el Server Component
 *  (una función async normal fuera del compilador de Next) y regresa la
 *  primera `action` de un `<form>` cuyo texto de botón coincide. */
function hallarAction(nodo: unknown, pista: string): ((fd: FormData) => Promise<void>) | null {
  if (nodo == null || typeof nodo !== 'object') return null;
  const el = nodo as { type?: unknown; props?: Record<string, unknown> };
  if (el.props && typeof el.props.action === 'function' && JSON.stringify(el.props).includes(pista)) {
    return el.props.action as (fd: FormData) => Promise<void>;
  }
  const hijos = el.props?.children;
  const lista = Array.isArray(hijos) ? hijos.flat() : hijos != null ? [hijos] : [];
  for (const h of lista) {
    const r = hallarAction(h, pista);
    if (r) return r;
  }
  return null;
}

beforeEach(() => {
  sesion = { userId: 'u-1', tenantId: 't-1', rol: 'flota_admin', nombre: 'Ana', avatarUrl: null };
  selectResultado = { data: { email: 'ana@flota.mx' }, error: null };
  updateResultado = { error: null };
  updateLlamadas.length = 0;
  removeLlamadas.length = 0;
  redirectMock.mockClear();
  signOutResultado = { error: null };
  signOut.mockClear();
  clientesMcp = [];
  revocarMcp.mockReset();
  revocarMcp.mockResolvedValue(true);
  mfaEstado = { inscrito: false, factorId: null, sinVerificar: [] };
  limiteMfaPermite = true;
  rateLimitMock.mockClear();
  challengeResultado = { error: null, data: { id: 'reto-1' } };
  verifyResultado = { error: null };
  unenrollResultado = { error: null };
  mfaChallenge.mockClear();
  mfaVerify.mockClear();
  mfaUnenroll.mockClear();
  mfaEnroll.mockClear();
  altaFactorAutorizada.clear();
  registroFactorOk = true;
  registrarFactorAprobado.mockClear();
  consumirAltaFactor.mockClear();
});

// ═══════════════════════════════════════════════════════════════════════════
// FASE 1 · SEG-SESIONES — «cerrar todas mis sesiones», explícito con
// scope: 'global' (no depender del default de la librería sin decirlo).
// ═══════════════════════════════════════════════════════════════════════════
describe('cerrarTodasMisSesiones', () => {
  it('pide scope: global explícito y, si Auth lo confirma, manda a /login (la sesión propia también murió)', async () => {
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Cerrar todas mis sesiones')!;
    expect(accion).toBeTypeOf('function');
    await expect(accion(new FormData())).rejects.toThrow('NEXT_REDIRECT');
    expect(signOut).toHaveBeenCalledWith({ scope: 'global' });
    expect(redirectMock).toHaveBeenCalledWith('/login');
  });

  it('F10: también corta las conexiones MCP; si no se confirma, cierra las OTRAS sesiones y lo dice en vez de mandar a /login', async () => {
    let arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    await expect(hallarAction(arbol, 'Cerrar todas mis sesiones')!(new FormData())).rejects.toThrow('NEXT_REDIRECT');
    expect(revocarMcp).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenLastCalledWith({ scope: 'global' });

    revocarMcp.mockResolvedValue(false);
    redirectMock.mockClear();
    arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    await expect(hallarAction(arbol, 'Cerrar todas mis sesiones')!(new FormData())).rejects.toThrow('NEXT_REDIRECT');
    expect(signOut).toHaveBeenLastCalledWith({ scope: 'others' });
    expect(redirectMock.mock.calls[0]?.[0]).toContain('error=sesiones_mcp');
  });

  it('si Auth no confirma el cierre, se DICE (error=sesiones) y NO manda a /login', async () => {
    signOutResultado = { error: { message: 'auth caído' } };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Cerrar todas mis sesiones')!;
    await expect(accion(new FormData())).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=sesiones'));
    expect(redirectMock).not.toHaveBeenCalledWith('/login');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// HALLAZGO ALTO #1 (auditoría adversarial, 21-oct-2026) — `verificarMfa` y
// `quitarMfa` llamaban a `sb2.auth.mfa.verify` con el código de 6 dígitos y
// CERO límite de tasa. No existía NINGUNA prueba de estas dos acciones antes
// de este archivo.
// ═══════════════════════════════════════════════════════════════════════════
describe('verificarMfa — límite de tasa (HALLAZGO ALTO #1)', () => {
  it('con el límite agotado, rebota a error=mfa_limite SIN llamar a mfa.challenge ni mfa.verify', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    limiteMfaPermite = false;
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Verificar sesión')!;
    expect(accion).toBeTypeOf('function');
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', '123456');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=mfa_limite'));
    expect(rateLimitMock).toHaveBeenCalledWith('mfa:codigo:u-1', 10, 5 * 60_000);
    expect(mfaChallenge).not.toHaveBeenCalled();
    expect(mfaVerify).not.toHaveBeenCalled();
  });

  it('dentro del límite: challenge + verify corren con los datos del formulario y, si Auth confirma, redirige a ok=mfa', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Verificar sesión')!;
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', '123456');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(mfaChallenge).toHaveBeenCalledWith({ factorId: 'f-1' });
    expect(mfaVerify).toHaveBeenCalledWith({ factorId: 'f-1', challengeId: 'reto-1', code: '123456' });
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('ok=mfa'));
  });

  it('un código con forma inválida se rechaza ANTES de llamar a Auth, aunque pase el límite', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Verificar sesión')!;
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', 'abc');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=mfa_codigo'));
    expect(mfaChallenge).not.toHaveBeenCalled();
  });

  it('si Auth rechaza el código (verify.error), redirige a error=mfa_codigo', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    verifyResultado = { error: { message: 'invalid code' } };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Verificar sesión')!;
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', '000000');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=mfa_codigo'));
  });
});

describe('quitarMfa — límite de tasa (HALLAZGO ALTO #1)', () => {
  it('con el límite agotado, rebota a error=mfa_limite SIN llamar a mfa.challenge/verify/unenroll', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    limiteMfaPermite = false;
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Desactivar verificación')!;
    expect(accion).toBeTypeOf('function');
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', '123456');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=mfa_limite'));
    expect(mfaChallenge).not.toHaveBeenCalled();
    expect(mfaUnenroll).not.toHaveBeenCalled();
  });

  it('dentro del límite y con el código correcto: unenroll corre y redirige a ok=mfa_fuera', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Desactivar verificación')!;
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', '123456');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(mfaUnenroll).toHaveBeenCalledWith({ factorId: 'f-1' });
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('ok=mfa_fuera'));
  });

  it('sin código (o con forma inválida) se rechaza antes de llamar a Auth', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Desactivar verificación')!;
    const fd = new FormData();
    fd.set('factorId', 'f-1');
    fd.set('codigo', '12');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=mfa_codigo'));
    expect(mfaChallenge).not.toHaveBeenCalled();
  });

  it('el límite es un cupo COMPARTIDO con verificarMfa (mismo prefijo mfa:codigo:<userId>, nunca dos cupos separados)', async () => {
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const verificar = hallarAction(arbol, 'Verificar sesión')!;
    const quitar = hallarAction(arbol, 'Desactivar verificación')!;
    const fd1 = new FormData(); fd1.set('factorId', 'f-1'); fd1.set('codigo', '123456');
    await expect(verificar(fd1)).rejects.toThrow('NEXT_REDIRECT');
    const fd2 = new FormData(); fd2.set('factorId', 'f-1'); fd2.set('codigo', '123456');
    await expect(quitar(fd2)).rejects.toThrow('NEXT_REDIRECT');
    expect(rateLimitMock).toHaveBeenNthCalledWith(1, 'mfa:codigo:u-1', 10, 5 * 60_000);
    expect(rateLimitMock).toHaveBeenNthCalledWith(2, 'mfa:codigo:u-1', 10, 5 * 60_000);
  });
});

describe('H16 — leer el correo falla cerrado', () => {
  it('sin error: pinta el correo real', async () => {
    const html = JSON.stringify(await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as unknown);
    expect(html).toContain('ana@flota.mx');
    expect(html).not.toContain('No se pudo leer');
  });

  it('con error de lectura: dice "No se pudo leer", NUNCA "—" (que se lee como "sin correo")', async () => {
    selectResultado = { data: null, error: { message: 'timeout' } };
    const html = JSON.stringify(await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as unknown);
    expect(html).toContain('No se pudo leer');
  });
});

describe('H36 — actualizarNombre falla cerrado', () => {
  it('UPDATE exitoso: redirige a ok=nombre', async () => {
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Guardar cambios')!;
    expect(accion).toBeTypeOf('function');
    const fd = new FormData();
    fd.set('nombre', 'Ana Nueva');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('ok=nombre'));
  });

  it('UPDATE falla: redirige a error=nombre_guardar, NO a ok=nombre — antes no comprobaba `error`', async () => {
    updateResultado = { error: { message: 'la base no contestó' } };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'Guardar cambios')!;
    const fd = new FormData();
    fd.set('nombre', 'Ana Nueva');
    await expect(accion(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=nombre_guardar'));
    expect(redirectMock).not.toHaveBeenCalledWith(expect.stringContaining('ok=nombre'));
  });
});

describe('H17 — subirAvatar falla cerrado tras la subida a Storage', () => {
  function archivoDePrueba(): File {
    return new File([new Uint8Array([1, 2, 3])], 'foto.png', { type: 'image/png' });
  }

  it('Storage sube y el UPDATE de avatar_url también: ok=avatar', async () => {
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAction(arbol, 'AvatarUploader') ?? hallarAvatarAction(arbol);
    const fd = new FormData();
    fd.set('avatar', archivoDePrueba());
    await expect(accion!(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('ok=avatar'));
  });

  it('A37-S19-06: al cambiar de formato se borran las fotos anteriores de otras extensiones (bucket público)', async () => {
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAvatarAction(arbol);
    const fd = new FormData();
    fd.set('avatar', archivoDePrueba());
    await expect(accion!(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(removeLlamadas).toEqual([['u-1/avatar.webp', 'u-1/avatar.jpg']]);
  });

  it('A37-S19-06: si el UPDATE de avatar_url falla NO se borra nada (la foto anterior sigue siendo la vigente)', async () => {
    updateResultado = { error: { message: 'la base no contestó' } };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAvatarAction(arbol);
    const fd = new FormData();
    fd.set('avatar', archivoDePrueba());
    await expect(accion!(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(removeLlamadas).toEqual([]);
  });

  it('Storage sube pero el UPDATE de avatar_url falla: error=avatar, NO ok=avatar — la foto vieja se queda puesta sin decirlo', async () => {
    updateResultado = { error: { message: 'la base no contestó' } };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const accion = hallarAvatarAction(arbol);
    const fd = new FormData();
    fd.set('avatar', archivoDePrueba());
    await expect(accion!(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenCalledWith(expect.stringContaining('error=avatar'));
    expect(redirectMock).not.toHaveBeenCalledWith(expect.stringContaining('ok=avatar'));
  });
});

/** `AvatarUploader` está mockeado a `() => null`, así que su `accion` (prop,
 *  no `action` de un <form>) no aparece bajo `hallarAction`. Se busca por
 *  props.accion en su lugar. */
function hallarAvatarAction(nodo: unknown): ((fd: FormData) => Promise<void>) | null {
  if (nodo == null || typeof nodo !== 'object') return null;
  const el = nodo as { type?: unknown; props?: Record<string, unknown> };
  if (el.props && typeof el.props.accion === 'function') return el.props.accion as (fd: FormData) => Promise<void>;
  const hijos = el.props?.children;
  const lista = Array.isArray(hijos) ? hijos.flat() : hijos != null ? [hijos] : [];
  for (const h of lista) {
    const r = hallarAvatarAction(h);
    if (r) return r;
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// C16 (auditoría 30-nov, R11-03): un superadmin SIN factor inscribía el primero desde aquí con solo una sesión AAL1 (enlace mágico,
// OTP o un refresh token viejo) y quedaba como superadmin pleno sobre todas las flotas. El primer factor de un superadmin ahora
// exige una autorización fuera de banda; sin ella, Mi perfil no lo inscribe ni lo activa.
// ═══════════════════════════════════════════════════════════════════════════
describe('C16 — primer factor de un superadmin', () => {
  const superadmin = () => { sesion = { userId: 'u-sa', tenantId: 't-demo', rol: 'superadmin', nombre: 'SA', avatarUrl: null }; };

  it('sin autorización: ?mfa=inscribir NO llama a enroll y la pantalla dice por qué', async () => {
    superadmin();
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({ mfa: 'inscribir' }) });
    expect(mfaEnroll).not.toHaveBeenCalled();
    expect(JSON.stringify(arbol)).toContain('PRIMER-FACTOR-BLOQUEADO');
  });

  it('sin autorización: verificar un factor (p. ej. inscrito directo contra Auth) NO lo activa', async () => {
    superadmin();
    // La acción se obtiene de un render con factor (es la misma server action que recibiría un POST armado a mano) y se invoca
    // cuando el superadmin NO tiene ningún factor verificado: esa verificación sería la que activa su primer factor.
    mfaEstado = { inscrito: true, factorId: 'f-x', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const verificar = hallarAction(arbol, 'Verificar sesión')!;
    mfaEstado = { inscrito: false, factorId: null, sinVerificar: ['f-x'] };
    const fd = new FormData(); fd.set('factorId', 'f-x'); fd.set('codigo', '123456');
    await expect(verificar(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenLastCalledWith(expect.stringContaining('error=mfa_primer_factor'));
    expect(mfaVerify).not.toHaveBeenCalled();
  });

  it('con autorización fuera de banda: se inscribe como siempre', async () => {
    superadmin();
    altaFactorAutorizada.add('u-sa');
    await MiPerfilFlota({ searchParams: Promise.resolve({ mfa: 'inscribir' }) });
    expect(mfaEnroll).toHaveBeenCalledTimes(1);
  });

  it('un rol de flota no cambia: inscribe su factor sin autorización previa', async () => {
    await MiPerfilFlota({ searchParams: Promise.resolve({ mfa: 'inscribir' }) });
    expect(mfaEnroll).toHaveBeenCalledTimes(1);
  });

  it('un superadmin YA inscrito verifica su sesión normalmente', async () => {
    superadmin();
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const verificar = hallarAction(arbol, 'Verificar sesión');
    const fd = new FormData(); fd.set('factorId', 'f-1'); fd.set('codigo', '123456');
    await expect(verificar!(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenLastCalledWith(expect.stringContaining('ok=mfa'));
    // Sin autorización vigente no se reconoce ningún factor nuevo (el suyo ya lo estaba: alta previa o respaldo de la 1021).
    expect(registrarFactorAprobado).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// N1 (re-auditoría 1-dic-2026): la consola solo abre con factores RECONOCIDOS. Verificar en Mi perfil con la autorización fuera de
// banda vigente es la vía que reconoce el factor; si el registro falla, no se dice «listo».
// ═══════════════════════════════════════════════════════════════════════════
describe('N1 — Mi perfil reconoce el factor del superadmin autorizado', () => {
  const superadmin = () => { sesion = { userId: 'u-sa', tenantId: 't-demo', rol: 'superadmin', nombre: 'SA', avatarUrl: null }; };

  it('con autorización: al activar su primer factor, queda reconocido con su id y su cuenta', async () => {
    superadmin();
    altaFactorAutorizada.add('u-sa');
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({ mfa: 'inscribir' }) }) as ReactElement;
    const activar = hallarAction(arbol, 'f-nuevo')!;
    expect(activar).toBeTypeOf('function');
    const fd = new FormData(); fd.set('factorId', 'f-nuevo'); fd.set('codigo', '123456');
    await expect(activar(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(registrarFactorAprobado).toHaveBeenCalledWith('u-sa', 'f-nuevo');
    expect(redirectMock).toHaveBeenLastCalledWith(expect.stringContaining('ok=mfa'));
    // R2: reconocido el factor, se gasta la autorización por fila.
    expect(consumirAltaFactor).toHaveBeenCalledWith('u-sa');
  });

  it('si el registro falla: error=mfa, no ok=mfa (volver a verificar lo reintenta)', async () => {
    superadmin();
    altaFactorAutorizada.add('u-sa');
    registroFactorOk = false;
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const verificar = hallarAction(arbol, 'Verificar sesión')!;
    const fd = new FormData(); fd.set('factorId', 'f-1'); fd.set('codigo', '123456');
    await expect(verificar(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(redirectMock).toHaveBeenLastCalledWith(expect.stringContaining('error=mfa'));
    expect(redirectMock).not.toHaveBeenCalledWith(expect.stringContaining('ok=mfa'));
    // R2: si el registro falla la autorización NO se gasta (reintentar sigue valiendo); antes la consola quedaba en factor_no_autorizado.
    expect(consumirAltaFactor).not.toHaveBeenCalled();
  });

  it('si Auth rechaza el código, no se reconoce nada', async () => {
    superadmin();
    altaFactorAutorizada.add('u-sa');
    verifyResultado = { error: { message: 'invalid code' } };
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const verificar = hallarAction(arbol, 'Verificar sesión')!;
    const fd = new FormData(); fd.set('factorId', 'f-1'); fd.set('codigo', '000000');
    await expect(verificar(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(registrarFactorAprobado).not.toHaveBeenCalled();
  });

  it('un rol de flota nunca registra factores de superadmin', async () => {
    altaFactorAutorizada.add('u-1');
    mfaEstado = { inscrito: true, factorId: 'f-1', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    const verificar = hallarAction(arbol, 'Verificar sesión')!;
    const fd = new FormData(); fd.set('factorId', 'f-1'); fd.set('codigo', '123456');
    await expect(verificar(fd)).rejects.toThrow('NEXT_REDIRECT');
    expect(registrarFactorAprobado).not.toHaveBeenCalled();
  });

  it('el rebote ?exige=factor_no_autorizado se explica en pantalla', async () => {
    superadmin();
    mfaEstado = { inscrito: true, factorId: 'f-x', sinVerificar: [] };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({ exige: 'factor_no_autorizado' }) });
    expect(JSON.stringify(arbol)).toContain('FACTOR-NO-RECONOCIDO');
  });
});

// Fase 4d: «Clientes MCP» se retiró del cliente; la sección solo existe para el superadmin.
describe('Fase 4d — Mi perfil sin clientes MCP para el cliente', () => {
  const ids = (arbol: ReactElement) => [...JSON.stringify(arbol).matchAll(/"id":"(perfil|mfa|sesiones|mcp)"/g)].map((m) => m[1]);
  it('el dueño ve perfil, segundo factor y sesiones, sin la sección MCP', async () => {
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    expect(ids(arbol)).toEqual(['perfil', 'mfa', 'sesiones']);
  });
  it('F10: con una conexión viva, o si no se pudo saber, el dueño sí ve la sección', async () => {
    for (const estado of [[{ clienteId: 'c1', nombre: 'Cliente', conectadoEn: null, ultimoUso: null }], new Error('base caída')]) {
      clientesMcp = estado;
      const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
      expect(ids(arbol)).toContain('mcp');
    }
  });
  it('el superadmin la conserva', async () => {
    sesion = { userId: 'u-sa', tenantId: 't-demo', rol: 'superadmin', nombre: 'SA', avatarUrl: null };
    const arbol = await MiPerfilFlota({ searchParams: Promise.resolve({}) }) as ReactElement;
    expect(ids(arbol)).toContain('mcp');
  });
});
