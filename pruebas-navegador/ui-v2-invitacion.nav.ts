/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LA INVITACIÓN AL RECORRIDO, ENCENDIDA (`ONBOARDING_INVITACION=1` en el servidor de la segunda pasada), en el DOM REAL (sin arnés)
 * y por rol: dueño, encargado, contador y nómina de «Flota E2E Perfil». A diferencia de las demás pruebas, aquí NO se apaga con el
 * interruptor del navegador. Se afirma:
 *   · la invitación sale con la piel del panel: vive dentro de la capa del recorrido (z-index 55) y su botón primario es NEGRO (--ink);
 *   · no queda bajo las cabeceras sticky (el punto central de la tarjeta le pertenece) y no es modal (la página sigue operable);
 *   · si la persona se va a otra pantalla, la ignoró: se cierra y NO tapa las acciones de la otra pantalla;
 *   · se anuncia (región con nombre y `role="status"`).
 * ═══════════════════════════════════════════════════════════════════════════
 */
import { test, expect, type Page } from './apoyo/fixture';
import { reiniciarGuiaDe } from './apoyo/guia';
import { enlaceDelMenu } from './apoyo/navegacion';
import { CORREOS, entrar } from './apoyo/sesion';

test.skip(process.env.LIKIDA_UI_V2_FORZAR !== '1', 'solo corre en la segunda pasada: necesita ONBOARDING_INVITACION=1 en el servidor');

// `menu`: un destino de un grupo de la barra superior (`enlaceDelMenu` abre el grupo con un clic real, que es justo lo que la invitación no
// debe impedir). Nómina solo tiene su agente en la barra (y ya está en él): se va por el menú de la cuenta.
const ROLES = [
  { nombre: 'dueño', correo: CORREOS.perfilDueno, ip: '10.77.0.31', menu: '/dashboard/viajes' },
  { nombre: 'encargado', correo: CORREOS.perfilEncargado, ip: '10.77.0.32', menu: '/dashboard/viajes' },
  { nombre: 'contador', correo: CORREOS.perfilContador, ip: '10.77.0.33', menu: '/dashboard/agentes/peajes' },
  { nombre: 'nómina', correo: CORREOS.perfilNomina, ip: '10.77.0.34', menu: '/dashboard/mi-perfil' },
] as const;

const invitacion = (page: Page) => page.getByRole('region', { name: 'Invitación al recorrido' });

for (const rol of ROLES) {
  test(`${rol.nombre}: invitación con la piel del panel, anunciada, sin tapar otras pantallas`, async ({ browser }) => {
    const ctx = await browser.newContext({ extraHTTPHeaders: { 'x-forwarded-for': rol.ip }, viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    try {
      reiniciarGuiaDe(rol.correo); // el avance vive en el servidor: cada prueba es un «primer ingreso»
      await entrar(page, rol.correo);
      await expect(page).toHaveURL(/\/dashboard/);
      await expect(invitacion(page)).toBeVisible();

      const medidas = await invitacion(page).evaluate((el) => {
        const contenedor = el.closest('.rv-tour') as HTMLElement | null;
        const primario = el.querySelector('[data-onb-primario]') as HTMLElement;
        return {
          enSuCapa: Boolean(contenedor),
          z: contenedor ? getComputedStyle(contenedor).zIndex : null,
          fondoPrimario: getComputedStyle(primario).backgroundColor,
          anuncia: Boolean(el.querySelector('[role="status"]')),
        };
      });
      expect(medidas.enSuCapa, 'la invitación debe vivir en la capa del recorrido').toBe(true);
      expect(medidas.z).toBe('55');
      expect(medidas.fondoPrimario, 'primario negro (--ink)').toBe('rgb(14, 14, 16)');
      // Nada la tapa (cabeceras sticky, otras capas): Playwright falla el clic de prueba si otro elemento recibe el puntero.
      await invitacion(page).getByRole('button', { name: 'Recorrido corto' }).click({ trial: true });
      await invitacion(page).getByRole('button', { name: 'Ahora no' }).click({ trial: true });
      expect(medidas.anuncia).toBe(true);

      // No es modal: un enlace del menú recibe el clic; al irse a otra pantalla la invitación se cierra y no tapa sus acciones.
      await (await enlaceDelMenu(page, rol.menu)).click();
      await expect(page).toHaveURL(new RegExp(`${rol.menu}$`));
      await expect(invitacion(page)).toHaveCount(0);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('#contenido-principal')).toBeVisible();
      // El rincón donde estaba la invitación ya pertenece a la otra pantalla: ninguna capa del recorrido lo cubre.
      const tapado = await page.evaluate(() => Boolean(document.elementFromPoint(window.innerWidth - 80, window.innerHeight - 80)?.closest('.rv-tour, .rv-onb-inv')));
      expect(tapado, 'la invitación no debe seguir tapando la otra pantalla').toBe(false);
    } finally {
      await ctx.close();
    }
  });
}
