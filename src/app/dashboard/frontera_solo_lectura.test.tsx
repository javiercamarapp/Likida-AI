import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ErrorDashboard from './error';
import ErrorAgentes from './agentes/error';
import { VerComoSoloLecturaError } from '@/lib/auth/ver_como';

/** En producción Next borra mensaje y nombre del error de una server action: al cliente solo llega el digest. */
const comoLlega = (e: Error & { digest?: string }) => Object.assign(new Error('An error occurred'), { digest: e.digest });

describe('frontera de «ver como» solo lectura', () => {
  for (const [nombre, Frontera] of [['/dashboard', ErrorDashboard], ['/dashboard/agentes', ErrorAgentes]] as const) {
    it(`${nombre}: dice que es solo lectura y que no se guardó nada, no «No se pudo cargar»`, () => {
      const html = renderToStaticMarkup(<Frontera error={comoLlega(new VerComoSoloLecturaError())} reset={() => {}} />);
      expect(html).toContain('solo lectura');
      expect(html).toContain('No se guardó nada');
      expect(html).not.toContain('No se pudo cargar');
      expect(html).not.toContain('Código del incidente');
    });
  }
});
