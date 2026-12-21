import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/costos-facturacion', useSearchParams: () => new URLSearchParams() }));
const { default: CabeceraAdmin } = await import('./cabecera-admin');
import { SECCIONES } from './rutas';

// La barra superior de /admin (rediseño del 21-dic-2026): Resumen, Copiloto y Bandeja sueltos y una píldora desplegable por sección de rutas.ts.
describe('barra superior de /admin: grupos desplegables', () => {
  const html = renderToStaticMarkup(<CabeceraAdmin />);
  const botones = [...html.matchAll(/<button[^>]*rv-barra__tog[^>]*>/g)].map((m) => m[0]);
  it('cada sección de rutas.ts es un botón con aria-expanded y aria-controls, y todos nacen cerrados', () => {
    expect(botones).toHaveLength(SECCIONES.length);
    for (const b of botones) { expect(b).toContain('aria-expanded="false"'); expect(b).toContain('aria-controls='); }
  });
  it('es UNA sola navegación (landmark) y el grupo de la ruta abierta queda marcado como activo', () => {
    expect(html.match(/<nav /g)).toHaveLength(1);
    expect(html).toMatch(/rv-barra__grupo" data-activo=""[^>]*><button[^>]*>\s*<span>Dinero</);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });
  it('Resumen, Copiloto y Bandeja van a primer nivel, antes de la primera sección', () => {
    const [resumen, copiloto, bandeja, seccion] = ['href="/admin"', 'href="/admin/copiloto"', 'href="/admin/tu-turno"', 'rv-barra__tog'].map((x) => html.indexOf(x));
    expect(resumen).toBeGreaterThanOrEqual(0);
    expect(copiloto).toBeGreaterThan(resumen);
    expect(bandeja).toBeGreaterThan(copiloto);
    expect(bandeja).toBeLessThan(seccion);
    expect(html.match(/href="\/admin\/copiloto"/g)).toHaveLength(1);
  });
  it('trae el buscador central y la Guía; los enlaces de cada sección existen en el DOM (cerrados no se ven ni se tabulan)', () => {
    expect(html).toContain('rv-cab-esc__centro');
    expect(html).toContain('rv-cab-esc__buscar');
    for (const s of SECCIONES) for (const it of s.items) expect(html, it.href).toContain(`href="${it.href}"`);
  });
  it('no pinta lo retirado del producto (Desarrollo, Código, infraestructura de WhatsApp)', () => {
    for (const h of ['/admin/dev', '/admin/actividad-codigo', '/admin/whatsapp-infra']) expect(html).not.toContain(`href="${h}"`);
  });
});
