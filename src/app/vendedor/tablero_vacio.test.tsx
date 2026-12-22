import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TableroProspectos } from './tablero';

const base: Pick<Parameters<typeof TableroProspectos>[0], 'orden' | 'transiciones' | 'rotulos' | 'mover' | 'guardarNota'> = {
  orden: ['nuevo', 'contactado'], transiciones: {}, rotulos: { nuevo: 'Nuevo', contactado: 'Contactado' },
  mover: async () => ({ ok: true as const }), guardarNota: async () => ({ ok: true as const }),
};
const col = (estado: string, rotulo: string, n: number, total = n) => ({
  estado, rotulo, total,
  tarjetas: Array.from({ length: n }, (_, i) => ({ id: `${estado}${i}`, empresa: `Empresa ${i}`, vacante: null, ciudad: null, notas: null, estado, vendedorId: null, vendedorNombre: null })),
});

it('R9: con todas las etapas vacías hay UN vacío honesto, no una tabla sin filas', () => {
  const h = renderToStaticMarkup(<TableroProspectos {...base} columnas={[col('nuevo', 'Nuevo', 0), col('contactado', 'Contactado', 0)]} />);
  expect(h).not.toContain('<table');
  expect(h.match(/Sin prospectos asignados/g)).toHaveLength(1);
});

it('con alguna etapa llena es UNA tabla; las etapas vacías no se anuncian y cada empresa abre su cajón', () => {
  const h = renderToStaticMarkup(<TableroProspectos {...base} columnas={[col('nuevo', 'Nuevo', 1), col('contactado', 'Contactado', 0)]} />);
  expect(h.match(/<table/g)).toHaveLength(1);
  expect(h).toContain('Empresa 0');
  expect(h).toContain('aria-haspopup="dialog"');
  expect(h).not.toContain('Contactado');
});

it('en su propio tablero no se le pinta «Sin asignar» al vendedor; en soporte sí hay columna Vendedor', () => {
  const columnas = [col('nuevo', 'Nuevo', 1)];
  expect(renderToStaticMarkup(<TableroProspectos {...base} columnas={columnas} />)).not.toContain('Sin asignar');
  expect(renderToStaticMarkup(<TableroProspectos {...base} columnas={columnas} conVendedor />)).toContain('Sin asignar');
});

it('el recorte de una etapa se dice con su cifra real y su enlace', () => {
  const h = renderToStaticMarkup(<TableroProspectos {...base} columnas={[{ ...col('nuevo', 'Nuevo', 1, 40), mas: { href: '/vendedor?col=nuevo&pag=2', etiqueta: '39 más' } }]} />);
  expect(h).toContain('1 / 40');
  expect(h).toContain('39 más');
});
