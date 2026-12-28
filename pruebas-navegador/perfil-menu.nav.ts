/**
 * ═══════════════════════════════════════════════════════════════════════════
 * RECORRIDO DEL MENÚ POR ROL BAJO `cinco_agentes` (marco único del 21-dic-2026).
 *
 * Las demás e2e corren sobre flotas SIN perfil. Esta prueba entra como los
 * tres roles de «Flota E2E Perfil» (sembrada por sembrar-e2e.mjs con
 * `tenant_perfil = cinco_agentes`) y, para cada enlace que el menú de ese rol
 * debe tener, hace clic y exige: la página carga (sin «No se pudo cargar el
 * panel.»), la URL NO rebota a otro sitio, y el enlace estaba de verdad en el
 * menú. Y la inversa: lo que el perfil o el rol niegan rebota a /dashboard.
 *
 * El calco sin navegador (qué enlaces trae cada rol) vive en
 * src/app/dashboard/marco/menu_dashboard.test.ts; las listas de aquí y de allá
 * se mantienen a la par a propósito.
 *
 * PRESUPUESTO DE CORREOS (ver apoyo/sesion.ts): el login admite 10 envíos / 5 min
 * por IP y la suite ya gasta 10. Estos 3 logins van con su PROPIA IP de origen
 * (`x-forwarded-for`, que `login/page.tsx` usa de llave) para no consumir ese
 * techo ni ser rechazados por él.
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect, type Page } from './apoyo/fixture';
import { enlaceDelMenu } from './apoyo/navegacion';
import { CORREOS, entrar } from './apoyo/sesion';

/** Escapa TODO metacaracter de regex (incluida la barra invertida) para armar un RegExp desde una ruta. */
const escaparRegex = (t: string) => t.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

// `menu`: TODO lo que el marco le ofrece a ese rol (grupos de la barra, Pregúntale y menú de la cuenta), ni uno más; se abre con clics.
// `secciones`: pantallas suyas que cuelgan de otra (pestañas, «Ver todos los avisos») y se abren por URL. `retiradas`: direcciones viejas
// que siguen vivas en correos y marcadores: mandan a su destino de hoy.
const ROLES = [
  {
    nombre: 'dueño', correo: CORREOS.perfilDueno, ip: '10.77.0.1',
    menu: ['/dashboard', '/dashboard/agentes', '/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/agentes/carta-porte', '/dashboard/agentes/vigia', '/dashboard/agentes/conductores', '/dashboard/viajes',
      '/dashboard/viajes-en-vivo', '/dashboard/conexiones', '/dashboard/usuarios', '/dashboard/chat', '/dashboard/mi-perfil', '/dashboard/soporte'],
    secciones: ['/dashboard/despacho', '/dashboard/operadores', '/dashboard/unidades', '/dashboard/notificaciones'],
    retiradas: { '/dashboard/carta-porte': '/dashboard/agentes/carta-porte', '/dashboard/mapa': '/dashboard/viajes-en-vivo' },
    negadas: ['/dashboard/facturacion', '/dashboard/rentabilidad', '/dashboard/suscripcion'],
  },
  {
    nombre: 'encargado', correo: CORREOS.perfilEncargado, ip: '10.77.0.2',
    menu: ['/dashboard', '/dashboard/agentes', '/dashboard/operadores', '/dashboard/agentes/carta-porte', '/dashboard/agentes/vigia', '/dashboard/agentes/conductores', '/dashboard/viajes', '/dashboard/viajes-en-vivo', '/dashboard/mi-perfil', '/dashboard/soporte'],
    secciones: ['/dashboard/despacho', '/dashboard/unidades', '/dashboard/notificaciones'],
    retiradas: { '/dashboard/carta-porte': '/dashboard/agentes/carta-porte' },
    negadas: ['/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/conexiones', '/dashboard/usuarios', '/dashboard/chat'],
  },
  {
    nombre: 'contador', correo: CORREOS.perfilContador, ip: '10.77.0.3',
    menu: ['/dashboard', '/dashboard/agentes', '/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/chat', '/dashboard/mi-perfil', '/dashboard/soporte'],
    secciones: ['/dashboard/notificaciones'],
    retiradas: { '/dashboard/contador': '/dashboard' },
    negadas: ['/dashboard/despacho', '/dashboard/viajes', '/dashboard/conexiones', '/dashboard/usuarios'],
  },
] as const;

/** Los destinos que el marco ofrece (barra superior, riel y menú de la cuenta), sin repetir: lo que se ve y lo que está plegado. */
async function destinosDelMarco(page: Page): Promise<string[]> {
  const hrefs = await page.locator('nav[aria-label="Navegación principal"] a, [role="menu"][aria-label="Tu cuenta"] a, header a[data-tour], aside[aria-label="Accesos rápidos"] a')
    .evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
  return [...new Set(hrefs)].sort();
}

async function sana(page: Page) {
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { name: 'No se pudo cargar el panel.' })).toHaveCount(0);
  await expect(page.locator('[data-nextjs-dialog], .next-error-h1')).toHaveCount(0);
}

for (const rol of ROLES) {
  test(`${rol.nombre} (cinco_agentes): cada enlace de su menú abre y ninguno rebota`, async ({ browser }) => {
    const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': rol.ip } });
    const page = await ctx.newPage();
    const errores: string[] = [];
    page.on('pageerror', (e) => errores.push(e.message));
    try {
      await entrar(page, rol.correo);
      await expect(page).toHaveURL(/\/dashboard/);
      await sana(page);
      // El menú es el del rol, completo y sin nada de más (ni de la consola interna).
      expect(await destinosDelMarco(page), `menú de ${rol.nombre}`).toEqual([...rol.menu].sort());

      for (const href of rol.menu) {
        await (await enlaceDelMenu(page, href)).click();
        await expect(page, `${rol.nombre}: ${href} rebotó`).toHaveURL(new RegExp(`${escaparRegex(href)}(\\?.*)?$`));
        await sana(page);
      }
      for (const href of rol.secciones) {
        await page.goto(href);
        await expect(page, `${rol.nombre}: ${href} rebotó`).toHaveURL(new RegExp(`${escaparRegex(href)}(\\?.*)?$`));
        await sana(page);
      }
      for (const [href, destino] of Object.entries(rol.retiradas)) {
        await page.goto(href);
        await expect(page, `${rol.nombre}: ${href} debía mandar a ${destino}`).toHaveURL(new RegExp(`${escaparRegex(destino)}(\\?.*)?$`));
      }
      for (const href of rol.negadas) {
        await page.goto(href);
        await expect(page, `${rol.nombre}: ${href} debía negarse`).toHaveURL(/\/dashboard(\?.*)?$/);
        await expect(page).not.toHaveURL(new RegExp(`${escaparRegex(href)}$`));
      }
      expect(errores).toEqual([]);
    } finally {
      await ctx.close();
    }
  });
}
