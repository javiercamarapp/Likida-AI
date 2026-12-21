/**
 * Ayudas para recorrer la NAVEGACIÓN sin asumir qué shell sirve el panel (v1 o v2).
 *
 * En v1 el menú vive en un `<aside>` siempre presente (riel de íconos en el teléfono). En v2, bajo 768 px el aside NO se ve
 * (breakpoints disjuntos: una sola navegación visible) y el árbol completo está en la hoja «Más» de la cabecera móvil.
 * `abrirNavegacion` devuelve el contenedor donde BUSCAR enlaces del menú, abriendo la hoja si hace falta, para que una
 * prueba escrita contra el menú no dependa del shell.
 */
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * El enlace del menú del SHELL (landmark «Navegación principal») que lleva a `href`, ya visible y listo para el clic, sin asumir el shell:
 *   · v1: el enlace está a la vista en el sidebar;
 *   · v2 de escritorio (rediseño del 21-dic-2026): el árbol vive en la barra superior en píldora, agrupado en desplegables. Cerrado, un
 *     grupo deja sus enlaces en el DOM con `visibility: hidden` (no se ven ni se tabulan): se abre su grupo con su botón, como lo haría
 *     una persona, y se exige que el panel quede abierto. Entre 768 y 1023 px los grupos que no caben viven en «Más» (misma mecánica).
 * El clic al botón del grupo es real: si una capa (la invitación o la tarjeta del recorrido) tapara la barra, falla aquí, con nombre.
 */
export async function enlaceDelMenu(page: Page, href: string): Promise<Locator> {
  const principal = page.locator('nav[aria-label="Navegación principal"]:visible').first();
  await expect(principal).toBeVisible();
  const directo = principal.locator(`a[href="${href}"]:visible`).first();
  if (await directo.count()) return directo;
  const grupo = principal.locator('.rv-barra__grupo:visible').filter({ has: page.locator(`a[href="${href}"]`) }).first();
  const boton = grupo.locator(':scope > button[aria-expanded]');
  await boton.click();
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  const enlace = grupo.locator(`a[href="${href}"]`).first();
  await expect(enlace).toBeVisible();
  return enlace;
}

export async function abrirNavegacion(page: Page): Promise<Locator> {
  const aside = page.locator('aside');
  if (await aside.first().isVisible().catch(() => false)) return aside.first();
  // v2 en teléfono: el botón «Más» abre la hoja modal con el árbol completo.
  await page.getByRole('button', { name: /Más/ }).tap();
  const hoja = page.getByRole('dialog', { name: 'Menú completo' });
  await expect(hoja).toBeVisible();
  return hoja;
}
