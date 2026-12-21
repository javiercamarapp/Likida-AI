// ═══════════════════════════════════════════════════════════════════════════
// ADM-7 (auditoría 24) — EL ALTA DE USUARIOS DE /admin DEJA DE SER A CIEGAS.
//
// El éxito redirigía a `/admin?creado=1`, que /admin no lee; los errores a
// `?error=1`/`?error=2`, que el componente no recibía; y `provisionarUsuario`
// corría SIN `try`, así que un correo ya registrado tiraba la página de error
// de Next y se perdía la captura entera. Dar de alta al equipo del cliente de demo
// así es dar de alta sin saber si quedó.
//
// La página es un server component con `requireSuperadmin` y una closure que
// no se puede importar suelta, así que se lee el fuente — mismo patrón que
// `arco/fundamento_legal.test.ts` y `login/no_autoregistro.test.ts`.
// La forma vive en el modal «Invitar persona» de Equipo (`dashboard/usuarios/equipo.tsx`, probada en `equipo.test.tsx`).
// ═══════════════════════════════════════════════════════════════════════════
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ROTULOS_ROL } from '@/lib/auth/roles';
import { descifrarErrorProvision } from '@/lib/auth/invitar';
import { DatoInvalido } from '@/lib/likida/errores';

// La ruta la arma `import.meta.url`, no entrada de nadie: es el archivo
// de al lado. La regla no distingue eso de un path de usuario.
// eslint-disable-next-line security/detect-non-literal-fs-filename
const ACCION = readFileSync(fileURLToPath(new URL('./acciones.ts', import.meta.url)), 'utf8');

describe('el resultado del alta se ve en la pantalla', () => {
  it('ya no queda ningún redirect que tire la captura (el `?creado=1` que nadie leía se fue)', () => {
    expect(ACCION).not.toMatch(/^\s*redirect\(/m);
    expect(ACCION).not.toContain("from 'next/navigation'");
  });

  it('el alta (cuenta + asiento + correo) va dentro de un try que traduce el error a mensaje', () => {
    expect(ACCION).toMatch(/try \{[\s\S]*?await altaDeUsuarioDesdeAdmin\(/);
    expect(ACCION).toContain("mensajeParaPantalla(e, t('ctl.nu_verbo_alta'))");
    // `provisionarUsuario` y su traducción de errores viven ahora en gestion_admin.ts (probado en gestion_admin.test.ts).
    expect(ACCION).not.toMatch(/await provisionarUsuario\(/);
  });

  it('el rol se valida con LISTA BLANCA (ADM-12: `vendedor` con tenant ya no entra)', () => {
    expect(ACCION).toContain('if (!ROLES_VALIDOS.has(rol))');
    expect(ACCION).not.toContain("if (rol === 'superadmin') redirect");
  });
});

describe('los rótulos de rol son los del catálogo único (H18)', () => {
  it('y el catálogo describe al encargado sin acceso al dinero', () => {
    expect(ROTULOS_ROL.encargado.detalle).toContain('No ve un peso');
  });
});

describe('aquí el correo duplicado SÍ se dice con todas sus letras (a diferencia del panel del cliente)', () => {
  it('el error de Auth se traduce a un DatoInvalido que sale verbatim', () => {
    const r = descifrarErrorProvision(new Error('A user with this email address has already been registered'));
    expect(r).toBeInstanceOf(DatoInvalido);
    expect(r?.message).toContain('ya tiene una cuenta registrada');
  });
});
