import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
// A37-S05-01/S06-01: la página ahora llama su propia puerta; aquí la sesión es de superadmin.
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: vi.fn(async () => ({ rol: 'superadmin', tenantId: null, nombre: 'Prueba' })) }));

// ═══════════════════════════════════════════════════════════════════════════
// /admin/calidad-evals (Calidad › Resumen). Fase 4f: el examen vive en
// Exámenes y el OCR en Pruebas reales; aquí solo las corridas de la semana.
// Lo que se vigila: una base caída se DICE, no se pinta como cero; cero
// corridas de verdad no se lee como «sanos»; los tropiezos se listan por
// nombre; ninguna cifra de las otras dos pestañas se repite aquí.
// ═══════════════════════════════════════════════════════════════════════════

const dobles = vi.hoisted(() => ({
  getCalidadCorridas: vi.fn(),
}));

vi.mock('@/lib/admin/calidad', () => ({ getCalidadCorridas: dobles.getCalidadCorridas }));

import CalidadEvalsPage from './page';

async function renderizar() { return renderToStaticMarkup(await CalidadEvalsPage()); }

const CORRIDAS_OK = { total: 10, ok: 9, parcial: 1, fallo: 0, porAgente: [] };

beforeEach(() => {
  vi.clearAllMocks();
  dobles.getCalidadCorridas.mockResolvedValue(CORRIDAS_OK);
});

it('el título es el de la pestaña y la frase dice las corridas y los fallos de la semana', async () => {
  const html = await renderizar();
  expect(html).toContain('Resumen');
  expect(html).toContain('En los últimos 7 días los agentes corrieron 10 veces y 0 corridas fallaron.');
});

it('no repite las cifras de Exámenes ni de Pruebas reales, ni la caja de lo que no se sabe', async () => {
  const html = await renderizar();
  expect(html).not.toMatch(/examen del analista|examen del contador|Precisión del OCR|No se sabe/i);
});

it('una base caída de corridas no se ve como "cero corridas" (son dos afirmaciones distintas)', async () => {
  dobles.getCalidadCorridas.mockRejectedValue(new Error('caída'));
  const html = await renderizar();
  expect(html).toContain('No se pudieron leer las corridas — esto NO significa que no haya fallos');
  expect(html).not.toContain('Cero corridas en la ventana');
  expect(html).not.toContain('corrieron');
});

it('cero corridas DE VERDAD (lectura ok, total=0) dice que no corrieron, no que estén sanos', async () => {
  dobles.getCalidadCorridas.mockResolvedValue({ total: 0, ok: 0, parcial: 0, fallo: 0, porAgente: [] });
  const html = await renderizar();
  expect(html).toContain('Eso no dice que los agentes estén sanos');
});

it('un fallo/parcial real de una corrida de agente se lista con su nombre, no se agrega en silencio', async () => {
  dobles.getCalidadCorridas.mockResolvedValue({
    total: 5, ok: 3, parcial: 1, fallo: 1,
    porAgente: [{ agente: 'analista', ok: 3, parcial: 0, fallo: 1 }, { agente: 'contador', ok: 0, parcial: 1, fallo: 0 }],
  });
  const html = await renderizar();
  expect(html).toContain('analista');
  expect(html).toContain('contador');
});
