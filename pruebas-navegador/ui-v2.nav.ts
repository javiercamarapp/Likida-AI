/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EL MARCO DEL PANEL EN ESCRITORIO (barra superior con la píldora de grupos + riel «Accesos rápidos», rediseño del 21-dic-2026).
 * Ya no hay dos marcos: `tenant_ui` y `LIKIDA_UI_V2_FORZAR` no cambian el dibujo, así que estas pruebas corren en las DOS pasadas del CI
 * y la primera lo exige. Identidad: la dueña de la flota SIN perfil, para no gastar otro login.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect } from './apoyo/fixture';
import { abrirMenuCuenta, enlaceDelMenu, navPrincipal } from './apoyo/navegacion';
import { ESTADOS } from './apoyo/sesion';

test.use({ storageState: ESTADOS.duena });

test('un solo marco, con o sin la bandera de la v2: una barra, un contenido y ningún chrome anterior', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(navPrincipal(page)).toHaveCount(1);
  await expect(page.locator('header.sk-top')).toHaveCount(1);
  await expect(page.locator('#contenido-principal')).toHaveCount(1);
  await expect(page.locator('[data-ui="v2"], .rv-sb, .rv-riel, .rv-barra')).toHaveCount(0);
});

test('una sola navegación principal visible, aria-current en el ítem activo y salto al contenido', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/viajes');
  // Una sola navegación del MARCO a la vista (el dock del teléfono se oculta por ancho); la pantalla trae además sus secciones y sus filtros.
  await expect(page.getByRole('navigation', { name: /^(?!Secciones de|Filtros)/ })).toHaveCount(1);
  const principal = navPrincipal(page);
  await expect(principal).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Secciones de Viajes' })).toBeVisible();
  const salto = page.getByRole('link', { name: 'Saltar al contenido' });
  await page.keyboard.press('Tab');
  await expect(salto).toBeFocused();
  await expect(salto).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('#contenido-principal')).toBeFocused();
  // Despacho es una sección de «Viajes»: el ítem activo del menú es Viajes, y es el ÚNICO enlace de la barra con aria-current.
  await page.goto('/dashboard/despacho');
  await expect(await enlaceDelMenu(page, '/dashboard/viajes')).toHaveAttribute('aria-current', 'page');
  await expect(principal.locator('a[aria-current="page"]')).toHaveCount(1);
});

