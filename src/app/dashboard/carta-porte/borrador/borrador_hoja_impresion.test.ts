import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// El borrador se imprime: lo que no va en papel (XML, comprobante, «Volver») se oculta.
const src = readFileSync(join(process.cwd(), 'src/app/dashboard/carta-porte/borrador/[viajeId]/page.tsx'), 'utf8');

describe('borrador de Carta Porte (ficha)', () => {
  it('usa la ficha de Carta Porte y no su propio <main> ni h1', () => {
    expect(src).toContain('<FichaCartaPorte');
    expect(src).not.toMatch(/<main\b|<h1\b/);
  });
  it('cero style= y <style>', () => {
    expect(src).not.toMatch(/style=\{|<style\b|glass-panel/);
  });
  it('lo que no va en papel se oculta con print:hidden (XML, timbre)', () => {
    expect(src.match(/print:hidden/g)!.length).toBeGreaterThanOrEqual(2);
  });
  it('las tablas son TablaBase, no <table> a mano', () => {
    expect(src).not.toMatch(/<table\b/);
    expect(src).toMatch(/<TablaBase\b/);
  });
  it('la flecha de «Volver» la pone el componente: el texto no lleva la suya', () => {
    expect(src).not.toMatch(/ArrowLeft/);
    const es = readFileSync(join(process.cwd(), 'src/lib/i18n/es/dinero.ts'), 'utf8');
    expect(es).toMatch(/volverACartaPorte': 'Volver a Carta Porte'/);
  });
  it('sin emojis ni botones crudos', () => {
    expect(src).not.toMatch(/<button\b/);
    const emojis = [...src].filter((c) => { const n = c.codePointAt(0)!; return (n >= 0x1f000 && n <= 0x1faff) || (n >= 0x2600 && n <= 0x27bf); });
    expect(emojis).toEqual([]);
  });
});
