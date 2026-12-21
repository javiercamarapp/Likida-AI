/* eslint-disable security/detect-non-literal-fs-filename -- rutas fijas del propio módulo */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { COLOR_EMBUDO, type DatosMapa, type FilaCompacta, type ProspectoMapa, type ResumenProspectos } from '@/lib/admin/prospectos-mapa-client';
import { emojis } from '../guardas/medir';
import { Cerebro, TarjetaProspecto } from './cerebro';
import { GRIS_NIVEL } from './mapa-cartera';

// Fase 6: la piel del Cerebro cumple el contrato visual (cero emojis, hex, style= ni .card) y NO pierde ninguna capacidad.
const DIR = __dirname;
const FUENTES = [...readdirSync(DIR), ...readdirSync(join(DIR, '[id]')).map((f) => `[id]/${f}`)]
  .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f) && !/mexico-estados-geo/.test(f));
const leer = (f: string) => readFileSync(join(DIR, f), 'utf8');
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('Cerebro: contrato visual', () => {
  it.each(FUENTES)('%s: sin emojis, sin colores hex, sin style= ni .card', (f) => {
    const t = sinComentarios(leer(f));
    expect(emojis(t), 'emoji').toBe(0);
    expect(t.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], 'hex').toEqual([]);
    if (!f.endsWith('.css')) {
      expect(t).not.toMatch(/style=\{/);
      expect(t).not.toMatch(/className="card/);
      expect(t).not.toMatch(/<style>/);
    }
  });

  it('todo @keyframes y toda animation viven dentro de prefers-reduced-motion: no-preference', () => {
    const css = sinComentarios(leer('cerebro.css'));
    const i = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    expect(i).toBeGreaterThan(0);
    const fuera = css.slice(0, i);
    expect(fuera).not.toMatch(/@keyframes|animation\s*:/);
    // No hay transiciones fuera de la capa de movimiento tampoco.
    expect(fuera).not.toMatch(/transition\s*:/);
  });

  // Fase 4e (estilo Skipper): el Cerebro vuelve a la paleta del sistema. Las etapas van en grises; solo «ganado» lleva la señal verde.
  const GRIS: Record<string, string> = {
    nuevo: 'var(--muted)', contactado: 'var(--muted)', appointment: 'var(--ink2)', demo: 'var(--ink2)', rescheduled: 'var(--ink2)',
    proposal: 'var(--ink)', negociacion: 'var(--ink)', pilot: 'var(--ink)', won: 'var(--ok)', cerrado: 'var(--ok)',
    'no-show': 'var(--surface)', cancelled: 'var(--surface)', perdido: 'var(--surface)', lost: 'var(--surface)',
  };

  it('cada etapa del embudo tiene su gris (lo avanzado más oscuro); ganado en verde; caídas y perdidos van huecos', () => {
    const css = leer('cerebro.css');
    for (const estado of Object.keys(COLOR_EMBUDO)) {
      const regla = css.match(new RegExp(`\\[data-etapa="${estado}"\\][^{]*\\{ --etapa: ([^;]+);`))?.[1];
      expect(regla, estado).toBe(GRIS[estado]);
    }
    expect(css).toMatch(/\.cer-punto\[data-etapa="perdido"\][^}]*box-shadow: inset/);
    expect(css).not.toMatch(/oklch\(|--cer-(azul|violeta|naranja)/);
  });

  it('los cuatro niveles de urgencia usan los semáforos del sistema (siempre con texto en la píldora)', () => {
    const css = leer('cerebro.css');
    expect(css).toContain('[data-urgencia="urgente"] { --urg: var(--bad); }');
    expect(css).toContain('[data-urgencia="atencion"] { --urg: var(--warn); }');
    expect(css).toContain('[data-urgencia="aldia"] { --urg: var(--ok); }');
    expect(css).toContain('[data-urgencia="frio"] { --urg: var(--muted); }');
  });

  it('solo se animan transform y opacity; ningún @keyframes toca layout y las entradas duran ≤ 400 ms', () => {
    const css = sinComentarios(leer('cerebro.css'));
    const cuerpos = [...css.matchAll(/@keyframes [\w-]+ \{(.*)\}\s*$/gm)].map((m) => m[1]);
    expect(cuerpos.length).toBeGreaterThanOrEqual(1);
    for (const c of cuerpos) {
      for (const prop of c.matchAll(/([a-z-]+)\s*:/g)) expect(['opacity', 'transform'], c).toContain(prop[1]);
    }
    for (const d of css.matchAll(/animation: [\w-]+ \.(\d+)s/g)) expect(Number(`0.${d[1]}`)).toBeLessThanOrEqual(0.4);
  });

  it('el mapa del Cerebro usa los grises del lienzo: lo urgente es lo más oscuro de día y lo más claro de noche', () => {
    const luz = (c: string) => Number(c.match(/\d+/)![0]);
    expect(luz(GRIS_NIVEL.dia.urgente)).toBeLessThan(luz(GRIS_NIVEL.dia.atencion));
    expect(luz(GRIS_NIVEL.dia.atencion)).toBeLessThan(luz(GRIS_NIVEL.dia.aldia));
    expect(luz(GRIS_NIVEL.dia.aldia)).toBeLessThan(luz(GRIS_NIVEL.dia.frio));
    expect(luz(GRIS_NIVEL.noche.urgente)).toBeGreaterThan(luz(GRIS_NIVEL.noche.frio));
  });
});

const fila = (id: string, extra: Partial<Record<'empresa' | 'estado' | 'entidad' | 'vendedor', string>> = {}): FilaCompacta => [
  id, extra.empresa ?? `Empresa ${id}`, 'Monterrey', extra.entidad ?? 'Nuevo León', 25.67, -100.31, '8112345678', 'a@b.mx', 'Ana', 'Auxiliar de liquidaciones',
  extra.estado ?? 'contactado', 'censo', 'transportista', 75, 60, '31-50', 80, null, null, 40, 70, 65, extra.vendedor ?? null,
];
const datos: DatosMapa = {
  filas: [fila('1', { vendedor: 'v1' }), fila('2', { estado: 'demo' }), fila('3', { entidad: 'Jalisco', estado: 'lost' })],
  generadoEn: '2026-11-10T12:00:00.000Z', fallo: false, marca: null, delta: false, total: 3,
};
const VENDEDORES = [{ id: 'v1', nombre: 'Vendedora Uno' }];

describe('Cerebro: capacidades presentes en el render', () => {
  const html = renderToStaticMarkup(<Cerebro inicial={datos} vendedores={VENDEDORES} />);

  it('filtros rápidos (estado, segmento, vendedor), el mapa MapLibre, el embudo, la cartera por vendedor y la cobertura', () => {
    for (const t of ['Estado', 'Segmento', 'Vendedor', 'Sin vendedor', 'Vendedora Uno', 'Más filtros']) expect(html, t).toContain(t);
    expect(html).toContain('Dónde vive la cartera');
    expect(html).toContain('rv-mapa'); // el lienzo MapLibre (diferido: en el servidor sale su marco del mismo alto)
    expect(html).toContain('Embudo por etapa');
    expect(html).toContain('Cartera por vendedor');
    expect(html).toContain('Cobertura por estado');
    expect(html).toContain('Los más cerrables'); // con menos de 12 prospectos el título no promete 12
    expect(html).toContain('Estados con más prospectos');
  });

  it('«lost» y «perdido» salen como UNA sola etapa en el embudo', () => {
    const embudo = html.slice(html.indexOf('Embudo por etapa'), html.indexOf('Cartera por vendedor'));
    expect(embudo.split('Perdido').length - 1).toBe(1);
  });

  it('cifras y cajón de filtros con orden, radio, similitud, necesidad y toque', () => {
    for (const t of ['Prospectos', 'Con teléfono', 'Con decisor', 'Urgentes']) expect(html).toContain(t);
    for (const t of ['Ordenar por', 'Cerca de (plaza)', 'Radio', 'Similitud ICP mínima', 'Necesidad mínima', 'Sin toque en', 'Etapa del embudo', 'Fuente']) {
      expect(html, t).toContain(t);
    }
    expect(html).toContain('Exportar CSV (3)');
  });

  it('sin la lista de vendedores no aparece el filtro de vendedor y la tarjeta lo dice (no inventa una lista vacía)', () => {
    const sin = renderToStaticMarkup(<Cerebro inicial={datos} vendedores={null} />);
    expect(sin).not.toContain('Vendedora Uno');
    expect(sin).not.toContain('>Sin vendedor</option>');
    expect(sin).toContain('No se pudo leer la lista de vendedores.');
  });

  it('el estado elegido mueve todo lo de abajo: cifras, embudo y CSV', () => {
    const jal = renderToStaticMarkup(<Cerebro inicial={datos} estadoInicial="Jalisco" vendedores={VENDEDORES} />);
    expect(jal).toContain('Exportar CSV (1)');
    expect(jal).toContain('Quitar filtros');
  });

  it('los criterios de cálculo se enseñan (no se esconden)', () => {
    expect(html).toContain('Cómo se calculan los porcentajes');
    expect(html).toContain('Similitud con el ICP');
  });

  it('un solo h1 NO sale del Cerebro (lo pone el marco de la página)', () => {
    expect(html).not.toContain('<h1');
  });
});

// ── w15/perf (puntos 4 y 15): con SOLO el resumen del servidor el Cerebro ya pinta el mapa de color, el ranking y las cifras ─────────────
const resumen: ResumenProspectos = {
  generadoEn: '2026-11-11T12:00:00.000Z', total: 130, conTelefono: 100, conDecisor: 40, sinPlaza: 10,
  porEtapa: { nuevo: 100, contactado: 30 },
  porEntidad: {
    'Nuevo León': { n: 80, conTelefono: 70, conDecisor: 30, porEtapa: { nuevo: 60, contactado: 20 } },
    Jalisco: { n: 40, conTelefono: 30, conDecisor: 10, porEtapa: { nuevo: 30, contactado: 10 } },
  },
};

describe('Cerebro con SOLO el resumen (el detalle llega después)', () => {
  const html = renderToStaticMarkup(<Cerebro resumen={resumen} />);

  it('las cifras salen del resumen y las que solo el detalle sabe se dicen «cargando» (no un cero)', () => {
    expect(html).toContain('130'); // prospectos
    expect(html).toContain('Cargando el detalle de la cartera');
    expect(html).not.toContain('Urgentes</span><span');
  });

  it('mientras llega el detalle el mapa es un esqueleto, nunca un mapa vacío', () => {
    expect(html).not.toContain('rv-mapa__lienzo');
    expect(html).toContain('rv-esq');
  });

  it('estados con su cifra exacta, de más a menos, y los que no tienen plaza dichos aparte', () => {
    expect(html).toContain('Estados con más prospectos');
    expect(html.indexOf('Nuevo León', html.indexOf('cer-estados__lista'))).toBeLessThan(html.indexOf('Jalisco', html.indexOf('cer-estados__lista')));
    expect(html).toContain('10 sin plaza conocida');
  });

  it('los controles que dependen del detalle (más filtros, segmento) esperan a que llegue', () => {
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^]*?Más filtros/);
  });

  it('el HTML NO crece con la cartera: 130 o 33,148 prospectos pesan lo mismo (solo cambian unas cifras)', () => {
    expect(html).not.toContain('Empresa 1');
    const grande = renderToStaticMarkup(<Cerebro resumen={{ ...resumen, total: 33_148, conTelefono: 20_000, conDecisor: 9_000, sinPlaza: 500 }} />);
    expect(Math.abs(grande.length - html.length)).toBeLessThan(500);
  });
});

