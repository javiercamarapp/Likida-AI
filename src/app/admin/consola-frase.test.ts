import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fraseConsola } from './consola-frase';

describe('fraseConsola', () => {
  it('flotas y pendientes reales, en singular y plural', () => {
    expect(fraseConsola({ flotas: 3, pendientes: 5 })).toBe('Hoy hay 3 flotas con cuenta y 5 pendientes en la bandeja.');
    expect(fraseConsola({ flotas: 1, pendientes: 1 })).toBe('Hoy hay 1 flota con cuenta y 1 pendiente en la bandeja.');
  });
  it('sin flotas (0 o sin lectura) la parte de las flotas se omite: nunca «0 flotas»', () => {
    expect(fraseConsola({ flotas: 0, pendientes: 2 })).toBe('Hoy hay 2 pendientes en la bandeja.');
    expect(fraseConsola({ flotas: null, pendientes: 2 })).toBe('Hoy hay 2 pendientes en la bandeja.');
  });
  it('bandeja en 0 (medida): nada pendiente', () => {
    expect(fraseConsola({ flotas: 3, pendientes: 0 })).toBe('Hoy hay 3 flotas con cuenta y nada pendiente en la bandeja.');
    expect(fraseConsola({ flotas: 0, pendientes: 0 })).toBe('Nada pendiente en la bandeja.');
  });
  it('bandeja sin lectura: lo dice, nunca «nada pendiente»', () => {
    expect(fraseConsola({ flotas: 3, pendientes: null })).toBe('Hoy hay 3 flotas con cuenta; no se pudo leer la bandeja.');
    expect(fraseConsola({ flotas: null, pendientes: null })).toBe('No se pudo leer la bandeja.');
  });
});

describe('consola.tsx: el inicio del superadmin (fase 2)', () => {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- archivo fuente del propio repo
  const src = readFileSync(fileURLToPath(new URL('./consola.tsx', import.meta.url)), 'utf8');
  it('abre con la frase del día, con la bandeja sumada solo por las fuentes leídas', () => {
    expect(src).toMatch(/titular=\{titular\}/);
    expect(src).toMatch(/pan\.bandeja \? totalEscalacionesLegible\(pan\.bandeja\) : null/);
  });
  it('sin relleno: ni sello «Observado», ni aviso fijo de acceso, ni la dona que repetía la cifra de sin humano', () => {
    expect(src).not.toMatch(/observadas\(|consola\.acceso_admin|DonaMini/);
  });
  it('cuatro cifras', () => {
    const norte = src.slice(src.indexOf('const cifras: PropsCifra[]'), src.indexOf('return (', src.indexOf('const cifras: PropsCifra[]')));
    expect(norte.match(/^ {4}(mrr|liqTotal|r|mes) ===? null/gm)?.length).toBe(4);
  });
});
