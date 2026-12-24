// F24 (escaneo de seguridad, 2-dic): el alta de usuarios del dueño contesta IGUAL y tarda IGUAL haya o no un WhatsApp ya registrado en
// OTRA flota. `alta_sin_oraculo.test.tsx` fija lo mismo para el correo; aquí va el teléfono, que seguía contestando «error» cuando el
// número ya era de un chofer, de una cuenta de oficina o de un contacto del Vigía de cualquier flota (guardián de 0951) y «Listo» cuando
// estaba libre: un dueño podía barrer números de la competencia a la velocidad que quisiera (el tope es de 20 altas por hora y flota).
//
// Desde la 1049 el teléfono ya no se ata al invitar (queda por confirmar por su titular), así que el choque no debería ocurrir; la lista
// del equipo la cubre invitaciones.test.ts (F80). Esta prueba queda como segunda barrera.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { readFileSync } from 'node:fs';

const m = vi.hoisted(() => ({
  provisionar: vi.fn(async (..._a: unknown[]) => {}),
  correo: vi.fn(async (..._a: unknown[]): Promise<{ enviado: boolean; motivo?: string }> => ({ enviado: true })),
}));
vi.mock('@/lib/supabase/server', () => ({
  supabaseServer: async () => ({ auth: { mfa: {
    listFactors: async () => ({ data: { totp: [] }, error: null }), // sin segundo factor inscrito: no se le pide (F40)
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }),
  } } }),
}));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('REDIRECT'); } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/env', () => ({ appUrl: () => 'https://app.sintetica.test' }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: async () => true }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({
  resolverTenantEfectivo: async () => ({ tenantId: 't1', rol: 'flota_admin', userId: 'u1', tenantNombre: 'Flota Sintética' }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ order: () => ({ order: async () => ({ data: [], error: null }) }) }) }) }) }),
}));
vi.mock('@/lib/auth/invitaciones', async (original) => ({
  ...(await original<Record<string, unknown>>()), // las puras son las reales
  leerInvitaciones: async () => [], cuentaPropia: async () => null, anotarInvitacion: async () => 'inv-1', cerrarInvitacion: async () => {}, marcarAceptadas: async () => {},
}));
vi.mock('@/lib/auth/provisionar', () => ({ provisionarUsuario: (...a: unknown[]) => m.provisionar(...a) }));
vi.mock('@/lib/auth/usuarios_escritura', () => ({
  cambiarRolUsuario: vi.fn(), desactivarUsuario: vi.fn(), reactivarUsuario: vi.fn(), reenviarAcceso: vi.fn(), cerrarSesionesUsuario: vi.fn(),
  enviarCorreoDeAcceso: (...a: unknown[]) => m.correo(...a),
}));
vi.mock('../../login/respuesta_otp', () => ({ conPisoDeTiempo: async <T,>(fn: () => Promise<T>) => fn() }));

const { default: UsuariosPage } = await import('./page');

type Resultado = { ok: boolean; mensaje?: string; error?: string };
type Accion = (previo: unknown, fd: FormData) => Promise<Resultado>;
function accionDe(nodo: ReactNode): Accion | null {
  if (Array.isArray(nodo)) { for (const n of nodo) { const a = accionDe(n); if (a) return a; } return null; }
  if (!nodo || typeof nodo !== 'object') return null;
  const el = nodo as ReactElement<Record<string, unknown>>;
  const p = el.props ?? {};
  const ac = p.acciones as { invitar?: Accion } | undefined;
  if (typeof ac?.invitar === 'function') return ac.invitar;
  return accionDe(p.children as ReactNode);
}
const fd = (telefono = '477 123 45 67') => {
  const f = new FormData();
  f.set('email', 'nuevo@sintetica.test'); f.set('nombre', 'Persona Sintética'); f.set('rol', 'contador'); f.set('telefono', telefono);
  return f;
};
const accion = async () => {
  const a = accionDe(await UsuariosPage({ searchParams: Promise.resolve({}) }) as ReactNode);
  expect(a, 'la página debe pasar la action `invitar`').toBeTruthy();
  return a!;
};

