import { describe, it, expect } from 'vitest';
import { validarInvitacion, descifrarErrorProvision, ROLES_INVITABLES } from './invitar';
import { DatoInvalido } from '@/lib/likida/errores';

// ═══════════════════════════════════════════════════════════════════════════
// LA PUERTA DEL DUEÑO (D6): validar antes de provisionar, traducir después.
//
// Lo que se fija: el rol es fail-closed contra el catálogo (`superadmin` se
// rechaza aunque el select nunca lo ofrezca — una server action es un POST
// alcanzable a mano); el teléfono corto rebota ANTES de crear nada, con el
// MISMO piso que `normalizarTelefonoOficina` (ni más laxo ni más estricto); y
// los dos errores duros de provisionar salen como `DatoInvalido` para que
// `mensajeParaPantalla` no los generice a "falla del sistema".
// ═══════════════════════════════════════════════════════════════════════════

const BASE = { email: 'contralor@flota.mx', nombre: '', rol: 'contador', telefono: '' };

describe('validarInvitacion — el correo', () => {
  it('acepta un correo normal y lo baja a minúsculas (Auth lo guarda así)', () => {
    const v = validarInvitacion({ ...BASE, email: '  Contralor@Flota.MX ' });
    expect(v.email).toBe('contralor@flota.mx');
  });

  it('vacío rebota diciendo para qué sirve', () => {
    expect(() => validarInvitacion({ ...BASE, email: '' })).toThrow(DatoInvalido);
    expect(() => validarInvitacion({ ...BASE, email: '   ' })).toThrow(/entrar al panel/);
  });

  it('sin forma de correo rebota con el valor tecleado', () => {
    expect(() => validarInvitacion({ ...BASE, email: 'contralor.flota.mx' })).toThrow(/no se ve como un correo/);
    expect(() => validarInvitacion({ ...BASE, email: 'a@b' })).toThrow(DatoInvalido);
  });
});

describe('validarInvitacion — el rol es fail-closed contra el catálogo', () => {
  it('acepta exactamente los tres invitables', () => {
    for (const r of ROLES_INVITABLES) {
      expect(validarInvitacion({ ...BASE, rol: r.valor }).rol).toBe(r.valor);
    }
  });

  it('superadmin se rechaza en el servidor aunque el select no lo ofrezca', () => {
    expect(() => validarInvitacion({ ...BASE, rol: 'superadmin' })).toThrow(DatoInvalido);
    expect(() => validarInvitacion({ ...BASE, rol: 'superadmin' })).toThrow(/Ningún otro se puede invitar/);
  });

  it('operador (sin login desde el 7-ago) y cualquier valor desconocido rebotan igual', () => {
    for (const rol of ['operador', 'admin', '', 'FLOTA_ADMIN']) {
      expect(() => validarInvitacion({ ...BASE, rol })).toThrow(DatoInvalido);
    }
  });
});

describe('validarInvitacion — el WhatsApp', () => {
  it('vacío es válido: el teléfono es opcional y no viaja como cadena vacía', () => {
    expect(validarInvitacion(BASE).telefono).toBeUndefined();
  });

  it('corto rebota ANTES de llamar a provisionar, contando los dígitos reales', () => {
    expect(() => validarInvitacion({ ...BASE, telefono: '477 123' })).toThrow(DatoInvalido);
    expect(() => validarInvitacion({ ...BASE, telefono: '477 123' })).toThrow(/6 dígitos/);
  });

  it('10 dígitos con separadores pasan TAL CUAL: normaliza provisionar, no esta capa', () => {
    expect(validarInvitacion({ ...BASE, telefono: ' 477 123 45 67 ' }).telefono).toBe('477 123 45 67');
  });

  it('12 dígitos (52+10) pasan — el piso es el de normalizarTelefonoOficina, no uno inventado', () => {
    expect(validarInvitacion({ ...BASE, telefono: '524771234567' }).telefono).toBe('524771234567');
  });
});

