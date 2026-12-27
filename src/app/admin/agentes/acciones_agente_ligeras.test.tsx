import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { BotonConfigurar, BotonPalanca } from './acciones-agente';

// Con más de 60 agentes, dos ventanas cerradas por fila eran casi todo el HTML de la página (805 KB la lista completa).
it('una fila pinta sus dos botones y ninguna ventana cerrada', () => {
  const html = renderToStaticMarkup(
    <>
      <BotonPalanca palanca="agente:x" nombre="Cobranza" apagado={false} accion={vi.fn()} />
      <BotonConfigurar id="x" nombre="Cobranza" accion={vi.fn()} estados={[{ valor: 'vivo', rotulo: 'Vivo' }]} actual={{ estado: 'vivo', runnerHabilitado: true, presupuestoDiaUsd: null, modeloRol: null }} />
    </>,
  );
  expect((html.match(/aria-haspopup="dialog"/g) ?? []).length).toBe(2);
  expect(html).toContain('Cobranza');
  expect(html).not.toMatch(/<dialog|<form/);
});
