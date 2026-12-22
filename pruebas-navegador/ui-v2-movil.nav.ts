/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EL MARCO DEL PANEL EN EL TELÉFONO (Pixel 7, proyecto `movil`; el nombre termina en `movil.nav.ts` para que el playwright.config lo asigne
 * a ese proyecto). Mismo marco en las dos pasadas del CI.
 *
 * Contrato: bajo 860 px NO se ven la píldora ni el riel; hay encabezado fijo con el nombre de la pantalla y los botones redondos, y el dock
 * inferior flotante (hasta 4 destinos del rol + «Más»), cuyo cajón «Todas las pantallas» trae el menú completo; Esc lo cierra y el foco
 * vuelve al botón «Más».
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect } from './apoyo/fixture';
import { abrirNavegacion, navPrincipal } from './apoyo/navegacion';
import { ESTADOS } from './apoyo/sesion';

test.use({ storageState: ESTADOS.duena });

test('encabezado con el nombre de la pantalla, una sola navegación visible y sin desborde horizontal', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.getByRole('complementary', { name: 'Accesos rápidos' })).toHaveCount(0);
  await expect(navPrincipal(page)).toHaveCount(1); // el dock: la píldora está en display:none
  const cabecera = page.getByRole('banner');
  await expect(cabecera).toContainText('Resumen');
  expect((await cabecera.boundingBox())!.height).toBeGreaterThanOrEqual(56);
  const desborde = await page.evaluate(() => (document.scrollingElement ?? document.documentElement).scrollWidth - window.innerWidth);
  expect(desborde).toBeLessThanOrEqual(1);
});

test('el cajón «Más» trae el menú completo, navega y se cierra con Esc devolviendo el foco', async ({ page }) => {
  await page.goto('/dashboard');
  const cajon = await abrirNavegacion(page);
  for (const nombre of ['Resumen', 'Agentes', 'Liquidaciones', 'Peajes', 'Carta Porte', 'Viajes', 'Viajes en vivo', 'Conexiones', 'Equipo y usuarios', 'Mi perfil y seguridad', 'Soporte', 'Pregúntale']) {
    await expect(cajon.getByRole('link', { name: nombre, exact: true }), nombre).toHaveCount(1);
  }
  await page.keyboard.press('Escape');
  await expect(cajon).toBeHidden();
  await expect(page.getByRole('button', { name: 'Más pantallas' })).toBeFocused();

  await (await abrirNavegacion(page)).getByRole('link', { name: 'Viajes', exact: true }).tap();
  await expect(page).toHaveURL(/\/dashboard\/viajes$/);
  await expect(cajon).toBeHidden();
});

test('el dock: dentro de la ventana, 44 px de toque, destino activo y el contenido no queda tapado', async ({ page }) => {
  await page.goto('/dashboard');
  const dock = navPrincipal(page);
  const caja = (await dock.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(caja.y + caja.height).toBeLessThanOrEqual(vp.height);
  expect(caja.x).toBeGreaterThanOrEqual(0);
  expect(caja.x + caja.width).toBeLessThanOrEqual(vp.width);
  const destinos = dock.locator('a, button');
  const n = await destinos.count();
  expect(n).toBeGreaterThanOrEqual(2);
  expect(n).toBeLessThanOrEqual(5);
  for (let i = 0; i < n; i++) {
    const c = await destinos.nth(i).boundingBox();
    expect(c?.height, `destino ${i}`).toBeGreaterThanOrEqual(44);
    expect(c?.width, `destino ${i}`).toBeGreaterThanOrEqual(44);
  }
  await expect(dock.locator('[aria-current="page"]')).toHaveCount(1);
  // El final de la página deja sitio al dock: lo que ocupa desde el borde inferior de la ventana.
  const hueco = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('#contenido-principal')!).paddingBottom));
  expect(hueco).toBeGreaterThanOrEqual(vp.height - caja.y);
});
