/**
 * Ayudas para recorrer la NAVEGACIÓN del marco único del panel (`src/app/ui-proto/marco/marco.tsx`, rediseño del 21-dic-2026):
 *   · escritorio (≥ 861 px): barra superior con la píldora de grupos (Inicio, Operación, Cuenta), Pregúntale, la campana y el menú de la
 *     cuenta; a la izquierda, el riel «Accesos rápidos»;
 *   · teléfono: el dock inferior y su botón «Más pantallas», que abre el cajón «Todas las pantallas» con el menú completo.
 * `tenant_ui` y `LIKIDA_UI_V2_FORZAR` ya no cambian el dibujo: las dos pasadas del CI ven este mismo marco.
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** El `<nav>` del marco que está a la vista: la píldora en escritorio, el dock en el teléfono (comparten nombre; nunca se ven los dos). */
export const navPrincipal = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Navegación principal' });

/** El menú de la cuenta (lo personal: perfil, equipo, soporte, recorrido, cerrar sesión), ya abierto. */
export async function abrirMenuCuenta(page: Page): Promise<Locator> {
  const boton = page.getByRole('button', { name: /^Cuenta de / });
  const menu = page.getByRole('menu', { name: 'Tu cuenta' });
  // Reintenta: antes de hidratar, el botón se ve y no responde.
  await expect(async () => {
    if (!(await menu.isVisible())) await boton.click({ timeout: 2_000 });
    await expect(menu).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  return menu;
}

/**
 * El enlace del MARCO de escritorio que lleva a `href`, ya visible y listo para el clic. Se busca donde lo buscaría una persona: en su
 * grupo de la píldora (se abre con un clic real y se exige que quede abierto), a la vista en la barra (Pregúntale), en el riel de los agentes o en el
 * menú de la cuenta. Los clics son reales: si una capa (la invitación o la tarjeta del recorrido) tapara la barra, falla aquí, con nombre. Si el
 * enlace no está en ninguno de los cuatro sitios, falla: ese destino no está en el menú del rol.
 */
export async function enlaceDelMenu(page: Page, href: string): Promise<Locator> {
  const principal = navPrincipal(page);
  await expect(principal).toBeVisible();
  const grupo = principal.locator('[data-g]').filter({ has: page.locator(`a[href="${href}"]`) }).first();
  if (await grupo.count()) {
    const boton = grupo.locator(':scope > button[aria-expanded]');
    const enlace = grupo.locator(`a[href="${href}"]`);
    await expect(async () => {
      if ((await boton.getAttribute('aria-expanded')) !== 'true') await boton.click({ timeout: 2_000 });
      await expect(boton).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await expect(enlace).toBeVisible();
    return enlace;
  }
  const enBarra = page.getByRole('banner').locator(`a[href="${href}"]:visible`).first();
  if (await enBarra.count()) return enBarra;
  const enRiel = page.getByRole('complementary', { name: 'Accesos rápidos' }).locator(`a[href="${href}"]:visible`).first();
  if (await enRiel.count()) return enRiel;
  const deCuenta = (await abrirMenuCuenta(page)).locator(`a[href="${href}"]`).first();
  await expect(deCuenta, `${href} no está en el menú de este rol`).toBeVisible();
  return deCuenta;
}

/** Teléfono: toca «Más pantallas» y devuelve el cajón con el menú completo del rol. */
export async function abrirNavegacion(page: Page): Promise<Locator> {
  const cajon = page.getByRole('dialog', { name: 'Todas las pantallas' });
  await expect(async () => {
    if (!(await cajon.isVisible())) await page.getByRole('button', { name: 'Más pantallas', exact: true }).tap({ timeout: 2_000 });
    await expect(cajon).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  return cajon;
}
