import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// Consumo de IA › Techo diario por flota (antes /admin/techo-ia) — dice lo medido: el techo que aplica con su origen, el gasto de hoy o «sin
// medir» (jamás un cero inventado), y si la base cae lo dice en vez de pintar una lista vacía.
// ═══════════════════════════════════════════════════════════════════════════

const dobles = vi.hoisted(() => ({ getTechosIa: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('./acciones-techo', () => ({ guardarTechoIa: async () => {} }));

import { TechosPorFlota } from './techos';
import { getT } from '@/lib/i18n/servidor';

const fila = (sobre: Record<string, unknown> = {}) => ({
  tenantId: '11111111-1111-4111-8111-111111111111', nombre: 'Flota Norte', topeUsd: 40, origen: 'tenant',
  declaradoUsd: 40, usadoHoyUsd: 18, pctUsado: 45, ...sobre,
});
const datos = (filas: unknown[], sobre: Record<string, unknown> = {}) => ({ filas, pisoUsd: 5, truncado: false, gastoIlegible: false, ...sobre });
async function renderizar(sp: Record<string, string> = {}) {
  let datos = null;
  try { datos = await dobles.getTechosIa(); } catch { datos = null; }
  const { t } = await getT('admin_dinero');
  const { t: tb } = await getT('admin_bo');
  return renderToStaticMarkup(<TechosPorFlota datos={datos} sp={sp} t={t} tb={tb} />);
}

beforeEach(() => { dobles.getTechosIa.mockReset(); });

describe('Consumo de IA › Techo diario por flota', () => {
  it('pinta cada flota con su techo, su origen, el gasto de hoy y un formulario para declararlo', async () => {
    dobles.getTechosIa.mockResolvedValue(datos([fila(), fila({ tenantId: '22222222-2222-4222-8222-222222222222', nombre: 'Flota Sur', origen: 'piso', declaradoUsd: null, topeUsd: 5, usadoHoyUsd: 0, pctUsado: 0 })]));
    const html = await renderizar();
    expect(html).toContain('Flota Norte');
    expect(html).toContain('Declarado');
    expect(html).toContain('Piso global');
    expect(html).toContain('45%');
    // La tabla ya no edita en línea: cada fila abre el cajón (`?ver=`) y ahí vive el formulario.
    expect(html).not.toContain('name="techoUsd"');
    expect(html).toContain('?ver=11111111-1111-4111-8111-111111111111');
    expect(html).toContain('Cambiar');
    expect(html).toContain('Fijar');
    const cajon = await renderizar({ ver: '11111111-1111-4111-8111-111111111111' });
    expect(cajon).toContain('name="techoUsd"');
    expect(cajon).toContain('value="40"');
    expect(cajon).toContain('Techo diario en dólares para Flota Norte');
  });

  it('gasto ilegible: «sin medir» y el aviso, NO ceros', async () => {
    dobles.getTechosIa.mockResolvedValue(datos([fila({ usadoHoyUsd: null, pctUsado: null })], { gastoIlegible: true }));
    const html = await renderizar();
    expect(html).toContain('sin medir');
    expect(html).toContain('NO significa cero');
  });

  it('base caída: lo dice con todas sus letras y no pinta una lista vacía', async () => {
    dobles.getTechosIa.mockRejectedValue(new Error('caída'));
    const html = await renderizar();
    expect(html).toContain('No se pudo leer la lista de flotas');
    expect(html).not.toContain('Todavía no hay flotas');
  });

  it('sin flotas de verdad: lo dice', async () => {
    dobles.getTechosIa.mockResolvedValue(datos([]));
    expect(await renderizar()).toContain('Todavía no hay flotas');
  });

  it('muestra el resultado de la acción (éxito y error con el motivo)', async () => {
    dobles.getTechosIa.mockResolvedValue(datos([fila()]));
    expect(await renderizar({ ok: 'fijado' })).toContain('Techo guardado');
    expect(await renderizar({ ok: 'quitado' })).toContain('Declaración quitada');
    expect(await renderizar({ error: 'rango' })).toContain('El techo diario va de');
    // A37-S08-07: un texto cualquiera en `?error=` NO se pinta como alerta oficial.
    const falso = await renderizar({ error: 'Llama al 555 para reactivar tu cuenta' });
    expect(falso).not.toContain('Llama al 555');
    expect(falso).not.toContain('role="alert"');
    // Un `ok` que no es de la lista no se pinta nunca (no hay forma de inyectar texto por la URL).
    const ajeno = await renderizar({ ok: '<img src=x onerror=alert(1)>' });
    expect(ajeno).not.toContain('onerror');
    // (El aviso administrativo fijo es informativo; lo que no puede aparecer es un aviso de éxito.)
    expect(ajeno).not.toContain('b-ok bo-respuesta');
  });

  it('la sección vive en Consumo de IA y /admin/techo-ia es un 308 hacia allá', async () => {
    const { REDIRECCIONES_308 } = await import('../guardas/redirecciones_308');
    expect(REDIRECCIONES_308['/admin/techo-ia']).toBe('/admin/consumo');
  });
});
