import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { VistaLogin } from './vista-login';

// Contraseña opcional en /login (28-dic-2026). Las server actions no se exportan: su orden se vigila leyendo la fuente, como en
// `codigo_de_acceso.test.tsx`.
// eslint-disable-next-line security/detect-non-literal-fs-filename -- ruta fija del propio repo
const PAGINA = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
const ACCION = PAGINA.slice(PAGINA.indexOf('async function entrarConClave'), PAGINA.indexOf('// TEMA: esta pantalla'));
const noop = async () => undefined;
const html = (o: object) => renderToStaticMarkup(VistaLogin({ next: '/dashboard', enviado: false, reenviado: false, entrarConGoogle: noop, entrarConEmail: noop, entrarConCodigo: noop, entrarConClave: noop, ...o }) as never);

describe('server action entrarConClave', () => {
  it('límite por IP, reto y límite por cuenta van ANTES de probar la contraseña, y ambos límites de cuenta fallan cerrado', () => {
    const orden = ["dentroDelLimite('login:clave')", 'verificarTurnstile(', 'dentroDelLimiteClave(email)', 'signInWithPassword('].map((x) => ACCION.indexOf(x));
    expect(orden.every((x) => x > -1)).toBe(true);
    expect([...orden].sort((a, b) => a - b)).toEqual(orden);
    expect(PAGINA).toMatch(/login:clave-cuenta-ip:\$\{email\}:\$\{ip\}`, 5, 5 \* 60_000, \{ fallaCerrado: true \}\)/);
    expect(PAGINA).toMatch(/login:clave-cuenta:\$\{email\}`, 15, 5 \* 60_000, \{ fallaCerrado: true \}\)/);
  });

  it('un solo error y un solo tiempo para todo fallo, sin dejar la contraseña en la URL ni en el registro', () => {
    expect(ACCION.match(/error=/g)).toHaveLength(1);
    expect(ACCION).toMatch(/conPisoDeTiempo\(\(\) => sb\.auth\.signInWithPassword/);
    expect(ACCION).toMatch(/registrarLoginFallido\(\{ motivo: 'clave_invalida', email \}\)/);
    expect(ACCION).not.toMatch(/signUp|createUser|logger/);
  });
});

describe('VistaLogin: el cambio de método', () => {
  it('lo normal sigue siendo el enlace; «Usar contraseña» conserva el destino', () => {
    const h = html({ next: '/dashboard/viajes' });
    expect(h).not.toContain('type="password"');
    expect(h).toContain('Usar contraseña');
    expect(h).toContain('href="/login?next=%2Fdashboard%2Fviajes&amp;metodo=contrasena"');
  });
  it('con contraseña pide correo y contraseña una vez y ofrece volver al enlace', () => {
    const h = html({ conClave: true, error: 'clave' });
    expect(h.match(/name="email"/g)).toHaveLength(1);
    expect(h).toContain('autoComplete="current-password"');
    expect(h).toContain('Recibir un enlace');
    expect(h).toContain('No pudimos entrar con ese correo y esa contraseña');
  });
  it('al escribir el código del correo no aparece, y sin la acción no se ofrece', () => {
    expect(html({ enviado: true, conClave: true })).not.toContain('type="password"');
    expect(html({ enviado: true })).not.toContain('Usar contraseña');
    expect(html({ entrarConClave: undefined, conClave: true })).not.toMatch(/type="password"|Usar contraseña/);
  });
});
