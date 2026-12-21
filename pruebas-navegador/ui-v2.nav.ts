/**
 * ═══════════════════════════════════════════════════════════════════════════
 * SHELL v2 EN ESCRITORIO (Fase 1, carril A). Solo tiene sentido cuando el servidor corre con `LIKIDA_UI_V2_FORZAR=1`
 * (segunda pasada del workflow e2e-navegador.yml); sin la variable, la primera prueba comprueba lo contrario: que v1 NO
 * trae `data-ui`. Identidad: la dueña de la flota SIN perfil (menú genérico), para no gastar otro login.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect } from './apoyo/fixture';
import { enlaceDelMenu } from './apoyo/navegacion';
import { ESTADOS } from './apoyo/sesion';

const V2 = process.env.LIKIDA_UI_V2_FORZAR === '1';

test.use({ storageState: ESTADOS.duena });

test('el chrome sigue a la bandera: v2 con data-ui, v1 sin él', async ({ page }) => {
  await page.goto('/dashboard');
  await expect(page.locator('[data-ui="v2"]')).toHaveCount(V2 ? 1 : 0);
});

test.describe('con la UI v2 forzada', () => {
  test.skip(!V2, 'solo corre con LIKIDA_UI_V2_FORZAR=1 en el servidor');

  test('una sola navegación visible, aria-current en el ítem activo y salto al contenido', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/viajes');
    // Una sola navegación de SHELL visible (la móvil se oculta por breakpoint); la pantalla puede traer además sus pestañas
    // «Secciones de …» y el segmentado de estado del registro («Estado», F26), que son navegación de la página y no del shell.
    await expect(page.getByRole('navigation', { name: /^(?!Secciones de|Estado$)/ })).toHaveCount(1);
    const principal = page.getByRole('navigation', { name: 'Navegación principal' });
    await expect(principal).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Secciones de Viajes' })).toBeVisible();
    // La capa de carga única (ui-v2/carga.css) deja el marco, incluido el enlace de salto, en visibility:hidden hasta soltarse: antes de ese
    // momento el primer Tab cae en la barra. El teclado se prueba con el marco ya liberado y antes de abrir ningún grupo.
    await expect(page.locator('#rv-carga')).toHaveAttribute('data-estado', 'oculta');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Saltar al contenido' })).toBeFocused();
    await expect(page.locator('#contenido-principal')).toBeVisible();
    // «Viajes» del menú es hoy el grupo Despacho: el registro vive como pestaña dentro de él y el ítem activo es el del grupo. En la
    // barra superior (rediseño del 21-dic-2026) vive en un desplegable: abierto, es el ÚNICO enlace visible con aria-current.
    const activo = await enlaceDelMenu(page, '/dashboard/despacho');
    await expect(activo).toHaveAttribute('aria-current', 'page');
    await expect(principal.locator('a[aria-current="page"]:visible')).toHaveCount(1);
  });

  test('tableta (768–1023 px): riel de 64 px, sin enlaces duplicados y con el nombre accesible intacto', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 800 });
    await page.goto('/dashboard/viajes');
    // El riel (acciones y cuenta, sin el árbol) mide lo mismo en tableta y escritorio: `--riel-w` de ui-v2/tokens.css.
    expect((await page.getByRole('complementary', { name: 'Acciones' }).boundingBox())?.width).toBe(64);
    // Los grupos que no caben se pliegan en «Más»: la copia de sus enlaces y el grupo original nunca se ven a la vez. El segmentado de
    // estado y las pestañas de sección enlazan a /dashboard/viajes por dentro: se acota a la navegación del shell.
    const principal = page.getByRole('navigation', { name: 'Navegación principal' });
    await enlaceDelMenu(page, '/dashboard/despacho');
    const viajes = principal.getByRole('link', { name: 'Viajes', exact: true });
    await expect(viajes).toHaveCount(1);
    await expect(viajes).toBeVisible();
    await expect(viajes).toHaveAttribute('href', /^\/dashboard\/(viajes|despacho)/);
  });

  test('escritorio (≥1024 px): riel de 64 px y todos los grupos en la barra, sin «Más»', async ({ page }) => {
    // El sidebar de 232 px y su riel plegado de 72 px se retiraron en el rediseño del 21-dic-2026: el árbol pasó a la barra superior.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard/viajes');
    expect((await page.getByRole('complementary', { name: 'Acciones' }).boundingBox())?.width).toBe(64);
    const principal = page.getByRole('navigation', { name: 'Navegación principal' });
    await expect(principal.getByRole('button', { name: 'Más', exact: true })).toHaveCount(0);
    expect(await principal.getByRole('button', { expanded: false }).count()).toBeGreaterThanOrEqual(2);
  });

  test('pie del riel: UN solo bloque compartido (organización, Avisos, tema, idioma y cuenta); la barra superior trae la navegación, el buscador y la Guía, sin Avisos', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/viajes');
    const riel = page.getByRole('complementary', { name: 'Acciones' });
    const pie = riel.locator('.rv-riel__pie');
    await expect(pie).toBeVisible();
    // En el riel el pie va en iconos, con su nombre accesible: la organización es un enlace a ella, el tema un botón de ciclo.
    await expect(pie.getByRole('link', { name: /^Ir: / })).toBeVisible();
    await expect(pie.getByRole('link', { name: /Avisos/ })).toHaveAttribute('href', /\/dashboard\/notificaciones/);
    await expect(pie.getByRole('button', { name: /Cambiar a:/ })).toBeVisible();
    expect(await pie.locator('fieldset[data-conmutador="idioma"] input[type="radio"]').count()).toBe(2);
    await expect(pie.getByRole('button', { name: /cerrar sesión|salir/i })).toBeVisible();
    // El riel cabe en la ventana: el pie no se corta abajo.
    const caja = await pie.boundingBox();
    expect(caja!.y + caja!.height).toBeLessThanOrEqual(900);
    // La campana y la fecha no viven en la cabecera: Avisos vive solo en el pie.
    const topbar = page.locator('header.rv-cab-esc');
    await expect(topbar.getByRole('navigation', { name: 'Navegación principal' })).toBeVisible();
    await expect(topbar.getByRole('button', { name: 'Guía' })).toBeVisible();
    await expect(topbar.getByRole('link', { name: /Notificaciones|Avisos/ })).toHaveCount(0);
    await expect(page.locator('.rv-migas')).toHaveCount(0);
    await topbar.getByRole('button', { name: 'Guía' }).click();
    await expect(page.getByRole('menu', { name: 'Guía' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu', { name: 'Guía' })).toBeHidden();
  });

  test('los grupos de la barra son desplegables accesibles: se abren con su botón, giran el chevron y Esc devuelve el foco', async ({ page }) => {
    // Reemplaza a «plegar el sidebar» (retirado con el sidebar el 21-dic-2026): el movimiento permitido de la navegación es ahora el
    // del desplegable (panel y chevron, ≤ 160 ms, marco-riel.css).
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/viajes');
    const principal = page.getByRole('navigation', { name: 'Navegación principal' });
    // Se fija el botón por su id: el localizador «expanded: false» saltaría al siguiente grupo en cuanto este se abra.
    const primero = principal.getByRole('button', { expanded: false }).first();
    const boton = page.locator(`[id="${await primero.getAttribute('id')}"]`);
    const panel = page.locator(`[id="${await boton.getAttribute('aria-controls')}"]`);
    await expect(panel).toBeHidden();
    await boton.click();
    await expect(boton).toHaveAttribute('aria-expanded', 'true');
    await expect(panel).toBeVisible();
    await expect.poll(() => boton.locator('.rv-barra__chev').evaluate((el) => getComputedStyle(el).transform), { timeout: 3000 })
      .toBe('matrix(-1, 0, 0, -1, 0, 0)');
    await expect(panel.getByRole('link').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(boton).toHaveAttribute('aria-expanded', 'false');
    await expect(boton).toBeFocused();
    await expect(panel).toBeHidden();
  });

  test('modo oscuro: el documento (body) también es oscuro, no solo el div del chrome', async ({ page }) => {
    // El tema vive en localStorage y `useTema` lo reaplica al hidratar: poner el atributo a mano justo tras `goto` perdía la carrera
    // contra la hidratación (la reaplicación lo devolvía a claro). Se elige el tema como lo hace la app, ANTES de cargar la página.
    await page.addInitScript(() => window.localStorage.setItem('likida-tema', 'oscuro'));
    await page.goto('/dashboard/viajes');
    // `body` transiciona el fondo al cambiar de tema: leer el estilo justo después de poner data-theme da un color a medio
    // camino (prueba intermitente). `expect.poll` reintenta hasta que la transición termina; no se debilita lo que se mide:
    // el valor final sigue siendo el negro neutro #0e0e10 de la paleta (ESTILO-LIKIDA §1).
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor), { timeout: 5000 }).toBe('rgb(14, 14, 16)');
  });
});
