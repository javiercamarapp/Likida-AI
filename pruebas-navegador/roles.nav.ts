import { test, expect, type Page } from './apoyo/fixture';
import { ESTADOS, MARCA_CONSOLA } from './apoyo/sesion';
import { abrirDetalleDeViaje, abrirNuevoViaje } from './apoyo/viajes';
import { enlaceDelMenu } from './apoyo/navegacion';
import { getLocalE2E } from '../scripts/ci/e2e/entorno-local.mjs';

/** El viaje abierto del seed (anticipo canario de $10,600), con su cajón abierto: es donde el registro enseña el anticipo. */
const CAJON_CANARIO = '/dashboard/viajes?ver=44444444-0000-0000-0000-000000000001';
const AJENO = '22222222-eeee-4eee-8eee-222222222222';
async function paginaSana(page: Page, ruta: string, texto: string) {
  const errores: string[] = [];
  page.on('pageerror', (e) => errores.push(e.message));
  const respuesta = await page.goto(ruta);
  expect(respuesta?.status()).toBe(200);
  await expect(page).toHaveURL(ruta);
  await expect(page.locator('body')).toContainText(texto);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'No se pudo cargar el panel.' })).toHaveCount(0);
  await expect(page.locator('[data-nextjs-dialog], .next-error-h1')).toHaveCount(0);
  expect(errores).toEqual([]);
}

