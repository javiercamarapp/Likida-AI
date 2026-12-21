/* eslint-disable security/detect-non-literal-fs-filename -- rutas fijas del propio módulo */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { COLOR_EMBUDO, type DatosMapa, type FilaCompacta, type ProspectoMapa, type ResumenProspectos } from '@/lib/admin/prospectos-mapa-client';
import { emojis } from '../guardas/medir';
import { Cerebro, TarjetaProspecto } from './cerebro';
import { nombreEtapa } from './etapas';
import { GRIS_NIVEL } from './mapa-cartera';
import { T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';

// Fase 6: la piel del Cerebro cumple el contrato visual (cero emojis, hex, style= ni .card) y NO pierde ninguna capacidad.
const DIR = __dirname;
const FUENTES = [...readdirSync(DIR), ...readdirSync(join(DIR, '[id]')).map((f) => `[id]/${f}`)]
  .filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f));
const leer = (f: string) => readFileSync(join(DIR, f), 'utf8');
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('Cerebro: contrato visual', () => {
  it.each(FUENTES)('%s: sin emojis, sin colores hex; el único style= es la variable del anillo de puntaje', (f) => {
    const t = sinComentarios(leer(f));
    expect(emojis(t), 'emoji').toBe(0);
    expect(t.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [], 'hex').toEqual([]);
    if (!f.endsWith('.css')) {
      expect(t.replace(/style=\{\{ \['--v' as string\]: n \} as CSSProperties\}/, '')).not.toMatch(/style=\{/);
      expect(t).not.toMatch(/<style>/);
    }
  });

  it('todo @keyframes, animation y transition viven dentro de prefers-reduced-motion: no-preference', () => {
    const css = sinComentarios(leer('cerebro.css'));
    const i = css.indexOf('@media (prefers-reduced-motion: no-preference)');
    expect(i).toBeGreaterThan(0);
    expect(css.slice(0, i)).not.toMatch(/@keyframes|animation\s*:|transition\s*:/);
  });

  it('el mapa usa los grises del lienzo: el puntaje alto es lo más oscuro de día y lo más claro de noche', () => {
    const luz = (c: string) => Number(c.match(/\d+/)![0]);
    expect(luz(GRIS_NIVEL.dia.alto)).toBeLessThan(luz(GRIS_NIVEL.dia.medio));
    expect(luz(GRIS_NIVEL.dia.medio)).toBeLessThan(luz(GRIS_NIVEL.dia.bajo));
    expect(luz(GRIS_NIVEL.noche.alto)).toBeGreaterThan(luz(GRIS_NIVEL.noche.medio));
    expect(luz(GRIS_NIVEL.noche.medio)).toBeGreaterThan(luz(GRIS_NIVEL.noche.bajo));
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

  it('cifras, mapa por ciudad, embudo, cartera por vendedor, lista por atender y cobertura', () => {
    for (const t of ['Prospectos', 'Oportunidades altas', 'En demo o propuesta', 'Ganados', 'Embudo', 'Cartera por vendedor', 'Vendedora Uno',
      'Prospectos por atender, en orden', 'Cobertura por estado', 'Con teléfono', 'Con decisor', 'Abrir mapa de prospectos']) expect(html, t).toContain(t);
    expect(html).toContain('mapa-w'); // el lienzo MapLibre (diferido: en el servidor sale su marco del mismo alto)
    expect(html).toContain('3 con teléfono · 3 con decisor');
  });

  it('«por atender» solo trae abiertos: el perdido no sale, y cada fila abre su prospecto en el mapa', () => {
    const lista = html.slice(html.indexOf('Prospectos por atender'), html.indexOf('Cobertura por estado'));
    expect(lista).toContain('Empresa 1');
    expect(lista).not.toContain('Empresa 3');
    expect(lista).toContain('href="/admin/mapa-prospectos?vista=mapa&amp;p=1"');
  });

  it('«lost» y «perdido» salen como UNA sola etapa, dicha aparte del embudo', () => {
    const embudo = html.slice(html.indexOf('>Embudo<'), html.indexOf('Cartera por vendedor'));
    expect(embudo.split('Perdido').length - 1).toBe(1);
    expect(embudo).toContain('Perdido 1');
  });

  it('el cajón conserva TODOS los filtros, el orden y la exportación', () => {
    for (const t of ['Estado', 'Segmento', 'Vendedor', 'Sin vendedor', 'Ordenar por', 'Cerca de (plaza)', 'Radio', 'Similitud ICP mínima', 'Necesidad mínima',
      'Sin toque en', 'Etapa del embudo', 'Fuente', 'Alcanzables', 'Mensaje listo', 'Con vacante', 'Urgencia mínima', 'Datos completos']) expect(html, t).toContain(t);
    expect(html).toContain('Exportar CSV (3)');
  });

  it('ningún estado válido se queda sin filtro (los dos vocabularios de una etapa comparten rótulo)', () => {
    const grupo = html.slice(html.indexOf('Etapa del embudo'));
    for (const e of Object.keys(COLOR_EMBUDO)) expect(grupo, e).toContain(`>${nombreEtapa(e, T_SISTEMA_ES)}</button>`);
  });

  it('sin la lista de vendedores no aparece el filtro de vendedor y la tarjeta lo dice (no inventa una lista vacía)', () => {
    const sin = renderToStaticMarkup(<Cerebro inicial={datos} vendedores={null} />);
    expect(sin).not.toContain('Vendedora Uno');
    expect(sin).not.toContain('>Sin vendedor</option>');
    expect(sin).toContain('No se pudo leer la lista de vendedores.');
  });

  it('el estado y el vendedor elegidos mueven todo lo de abajo, incluido el CSV', () => {
    const jal = renderToStaticMarkup(<Cerebro inicial={datos} estadoInicial="Jalisco" vendedores={VENDEDORES} />);
    expect(jal).toContain('Exportar CSV (1)');
    expect(jal).toContain('Quitar filtros');
    expect(renderToStaticMarkup(<Cerebro inicial={datos} vendedorInicial="v1" vendedores={VENDEDORES} />)).toContain('Exportar CSV (1)');
  });

  it('los criterios de cálculo se enseñan (no se esconden)', () => {
    expect(html).toContain('Cómo se calculan los porcentajes');
    expect(html).toContain('Similitud con el ICP');
  });

  it('cada vista lleva un solo h1 con su nombre', () => {
    const mapa = renderToStaticMarkup(<Cerebro vista="mapa" inicial={datos} vendedores={VENDEDORES} />);
    expect(html.match(/<h1[^>]*>[^<]*/g)).toEqual(['<h1>Cerebro de ventas']);
    expect(mapa.match(/<h1[^>]*>[^<]*/g)).toEqual(['<h1>Mapa de prospectos']);
  });
});

describe('Mapa de prospectos', () => {
  const pintar = (extra: object = {}) => renderToStaticMarkup(<Cerebro vista="mapa" inicial={datos} vendedores={VENDEDORES} {...extra} />);

  it('lista con buscador, chips de etapa, filtros, puntaje, unidades honestas y el lienzo', () => {
    const html = pintar();
    for (const t of ['Buscar empresa o ciudad', 'Filtros', '>Todas<', '>Nuevo<', '>Contactado<', '>Demo<', '>Propuesta<', '>Ganado<', '>Perdido<', 'Empresa 1', 'Empresa 2', 'Empresa 3', '40 unidades']) expect(html, t).toContain(t);
    expect(html).toContain('class="score"');
    expect(html).toContain('mapa-w');
  });

  it('un enlace con el prospecto abre su panel, con su vendedor y sus acciones', () => {
    const html = pintar({ prospecto: '1' });
    expect(html).toContain('class="cer-panel"');
    for (const t of ['Vendedora Uno', 'Copiar primer mensaje', 'WhatsApp →', 'Mensaje IA', 'Cómo llegar', 'Ficha completa']) expect(html, t).toContain(t);
  });

  it('con miles de prospectos solo pinta una tanda, y el resto se pide al avanzar', () => {
    const muchos: DatosMapa = { ...datos, filas: Array.from({ length: 3_000 }, (_, i) => fila(`m${i}`)), total: 3_000 };
    const html = renderToStaticMarkup(<Cerebro vista="mapa" inicial={muchos} vendedores={[]} />);
    expect(html.split('class="item-sel"').length - 1).toBe(60);
    expect(html).toContain('Ver más (2,940)');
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
    expect(html).toContain('130');
    expect(html).toContain('100 con teléfono · 40 con decisor');
    expect(html).toContain('Cargando el detalle de la cartera');
    const altas = html.slice(html.indexOf('Oportunidades altas'), html.indexOf('En demo o propuesta'));
    expect(altas).toContain('sin dato');
  });

  it('mientras llega el detalle el mapa dice que espera, nunca un mapa vacío', () => {
    expect(html).toContain('cer-mapa--espera');
    expect(html).not.toContain('Ningún prospecto de esta selección tiene coordenadas');
  });

  it('estados con su cifra exacta, de más a menos, y los que no tienen plaza dichos aparte', () => {
    const tabla = html.slice(html.indexOf('Cobertura por estado'));
    expect(tabla.indexOf('Nuevo León')).toBeLessThan(tabla.indexOf('Jalisco'));
    expect(html).toContain('10 sin plaza conocida');
  });

  it('los controles que dependen del detalle esperan a que llegue', () => {
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Filtros/);
  });

  it('el HTML NO crece con la cartera: 130 o 33,148 prospectos pesan lo mismo (solo cambian unas cifras)', () => {
    expect(html).not.toContain('Empresa 1');
    const grande = renderToStaticMarkup(<Cerebro resumen={{ ...resumen, total: 33_148, conTelefono: 20_000, conDecisor: 9_000, sinPlaza: 500 }} />);
    expect(Math.abs(grande.length - html.length)).toBeLessThan(500);
  });
});

// ── La etapa y la urgencia en el panel del prospecto ──────────────────────────────────────────────────────────────
const prospecto = (urgencia: number, extra: Partial<{ estado: string; empresa: string; ultimoToque: string | null }> = {}): ProspectoMapa => ({
  id: 'p1', empresa: extra.empresa ?? 'Fletes del Norte', ciudad: 'Escobedo', entidad: 'Nuevo León', lat: null, lng: null, telefono: null, correo: null,
  contacto: null, vacante: null, estado: extra.estado ?? 'contactado', fuente: 'censo', giro: 'transportista', urgencia, cierre: 60,
  tamano: null, completitud: 90, ultimoToque: extra.ultimoToque ?? null, mensajesGeneradosEn: null, numUnidades: null, similitudIcpPct: 80, necesidadPct: 70,
});

describe('el panel del prospecto: etapa y urgencia, siempre con texto', () => {
  it.each([
    [90, 'contactado', null, 'urgente', 'Urgente'],
    [55, 'contactado', null, 'atencion', 'Atención'],
    [20, 'contactado', '2026-11-01T00:00:00.000Z', 'aldia', 'Al día'],
    [20, 'contactado', null, 'frio', 'Frío'],
  ] as const)('urgencia %i en %s (toque %s): nivel %s con su texto «%s» y su aria-label', (urgencia, estado, ultimoToque, nivel, texto) => {
    const html = renderToStaticMarkup(<TarjetaProspecto p={prospecto(urgencia, { estado, ultimoToque })} nuevo={false} />);
    expect(html).toContain(`data-urgencia="${nivel}"`);
    expect(html).toContain(`<dd>${texto}</dd>`);
    expect(html).toContain(`aria-label="Fletes del Norte: etapa Contactado, urgencia ${texto}"`);
  });

  it.each(Object.keys(COLOR_EMBUDO))('la etapa %s sale con su nombre en texto', (estado) => {
    const html = renderToStaticMarkup(<TarjetaProspecto p={prospecto(10, { estado })} nuevo={false} />);
    expect(html).toContain(`>${nombreEtapa(estado, T_SISTEMA_ES)}</span>`);
  });
});
