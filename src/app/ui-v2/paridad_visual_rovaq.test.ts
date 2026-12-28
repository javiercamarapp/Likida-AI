/* eslint-disable security/detect-non-literal-fs-filename -- lee el CSS del propio módulo por rutas fijas. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Paridad visual con Rovaq (auditoría en vivo 10-nov, puntos 8, 9, 10, 14 y 20). Cada valor sale de getComputedStyle en app.rovaq.ai.
const css = (f: string) => readFileSync(join(__dirname, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const chat = css('../ui-proto/chat.css');
const comp = css('componentes.css');

describe('cabecera de tablas con tinte y texto de Rovaq (punto 9)', () => {
  it('el padding es 0 12px 0 14px y el color sale de los tokens petróleo', () => {
    expect(comp).toMatch(/\.card table thead th \{[^}]*height: 36px; padding: 0 12px 0 14px/);
    expect(comp).toMatch(/color: var\(--tabla-cab-ink\); background: var\(--tabla-cab-bg\)/);
  });
});

describe('Copiloto: tema activo en paleta de marca (28-dic: pastilla de tinta, como Atiende; anula la pestaña del 21-dic, el chip del 16-nov y el azul de Rovaq)', () => {
  it('el tema elegido se distingue por relleno de tinta y peso, nunca por color; la serie 1 de datos es el negro de la escala de grises #0e0e10', () => {
    expect(chat).toMatch(/\.rv-chat__tema\[aria-pressed="true"\] \{[^}]*background: var\(--ink\); color: var\(--surface\); font-weight: 600/);
    expect(chat).not.toMatch(/\.rv-chat__tema[^{]*\{[^}]*--chart-/);
    expect(css('tokens.css')).toMatch(/--chart-1: #0e0e10;/);
  });
  it('el botón Historial mide 34 px (el botón del prototipo)', () => {
    expect(chat).toMatch(/\.rv-chat \.btn\.rv-chat__hist-boton \{[^}]*height: 34px/);
  });
});
