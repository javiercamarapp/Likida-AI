/* eslint-disable security/detect-non-literal-fs-filename -- rutas fijas del propio módulo */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Chromium bajo una Mac cargada: con load average > 50 (varios carriles de agentes a la vez) arrancar Chromium y atender cada paso de
// Playwright tarda varias veces lo normal. Los pasos de Playwright ya esperan por condición (waitForSelector/waitForFunction); lo que se
// amplía es solo el TOPE de pared de Vitest (30 s → 90 s), no la espera de ninguna aserción. No se salta ni se acorta nada.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 240_000 });
import { lanzarNavegador, SIN_NAVEGADOR } from '../navegador_prueba';

// COMPORTAMIENTO REAL (Chromium) de las piezas comunes de L7: teclado, aria, foco y estilos calculados. Monta React de verdad.
// Se omite solo con UI2_SIN_NAVEGADOR=1.
const RAIZ = join(__dirname, '..');
const ruta = (f: string) => join(RAIZ, f).replace(/\\/g, '/');

const ENTRADA = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Casilla, Radio, Campo, Fieldset, CampoArchivo } from '${ruta('componentes/campos')}';
import { Tooltip } from '${ruta('componentes/overlay')}';
function App() {
  const [marcada, setMarcada] = useState(false);
  return (
    <div data-ui="v2" style={{ padding: 16 }}>
      <Campo etiqueta="Con descripción propia" ayuda="Ayuda del campo"><input id="cd" name="cd" aria-describedby="nota-propia" /></Campo><span id="nota-propia">Nota propia</span>
      <Casilla name="cdesc" etiqueta="Con nota" ayuda="Ayuda casilla" aria-describedby="nota-propia" />
      <Radio name="ui" form="sin-formulario" value="1" etiqueta="Uno" defaultChecked /><Radio name="ui" form="sin-formulario" value="2" etiqueta="Dos" />
      <div style={{ position: 'absolute', left: 4, top: 600 }}><Tooltip texto="Cuadra contra el anticipo y la política de gasto de la flota"><button id="con-tip">Cuadre</button></Tooltip> <Tooltip texto="Solo texto">Corte</Tooltip></div>
      <form id="f">
        <Casilla id="c1" name="c1" etiqueta="Recibir avisos" ayuda="Llegan por correo" checked={marcada} onChange={(e) => setMarcada(e.target.checked)} />
        <Casilla id="c2" name="c2" etiqueta="Todas" indeterminada />
        <Casilla id="c3" name="c3" etiqueta="Bloqueada" disabled />
        <Fieldset leyenda="Formato" ayuda="Elige uno">
          <Radio name="fmt" value="pdf" etiqueta="PDF" defaultChecked />
          <Radio name="fmt" value="xml" etiqueta="XML" />
          <Radio name="fmt" value="csv" etiqueta="CSV" />
        </Fieldset>
        <Campo etiqueta="Nombre" ayuda="Como en el RFC" error="Falta el nombre" obligatorio><input name="nombre" /></Campo>
        <CampoArchivo name="archivo" etiqueta="Documento" accept=".pdf" />
      </form>
    </div>
  );
}
createRoot(document.getElementById('raiz')!).render(<App />);
`;

let browser: Browser | null = null;
let bundle = '';
beforeAll(async () => {
  const entrada = join(__dirname, `.entrada_l7_${process.pid}.tmp.tsx`);
  writeFileSync(entrada, ENTRADA);
  try {
    const r = await build({
      configFile: false, logLevel: 'silent', root: RAIZ,
      // next/link y next/navigation (Boton → EstadoError) no se empaquetan para el navegador: se sustituyen por fixtures.
      resolve: { alias: { 'next/link': join(RAIZ, '__fixtures__/next-link-prueba.tsx'), 'next/navigation': join(RAIZ, '__fixtures__/next-navigation-prueba.ts') } },
      define: { 'process.env.NODE_ENV': '"development"' },
      build: { write: false, minify: false, lib: { entry: entrada, formats: ['iife'], name: 'App', fileName: 'app' } },
    });
    const salida = (Array.isArray(r) ? r[0] : r) as { output: Array<{ type: string; code?: string }> };
    bundle = salida.output.find((o) => o.type === 'chunk')!.code!;
  } finally { rmSync(entrada, { force: true }); }
  browser = await lanzarNavegador();
}, 240_000); // build de Vite + lanzar Chromium; mismo motivo que testTimeout arriba
afterAll(async () => { await browser?.close(); });

async function abrir(ancho = 1280, extra: { forcedColors?: 'active' } = {}, urlReal = false): Promise<Page> {
  const p = await browser!.newPage({ viewport: { width: ancho, height: 900 }, reducedMotion: 'reduce', ...extra });
  const css = ['tokens.css', 'componentes.css', 'overlay.css', 'piezas.css'].map((f) => readFileSync(join(RAIZ, f), 'utf8')).join('\n');
  const html = `<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><div id="raiz"></div><script>${bundle.replace(/<\/script>/g, '<\\/script>')}</script></body></html>`;
  if (urlReal) { await p.route('http://l7.test/**', (r) => r.fulfill({ contentType: 'text/html', body: html })); await p.goto('http://l7.test/pagina'); } // historial real (about:blank no admite replaceState)
  else await p.setContent(html);
  await p.waitForSelector('form#f');
  return p;
}

describe.skipIf(SIN_NAVEGADOR)('Campos · comportamiento en Chromium', () => {
  it('casilla: Espacio la marca, la etiqueta la marca, viaja en el FormData y la ayuda queda enlazada', async () => {
    const p = await abrir();
    await p.focus('#c1');
    await p.keyboard.press('Space');
    expect(await p.isChecked('#c1')).toBe(true);
    await p.click('label[for="c1"]');
    expect(await p.isChecked('#c1')).toBe(false);
    await p.click('#c1');
    expect(await p.evaluate(() => new FormData(document.querySelector('form')!).get('c1'))).toBe('on');
    expect(await p.evaluate(() => { const i = document.getElementById('c1')!; return document.getElementById(i.getAttribute('aria-describedby')!)?.textContent; })).toBe('Llegan por correo');
    await p.close();
  });
  it('casilla: caja de 16 px propia (no la nativa), marcada pinta tinta y tiene foco visible', async () => {
    const p = await abrir();
    const r = await p.evaluate(() => {
      const i = document.getElementById('c1') as HTMLInputElement;
      const antes = getComputedStyle(i);
      const caja = [antes.width, antes.height, antes.appearance];
      i.checked = true;
      return { caja, marcado: getComputedStyle(i).backgroundColor, marca: getComputedStyle(document.documentElement).getPropertyValue('--marca') };
    });
    expect(r.caja).toEqual(['16px', '16px', 'none']);
    expect(r.marcado).toBe('rgb(14, 14, 16)');
    await p.keyboard.press('Tab');
    expect(await p.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe('solid');
    await p.close();
  });
  it('casilla indeterminada y deshabilitada: el estado se expone al navegador y no se puede enfocar', async () => {
    const p = await abrir();
    expect(await p.evaluate(() => (document.getElementById('c2') as HTMLInputElement).indeterminate)).toBe(true);
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('c3')!).borderTopStyle)).not.toBe('dashed');
    await p.focus('#c1');
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab');
    expect(await p.evaluate(() => document.activeElement?.id)).not.toBe('c3');
    await p.close();
  });
  it('radios: flechas recorren el grupo dentro del fieldset nombrado por su leyenda', async () => {
    const p = await abrir();
    expect(await p.evaluate(() => { const f = document.querySelector('fieldset')!; return f.querySelector('legend')!.textContent; })).toBe('Formato');
    await p.focus('input[value="pdf"]');
    await p.keyboard.press('ArrowDown');
    expect(await p.isChecked('input[value="xml"]')).toBe(true);
    await p.keyboard.press('ArrowDown');
    expect(await p.isChecked('input[value="csv"]')).toBe(true);
    expect(await p.evaluate(() => new FormData(document.querySelector('form')!).get('fmt'))).toBe('csv');
    // el punto del radio se pinta
    expect(await p.evaluate(() => getComputedStyle(document.querySelector('input[value="csv"]')!, '::after').display)).toBe('block');
    await p.close();
  });
  it('campo: etiqueta enlazada, descripción y error por aria, obligatorio y error anunciado', async () => {
    const p = await abrir();
    const r = await p.evaluate(() => {
      const i = document.querySelector<HTMLInputElement>('input[name="nombre"]')!;
      const desc = i.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent);
      return { etq: document.querySelector(`label[for="${i.id}"]`)?.textContent, desc, invalido: i.getAttribute('aria-invalid'), req: i.required, alerta: document.querySelector('.rv-campo__error')?.getAttribute('role') };
    });
    expect(r.etq).toContain('Nombre');
    expect(r.desc.join('|')).toContain('Como en el RFC');
    expect(r.desc.join('|')).toContain('Falta el nombre');
    expect(r.invalido).toBe('true');
    expect(r.req).toBe(true);
    expect(r.alerta).toBe('alert');
    await p.close();
  });
  it('archivo (R9): input file real oculto de forma accesible + botón del sistema de 32 px + nombre elegido truncado con elipsis', async () => {
    const p = await abrir();
    const r = await p.evaluate(() => {
      const i = document.querySelector<HTMLInputElement>('input[type="file"]')!;
      const boton = document.querySelector<HTMLElement>('.rv-archivo__boton')!;
      const nombre = document.querySelector<HTMLElement>('.rv-archivo__nombre')!;
      return {
        acc: i.accept, etq: document.querySelector(`label[for="${i.id}"]`)?.textContent,
        alto: Math.round(boton.getBoundingClientRect().height), vacio: nombre.textContent,
        visibleNativo: i.getBoundingClientRect().width > 2, tab: i.tabIndex, desc: i.getAttribute('aria-describedby')!.includes(nombre.id),
      };
    });
    expect(r).toEqual({ acc: '.pdf', etq: 'Documento', alto: 32, vacio: 'Sin archivo seleccionado', visibleNativo: false, tab: 0, desc: true });
    await p.setInputFiles('input[type="file"]', { name: 'comprobante-con-un-nombre-' + 'muy-largo-'.repeat(40) + '.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
    const t = await p.evaluate(() => { const n = document.querySelector<HTMLElement>('.rv-archivo__nombre')!; return { texto: n.textContent, truncado: n.scrollWidth > n.clientWidth, elipsis: getComputedStyle(n).textOverflow, fd: (new FormData(document.querySelector('form')!).get('archivo') as File).name }; });
    expect(t.texto).toContain('comprobante-con-un-nombre');
    expect(t.truncado).toBe(true);
    expect(t.elipsis).toBe('ellipsis');
    expect(t.fd).toContain('comprobante');
    await p.focus('input[type="file"]');
    expect(await p.evaluate(() => getComputedStyle(document.querySelector('.rv-archivo__boton')!).outlineStyle)).toBe('solid');
    await p.close();
  });
  it('alto contraste forzado: casilla y radio vuelven a ser los nativos del sistema', async () => {
    const p = await abrir(1280, { forcedColors: 'active' });
    expect(await p.evaluate(() => getComputedStyle(document.getElementById('c1')!).appearance)).not.toBe('none');
    await p.close();
  });
  it('móvil: la fila de la casilla mide 44 de alto (zona táctil)', async () => {
    const p = await abrir(390);
    expect(await p.evaluate(() => Math.round(document.querySelector('.rv-marca__fila')!.getBoundingClientRect().height))).toBeGreaterThanOrEqual(44);
    await p.close();
  });
});

describe.skipIf(SIN_NAVEGADOR)('Tooltip · comportamiento en Chromium', () => {
  it('foco de teclado lo abre, enlazado por aria-describedby con role=tooltip; salir del foco lo cierra', async () => {
    const p = await abrir();
    const vis = () => p.evaluate(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility);
    expect(await vis()).toBe('hidden');
    await p.focus('#con-tip');
    expect(await vis()).toBe('visible');
    const r = await p.evaluate(() => { const b = document.getElementById('con-tip')!; const t = document.getElementById(b.getAttribute('aria-describedby')!)!; return { rol: t.getAttribute('role'), txt: t.textContent }; });
    expect(r).toEqual({ rol: 'tooltip', txt: 'Cuadra contra el anticipo y la política de gasto de la flota' });
    await p.evaluate(() => (document.activeElement as HTMLElement).blur());
    expect(await vis()).toBe('hidden');
    await p.close();
  });
  it('Esc lo cierra aunque el foco siga en el disparador; hover lo abre y salir lo cierra', async () => {
    const p = await abrir();
    const vis = () => p.evaluate(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility);
    await p.focus('#con-tip');
    await p.keyboard.press('Escape');
    expect(await vis()).toBe('hidden');
    await p.hover('#con-tip');
    expect(await vis()).toBe('visible');
    await p.mouse.move(900, 100);
    expect(await vis()).toBe('hidden');
    await p.close();
  });
  it('es una tarjeta blanca (referencia de Rovaq, decisión 7 del dueño) de hasta 280 px, encima del disparador y dentro del viewport', async () => {
    const p = await abrir();
    await p.focus('#con-tip');
    const r = await p.evaluate(() => {
      const t = document.querySelector('[role="tooltip"]') as HTMLElement; const b = document.getElementById('con-tip')!.getBoundingClientRect(); const c = t.getBoundingClientRect(); const s = getComputedStyle(t);
      return { w: Math.round(c.width), arribaDe: c.bottom <= b.top, dentro: c.left >= 8 && c.right <= innerWidth - 8 && c.top >= 8, fondo: s.backgroundColor, radio: s.borderTopLeftRadius, fuente: s.fontSize, sup: getComputedStyle(document.documentElement).getPropertyValue('--surface') };
    });
    expect(r.w).toBeGreaterThan(0); expect(r.w).toBeLessThanOrEqual(280);
    expect(r.arribaDe).toBe(true); expect(r.dentro).toBe(true);
    expect(r.fondo).toBe('rgb(255, 255, 255)'); expect(r.radio).toBe('8px'); expect(r.fuente).toBe('12px');
    await p.close();
  });
  it('un texto suelto se vuelve enfocable (Tab) y también se describe', async () => {
    const p = await abrir();
    await p.focus('.rv-tip__texto');
    expect(await p.evaluate(() => getComputedStyle(document.querySelectorAll('[role="tooltip"]')[1]).visibility)).toBe('visible');
    await p.close();
  });
});

describe.skipIf(SIN_NAVEGADOR)('Revisión L7 · móvil, URL, aria y tooltip', () => {
  it('aria-describedby propio del hijo se conserva junto al de la ayuda (Campo y Casilla)', async () => {
    const p = await abrir();
    const r = await p.evaluate(() => ({
      campo: document.querySelector('input[name="cd"]')!.getAttribute('aria-describedby')!.split(' ').map((i) => document.getElementById(i)?.textContent),
      casilla: document.querySelector('input[name="cdesc"]')!.getAttribute('aria-describedby')!.split(' ').map((i) => document.getElementById(i)?.textContent),
    }));
    expect(r.campo).toEqual(['Nota propia', 'Ayuda del campo']);
    expect(r.casilla).toEqual(['Nota propia', 'Ayuda casilla']);
    await p.close();
  });
  it('radios con `form` ajeno: las flechas recorren el grupo y no viajan en el FormData', async () => {
    const p = await abrir();
    await p.focus('input[name="ui"][value="1"]');
    await p.keyboard.press('ArrowDown');
    expect(await p.isChecked('input[name="ui"][value="2"]')).toBe(true);
    expect(await p.evaluate(() => new FormData(document.querySelector('form')!).has('ui'))).toBe(false);
    await p.close();
  });
  it('Tooltip: cruzar el hueco con el puntero no la cierra y sigue abierta sobre la burbuja', async () => {
    const p = await abrir();
    const caja = await p.evaluate(() => { const b = document.getElementById('con-tip')!.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top }; });
    await p.mouse.move(caja.x, caja.y + 5);
    await p.waitForFunction(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility === 'visible');
    const t = await p.evaluate(() => { const r = document.querySelector('[role="tooltip"]')!.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom, cy: r.top + r.height / 2 }; });
    await p.mouse.move(caja.x, caja.y - 3, { steps: 4 }); // dentro del hueco de 6 px
    expect(await p.evaluate(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility)).toBe('visible');
    await p.mouse.move(t.x, t.cy, { steps: 4 }); // sobre la burbuja
    expect(await p.evaluate(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility)).toBe('visible');
    await p.mouse.move(700, 800);
    await p.waitForFunction(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility === 'hidden');
    await p.close();
  });
  it('Tooltip en táctil: un toque la muestra unos segundos y luego se va sola', async () => {
    const c = await browser!.newContext({ viewport: { width: 390, height: 900 }, hasTouch: true, reducedMotion: 'reduce' });
    const p = await c.newPage();
    const css = ['tokens.css', 'componentes.css', 'overlay.css', 'piezas.css'].map((f) => readFileSync(join(RAIZ, f), 'utf8')).join('\n');
    await p.setContent(`<!doctype html><html data-theme="light"><head><style>${css}</style></head><body><div id="raiz"></div><script>${bundle.replace(/<\/script>/g, '<\\/script>')}</script></body></html>`);
    await p.waitForSelector('#con-tip');
    await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    const caja = await p.evaluate(() => { const b = document.getElementById('con-tip')!.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await p.touchscreen.tap(caja.x, caja.y);
    await p.waitForFunction(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility === 'visible');
    await p.waitForFunction(() => getComputedStyle(document.querySelector('[role="tooltip"]')!).visibility === 'hidden', undefined, { timeout: 8000 });
    await c.close();
  });
});
