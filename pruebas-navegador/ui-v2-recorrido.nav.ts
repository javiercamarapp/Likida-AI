/**
 * ═══════════════════════════════════════════════════════════════════════════
 * ONBOARDING DEL DUEÑO EN ESCRITORIO (lote O). Solo en la segunda pasada de e2e-navegador.yml, donde el servidor trae
 * `ONBOARDING_INVITACION=1`. Identidad: el dueño de «Flota E2E Perfil» (cinco_agentes, sembrada por sembrar-e2e.mjs). Cada prueba
 * entra con el contexto limpio (localStorage vacío) = «primer ingreso».
 *
 * Qué se afirma:
 *   · Primer ingreso: aparece la INVITACIÓN (corto / completo / ahora no) y NO se abre ningún recorrido solo.
 *   · «Recorrido corto» abre la tarjeta (región «Recorrido guiado, paso n de N»), sin atrapar el foco ni bloquear la página.
 *   · Se recorre hasta el final con «Llévame» / «Siguiente» / «Omitir paso» / «Terminar», navegando de pantalla en pantalla.
 *   · Esc cierra y conserva el paso; el menú de la cuenta ofrece «Seguir recorrido (n de N)» y vuelve a ese paso.
 *   · «Omitir recorrido» guarda que se omitió: la invitación no vuelve, ni tras recargar.
 *   · Quien dijo «Ahora no» lo encuentra en el menú de la cuenta («Ver recorrido guiado»): abre el completo desde el principio.
 *   · La tarjeta queda dentro de la ventana en cada paso del corto y su superficie es la del panel, también con el tema oscuro de antes
 *     guardado en el navegador (el tema oscuro y el menú «Guía», con sus saltos por pantalla y por agente, se retiraron el 21-dic-2026).
 *
 * PRESUPUESTO DE CORREOS (apoyo/sesion.ts): cada prueba con su PROPIA IP de origen no es necesaria aquí (6 logins como máximo).
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect, type Page } from './apoyo/fixture';
import { reiniciarGuiaDe } from './apoyo/guia';
import { abrirMenuCuenta, enlaceDelMenu } from './apoyo/navegacion';
import { CORREOS, entrar } from './apoyo/sesion';

test.skip(process.env.LIKIDA_UI_V2_FORZAR !== '1', 'solo corre en la segunda pasada: necesita ONBOARDING_INVITACION=1 en el servidor');
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '10.77.0.21' }, viewport: { width: 1440, height: 900 } });

const tarjeta = (page: Page) => page.getByRole('region', { name: /Recorrido guiado, paso \d+ de \d+/ });
const invitacion = (page: Page) => page.getByRole('region', { name: 'Invitación al recorrido' });
/** La entrada del recorrido en el menú de la cuenta: «Ver recorrido guiado» o, a medias, «Seguir recorrido (n de N)». */
const relanzar = async (page: Page, nombre: string | RegExp) => (await abrirMenuCuenta(page)).getByRole('menuitem', { name: nombre });
const avanzar = (page: Page) => tarjeta(page).getByRole('button', { name: /^(Siguiente|Llévame|Omitir paso|Continuar|Terminar)$/ });

async function numeroDePaso(page: Page): Promise<number> {
  const nombre = (await tarjeta(page).getAttribute('aria-label')) ?? '';
  return Number(/paso (\d+) de/.exec(nombre)?.[1] ?? 0);
}

test.beforeEach(async ({ page }) => {
  // Estas pruebas SÍ ejercen la invitación: se quita el interruptor que el fixture pone para las demás.
  await page.addInitScript(() => { try { localStorage.removeItem('likida:onb:desactivado'); } catch { /* sin almacenamiento */ } });
  reiniciarGuiaDe(CORREOS.perfilDueno); // el avance vive en el servidor: cada prueba es un «primer ingreso»
  await entrar(page, CORREOS.perfilDueno);
  await expect(page).toHaveURL(/\/dashboard/);
});

test('primer ingreso: invita, no abre solo, y «Recorrido corto» abre la tarjeta sin bloquear la página', async ({ page }) => {
  await expect(invitacion(page)).toBeVisible();
  await expect(tarjeta(page)).toHaveCount(0);
  await invitacion(page).getByRole('button', { name: 'Recorrido corto' }).click();
  await expect(tarjeta(page)).toBeVisible();
  expect(await numeroDePaso(page)).toBe(1);
  // La página sigue operable: el menú recibe clics con la tarjeta abierta (la capa no los captura). El destino vive en un grupo
  // de la barra superior: abrir el grupo es un clic real y el enlace, ya visible, recibe el de prueba.
  await (await enlaceDelMenu(page, '/dashboard/viajes')).click({ trial: true });
  await expect(tarjeta(page)).toBeVisible();
});

