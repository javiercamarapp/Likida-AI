import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Tabla } from './piezas';

describe('Tabla', () => {
  it('el renglón que abre algo lo declara (se puede pulsar entero) y conserva su enlace; el que no abre nada, no', () => {
    const h = renderToStaticMarkup(<Tabla columnas={[{ titulo: 'Folio' }, { titulo: 'Neto', num: true }]}
      filas={[{ clave: 'a', href: '/x?y=1', celdas: ['A-1', '$1'] }, { clave: 'b', celdas: ['B-2', '$2'] }]} />);
    expect(h).toContain('<tr data-href="/x?y=1"><td><a href="/x?y=1">A-1</a></td>');
    expect(h).toContain('<tr><td>B-2</td>');
  });
});
