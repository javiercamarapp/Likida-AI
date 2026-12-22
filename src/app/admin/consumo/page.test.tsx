import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
// A37-S05-01/S06-01: la página ahora llama su propia puerta; aquí la sesión es de superadmin.
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: vi.fn(async () => ({ rol: 'superadmin', tenantId: null, nombre: 'Prueba' })) }));

// /admin/consumo — cuánto cuesta la IA y si se va a pasar del tope. Lo que se vigila: el gasto del producto y el de los agentes de Likida caen
// cada uno por su lado; un total al que le falta una parte es «sin dato», nunca una suma a medias ni un cero.
const dobles = vi.hoisted(() => ({
  costoIaDesde: vi.fn(),
  getTechosIa: vi.fn(),
  getConsumoPorAgente: vi.fn(),
  leerEstadoCreditoIa: vi.fn(),
  avisosEncendidos: vi.fn(),
  listarAlertasTope: vi.fn(),
}));

vi.mock('@/lib/admin/negocio', () => ({ costoIaDesde: dobles.costoIaDesde }));
vi.mock('@/lib/admin/consumo', () => ({ getConsumoPorAgente: dobles.getConsumoPorAgente }));
vi.mock('@/lib/admin/estado-ia', async (importar) => ({
  ...(await importar<typeof import('@/lib/admin/estado-ia')>()),
  leerEstadoCreditoIa: dobles.leerEstadoCreditoIa,
  avisosDeTopeEncendidos: dobles.avisosEncendidos,
}));
vi.mock('@/lib/llm/repo', () => ({ listarAlertasTopeRecientes: dobles.listarAlertasTope }));
vi.mock('@/lib/admin/techo_ia', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/techo_ia')>()), getTechosIa: dobles.getTechosIa }));
vi.mock('@/lib/saludo', async (importar) => ({ ...(await importar<typeof import('@/lib/saludo')>()), ahoraMs: () => Date.parse('2026-11-16T15:00:00Z') }));
vi.mock('./acciones-techo', () => ({ guardarTechoIa: async () => {} }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

import ConsumoPage from './page';

const renderizar = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await ConsumoPage({ searchParams: Promise.resolve(sp) }));
const PRODUCTO = {
  porDia: [{ dia: '2026-11-15', costoUsd: 10, tokens: 1 }, { dia: '2026-11-16', costoUsd: 12, tokens: 1 }],
  porFaseModelo: [{ fase: 'ocr', modelo: 'modelo-a', n: 10, costoUsd: 16 }, { fase: 'chat', modelo: 'modelo-b', n: 4, costoUsd: 6 }],
};
const AGENTES = {
  agentes: [{ agente: 'analista', nombre: 'Analista', estado: 'vivo', runnerHabilitado: true, corridas30d: 100, fallos30d: 2, gastado30dUsd: 3, gastadoHoyUsd: 0.5, techoDiaUsd: 1, pctTechoHoy: 50 }],
  insights: [{ tipo: 'problema', titulo: 'Techo excedido', detalle: 'x' }, { tipo: 'recomendacion', titulo: 'Baja el modelo', detalle: 'y' }],
};
const TECHOS = {
  filas: [
    { tenantId: 't-1', nombre: 'Flota A', topeUsd: 10, origen: 'plan', declaradoUsd: null, usadoHoyUsd: 9, pctUsado: 90 },
    { tenantId: 't-2', nombre: 'Flota B', topeUsd: 30, origen: 'piso', declaradoUsd: null, usadoHoyUsd: 1, pctUsado: 3 },
  ],
  pisoUsd: 5, truncado: false, gastoIlegible: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  dobles.costoIaDesde.mockResolvedValue(PRODUCTO);
  dobles.getConsumoPorAgente.mockResolvedValue(AGENTES);
  dobles.getTechosIa.mockResolvedValue(TECHOS);
  dobles.leerEstadoCreditoIa.mockResolvedValue({ clave: 'ok', restanteUsd: 42 });
  dobles.avisosEncendidos.mockReturnValue(true);
  dobles.listarAlertasTope.mockResolvedValue([]);
});

it('el costo de 30 días suma el producto y los agentes, y dice cuánto es de cada uno; pide 30 días justos', async () => {
  const html = await renderizar();
  expect(dobles.costoIaDesde).toHaveBeenCalledWith('2026-10-18T00:00:00.000Z');
  expect(html).toContain('US$25.00');
  expect(html).toContain('Producto US$22.00 · agentes de Likida US$3.00');
});

it('hoy = lo de las flotas más lo de los agentes; el uso del tope es contra la suma de los topes', async () => {
  const html = await renderizar();
  expect(html).toContain('US$10.50');
  expect(html).toContain('25%');
  expect(html).toContain('Flotas arriba del 80 %: 1');
});

it('si una de las dos lecturas cae, el total es «sin dato» y la otra mitad sigue viva', async () => {
  dobles.costoIaDesde.mockRejectedValueOnce(new Error('caída'));
  const sinProducto = await renderizar();
  expect(sinProducto).toContain('Producto sin dato · agentes de Likida US$3.00');
  expect(sinProducto).toContain('No se pudo leer el gasto del producto');
  expect(sinProducto).toContain('Analista');
  dobles.getConsumoPorAgente.mockRejectedValueOnce(new Error('caída'));
  const sinAgentes = await renderizar();
  expect(sinAgentes).toContain('La medición por agente no se pudo leer');
  expect(sinAgentes).toContain('Lectura de comprobantes');
  expect(sinAgentes).not.toContain('US$25.00');
});

it('si todo falla lo dice arriba: no significa que la IA salga gratis', async () => {
  dobles.costoIaDesde.mockRejectedValueOnce(new Error('caída'));
  dobles.getConsumoPorAgente.mockRejectedValueOnce(new Error('caída'));
  const html = await renderizar();
  expect(html).toContain('NO significa que la IA salga gratis');
  expect(html).not.toContain('US$0.00');
});

it('el gasto de hoy ilegible o recortado no se vuelve un uso del tope inventado', async () => {
  dobles.getTechosIa.mockResolvedValue({ ...TECHOS, gastoIlegible: true, filas: TECHOS.filas.map((f) => ({ ...f, usadoHoyUsd: null, pctUsado: null })) });
  const html = await renderizar();
  expect(html).not.toContain('Flotas arriba del 80 %');
  expect(html).toContain('sin medir');
});

it('la tabla trae fases del producto y agentes con su participación, de mayor a menor', async () => {
  const html = (await renderizar()).split('Por agente')[1];
  expect(html.indexOf('Lectura de comprobantes')).toBeLessThan(html.indexOf('Analista'));
  expect(html).toContain('64%'); // 16 de 25
  expect(html).toContain('Agente de Likida · 100 corridas, 2 con fallo');
});

it('el filtro por modelo solo aplica al producto y dice que los agentes no se listan', async () => {
  const html = await renderizar({ modelo: 'modelo-a' });
  expect(html).toContain('Lectura de comprobantes');
  expect(html).toContain('no se listan los agentes de Likida');
  expect(html).not.toContain('Agente de Likida · 100 corridas');
  expect(await renderizar({ modelo: 'otro' })).toContain('Agente de Likida · 100 corridas');
});

it('sin llamadas en 30 días lo dice en vez de pintar barras en cero', async () => {
  dobles.costoIaDesde.mockResolvedValue({ porDia: [], porFaseModelo: [] });
  expect(await renderizar()).toContain('No hay llamadas de IA registradas en los últimos 30 días.');
});

it('muchos días sin llamadas se avisan', async () => {
  dobles.costoIaDesde.mockResolvedValue({ ...PRODUCTO, porDia: [{ dia: '2026-11-01', costoUsd: 3, tokens: 1 }] });
  expect(await renderizar()).toContain('Sin llamadas de IA registradas desde hace 15 días');
});

it('crédito agotado (402): aviso crítico arriba de las cifras y la cifra dice «IA caída», no un saldo', async () => {
  dobles.leerEstadoCreditoIa.mockResolvedValue({ clave: 'sin_saldo', restanteUsd: null });
  const html = await renderizar();
  expect(html).toContain('IA caída');
  expect(html.indexOf('Crédito de IA agotado (402)')).toBeLessThan(html.indexOf('Costo de 30 días'));
});

it('si no se pudo comprobar el crédito, lo dice y NO afirma que haya saldo', async () => {
  dobles.leerEstadoCreditoIa.mockResolvedValue({ clave: 'sin_dato', restanteUsd: null });
  const html = await renderizar();
  expect(html).toContain('No se pudo comprobar el crédito de IA');
  expect(html).not.toContain('Con crédito');
});

it('con saldo reportado, la cifra es la del proveedor', async () => {
  expect(await renderizar()).toContain('US$42.00');
});

it('los avisos de tope se listan con flota, nivel y uso', async () => {
  dobles.listarAlertasTope.mockResolvedValue([{ tenantId: 't-1', tenantNombre: 'Flota A', dia: '2026-11-08', nivel: 80, usoUsd: 8, topeUsd: 10, origenTope: 'plan', creadoEn: '2026-11-08T12:00:00Z' }]);
  const html = await renderizar();
  expect(html).toContain('80 %');
  expect(html).toContain('08/11/2026 · US$8.00 de US$10.00');
});

it('avisos APAGADOS: no afirma que ninguna flota cruzó su techo; ENCENDIDOS y vacíos, sí', async () => {
  expect(await renderizar()).toContain('Ninguna flota cruzó el 80 %');
  dobles.avisosEncendidos.mockReturnValue(false);
  const html = await renderizar();
  expect(html).toContain('no se sabe si alguna flota cruzó su techo');
  expect(html).not.toContain('Ninguna flota cruzó el 80 %');
});

it('una lectura caída de los avisos no se pinta como «ninguno»', async () => {
  dobles.listarAlertasTope.mockRejectedValue(new Error('caída'));
  const html = await renderizar();
  expect(html).toContain('No se pudieron leer los avisos de tope');
  expect(html).not.toContain('Ningún aviso registrado');
});

it('la edición del techo por flota sigue en esta pantalla y un solo h1', async () => {
  const html = await renderizar();
  expect(html).toContain('id="techos"');
  expect(html.match(/<h1/g)).toHaveLength(1);
});

it('la dona reparte el gasto por modelo y los doce meses salen de su propia lectura', async () => {
  dobles.costoIaDesde.mockImplementation(async (desde: string) => (desde.startsWith('2025-12-01') ? { porDia: [{ dia: '2026-10-05', costoUsd: 4 }, { dia: '2026-11-05', costoUsd: 6 }], porFaseModelo: [] } : PRODUCTO));
  const html = await renderizar();
  expect(html).toContain('modelo-a · 73');
  const mensual = html.split('últimos 12 meses</h3>')[1].split('</section>')[0];
  expect(mensual).toContain(': US$4.00</title>');
  expect(mensual).toContain(': US$6.00</title>');
  expect(dobles.costoIaDesde).toHaveBeenCalledTimes(2);
});
