import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const doble = vi.hoisted(() => ({ motor: {} as Record<string, unknown>, opciones: null as unknown }));
vi.mock('../../dashboard/chat/use-copiloto', () => ({ useCopiloto: (o: unknown) => { doble.opciones = o; return doble.motor; } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/admin/mapa-prospectos' }));

import { Preguntale } from './preguntale';

const quieto = { historial: [], ocupado: false, generando: false, fasePensando: '', pasosVivos: [], preguntar: () => {}, repetir: () => {}, detener: () => {}, anexarResultado: () => {} };
const pintar = (extra: object = {}) => { doble.motor = { ...quieto, ...extra }; return renderToStaticMarkup(<Preguntale />); };

describe('Cerebro: «Pregúntale» es el copiloto real', () => {
  it('usa el endpoint del copiloto y no se suscribe a los atajos del panel lateral (cada pregunta saldría dos veces)', () => {
    pintar();
    expect(doble.opciones).toEqual({ endpoint: '/api/admin/copiloto' });
  });
  it('las preguntas sugeridas y el saludo no llevan ninguna cifra', () => {
    const html = pintar();
    const visible = html.replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ');
    for (const t of ['Pregúntale', '¿Cómo va el embudo de ventas?', '¿Cómo va cada vendedor?', 'Enviar']) expect(visible, t).toContain(t);
    expect(visible).not.toMatch(/\d/);
    expect(html).toContain('href="/admin/copiloto"');
  });
  it('la respuesta sale con su fuente; mientras genera se puede detener y no se manda otra', () => {
    const turno = { id: 't1', q: '¿Cómo va?', nuevo: true, r: { texto: 'Va así.', origen: 'copiloto', fuentes: [{ ruta: '/admin/vendedores', etiqueta: 'Vendedores' }] } };
    const html = pintar({ historial: [turno], ocupado: true, generando: true });
    for (const t of ['¿Cómo va?', 'Va así.', 'href="/admin/vendedores"', 'Detener']) expect(html, t).toContain(t);
    expect(html).toMatch(/<button disabled="" type="button" class="chip">/);
  });
});
