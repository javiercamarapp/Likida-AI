import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VistaUsuarios, type UsuarioRow } from './vista';
import { ROLES_INVITABLES, OPCION_NOMINA } from '@/lib/auth/invitar';

// ═══════════════════════════════════════════════════════════════════════════
// USUARIOS & ROLES, PROBADA SOBRE EL RENDER (patrón seccion-credenciales, C2).
//
// Lo que se fija: invitar es CONTROL y la forma solo se pinta al dueño; el
// teléfono dice la verdad (número canónico, o que el bot NO reconoce a esa
// persona); y una lectura caída no se pinta como equipo vacío — que es la
// mentira que `exigir()` existe para evitar en el resto del panel.
// ═══════════════════════════════════════════════════════════════════════════

const accion = async () => null;

const CONTADOR_CON_TEL: UsuarioRow = {
  id: 'u-1', nombre: 'Ana Ruiz', email: 'ana@flota.mx', rol: 'contador', telefono: '524771234567',
  activo: true, desactivadoEn: null,
};
const ENCARGADO_SIN_TEL: UsuarioRow = {
  id: 'u-2', nombre: null, email: 'trafico@flota.mx', rol: 'encargado', telefono: null,
  activo: true, desactivadoEn: null,
};
const EX_CONTADOR: UsuarioRow = {
  id: 'u-3', nombre: 'Ex Despacho', email: 'ex@contadores.mx', rol: 'contador', telefono: null,
  activo: false, desactivadoEn: '2026-10-15T18:00:00Z',
};

const acciones = {
  invitar: accion, cambiarRol: accion, darDeBaja: accion, reactivar: accion, reenviarAcceso: accion, cerrarSesiones: accion,
};

function pintar(p: { usuarios: UsuarioRow[] | null; puedeInvitar: boolean; userId?: string }) {
  return renderToStaticMarkup(
    <VistaUsuarios
      usuarios={p.usuarios}
      userId={p.userId ?? 'u-9'}
      puedeInvitar={p.puedeInvitar}
      roles={ROLES_INVITABLES}
      acciones={acciones}
    />,
  );
}

describe('la forma de invitar solo se pinta al dueño', () => {
  it('con puedeInvitar, la forma está y su ayuda dice la verdad de cada rol', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: true });
    expect(html).toContain('Invitar integrante');
    // La ayuda por rol sale de AREAS_POR_ROL, no de marketing: el encargado
    // no ve dinero, el contador no despacha, el dueño ve todo.
    expect(html).toContain('No ve un peso');
    expect(html).toContain('No despacha viajes');
    expect(html).toContain('Todo el panel');
    // Y el teléfono dice para qué sirve.
    expect(html).toContain('el bot no la reconoce');
  });

  it('sin puedeInvitar no hay forma, y se dice por qué en vez de esconderla en silencio', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: false });
    expect(html).not.toContain('Invitar integrante');
    expect(html).toContain('decisión del dueño de la flota');
  });

  it('la forma NO ofrece superadmin: el catálogo son los tres invitables', () => {
    const html = pintar({ usuarios: [], puedeInvitar: true });
    expect(html).not.toContain('value="superadmin"');
    for (const r of ROLES_INVITABLES) expect(html).toContain(`value="${r.valor}"`);
  });
});

describe('la lista dice la verdad de cada renglón', () => {
  it('pinta rol y teléfono canónico cuando lo hay', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: true });
    expect(html).toContain('contador');
    expect(html).toContain('524771234567');
  });

  it('sin teléfono dice la consecuencia, no un guion: el bot no lo reconoce', () => {
    const html = pintar({ usuarios: [ENCARGADO_SIN_TEL], puedeInvitar: true });
    expect(html).toContain('sin WhatsApp — el bot no lo reconoce');
  });

  it('sin nombre cae al correo — un invitado recién dado de alta no es un renglón anónimo', () => {
    const html = pintar({ usuarios: [ENCARGADO_SIN_TEL], puedeInvitar: true });
    expect(html).toContain('trafico@flota.mx');
  });

  it('marca "(tú)" solo en la fila de la sesión', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL, ENCARGADO_SIN_TEL], puedeInvitar: true, userId: 'u-2' });
    expect(html.match(/\(tú\)/g)).toHaveLength(1);
  });

  it('el rol se pinta con su rótulo de roles.ts, no con el valor crudo', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: false });
    expect(html).toContain('Contador');
    expect(html).not.toContain('>contador<');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 24, SEG-1 / H5: la baja, el cambio de rol y el reenvío EXISTEN.
