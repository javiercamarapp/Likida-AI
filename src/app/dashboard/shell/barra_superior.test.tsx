import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(), usePathname: () => '/dashboard/agentes/peajes',
}));
const { default: BarraSuperior } = await import('./barra-superior');

// eslint-disable-next-line security/detect-non-literal-fs-filename -- el nombre sale de la lista fija de este archivo (sin entrada de usuario).
const leer = (f: string) => readFileSync(join(process.cwd(), 'src/app/dashboard/shell', f), 'utf8');

describe('BarraSuperior: píldora con grupos desplegables, buscador central chico y Guía', () => {
  const html = renderToStaticMarkup(<BarraSuperior rol="flota_admin" perfil="cinco_agentes" />);

  it('es UNA <nav> con un botón por grupo del menú (aria-expanded, cerrado) y el Resumen suelto', () => {
    expect(html.match(/<nav /g)).toHaveLength(1);
    expect(html).toContain('aria-label="Navegación principal"');
    const botones = [...html.matchAll(/<button[^>]*rv-barra__tog[^>]*>/g)].map((m) => m[0]);
    expect(botones).toHaveLength(3); // Agentes, Operación, Cuenta y conexiones
    for (const b of botones) expect(b).toContain('aria-expanded="false"');
    expect(html).toContain('href="/dashboard"');
  });

  it('el grupo de la pantalla abierta (Agentes) queda activo y su enlace lleva aria-current="page"; «Pregunta a tus datos» vive en el riel, no aquí', () => {
    expect(html).toMatch(/rv-barra__grupo" data-activo=""/);
    expect(html.match(/rv-barra__link"[^>]*aria-current="page"/g)).toHaveLength(1);
    expect(html).not.toContain('href="/dashboard/chat"');
  });

  it('el buscador va al centro y no hay botón de plegar ni title= (los de solo icono usan Tooltip)', () => {
    expect(html.indexOf('rv-cab-esc__centro')).toBeLessThan(html.indexOf('rv-cab-esc__der'));
    expect(html).toContain('rv-cab-esc__buscar');
    expect(html).not.toContain('rv-cab-esc__plegar');
  });
});

describe('title= en el shell: ningún botón de solo icono lo usa', () => {
  it('el riel y la cabecera móvil usan Tooltip y no title=', () => {
    for (const f of ['riel-v2.tsx', 'cabecera-movil.tsx']) {
      expect(leer(f), f).not.toMatch(/\btitle=/);
      expect(leer(f), f).toContain('Tooltip');
    }
    expect(leer('menu-guia.tsx')).not.toMatch(/\btitle=/);
  });

  it('la barra inferior móvil no repite con title= la etiqueta que ya muestra', () => {
    expect(leer('barra-inferior.tsx')).not.toMatch(/\btitle=/);
  });

  it('solo quedan title= en filas CON texto visible del árbol de la hoja «Más»', () => {
    const lineas = leer('navegacion-v2.tsx').split('\n').filter((l) => /\btitle=/.test(l) && !l.trim().startsWith('//') && !l.trim().startsWith('{/*'));
    // Tres (Fase 3, 1038): la fila del agente en «Próximamente» por flota también lleva su texto visible (nombre y etiqueta), solo sin enlace.
    expect(lineas.length).toBeLessThanOrEqual(3);
  });
});
