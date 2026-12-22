/**
 * Ayudas del REGISTRO DE VIAJES (/dashboard/viajes): el folio de la fila abre su cajón (`?ver=<id>`) y el cajón lleva a la liquidación
 * con «Abrir liquidación». El contrato no cambia: desde el registro se llega, por la UI y sin teclear URLs, al detalle de la liquidación.
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** Desde `/dashboard/viajes` abre el detalle de la liquidación del viaje `folio` (folio de la fila → cajón → «Abrir liquidación»). */
export async function abrirDetalleDeViaje(page: Page, folio: string): Promise<void> {
  await page.getByRole('row').getByRole('link', { name: folio, exact: true }).click();
  const cajon = page.getByRole('dialog', { name: `Viaje ${folio}`, exact: true });
  await expect(cajon).toBeVisible();
  await cajon.getByRole('link', { name: 'Abrir liquidación', exact: true }).click();
}

/** El estado del registro son chips de enlace con su conteo (`<nav aria-label="Filtros de viajes">`): «Liquidados» se lee «Liquidados 12». */
export function filtroEstado(page: Page, rotulo: string) {
  return page.getByRole('navigation', { name: 'Filtros de viajes' }).getByRole('link', { name: new RegExp(`^${rotulo}\\s*\\d*$`) });
}

/**
 * «Nuevo viaje» en Despacho: el formulario vive en un cajón lateral (`CajonForma`) que abre el botón primario de la cabecera. Devuelve el
 * formulario YA visible. El clic se reintenta hasta que el cajón abre: antes de hidratar, el botón no hace nada.
 */
export async function abrirNuevoViaje(page: Page): Promise<Locator> {
  const cajon = page.getByRole('dialog', { name: 'Nuevo viaje' });
  await expect(async () => {
    if (!(await cajon.isVisible())) await page.getByRole('button', { name: 'Nuevo viaje', exact: true }).click({ timeout: 2_000 });
    await expect(cajon).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  return page.locator('form:has(button:has-text("Crear viaje"))');
}

/** «Importar desde tu TMS»: ya no es un plegable `<summary>`, es un botón de la cabecera que abre un cajón (`CajonForma`) con el mismo formulario de importación. */
export async function abrirImportarTms(page: Page): Promise<void> {
  const cajon = page.getByRole('dialog', { name: 'Importar desde tu TMS' });
  await expect(async () => {
    if (!(await cajon.isVisible())) await page.getByRole('button', { name: 'Importar desde tu TMS', exact: true }).click({ timeout: 2_000 });
    await expect(cajon).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}