// ── La identidad y la urgencia en cada tarjeta ──────────────────────────────────────────────────────────────────
const prospecto = (urgencia: number, extra: Partial<{ estado: string; empresa: string; ultimoToque: string | null }> = {}): ProspectoMapa => ({
  id: 'p1', empresa: extra.empresa ?? 'Fletes del Norte', ciudad: 'Escobedo', entidad: 'Nuevo León', lat: null, lng: null, telefono: null, correo: null,
  contacto: null, vacante: null, estado: extra.estado ?? 'contactado', fuente: 'censo', giro: 'transportista', urgencia, cierre: 60,
  tamano: null, completitud: 90, ultimoToque: extra.ultimoToque ?? null, mensajesGeneradosEn: null, numUnidades: null, similitudIcpPct: 80, necesidadPct: 70,
});

describe('la tarjeta del prospecto: monograma, etapa y urgencia, siempre con texto', () => {
  it.each([
    [90, 'contactado', null, 'urgente', 'Urgente'],
    [55, 'contactado', null, 'atencion', 'Atención'],
    [20, 'contactado', '2026-11-01T00:00:00.000Z', 'aldia', 'Al día'],
    [20, 'contactado', null, 'frio', 'Frío'],
  ] as const)('urgencia %i en %s (toque %s): nivel %s con su texto «%s» y su aria-label', (urgencia, estado, ultimoToque, nivel, texto) => {
    const html = renderToStaticMarkup(<TarjetaProspecto p={prospecto(urgencia, { estado, ultimoToque })} nuevo={false} />);
    expect(html).toContain(`data-urgencia="${nivel}"`);
    expect(html).toContain(`>${texto}</span>`);
    expect(html).toContain(`aria-label="Fletes del Norte: etapa Contactado, urgencia ${texto}"`);
  });

  it.each(Object.keys(COLOR_EMBUDO))('la etapa %s sale con su punto (data-etapa) y su nombre en texto', (estado) => {
    const html = renderToStaticMarkup(<TarjetaProspecto p={prospecto(10, { estado })} nuevo={false} />);
    expect(html).toContain(`<i class="cer-punto" data-etapa="${estado}"`);
    expect(html).toContain('class="cer-etapa"');
  });

  it('el monograma lleva las iniciales y un tono determinista (el mismo nombre, el mismo tono)', () => {
    const a = renderToStaticMarkup(<TarjetaProspecto p={prospecto(10)} nuevo={false} />);
    const b = renderToStaticMarkup(<TarjetaProspecto p={prospecto(80)} nuevo={false} />);
    expect(a).toMatch(/<span class="cer-mono" data-tono="[1-8]" aria-hidden="true">FN<\/span>/);
    expect(a.match(/data-tono="\d"/)?.[0]).toBe(b.match(/data-tono="\d"/)?.[0]);
  });
});

describe('Cerebro: los tokens del CSS', () => {
  it('todo token --etapa/--urg que se usa está declarado al inicio de línea en el propio CSS', () => {
    const css = sinComentarios(leer('cerebro.css'));
    const definidos = new Set([...css.matchAll(/^\s*(--[a-zA-Z0-9-]+)\s*:/gm)].map((m) => m[1]));
    const usados = new Set([...css.matchAll(/var\((--cer-[a-zA-Z0-9-]+|--etapa|--urg)\)/g)].map((m) => m[1]));
    for (const t of usados) expect(definidos.has(t), t).toBe(true);
  });
});