test.describe('encargado: operación sin cifras ni administración', () => {
  test.use({ storageState: ESTADOS.encargado });
  test('registro real, dinero omitido y navegación al despacho', async ({ page, browser }) => {
    await paginaSana(page, '/dashboard/viajes', 'VJ-2026-0001');
    expect(await page.content()).not.toMatch(/10,600|\\"anticipo\\":10600/);
    await expect(page.locator('body')).not.toContainText('10,600');
    await expect(page.getByRole('columnheader', { name: /Anticipo/i })).toHaveCount(0);
    // El anticipo ya no es una columna: vive en el cajón del viaje. El encargado lo abre y no lo recibe.
    await paginaSana(page, CAJON_CANARIO, 'VJ-2026-0001');
    const cajonViaje = page.getByRole('dialog', { name: /VJ-2026-0001/ });
    await expect(cajonViaje).toBeVisible();
    await expect(cajonViaje.getByText('Anticipo', { exact: true })).toHaveCount(0);
    expect(await page.content()).not.toMatch(/10,600|\\"anticipo\\":10600/);
    // Desde el menú del marco: «Viajes» vive en el grupo Operación y Despacho es una de sus secciones.
    await page.goto('/dashboard');
    await (await enlaceDelMenu(page, '/dashboard/viajes')).click();
    await expect(page).toHaveURL(/\/dashboard\/viajes$/);
    await page.getByRole('navigation', { name: 'Secciones de Viajes' }).getByRole('link', { name: 'Despacho', exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard\/despacho$/);
    // F26: el alta vive en un cajón que abre «Nuevo viaje»; dentro está «Crear viaje».
    await abrirNuevoViaje(page);
    await expect(page.getByRole('button', { name: 'Crear viaje', exact: true })).toBeVisible();
    // E1-B (decisión de Javier): el encargado SÍ captura el anticipo, rotulado con el
    // tope/umbral de la política; el ingreso del flete y el cliente siguen siendo del área dinero.
    await expect(page.locator('#anticipo')).toBeVisible();
    await expect(page.locator('body')).toContainText(/Umbral de revisión: \$100,000|Tope de la política de tu flota: \$/);
    await expect(page.locator('#ingresoFlete')).toHaveCount(0);
    await expect(page.locator('#clienteId')).toHaveCount(0);
    const propietario = await browser.newContext({ storageState: ESTADOS.duena });
    try {
      const control = await propietario.request.get(`${CAJON_CANARIO}&_rsc`, { headers: { RSC: '1' }, maxRedirects: 0 });
      expect(control.status()).toBe(200);
      expect(await control.text(), 'control positivo: el dueño sí recibe el anticipo sembrado').toMatch(/\b10600\b|10,600/);
    } finally { await propietario.close(); }
    for (const ruta of ['/dashboard/despacho', '/dashboard/viajes', CAJON_CANARIO]) {
      const documento = await page.request.get(ruta, { maxRedirects: 0 });
      expect(documento.status()).toBe(200);
      const html = await documento.text();
      expect(html).toContain('VJ-2026-0001');
      expect(html, `${ruta}: documento no debe transportar el anticipo canario`).not.toMatch(/\b10600\b|10,600/);
      const rsc = await page.request.get(`${ruta}${ruta.includes('?') ? '&' : '?'}_rsc`, { headers: { RSC: '1' }, maxRedirects: 0 });
      expect(rsc.status()).toBe(200);
      expect(rsc.headers()['content-type']).toContain('text/x-component');
      const trama = await rsc.text();
      expect(trama).toContain('VJ-2026-0001');
      expect(trama, `${ruta}: Flight no debe transportar el anticipo canario`).not.toMatch(/\b10600\b|10,600/);
    }
    await page.screenshot({ path: 'pruebas-navegador/.artefactos/encargado-despacho.png', fullPage: true });
  });
  for (const ruta of ['/dashboard/contador', '/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/rentabilidad', '/dashboard/usuarios', '/admin', '/vendedor']) {
    test(`niega URL directa ${ruta} incluso con rol manipulado`, async ({ page }) => {
      await page.goto(`${ruta}?rol=flota_admin&tenant=${AJENO}`);
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(page.locator('body')).not.toContainText(MARCA_CONSOLA);
    });
  }
  test('exports financieros niegan acceso por API', async ({ page }) => {
    for (const ruta of ['/api/export/liquidaciones', '/api/export/poliza', '/api/export/pdf/00000000-0000-4000-8000-000000000001']) {
      const r = await getLocalE2E(page.request, ruta);
      expect(r.status(), ruta).toBe(403);
    }
  });
});

test.describe('contador: dinero sin despacho ni administración', () => {
  test.use({ storageState: ESTADOS.contador });
  test('entra a su Inicio, navega a su dinero y sus acciones hidratan', async ({ page }) => {
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errores.push(m.text()); });
    await paginaSana(page, '/dashboard', 'Contador E2E');
    // Ni el menú ni la pantalla le ofrecen despachar.
    await expect(page.locator('a[href="/dashboard/despacho"], a[href="/dashboard/viajes"]')).toHaveCount(0);
    await (await enlaceDelMenu(page, '/dashboard/agentes/peajes')).click();
    await expect(page).toHaveURL(/\/dashboard\/agentes\/peajes$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Peajes' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Una acción de SU área que el servidor rechaza con nombre (Facturación, donde vivía esta prueba, se retiró el 21-dic-2026): una regla
    // de gasto con monto inválido. Se quita la validación del navegador para que decida el servidor; no se guarda nada.
    await page.goto('/dashboard/reglas');
    await page.getByText('…o elígela de la lista, sin pasar por el intérprete').click();
    await page.getByRole('combobox', { name: 'Vigilancia' }).selectOption({ label: 'Gasto de un concepto por arriba de un monto' });
    const monto = page.getByRole('spinbutton', { name: 'Monto (MXN)' });
    await monto.fill('-1');
    await monto.evaluate((c) => { (c as HTMLInputElement).form!.noValidate = true; });
    const preparar = page.getByRole('button', { name: 'Preparar la regla', exact: true });
    const respuesta = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/dashboard/reglas');
    await preparar.click();
    expect((await respuesta).status()).toBe(200);
    await expect(page.getByRole('alert').filter({ hasText: 'El parámetro «monto» no sirve para esta vigilancia' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No se pudo cargar el panel.' })).toHaveCount(0);
    await expect(preparar).toBeEnabled();
    await expect(page.locator('body')).toContainText('Sin reglas confirmadas');
    expect(errores, 'las pantallas del contador deben hidratar completas, incluidas sus acciones').toEqual([]);
    await page.screenshot({ path: 'pruebas-navegador/.artefactos/contador-reglas.png', fullPage: true });
  });
  for (const [ruta, destino] of [['/dashboard/contador', '/dashboard'], ['/dashboard/facturacion', '/dashboard']] as const) {
    test(`la pantalla retirada ${ruta} lo manda a ${destino}`, async ({ page }) => {
      await page.goto(ruta);
      await expect(page).toHaveURL(new RegExp(`${destino}$`));
      await expect(page.getByRole('heading', { name: 'No se pudo cargar el panel.' })).toHaveCount(0);
    });
  }
  test('descarga el PDF financiero de su propia flota', async ({ page, browser }) => {
    // Descubrir la URL con el recorrido del dueño; pedir los mismos bytes
    // con la sesión independiente del contador, sin sembrar sus cookies.
    const duena = await browser.newContext({ storageState: ESTADOS.duena });
    try {
      const panel = await duena.newPage();
      await panel.goto('/dashboard/viajes?f=liquidados');
      await abrirDetalleDeViaje(panel, 'VJ-2026-0844');
      const pdf = panel.locator('a', { hasText: 'Descargar PDF' });
      await expect(pdf).toBeVisible();
      const href = await pdf.getAttribute('href');
      expect(href).toMatch(/^\/api\/export\/pdf\//);
      const r = await getLocalE2E(page.request, href!);
      expect(r.status()).toBe(200);
      expect((await r.body()).subarray(0, 5).toString()).toBe('%PDF-');
    } finally { await duena.close(); }
  });
  for (const ruta of ['/dashboard/despacho', '/dashboard/viajes', '/dashboard/usuarios', '/admin', '/vendedor']) {
    test(`niega URL directa ${ruta} incluso con rol manipulado`, async ({ page }) => {
      await page.goto(`${ruta}?rol=flota_admin&tenant=${AJENO}`);
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(page.locator('body')).not.toContainText(MARCA_CONSOLA);
      await expect(page.getByRole('button', { name: /^(Crear|Nuevo) viaje$/ })).toHaveCount(0);
    });
  }
});

test.describe('vendedor: sólo su cartera, ningún dato de flota', () => {
  test.use({ storageState: ESTADOS.vendedor });
  test('ve su prospecto y no el canario ajeno con parámetros manipulados', async ({ page }) => {
    await paginaSana(page, '/vendedor', 'Cartera propia E2E');
    await expect(page.locator('body')).not.toContainText('Cartera ajena E2E');
    await page.goto(`/vendedor?tenant=${AJENO}&rol=superadmin`);
    await expect(page.locator('body')).toContainText('Cartera propia E2E');
    await expect(page.locator('body')).not.toContainText('Cartera ajena E2E');
    await expect(page.locator('body')).toContainText('Mis prospectos');
    await page.screenshot({ path: 'pruebas-navegador/.artefactos/vendedor-cartera.png', fullPage: true });
  });
  test('guarda una nota propia y la conserva al recargar', async ({ page }) => {
    await page.goto('/vendedor');
    // La cartera es una tabla (empresa, etapa, ciudad); en escritorio el nombre de la empresa la elige y su nota vive en el panel de al lado.
    const vistaRapida = page.getByRole('cell').getByRole('button', { name: 'Cartera propia E2E', exact: true });
    const cajon = page.getByRole('region', { name: 'Prospecto elegido' })
      .filter({ has: page.getByRole('heading', { name: 'Cartera propia E2E', exact: true }) });
    const entrada = cajon.getByRole('textbox', { name: 'Nota', exact: true });
    const abrir = async () => {
      if (!(await entrada.isVisible())) await vistaRapida.click();
      await expect(entrada).toBeVisible();
    };
    await abrir();
    const anterior = await entrada.inputValue();
    const nota = `Seguimiento sintético E2E ${Date.now()}`;
    try {
      await entrada.fill(nota);
      const respuesta = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/vendedor');
      await cajon.getByRole('button', { name: 'Guardar nota', exact: true }).click();
      expect((await respuesta).status()).toBe(200);
      await page.reload();
      // La nota persistida se ve al volver a elegir la empresa: el campo trae el texto guardado (la tabla no repite la nota en la fila).
      await abrir();
      await expect(entrada).toHaveValue(nota);
      await expect(page.locator('body')).not.toContainText('Cartera ajena E2E');
    } finally {
      await abrir();
      await entrada.fill(anterior);
      const respuesta = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/vendedor');
      await cajon.getByRole('button', { name: 'Guardar nota', exact: true }).click();
      expect((await respuesta).status()).toBe(200);
    }
  });
  for (const ruta of ['/dashboard/viajes', '/dashboard/contador', '/dashboard/usuarios', '/admin', '/admin/vendedores']) {
    test(`niega URL directa ${ruta}`, async ({ page }) => {
      await page.goto(`${ruta}?rol=superadmin&tenant=${AJENO}`);
      await expect(page).toHaveURL(/\/vendedor$/);
      await expect(page.locator('body')).not.toContainText('VJ-2026-0844');
      await expect(page.locator('body')).not.toContainText(MARCA_CONSOLA);
    });
  }
});

for (const [rol, rutas] of [
  ['encargado', [['/dashboard/operadores', 'Operadores'], ['/dashboard/unidades', 'Unidades'], ['/dashboard/viajes-en-vivo', 'Viajes en vivo']]],
  ['contador', [['/dashboard/agentes/liquidacion', 'Liquidaciones'], ['/dashboard/agentes/peajes', 'Peajes'], ['/dashboard/agentes/proveedores', 'Proveedores']]],
] as const) {
  test.describe(`recorridos diarios del ${rol}`, () => {
    test.use({ storageState: ESTADOS[rol] });
    for (const [ruta, texto] of rutas) {
      test(`${ruta} carga completa sin errores de página`, async ({ page }) => {
        await paginaSana(page, ruta, texto);
      });
    }
  });
}

test.describe('jornada (retirada) del encargado', () => {
  test.use({ storageState: ESTADOS.encargado });
  test('/dashboard/jornada lo manda a Operadores, donde vive hoy', async ({ page }) => {
    await page.goto('/dashboard/jornada');
    await expect(page).toHaveURL(/\/dashboard\/operadores$/);
    await expect(page.locator('body')).toContainText('Operadores');
  });
});
