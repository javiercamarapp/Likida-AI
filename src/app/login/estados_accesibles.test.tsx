import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { VistaLogin } from './vista-login';

// El login no comunica el error solo con color, y sus textos se leen (WCAG 1.4.1 y 1.4.3). El diseño es el del prototipo 01 · Base.
// eslint-disable-next-line security/detect-non-literal-fs-filename -- ruta fija del propio repo
const leer = (r: string) => readFileSync(new URL(r, import.meta.url), 'utf8');
const CSS = leer('./login.css');
const PROTO = leer('../ui-proto/proto.css');
const noop = async () => undefined;
const base = { next: '/dashboard', enviado: false, reenviado: false, entrarConGoogle: noop, entrarConEmail: noop };
const html = (o: object) => renderToStaticMarkup(VistaLogin({ ...base, ...o }) as never);

function luz(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const razon = (a: string, b: string) => { const [x, y] = [luz(a), luz(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const token = (n: string) => PROTO.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))![1];

describe('login: estados accesibles', () => {
  it('el error se distingue del aviso de enviado sin depender del color (filete de tinta y peso) y es role=alert', () => {
    const error = html({ error: 'caducado' });
    const enviado = html({ enviado: true });
    expect(error).toContain('role="alert"');
    expect(error).toContain('data-tipo="error"');
    expect(enviado).toContain('data-tipo="enviado"');
    expect(enviado).toContain('role="status"');
    expect(enviado).not.toContain('role="alert"');
    const regla = CSS.match(/\.login-aviso\[data-tipo="error"\]\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(regla).toMatch(/border-left:\s*4px solid var\(--ink\)/);
    expect(regla).toMatch(/font-weight:\s*600/);
  });

  it('los textos pasan 4.5:1 en el formulario y en el panel oscuro', () => {
    for (const fondo of ['bg', 'panel']) {
      expect(razon(token('muted'), token(fondo))).toBeGreaterThanOrEqual(4.5);
      expect(razon(token('txt'), token(fondo))).toBeGreaterThanOrEqual(4.5);
    }
    expect(razon(token('on-oscuro-2'), token('oscuro'))).toBeGreaterThanOrEqual(4.5);
  });

  it('las seis casillas son decorativas y hay UN solo campo de código con su etiqueta', () => {
    const h = html({ enviado: true, entrarConCodigo: noop });
    expect(h.match(/class="inp" aria-hidden="true"/g)).toHaveLength(6);
    expect(h.match(/name="codigo"/g)).toHaveLength(1);
    expect(h).toContain('for="login-codigo"');
  });

  it('tras pedir el enlace no estorba con la contraseña, ni ofrece códigos de recuperación (no existen)', () => {
    const h = html({ enviado: true, entrarConCodigo: noop });
    expect(h).not.toContain('type="password"');
    expect(h.toLowerCase()).not.toContain('recuperación');
  });
});
