import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tabla } from './piezas';

describe('Tabla', () => {
  it('el renglón que abre algo lo declara (se puede pulsar entero) y conserva su enlace; el que no abre nada, no', () => {
    const h = renderToStaticMarkup(<Tabla columnas={[{ titulo: 'Folio' }, { titulo: 'Neto', num: true }]}
      filas={[{ clave: 'a', href: '/x?y=1', celdas: ['A-1', '$1'] }, { clave: 'b', celdas: ['B-2', '$2'] }]} />);
    expect(h).toMatch(/<tr data-href="\/x\?y=1"[^>]*><td[^>]*><a href="\/x\?y=1">A-1<\/a><\/td>/);
    expect(h).toMatch(/<tr role="row"><td[^>]*>B-2<\/td>/);
  });
  it('sin posiciones de teléfono arma la ficha sola: título la primera columna y cada dato con su nombre', () => {
    const h = renderToStaticMarkup(<Tabla columnas={[{ titulo: 'Folio' }, { titulo: 'Neto', num: true }, { titulo: '' }]} filas={[{ clave: 'a', celdas: ['A-1', '$1', 'Abrir'] }]} />);
    expect(h).toContain('class="tbl tbl-m tbl-auto" role="table"');
    expect(h).toMatch(/<td class="m-t"[^>]*>A-1/);
    expect(h).toMatch(/<td class="num" data-l="Neto"[^>]*>\$1/);
    expect(h).toMatch(/<td role="cell">Abrir/);
  });
  it('con posiciones declaradas las respeta y no repite el nombre', () => {
    const h = renderToStaticMarkup(<Tabla columnas={[{ titulo: 'Folio', movil: 'a' }, { titulo: 'Neto', movil: 'b' }]} filas={[{ clave: 'a', celdas: ['A-1', '$1'] }]} />);
    expect(h).toContain('class="tbl tbl-m"');
    expect(h).not.toContain('data-l=');
  });
});