// Aquí decía «no promete baja ni cambio de rol» y la pantalla lo confesaba
// textual; ahora se fija lo contrario, y a quién se le ofrece.
// ═══════════════════════════════════════════════════════════════════════════
describe('gestión del equipo: baja, rol y reenvío', () => {
  it('el dueño ve el menú «Acciones» en cada cuenta activa ajena (las cuatro formas viven en su popover, cerrado hasta abrirlo)', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: true });
    expect(html).toMatch(/<button[^>]*aria-label="Acciones de [^"]+"/);
    expect(html).not.toContain('<details class="rv-usu__menu"');
    expect(html).not.toContain('todavía no existe');
  });

  it('a un rol sin puedeAdministrar no se le pinta ninguna acción, y se le dice por qué', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: false });
    expect(html).not.toContain('Dar de baja');
    expect(html).not.toContain('Cambiar rol');
    expect(html).toContain('decisión del dueño de la flota');
  });

  it('la propia cuenta no se ofrece para baja ni cambio de rol', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: true, userId: 'u-1' });
    expect(html).not.toContain('Dar de baja');
    expect(html).not.toContain('Cerrar sus sesiones');
    expect(html).toContain('la administra otro dueño');
  });

  it('una cuenta dada de baja sigue en la lista, dice desde cuándo, y solo ofrece Reactivar', () => {
    const html = pintar({ usuarios: [EX_CONTADOR], puedeInvitar: true });
    expect(html).toContain('dada de baja');
    expect(html).toContain('Reactivar');
    expect(html).not.toContain('Dar de baja');
    expect(html).not.toContain('Reenviar acceso');
    expect(html).not.toContain('Cerrar sus sesiones');
  });

  it('una fila de superadmin no se administra desde el panel del cliente', () => {
    const html = pintar({ usuarios: [{ ...CONTADOR_CON_TEL, id: 'u-s', rol: 'superadmin' }], puedeInvitar: true });
    expect(html).toContain('Cuenta de Likida');
    expect(html).not.toContain('Dar de baja');
  });

  // Fase 4d: el párrafo largo sobre aislamiento, bitácora y revocación se retiró (textos largos fuera); la bitácora y la
  // revocación siguen existiendo en el código, y la frase de arriba dice cuántas personas entran hoy.
  it('Fase 4d: sin el párrafo largo; la frase cuenta quién entra hoy y el equipo va antes que invitar', () => {
    const html = pintar({ usuarios: [CONTADOR_CON_TEL], puedeInvitar: true });
    expect(html).not.toContain('El aislamiento no depende de esconder botones');
    expect(html).toContain('1 persona entra hoy a este panel.');
    expect(html.indexOf('Tu equipo')).toBeLessThan(html.indexOf('Invitar integrante'));
  });
});

describe('lectura caída ≠ equipo vacío', () => {
  it('null pinta el error y NO la lista ni el vacío', () => {
    const html = pintar({ usuarios: null, puedeInvitar: true });
    expect(html).toContain('No se pudo cargar el equipo');
    expect(html).not.toContain('No hay cuentas dadas de alta');
    // Con la lectura ciega tampoco se ofrece invitar: no se sabe qué hay.
    expect(html).not.toContain('Invitar integrante');
  });

  it('el vacío real sí lo dice, con la forma disponible para el dueño', () => {
    const html = pintar({ usuarios: [], puedeInvitar: true });
    expect(html).toContain('No hay cuentas dadas de alta');
    expect(html).toContain('Invitar integrante');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// El rol `nomina` (0949) se ofrece SOLO en la forma de invitar (y solo si la página le pasa `rolesInvitar`): el selector de
// «Cambiar rol» sigue con los roles de siempre, porque el servidor no asigna `nomina` a una cuenta que ya existe.
// ═══════════════════════════════════════════════════════════════════════════
describe('nomina en la forma de invitar, no en la de cambiar rol', () => {
  const pintarCon = (rolesInvitar?: ReadonlyArray<(typeof ROLES_INVITABLES)[number] | typeof OPCION_NOMINA>) => renderToStaticMarkup(
    <VistaUsuarios
      usuarios={[CONTADOR_CON_TEL]} userId="u-9" puedeInvitar roles={ROLES_INVITABLES} rolesInvitar={rolesInvitar} acciones={acciones}
    />,
  );

  it('sin rolesInvitar (flota sin perfil o quien invita no es el dueño) no hay opción Nómina ni en una ni en otra forma', () => {
    expect(pintarCon()).not.toContain('Nómina y RH');
  });

  it('con rolesInvitar la opción aparece en la forma de invitar y NO en la de cambiar el rol de una cuenta', () => {
    const html = pintarCon([...ROLES_INVITABLES, OPCION_NOMINA]);
    expect(html).toContain('value="nomina"');
    expect(html.split('value="nomina"').length - 1).toBe(1);
  });
});

describe('el selector de rol de cada renglón refleja el rol REAL', () => {
  it('una cuenta de nómina (fuera del catálogo invitable) no se pinta como «Contador» ni se queda sin su opción', () => {
    const nomina: UsuarioRow = { id: 'u-7', nombre: 'Nómina Perfil', email: 'nomina@flota.mx', rol: 'nomina', telefono: null, activo: true, desactivadoEn: null };
    const html = pintar({ usuarios: [nomina], puedeInvitar: true });
    const selectFila = html.match(/<select name="rol"[^>]*aria-label[^>]*>[\s\S]*?<\/select>/)?.[0] ?? '';
    expect(selectFila).toContain('<option value="nomina" selected="">');
    expect(selectFila).not.toContain('<option value="contador" selected="">');
  });
});