describe('validarInvitacion — el nombre', () => {
  it('opcional: vacío queda undefined, con texto se recorta', () => {
    expect(validarInvitacion(BASE).nombre).toBeUndefined();
    expect(validarInvitacion({ ...BASE, nombre: ' Ana Ruiz ' }).nombre).toBe('Ana Ruiz');
  });
});

describe('descifrarErrorProvision — los errores duros salen verbatim, el resto no', () => {
  it('el duplicado de Supabase Auth se traduce a DatoInvalido sin afirmar que "ya puede entrar"', () => {
    const d = descifrarErrorProvision(new Error('A user with this email address has already been registered'));
    expect(d).toBeInstanceOf(DatoInvalido);
    expect(d?.message).toMatch(/ya tiene una cuenta/);
    // La cuenta podría existir A MEDIAS (Auth sí, app_user no) o en otra
    // flota: afirmar que ya entra sería inventar.
    expect(d?.message).not.toMatch(/ya puede entrar/);
  });

  it('el índice único de app_user.email también cuenta como correo duplicado', () => {
    const d = descifrarErrorProvision(
      new Error('duplicate key value violates unique constraint "app_user_email_key"'),
    );
    expect(d).toBeInstanceOf(DatoInvalido);
  });

  it('el WhatsApp repetido (0059) dice que el alta NO se completó y qué cambiar', () => {
    const d = descifrarErrorProvision(
      new Error('duplicate key value violates unique constraint "app_user_telefono_uniq"'),
    );
    expect(d).toBeInstanceOf(DatoInvalido);
    expect(d?.message).toMatch(/no se completó/);
    expect(d?.message).toMatch(/otro número o sin WhatsApp/);
  });

  it('0951: el guardián de teléfono (telefono_identidad_unica) se explica igual que el índice de 0059, sin decir de quién es el número', () => {
    const d = descifrarErrorProvision(
      new Error('duplicate key value violates unique constraint "telefono_identidad_unica": ese teléfono ya identifica a otra cuenta o contacto en Likida y no puede usarse aquí'),
    );
    expect(d).toBeInstanceOf(DatoInvalido);
    expect(d?.message).toMatch(/no se completó/);
    expect(d?.message).toMatch(/otro número o sin WhatsApp/);
  });

  it('el teléfono corto de provisionar pasa con su propio mensaje (cinturón y tirantes)', () => {
    const d = descifrarErrorProvision(
      new Error('El teléfono "477" tiene 3 dígitos; un número mexicano necesita 10 más la lada 52.'),
    );
    expect(d).toBeInstanceOf(DatoInvalido);
    expect(d?.message).toMatch(/tiene 3 dígitos/);
  });

  it('un error desconocido devuelve null: debe seguir al log y al genérico honesto', () => {
    expect(descifrarErrorProvision(new Error('connection refused'))).toBeNull();
    expect(descifrarErrorProvision('no soy un Error')).toBeNull();
    expect(descifrarErrorProvision(null)).toBeNull();
  });
});

// ── SEG-7 (auditoría 24): el alta del dueño no es un oráculo de correos ──
describe('esCorreoYaRegistrado / mensajeAltaNeutro', () => {
  it('reconoce las tres formas del duplicado y nada más', async () => {
    const { esCorreoYaRegistrado } = await import('./invitar');
    expect(esCorreoYaRegistrado(new Error('A user with this email address has already been registered'))).toBe(true);
    expect(esCorreoYaRegistrado(new Error('email_exists'))).toBe(true);
    expect(esCorreoYaRegistrado(new Error('duplicate key value violates unique constraint "app_user_email_key"'))).toBe(true);
    expect(esCorreoYaRegistrado(new Error('fetch failed'))).toBe(false);
    expect(esCorreoYaRegistrado('no es Error')).toBe(false);
  });

  it('el mensaje neutro no afirma ni niega que el correo ya tuviera cuenta', async () => {
    const { mensajeAltaNeutro } = await import('./invitar');
    const m = mensajeAltaNeutro('x@flota.mx');
    expect(m).toContain('x@flota.mx');
    expect(m).toMatch(/Si .* no tenía cuenta/);
    expect(m).toMatch(/Si ya la tenía/);
    expect(m).not.toMatch(/ya tiene una cuenta registrada/);
    // A39-S21-01: no manda a mirar la lista «Tu equipo» ni a avisar a Likida si falta: eso es un oráculo.
    expect(m).not.toMatch(/aparece|tu equipo|aqu[ií] abajo|av[ií]sale/i);
  });
});