beforeEach(() => { vi.clearAllMocks(); m.correo.mockResolvedValue({ enviado: true }); });

describe('F24 el alta no es un oráculo de teléfonos', () => {
  it('un WhatsApp que ya identifica a otra cuenta o chofer (guardián de 0951) contesta IGUAL que el alta buena y no manda correo', async () => {
    const invitar = await accion();
    const bueno = await invitar(null, fd());
    expect(bueno.ok).toBe(true);
    expect(m.correo).toHaveBeenCalledTimes(1);
    m.correo.mockClear();

    m.provisionar.mockRejectedValueOnce(new Error(
      'duplicate key value violates unique constraint "telefono_identidad_unica": ese teléfono ya identifica a otra cuenta o contacto en Likida y no puede usarse aquí',
    ));
    const choque = await invitar(null, fd());
    expect(choque).toEqual(bueno);
    expect(m.correo).not.toHaveBeenCalled(); // al que no se dio de alta no se le manda acceso
  });

  it('lo mismo con el índice único de 0059 (app_user_telefono_uniq)', async () => {
    const invitar = await accion();
    const bueno = await invitar(null, fd());
    m.provisionar.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint "app_user_telefono_uniq"'));
    expect(await invitar(null, fd())).toEqual(bueno);
  });

  it('un teléfono corto sigue rebotando ANTES de crear nada, con su propio motivo (no depende de otras flotas)', async () => {
    const invitar = await accion();
    const r = await invitar(null, fd('477 123'));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/6 dígitos/);
    expect(m.provisionar).not.toHaveBeenCalled();
  });

  it('un fallo que NO es de identidad repetida sigue siendo error: la neutralidad no se traga el resto', async () => {
    const invitar = await accion();
    m.provisionar.mockRejectedValueOnce(new Error('connection refused'));
    const r = await invitar(null, fd());
    expect(r.ok).toBe(false);
    expect(m.correo).not.toHaveBeenCalled();
  });
});

// El piso de tiempo no se puede ejercer aquí: todas las pruebas de esta página mockean `conPisoDeTiempo` como paso directo (el reloj real
// haría cada caso de 1.5 s) y `respuesta_otp.test.ts` prueba el piso en sí. Lo que ninguna otra prueba fija es QUE LA PÁGINA LO USE
// alrededor de las DOS ramas: si alguien saca `enviarCorreoDeAcceso` del cierre, el alta buena (con correo) tarda más que el choque
// (sin correo) y el reloj vuelve a ser el oráculo, sin que ningún caso de arriba se entere.
describe('F24 el piso de tiempo envuelve el alta y el correo de acceso', () => {
  const PAGINA = readFileSync('src/app/dashboard/usuarios/page.tsx', 'utf8');
  it('provisionarUsuario y enviarCorreoDeAcceso corren DENTRO del cierre de conPisoDeTiempo', () => {
    const abre = PAGINA.indexOf('conPisoDeTiempo(async');
    const provisiona = PAGINA.indexOf('provisionarUsuario(s.tenantId', abre);
    const correo = PAGINA.indexOf('enviarCorreoDeAcceso(v.email', provisiona);
    // La línea que sigue al cierre del piso: lo que quede antes de ella corre dentro del piso.
    const cierra = PAGINA.indexOf('if (!r.ok) return { ok: false, error: r.error };', abre);
    expect(abre, 'la acción invitar debe usar conPisoDeTiempo').toBeGreaterThan(0);
    expect(provisiona, 'provisionarUsuario debe estar dentro del piso').toBeGreaterThan(abre);
    expect(correo, 'el correo de acceso debe estar dentro del piso, después del alta').toBeGreaterThan(provisiona);
    expect(cierra, 'el cierre del piso debe quedar después del correo').toBeGreaterThan(correo);
  });
});