test('el recorrido corto se recorre hasta el final y deja «terminado»', async ({ page }) => {
  await invitacion(page).getByRole('button', { name: 'Recorrido corto' }).click();
  await expect(tarjeta(page)).toBeVisible();
  const total = Number(/de (\d+)$/.exec((await tarjeta(page).getAttribute('aria-label')) ?? '')?.[1] ?? 0);
  expect(total).toBeGreaterThanOrEqual(6); // el corto cuenta pasos reales; los saltos de menú no se cuentan
  for (let i = 0; i < total + 15 && (await tarjeta(page).count()) > 0; i++) {
    await avanzar(page).click();
    await page.waitForTimeout(150);
  }
  await expect(tarjeta(page)).toHaveCount(0);
  const guardado = await page.evaluate(() => {
    const clave = Object.keys(localStorage).find((k) => k.startsWith('likida:tour:v1:') && k.endsWith(':dueno.corto'));
    return clave ? JSON.parse(localStorage.getItem(clave) ?? 'null') : null;
  });
  expect(guardado).toMatchObject({ estado: 'terminado' });
});

test('Esc cierra conservando el paso y el menú de la cuenta ofrece seguir donde se quedó', async ({ page }) => {
  await invitacion(page).getByRole('button', { name: 'Recorrido completo' }).click();
  await avanzar(page).click();
  await avanzar(page).click();
  await expect.poll(() => numeroDePaso(page)).toBeGreaterThanOrEqual(2);
  const paso = await numeroDePaso(page);
  await page.keyboard.press('Escape');
  await expect(tarjeta(page)).toHaveCount(0);
  await (await relanzar(page, /^Seguir recorrido \(\d+ de \d+\)$/)).click();
  await expect(tarjeta(page)).toBeVisible();
  expect(await numeroDePaso(page)).toBe(paso);
});

test('«Omitir recorrido» recuerda que se omitió: la invitación no vuelve, ni tras recargar', async ({ page }) => {
  await invitacion(page).getByRole('button', { name: 'Recorrido corto' }).click();
  await tarjeta(page).getByRole('button', { name: 'Omitir recorrido' }).click();
  await expect(tarjeta(page)).toHaveCount(0);
  await page.reload();
  await expect(invitacion(page)).toHaveCount(0);
  await expect(tarjeta(page)).toHaveCount(0);
});

test('«Ahora no» lo deja a la mano: el menú de la cuenta abre el recorrido completo desde el principio', async ({ page }) => {
  await invitacion(page).getByRole('button', { name: 'Ahora no' }).click();
  await expect(invitacion(page)).toHaveCount(0);
  await expect(tarjeta(page)).toHaveCount(0);
  await (await relanzar(page, 'Ver recorrido guiado')).click();
  await expect(tarjeta(page)).toBeVisible();
  expect(await numeroDePaso(page)).toBe(1);
  // La invitación habla de dos modos; el menú abre el completo, que es más largo que el corto.
  const guardados = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('likida:tour:v1:')).map((k) => k.split(':').at(-1)));
  expect(guardados).toContain('dueno.completo');
});

test('la tarjeta queda dentro de la ventana en cada paso y con la superficie del panel, aunque haya un tema oscuro guardado', async ({ page }) => {
  await page.evaluate(() => { localStorage.setItem('likida-tema', 'oscuro'); document.documentElement.setAttribute('data-theme', 'dark'); });
  await invitacion(page).getByRole('button', { name: 'Recorrido corto' }).click();
  await expect(tarjeta(page)).toBeVisible();
  const ventana = page.viewportSize()!;
  for (let i = 0; i < 6; i++) {
    await tarjeta(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    const caja = await tarjeta(page).boundingBox();
    expect(caja!.x).toBeGreaterThanOrEqual(0);
    expect(caja!.y).toBeGreaterThanOrEqual(0);
    expect(caja!.x + caja!.width).toBeLessThanOrEqual(ventana.width + 0.5);
    expect(caja!.y + caja!.height).toBeLessThanOrEqual(ventana.height + 0.5);
    await expect(tarjeta(page)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(tarjeta(page).getByRole('heading', { level: 2 })).toHaveCSS('color', 'rgb(14, 14, 16)');
    await avanzar(page).click();
    await page.waitForTimeout(150);
  }
});
