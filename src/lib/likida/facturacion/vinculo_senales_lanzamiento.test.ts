import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { esFalloDeLanzamientoDeChromium, esRechazoDeSesionGuardada, PREFIJO_LANZAMIENTO_DE_CHROMIUM } from './vinculo_senales';
import { SesionNavegador, type EntornoEjecutable } from './adaptadores/pagina_playwright';

// ═══════════════════════════════════════════════════════════════════════════
// F11 · EL FALLO DE LANZAMIENTO DE CHROMIUM SE RECONOCE CONTRA EL ERROR REAL.
//
// `conNavegadorAislado` (cron de facturación) reintenta «sin sesión» cuando el navegador RECHAZA la sesión guardada, pero NO cuando
// quien falla es Chromium (la plataforma). Esa diferencia la da el texto con el que `SesionNavegador.abrir` envuelve el fallo de
// lanzamiento; si alguien lo reescribe allá, el cron volvería a soltar sesiones válidas cuando Chromium se cae. Por eso la prueba
// no compara contra un texto copiado: llama al `abrir` REAL (sin navegador: el lanzador va inyectado) y mira lo que sale.
//
// Archivo aparte de `pagina_playwright.test.ts` a propósito: aquél arranca un Chromium de verdad en su `beforeAll`.
// ═══════════════════════════════════════════════════════════════════════════

