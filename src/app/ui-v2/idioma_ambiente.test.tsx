import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IdiomaProvider } from '@/lib/i18n/proveedor';
import { KindBadge } from './graficas/kind-badge';
import { Aviso, AvisoCompacto } from './componentes/aviso';
import { textoUi } from './componentes/texto-ui';

const en = (n: ReactNode) => renderToStaticMarkup(<IdiomaProvider idioma="en">{n}</IdiomaProvider>);
const es = (n: ReactNode) => renderToStaticMarkup(<>{n}</>);

// Los componentes compartidos resuelven solos el idioma cuando no les llega la prop `idioma` (contexto del IdiomaProvider; sin
// proveedor, español). La prop explícita sigue ganando.
describe('ui-v2: el idioma se resuelve solo, sin la prop', () => {
  it('KindBadge: rótulo en inglés con proveedor, en español sin él', () => {
    expect(en(<KindBadge tipo="calculado" />)).toContain('Calculated');
    expect(es(<KindBadge tipo="calculado" />)).toContain('Calculado');
    expect(en(<KindBadge tipo="calculado" idioma="es" />)).toContain('Calculado');
  });

  it('Aviso compacto: «Ver más» según el idioma del proveedor', () => {
    const compacto = <AvisoCompacto resumen="r" mas="detalle" />;
    expect(en(compacto)).toContain('Show more');
    expect(es(compacto)).toContain('Ver más');
    // `Aviso` no trae textos fijos: no debe romper bajo ningún proveedor.
    expect(en(<Aviso tono="info">x</Aviso>)).toContain('x');
  });

  it('textoUi fuera de un render y sin prop devuelve español y nunca lanza', () => {
    expect(textoUi()('comun.ver_mas')).toBe('Ver más');
    expect(textoUi('en')('comun.ver_mas')).toBe('Show more');
  });
});
