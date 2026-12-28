/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LOS TABLEROS POR ROL — /dashboard para la flota, /admin para el superadmin.
 *
 * Cada tablero se afirma con TRES señales: aterriza en su URL, pinta
 * contenido real del rol (no una cáscara), y no dejó un error de página
 * (pageerror) ni el overlay de error de Next — las mismas señales del smoke
 * público, ahora detrás de sesión. Los errores de consola a secas NO tumban
 * la prueba (un aviso de React en desarrollo no es un panel roto); un
 * `pageerror` sí, porque es una excepción sin atrapar en el navegador.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect, type Page } from './apoyo/fixture';
import { ESTADOS, MARCA_CONSOLA } from './apoyo/sesion';
import { enlaceDelMenu } from './apoyo/navegacion';

/** Junta las excepciones de página desde ANTES de navegar; se afirma al final. */
function vigilarErrores(page: Page): string[] {
  const errores: string[] = [];
  page.on('pageerror', (e) => errores.push(e.message));
  return errores;
}

async function sinOverlayDeNext(page: Page): Promise<void> {
  await expect(page.locator('[data-nextjs-dialog], .next-error-h1')).toHaveCount(0);
}

test.describe('el panel de la flota', () => {
  test.use({ storageState: ESTADOS.duena });

  test('/dashboard pinta el resumen de Flota Demo con navegación viva', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(page.locator('body')).toContainText('Flota Demo');
    await sinOverlayDeNext(page);
    // La navegación del panel es real, no decoración: el registro se abre desde
    // el menú y el despacho desde las secciones de Viajes.
    await (await enlaceDelMenu(page, '/dashboard/viajes')).click();
    await expect(page).toHaveURL(/\/dashboard\/viajes$/);
    await page.getByRole('navigation', { name: 'Secciones de Viajes' }).getByRole('link', { name: 'Despacho', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/despacho$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Despacho' })).toBeVisible();
    await sinOverlayDeNext(page);
    expect(errores, `pageerror en /dashboard: ${errores.join(' | ')}`).toHaveLength(0);
  });

  test('el registro de viajes enseña los viajes sembrados con sus estados', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto('/dashboard/viajes');
    // Los cuatro folios del seed, cada uno con el estado que el seed declaró.
    await expect(page.locator('body')).toContainText('VJ-2026-0001');
    await expect(page.locator('body')).toContainText('VJ-2026-0844');
    const filaAbierta = page.locator('tr', { hasText: 'VJ-2026-0001' });
    await expect(filaAbierta).toContainText('En ruta'); // el estado `abierto` del seed, con la palabra que usa el registro
    await expect(page.locator('tr', { hasText: 'VJ-2026-0844' })).toContainText('Liquidado');
    // El anticipo REAL del viaje abierto ($10,600 del seed) — la cifra que el
    // contralor cruzaría contra su papel. Si el panel la inventara o la
    // perdiera, esto se pone rojo. Vive en el cajón del viaje, que abre su folio.
    await filaAbierta.getByRole('link', { name: 'VJ-2026-0001' }).click();
    const cajon = page.getByRole('dialog', { name: /VJ-2026-0001/ });
    await expect(cajon).toBeVisible();
    await expect(cajon).toContainText('$10,600.00');
    await sinOverlayDeNext(page);
    expect(errores, `pageerror en /dashboard/viajes: ${errores.join(' | ')}`).toHaveLength(0);
  });
});

test.describe('la consola del superadmin', () => {
  test.use({ storageState: ESTADOS.superadmin });

  test('/admin abre en Flotas, con las flotas sembradas y sin errores de página', async ({ page }) => {
    const errores = vigilarErrores(page);
    await page.goto('/admin');
    await expect(page).toHaveURL(/\/admin\/flotas$/);
    await expect(page.locator('body')).toContainText(MARCA_CONSOLA);
    await expect(page.getByRole('region', { name: 'Flotas', exact: true }).getByRole('listitem').filter({ hasText: 'Flota E2E B' })).toBeVisible();
    await sinOverlayDeNext(page);
    expect(errores, `pageerror en /admin: ${errores.join(' | ')}`).toHaveLength(0);
  });
});