const { logger } = vi.hoisted(() => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/logger', () => ({ logger }));

const entorno = (): EntornoEjecutable => ({
  plataforma: 'linux',
  arquitectura: 'x64',
  existe: () => true,
  cargarServerless: async () => ({ args: [], executablePath: async () => '/tmp/chromium' }),
  rutaDePlaywright: () => '/ruta/de/playwright/chrome',
});

/** El error que lanza `abrir`, o falla la prueba si no lanzó. */
async function errorDeAbrir(op: Parameters<typeof SesionNavegador.abrir>[0]): Promise<unknown> {
  try {
    await SesionNavegador.abrir(op);
  } catch (e) {
    return e;
  }
  throw new Error('se esperaba que `abrir` lanzara');
}

describe('esFalloDeLanzamientoDeChromium', () => {
  it('reconoce el error REAL que lanza `SesionNavegador.abrir` cuando Chromium no arranca', async () => {
    const e = await errorDeAbrir({
      entorno: entorno(),
      lanzar: async () => { throw new Error("Executable doesn't exist at /nada"); },
    });
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message.startsWith(PREFIJO_LANZAMIENTO_DE_CHROMIUM)).toBe(true);
    expect(esFalloDeLanzamientoDeChromium(e)).toBe(true);
  });

  it('reconoce el lanzamiento fallido también cuando se llevaba una sesión guardada (el caso que no debe reintentarse)', async () => {
    const sesion = JSON.stringify({ cookies: [{ name: 'a', value: 'b', domain: 'portal.ejemplo.test', path: '/' }], origins: [] });
    const e = await errorDeAbrir({
      entorno: entorno(),
      storageState: sesion,
      lanzar: async () => { throw new Error('browserType.launch: Target page, context or browser has been closed'); },
    });
    expect(esFalloDeLanzamientoDeChromium(e)).toBe(true);
  });

  it('NO confunde con él que el navegador rechace la sesión guardada: ese error sube tal cual y es de la flota, no de la plataforma', async () => {
    const cerrar = vi.fn(async () => undefined);
    const navegadorFalso = {
      newContext: async () => { throw new Error('browserContext.newContext: storageState.cookies[0].sameSite: expected one of (Strict|Lax|None)'); },
      close: cerrar,
    };
    const sesion = JSON.stringify({ cookies: [{ name: 'a', value: 'b', domain: 'portal.ejemplo.test', path: '/' }], origins: [] });
    const e = await errorDeAbrir({
      entorno: entorno(),
      storageState: sesion,
      lanzar: async () => navegadorFalso as never,
    });
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/sameSite/);
    expect(esFalloDeLanzamientoDeChromium(e)).toBe(false);
    expect(cerrar).toHaveBeenCalledTimes(1); // el navegador ya arrancado no queda huérfano
  });

  it('solo reconoce errores: un texto suelto, null o un objeto con el mismo mensaje no cuentan', () => {
    expect(esFalloDeLanzamientoDeChromium(`${PREFIJO_LANZAMIENTO_DE_CHROMIUM} (x)`)).toBe(false);
    expect(esFalloDeLanzamientoDeChromium(null)).toBe(false);
    expect(esFalloDeLanzamientoDeChromium(undefined)).toBe(false);
    expect(esFalloDeLanzamientoDeChromium({ message: `${PREFIJO_LANZAMIENTO_DE_CHROMIUM} (x)` })).toBe(false);
  });

  it('solo mira el INICIO del mensaje: el prefijo en medio de otro texto no es un fallo de lanzamiento', () => {
    expect(esFalloDeLanzamientoDeChromium(new Error(`el portal dijo: ${PREFIJO_LANZAMIENTO_DE_CHROMIUM}`))).toBe(false);
    expect(esFalloDeLanzamientoDeChromium(new Error(`${PREFIJO_LANZAMIENTO_DE_CHROMIUM} (browserType.launch: x)`))).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// R4-T2 · SOLO EL RECHAZO DE LA SESIÓN MISMA SUELTA LA SESIÓN.
//
// Antes bastaba con que el arranque con sesión guardada fallara y NO fuera el lanzamiento: un Chromium que muere al crear el contexto
// (un fallo transitorio de `newContext` que nada tiene que ver con las cookies) también soltaba la sesión válida, el reintento entraba
// sin cookies, el portal pedía vincular y `invalidarVinculo` apagaba la sesión buena. Ahora es una lista POSITIVA: solo el error que
// da el navegador al rechazar el `storageState` (cookies, sameSite, formato) cuenta; todo lo demás es de la plataforma.
// ═══════════════════════════════════════════════════════════════════════════
describe('esRechazoDeSesionGuardada', () => {
  const sesion = JSON.stringify({ cookies: [{ name: 'a', value: 'b', domain: 'portal.ejemplo.test', path: '/' }], origins: [] });
  /** El error REAL que sale de `SesionNavegador.abrir` cuando `newContext` falla con este mensaje (y el navegador ya arrancado se cierra). */
  async function errorDeNewContext(mensaje: string): Promise<unknown> {
    const cerrar = vi.fn(async () => undefined);
    const e = await errorDeAbrir({
      entorno: entorno(),
      storageState: sesion,
      lanzar: async () => ({ newContext: async () => { throw new Error(mensaje); }, close: cerrar }) as never,
    });
    expect(cerrar).toHaveBeenCalledTimes(1);
    return e;
  }

  it.each([
    'browser.newContext: storageState.cookies[0].sameSite: expected one of (Strict|Lax|None)',
    'browser.newContext: storageState.cookies[1].expires: expected float, got string',
    'browser.newContext: storageState.origins[0].localStorage[0].value: expected string, got number',
    'browser.newContext: Cookie should have a url or a domain/path pair',
    'browser.newContext: Cookie should have either url or domain',
    'browser.newContext: Cookie should have a valid expires, only -1 or a positive number for the unix timestamp in seconds is allowed',
    'browser.newContext: Blank page can not have cookie "sid"',
    'browser.newContext: Protocol error (Storage.setCookies): Invalid cookie fields',
  ])('reconoce el rechazo de la sesión guardada: %s', async (mensaje) => {
    expect(esRechazoDeSesionGuardada(await errorDeNewContext(mensaje))).toBe(true);
  });

  it.each([
    'browser.newContext: Target page, context or browser has been closed',
    'browser.newContext: Browser has been closed',
    'browser.newContext: Timeout 30000ms exceeded.',
    'Protocol error (Target.createBrowserContext): Browser closed.',
    'read ECONNRESET',
    'browser.newContext: timezoneId: expected string, got undefined',
  ])('NO reconoce un fallo del contexto que no es el de la sesión (Chromium que muere, un timeout, otra opción): %s', async (mensaje) => {
    expect(esRechazoDeSesionGuardada(await errorDeNewContext(mensaje))).toBe(false);
  });

  it('el lanzamiento fallido de Chromium nunca es un rechazo de la sesión, ni aunque su texto nombre el storageState', async () => {
    const e = await errorDeAbrir({
      entorno: entorno(),
      storageState: sesion,
      lanzar: async () => { throw new Error('browserType.launch: se pasó storageState.cookies a un lanzador que no lo admite'); },
    });
    expect(esFalloDeLanzamientoDeChromium(e)).toBe(true);
    expect((e as Error).message).toMatch(/storageState/);
    expect(esRechazoDeSesionGuardada(e)).toBe(false);
  });

  it('solo reconoce errores: un texto suelto, null o un objeto con el mismo mensaje no cuentan', () => {
    const m = 'storageState.cookies[0].sameSite: expected one of (Strict|Lax|None)';
    expect(esRechazoDeSesionGuardada(m)).toBe(false);
    expect(esRechazoDeSesionGuardada(null)).toBe(false);
    expect(esRechazoDeSesionGuardada(undefined)).toBe(false);
    expect(esRechazoDeSesionGuardada({ message: m })).toBe(false);
    expect(esRechazoDeSesionGuardada(new Error(m))).toBe(true);
  });

  it('las frases en las que se apoya siguen existiendo en el Playwright INSTALADO (si una versión las reescribe, esta prueba avisa en vez de degradar el criterio)', () => {
    const lib = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'lib');
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- recorre el árbol de FUENTE del Playwright instalado; ninguna ruta viene de entrada de usuario
    const fuentes = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((d) => {
      if (d.isDirectory()) return d.name === 'vite' ? '' : fuentes(path.join(dir, d.name)); // `vite/` es el visor de trazas: no valida nada
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- ídem
      return d.name.endsWith('.js') ? readFileSync(path.join(dir, d.name), 'utf8') : '';
    }).join('\n');
    const codigo = fuentes(lib);
    for (const frase of [
      'Cookie should have a url or a domain/path pair', // `rewriteCookies`
      'Cookie should have either url or domain',
      'can not have cookie',
      'expected one of (', // el validador del protocolo (campos enum como `sameSite`)
      'expected float, got', // el validador (`expires`)
      'storageState: tOptional(', // el campo `storageState` de `newContext` en el esquema: su ruta sale en el mensaje
    ]) {
      expect(codigo, `Playwright ya no trae «${frase}»: revisa SENALES_DE_SESION_RECHAZADA`).toContain(frase);
    }
  });
});