// ── F24 (escaneo de seguridad, 2-dic): el WhatsApp repetido tampoco es un oráculo ──
// El guardián de 0951 rechaza (23505) un número que ya es de un chofer, de una cuenta de oficina o de un contacto del Vigía de CUALQUIER
// flota, y lo hace sin decir de quién es. Si la puerta del DUEÑO lo traducía a un mensaje aparte («Ese WhatsApp ya identifica a otra
// cuenta»), el formulario devolvía lo que la base evitó: «error» = ese número es de alguien en alguna flota; «Listo» = está libre, y un
// dueño podía barrer números de la competencia. Ahora la página lo contesta igual que el alta buena (como ya hacía con el correo). La
// puerta de /admin conserva su mensaje explícito: ahí no hay tercero a quien ocultárselo.
describe('F24: la puerta del dueño trata el WhatsApp repetido como el correo repetido', () => {
  const INDICE_0059 = new Error('duplicate key value violates unique constraint "app_user_telefono_uniq"');
  const GUARDIAN_0951 = new Error(
    'duplicate key value violates unique constraint "telefono_identidad_unica": ese teléfono ya identifica a otra cuenta o contacto en Likida y no puede usarse aquí',
  );

  it('esTelefonoYaIdentificado reconoce las dos formas del choque (índice de 0059 y guardián de 0951) y nada más', async () => {
    const { esTelefonoYaIdentificado } = await import('./invitar');
    expect(esTelefonoYaIdentificado(INDICE_0059)).toBe(true);
    expect(esTelefonoYaIdentificado(GUARDIAN_0951)).toBe(true);
    expect(esTelefonoYaIdentificado(new Error('duplicate key value violates unique constraint "app_user_email_key"'))).toBe(false);
    expect(esTelefonoYaIdentificado(new Error('A user with this email address has already been registered'))).toBe(false);
    expect(esTelefonoYaIdentificado(new Error('fetch failed'))).toBe(false);
    expect(esTelefonoYaIdentificado('telefono_identidad_unica')).toBe(false); // un texto suelto no es un Error
  });

  it('la página del dueño decide con esCorreoYaRegistrado: el choque de WhatsApp cuenta igual que el de correo', async () => {
    const { esCorreoYaRegistrado } = await import('./invitar');
    expect(esCorreoYaRegistrado(INDICE_0059)).toBe(true);
    expect(esCorreoYaRegistrado(GUARDIAN_0951)).toBe(true);
  });

  it('la puerta de /admin NO cambia: sigue diciendo el WhatsApp con todas sus letras', () => {
    for (const e of [INDICE_0059, GUARDIAN_0951]) {
      const d = descifrarErrorProvision(e);
      expect(d).toBeInstanceOf(DatoInvalido);
      expect(d?.message).toMatch(/Ese WhatsApp ya identifica a otra cuenta/);
    }
  });

  it('el texto neutro cubre las dos mitades (correo y WhatsApp) sin afirmar ninguna: es el MISMO salga bien o choque', async () => {
    const { mensajeAltaNeutro } = await import('./invitar');
    const m = mensajeAltaNeutro('x@flota.mx');
    expect(m).toMatch(/Si .* no tenía cuenta en Likida .*WhatsApp.* no estaba ya registrado/);
    expect(m).toMatch(/ese WhatsApp ya estaba registrado, no se creó nada nuevo/);
    // Ni el texto de /admin ni una frase que solo valga para un caso.
    expect(m).not.toMatch(/ya identifica|no se complet|otro número/i);
  });
});