test('tableta (900 px): barra y riel a la vista, el riel no tapa el contenido y nada se desborda', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  await page.goto('/dashboard/viajes');
  const viajes = await enlaceDelMenu(page, '/dashboard/viajes');
  await expect(viajes).toHaveAccessibleName('Viajes');
  await expect(navPrincipal(page).getByRole('link', { name: 'Viajes', exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Más pantallas' })).toBeHidden();
  const riel = await page.getByRole('complementary', { name: 'Accesos rápidos' }).boundingBox();
  const titulo = await page.getByRole('heading', { level: 1 }).boundingBox();
  expect(riel!.x).toBeGreaterThanOrEqual(0);
  expect(titulo!.x, 'el riel tapa el título').toBeGreaterThanOrEqual(riel!.x + riel!.width);
  // El marco recorta el desborde (`overflow-x:hidden`): lo que se salga no se alcanza ni con scroll. Se mide en todo el tramo intermedio.
  for (const width of [861, 900, 961, 1024, 1279, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const desborde = await page.evaluate(() => (document.scrollingElement ?? document.documentElement).scrollWidth - window.innerWidth);
    expect(desborde, `desborde a ${width}px`).toBeLessThanOrEqual(1);
    const cuenta = await page.getByRole('button', { name: /^Cuenta de / }).boundingBox();
    expect(cuenta!.x + cuenta!.width, `la cuenta se sale a ${width}px`).toBeLessThanOrEqual(width);
  }
});

test('por debajo de 860 px la barra y el riel ceden su lugar al dock: nunca dos navegaciones a la vez', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/dashboard/viajes');
  await expect(navPrincipal(page)).toHaveCount(1);
  await expect(navPrincipal(page).getByRole('button', { name: 'Más pantallas' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Accesos rápidos' })).toHaveCount(0);
});

test('escritorio (≥ 1024 px): todos los grupos en la barra, sin «Más», y el riel cabe en la ventana', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/dashboard/viajes');
  await expect(navPrincipal(page).getByRole('button', { expanded: false })).toHaveText(['Inicio', 'Operación', 'Cuenta']);
  await expect(page.getByRole('button', { name: 'Más pantallas' })).toBeHidden();
  const riel = await page.getByRole('complementary', { name: 'Accesos rápidos' }).boundingBox();
  expect(riel!.y).toBeGreaterThanOrEqual(0);
  expect(riel!.y + riel!.height).toBeLessThanOrEqual(800);
});

test('la barra trae buscador, Pregúntale, campana y cuenta; cada menú abre con su botón y Esc lo cierra', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/viajes');
  const barra = page.getByRole('banner');
  await expect(barra.getByRole('link', { name: 'Pregúntale' })).toHaveAttribute('href', '/dashboard/chat');
  // La cuenta: lo personal vive aquí y solo aquí.
  const cuenta = await abrirMenuCuenta(page);
  for (const [nombre, href] of [['Mi perfil y seguridad', '/dashboard/mi-perfil'], ['Equipo y usuarios', '/dashboard/usuarios'], ['Soporte', '/dashboard/soporte']] as const) {
    await expect(cuenta.getByRole('menuitem', { name: nombre, exact: true })).toHaveAttribute('href', href);
  }
  await expect(cuenta.getByRole('menuitem', { name: 'Cerrar sesión' })).toBeVisible();
  await expect(cuenta).toContainText('Dueña E2E');
  const caja = await cuenta.boundingBox();
  expect(caja!.y + caja!.height, 'el menú de la cuenta se corta abajo').toBeLessThanOrEqual(900);
  await page.keyboard.press('Escape');
  await expect(cuenta).toBeHidden();
  // La campana: abre sus avisos y lleva a la bandeja completa.
  const campana = barra.getByRole('button', { name: /^Avisos/ });
  await campana.click();
  await expect(campana).toHaveAttribute('aria-expanded', 'true');
  const avisos = page.getByRole('menu', { name: 'Avisos' });
  await expect(avisos.getByRole('menuitem', { name: 'Ver todos los avisos' })).toHaveAttribute('href', '/dashboard/notificaciones');
  await page.keyboard.press('Escape');
  await expect(avisos).toBeHidden();
  // El buscador: Ctrl K abre la paleta y encuentra una pantalla del rol.
  await page.keyboard.press('Control+k');
  const paleta = page.getByRole('dialog', { name: 'Buscar' });
  await expect(paleta).toBeVisible();
  await paleta.getByRole('combobox', { name: 'Buscar' }).fill('Peajes');
  await expect(paleta.getByRole('option', { name: /Peajes/ }).first()).toHaveAttribute('href', '/dashboard/agentes/peajes');
  await page.keyboard.press('Escape');
  await expect(paleta).toBeHidden();
});

test('los grupos de la barra son desplegables accesibles: abren con su botón y Esc cierra y devuelve el foco', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/dashboard/viajes');
  const boton = navPrincipal(page).getByRole('button', { name: 'Operación', exact: true });
  const panel = page.locator(`[id="${await boton.getAttribute('aria-controls')}"]`);
  await expect(panel).toBeHidden();
  await enlaceDelMenu(page, '/dashboard/viajes');
  await expect(boton).toHaveAttribute('aria-expanded', 'true');
  await expect(panel).toBeVisible();
  // Con el teclado: del botón, Tab entra al primer enlace del grupo; Esc cierra y regresa al botón.
  await boton.focus();
  await page.keyboard.press('Tab');
  await expect(panel.getByRole('link').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(boton).toHaveAttribute('aria-expanded', 'false');
  await expect(boton).toBeFocused();
  await expect(panel).toBeHidden();
});

test('quien dejó guardado el tema oscuro de antes ve el panel claro completo, no a medias', async ({ page }) => {
  // El tema oscuro se retiró del panel; `likida-tema` puede seguir en el navegador y el script de la raíz todavía lo lee. Ni el documento ni la
  // tinta del marco deben heredar los tokens oscuros (letra clara sobre fondo claro).
  await page.addInitScript(() => window.localStorage.setItem('likida-tema', 'oscuro'));
  await page.goto('/dashboard/viajes');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); // la preferencia vieja sí se leyó: la prueba no pasa en vacío
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor), { timeout: 5000 }).toBe('rgb(246, 246, 247)');
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('color', 'rgb(14, 14, 16)');
});
