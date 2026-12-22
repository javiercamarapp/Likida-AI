/**
 * Ayudas de la suite de avisos: leer el número de la campana, las pestañas y las filas, y esperar por condición (nada de
 * `waitForTimeout`).
 */
import { expect, type Locator, type Page } from '@playwright/test';

/** La campana de la barra superior: en escritorio y en el teléfono es el MISMO botón, siempre a la vista. */
export function campana(page: Page): Locator {
  return page.getByRole('button', { name: /^Avisos(,| \(sin dato\)|$)/ });
}

/** El número de la campana (el total de su etiqueta accesible); sin cifra = 0; «sin dato» = null (nunca se confunde con 0). */
export async function numeroCampana(page: Page): Promise<number | null> {
  const boton = campana(page);
  await expect(boton).toBeVisible();
  // Las dos en el MISMO instante: leídas por separado, un cambio entre ambas (4 → 5) dejaba a la prueba esperando un número que ya no volvía.
  const { etiqueta, burbuja } = await boton.evaluate((b) => ({ etiqueta: b.getAttribute('aria-label') ?? '', burbuja: (b.textContent ?? '').trim() }));
  if (/sin dato/i.test(etiqueta)) return null;
  const m = /^Avisos, (\d+) sin leer$/.exec(etiqueta);
  if (!m) expect(etiqueta, 'sin total en la etiqueta, la campana no debe insinuar pendientes').toBe('Avisos');
  const n = m ? Number.parseInt(m[1], 10) : 0;
  // La burbuja que se VE dice lo mismo que la etiqueta que se OYE.
  expect(burbuja, 'la burbuja no dice lo mismo que la etiqueta').toBe(n === 0 ? '' : n > 99 ? '99+' : String(n));
  return n;
}

export type Pestana = 'No leídas' | 'Leídas' | 'Todas';

/** El chip (botón con `aria-pressed`) de una pestaña de la lista. */
export function pestana(page: Page, nombre: Pestana): Locator {
  return page.getByRole('group', { name: 'Estado del aviso' }).getByRole('button', { name: new RegExp(`^${nombre}`) });
}

export async function conteoPestana(page: Page, nombre: Pestana): Promise<number> {
  const texto = ((await pestana(page, nombre).textContent()) ?? '').trim();
  const m = new RegExp(`^${nombre}\\s*(\\d+)$`).exec(texto);
  expect(m, `la pestaña «${nombre}» no trae su conteo: «${texto}»`).not.toBeNull();
  return Number.parseInt(m![1], 10);
}

export async function irAPestana(page: Page, nombre: Pestana): Promise<void> {
  await pestana(page, nombre).click();
  await expect(pestana(page, nombre)).toHaveAttribute('aria-pressed', 'true');
}

export function filas(page: Page): Locator {
  return page.getByRole('list', { name: 'Avisos', exact: true }).getByRole('listitem');
}

/** El título de una fila, sin la insignia de severidad que comparte su renglón. */
export async function tituloDe(fila: Locator): Promise<string> {
  return fila.locator('.av-titulo').evaluate((el) => [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim());
}

/** Títulos de las filas visibles, en orden. */
export async function titulos(page: Page): Promise<string[]> {
  return Promise.all((await filas(page).all()).map(tituloDe));
}

/** Espera a que la lista termine de cargar (hay filas, o el estado vacío de la pestaña). */
export async function listaLista(page: Page): Promise<void> {
  await expect(pestana(page, 'No leídas')).toBeVisible();
  await expect(filas(page).first().or(page.getByText(/^(No hay avisos sin leer|Todavía no has leído ningún aviso vigente|No hay ningún aviso vigente|Ningún aviso coincide con los filtros)\.$/))).toBeVisible();
}

export function selectTipo(page: Page): Locator {
  return page.getByLabel('Tipo', { exact: true });
}

export function selectSeveridad(page: Page): Locator {
  return page.getByLabel('Severidad', { exact: true });
}

/** Los avisos del servidor viven 45 s en caché: espera (recargando) a que aparezca un título. */
export async function esperarAviso(page: Page, url: string, titulo: RegExp, ms = 75_000): Promise<void> {
  await expect(async () => {
    await page.goto(url);
    await irAPestana(page, 'Todas');
    await expect(filas(page).filter({ hasText: titulo }).first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: ms, intervals: [3_000] });
}

/** El enlace «Abrir» y el botón de marcar de una fila. */
export const abrir = (fila: Locator): Locator => fila.getByRole('link', { name: 'Abrir' });
export const botonLeido = (fila: Locator): Locator => fila.getByRole('button', { name: /^Marcar (no )?leído$/ });

/** ¿La fila es de las que NO se pueden marcar leídas? (lleva la nota fija y no tiene botón). */
export async function esFija(fila: Locator): Promise<boolean> {
  return (await fila.getByText('no se puede marcar como leído').count()) > 0 && (await botonLeido(fila).count()) === 0;
}

/** Errores de consola y de página durante un tramo de la prueba. Se ignora el ruido del proxy local de Next (HMR no existe en start). */
export function vigilarConsola(page: Page): { errores: string[] } {
  const errores: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errores.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errores.push(`pageerror: ${e.message}`));
  return { errores };
}
