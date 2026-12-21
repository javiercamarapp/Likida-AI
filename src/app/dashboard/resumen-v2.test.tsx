import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SenalesAsistente } from '@/lib/likida/asistente/pasos_cinco_agentes';
import type { DatosResumen } from './resumen-datos';

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard', useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }), useSearchParams: () => new URLSearchParams(''),
}));

const senalesVacias: SenalesAsistente = {
  tms: 'sin_credencial', archivosRecibidos: 0, correoPlataforma: true,
  correoDesglose: { activa: false, usaCorreo: false, remitenteCapturado: false },
  operadores: { activos: 0, conCorreo: 0 }, unidadesActivas: 0, patios: 0, coordinadores: 0, supervisores: 0, revisorCartaPorte: false,
};
const lecturaSenales = vi.fn(async () => senalesVacias);
vi.mock('@/lib/likida/asistente/senales', () => ({ leerSenalesAsistente: lecturaSenales }));

const semanas = [3, 5, 4, 8, 6, 9, 7, 4].map((valor, i) => ({ inicio: `2026-09-${String(7 + i).padStart(2, '0')}`, etiqueta: `${7 + i} sep`, valor, parcial: i === 7 }));
const completos = (): DatosResumen => ({
  rango: '30', hoy: '2026-10-28', veDinero: true,
  kpis: { viajesLiquidados: 42, montoComprobado: 482310.5, diferenciaDetectada: 12400, conDiferencias: 5, porRevisar: 3, tasaCuadre: 88 },
  peajes: { total: 18250, semanas: 5 }, cartaPorte: { completas: 7, total: 9 }, cierres: semanas,
  porTipo: [{ tipo: 'sobre_politica', monto: 9000, n: 3 }, { tipo: 'duplicado', monto: 3400, n: 2 }],
  hechos: [{ tipo: 'recordatorio', folio: 'VJ-1042', operador: 'Rosa Medina', cuando: '2026-10-27T15:00:00Z' }, { tipo: 'escalado', folio: 'VJ-1038', operador: null, cuando: '2026-10-26T15:00:00Z' }],
  escalados: 2,
});
let datos: DatosResumen = completos();
// Lectores del Inicio (fase 2): viajes en ruta y última corrida por agente; el mapa (async, con su propia prueba) no se pinta aquí.
const lect = vi.hoisted(() => ({ enRuta: 4 as number | null, corridas: {} as Record<string, unknown> }));
vi.mock('./inicio-cinco-lectores', () => ({ leerViajesEnCurso: async () => lect.enRuta, leerUltimasCorridas: async () => lect.corridas }));
vi.mock('./inicio-mapa', () => ({ InicioMapa: () => null }));
vi.mock('./resumen-datos', async (orig) => ({ ...(await orig<typeof import('./resumen-datos')>()), leerDatosResumen: async () => datos }));

const { ResumenV2 } = await import('./resumen-v2');

const pintar = async (extra: Partial<Parameters<typeof ResumenV2>[0]> = {}) => renderToStaticMarkup(await ResumenV2({
  tenantId: 't', userId: 'u', tenantNombre: null, nombre: 'Ana', tenantExiste: true, sufijo: '', soloLectura: false, veAsistente: true, veDinero: true, rol: 'flota_admin', ...extra,
}));

describe('Resumen v2 del dueño', () => {
  it('Inicio fase 2: frase del día, 4 cifras, atención, tus agentes, diferencias, lo reciente y la serie; sin relleno', async () => {
    datos = completos();
    lect.enRuta = 4;
    const h = await pintar();
    expect(h).toContain('Hoy hay 4 viajes en ruta y 3 liquidaciones por revisar.');
    for (const t of ['Monto comprobado', 'Por revisar', 'Peajes del periodo', 'Carta Porte completas', 'Liquidaciones cerradas por semana', 'Requiere tu atención', 'Tus agentes', 'Diferencias vs recuperado', 'Viajes recientes', 'Lo que hizo solo']) expect(h).toContain(t);
    // Fuera: «Siguiente mejor acción», la tira de procedencia y el cajón de filtros que repetía el periodo.
    for (const t of ['Siguiente mejor acción', 'Corte de datos', 'Fuentes 7 de 7', 'rv-esq__procedencia', 'Cierres mensuales']) expect(h).not.toContain(t);
    expect(h).not.toContain('Filtros vigentes');
  });
  it('cada recuadro lleva su botón ⓘ', async () => {
    datos = completos();
    const h = await pintar();
    expect((h.match(/aria-label="Información: /g) ?? []).length).toBeGreaterThanOrEqual(8);
  });
  it('una sola barra de filtros y UN solo primario', async () => {
    datos = completos();
    const h = await pintar();
    // R8: la barra de periodo es UNA (grupo «Periodo del resumen»), ya no un toolbar de chips.
    expect((h.match(/aria-label="Periodo del resumen"/g) ?? []).length).toBe(1);
    expect(h).not.toContain('role="toolbar"');
    expect((h.match(/rv-btn--primary/g) ?? []).length).toBeLessThanOrEqual(1);
  });
  it('lectura caída: «—» y «No es cero», nunca un 0 inventado ni NaN', async () => {
    datos = { ...completos(), kpis: null, peajes: null, cartaPorte: null, cierres: null, porTipo: null, hechos: null, escalados: null };
    const h = await pintar();
    expect(h).toContain('No disponible ahora. No es cero');
    expect(h).toContain('7 de 7 lecturas sin respuesta');
    expect(h).toContain('Hoy hay 4 viajes en ruta; no se pudo leer cuántas liquidaciones hay por revisar.');
    expect(h).not.toContain('NaN');
    expect(h).not.toMatch(/rv-kpi__valor">0</);
  });
  it('sin acceso a dinero no se pinta ningún peso ni se leen cifras de dinero', async () => {
    datos = { ...completos(), veDinero: false, peajes: null, porTipo: null };
    const h = await pintar({ veDinero: false });
    expect(h).not.toContain('$');
    expect(h).not.toContain('Monto comprobado');
    expect(h).toContain('Liquidaciones cerradas');
  });
  it('sin acceso a Puesta en marcha no lee las señales ni enlaza al asistente', async () => {
    datos = completos();
    lecturaSenales.mockClear();
    const h = await pintar({ veAsistente: false });
    expect(lecturaSenales).not.toHaveBeenCalled();
    expect(h).not.toContain('puesta-en-marcha');
  });
  it('sin pendientes: las filas de atención dicen «Sin pendientes» (con lectura) y no inventan alertas', async () => {
    datos = { ...completos(), kpis: { ...completos().kpis!, porRevisar: 0 }, escalados: 0 };
    const h = await pintar({ veAsistente: false });
    expect(h).toContain('Sin pendientes · últimos 30 días.');
    expect(h).toContain('Sin pendientes · ahora.');
    expect(h).toContain('ninguna liquidación por revisar: todo en orden.');
  });
  it('periodo elegido: el chip activo es el de la URL', async () => {
    datos = { ...completos(), rango: '7' };
    const h = await pintar({ rango: '7' });
    expect(h).toMatch(/aria-current="true"[^>]*>7 días</);
    expect((h.match(/aria-current="true"/g) ?? []).length).toBe(1);
    // los enlaces del periodo usan el MISMO parámetro de siempre (`rango`)
    expect(h).toMatch(/href="[^"]*rango=30"/);
    expect(h).toMatch(/href="[^"]*rango=todo"/);
  });

  it('flota normal (sin perfil): se presenta como «Tu flota» y no como «cinco agentes»', async () => {
    datos = completos();
    const h = await pintar({ perfil: null, veAsistente: false });
    expect(h).toContain('Buenos');
    expect(h).not.toContain('cinco agentes');
  });
  it('el encargado (sin dinero) no recibe enlaces a pantallas de dinero: liquidación y peajes no salen como enlaces', async () => {
    datos = { ...completos(), veDinero: false, peajes: null, porTipo: null };
    const h = await pintar({ rol: 'encargado', veDinero: false, veAsistente: false });
    expect(h).not.toContain('/dashboard/agentes/liquidacion');
    expect(h).not.toContain('/dashboard/agentes/peajes');
    expect(h).toContain('/dashboard/agentes/carta-porte');
    expect(h).not.toContain('Ver actividad');
    expect(h).not.toContain('$');
    expect(h).toContain('Diferencias en liquidaciones');
    expect(h).not.toContain('Recuperado');
  });
  it('tus agentes: el estado sale de la última corrida de ESTA flota, y la salud acompaña a la frase', async () => {
    datos = completos();
    lect.corridas = { liquidacion: { id: 'c', inicio: new Date().toISOString(), fin: null, estado: 'fallo', disparo: 'cron', tareasHechas: null, tareasTotal: null, resumen: null, error: 'x', duracionMs: null } };
    const h = await pintar({ veAsistente: false });
    expect(h).toContain('1 agente necesita revisión.');
    expect(h).toContain('Sin corridas registradas');
    lect.corridas = {};
  });
  it('tus agentes (flota completa): los seis con el nombre del menú, y «Próximamente» solo donde ESTA flota lo tiene', async () => {
    datos = completos();
    const h = await pintar({ veAsistente: false, proximos: ['comprobantes'] });
    const tarjeta = h.slice(h.indexOf('Tus agentes'), h.indexOf('Requiere tu atención'));
    const nombres = [...tarjeta.matchAll(/rv-ini__agente-nombre">([^<]+)</g)].map((m) => m[1]);
    expect(nombres).toEqual(['Liquidación automática', 'Conciliación de peajes', 'Carta Porte automática', 'Servicio al cliente', 'Apoyo a conductores', 'Comprobantes y facturas']);
    for (const viejo of ['Carta Porte (borrador)', 'Comunicación con operadores']) expect(tarjeta).not.toContain(viejo);
    // El de la flota lleva al anuncio; los demás, a su tablero.
    expect((tarjeta.match(/Próximamente/g) ?? []).length).toBe(1);
    expect(tarjeta).toContain('href="/dashboard/proximamente/comprobantes"');
    expect(tarjeta).not.toContain('href="/dashboard/agentes/facturas"');
    expect(tarjeta).toContain('href="/dashboard/agentes/peajes"');
  });
  it('«Lo que hizo solo» sin un solo hecho no ocupa tarjeta (Viajes recientes toma el ancho); si su lectura falló, sí se dice', async () => {
    datos = { ...completos(), hechos: [] };
    let h = await pintar({ veAsistente: false });
    expect(h).not.toContain('Lo que hizo solo');
    expect([...h.matchAll(/data-variante="([^"]+)"/g)].map((m) => m[1])).toEqual(['12', '6-6', '12', '12']);
    datos = { ...completos(), hechos: null };
    h = await pintar({ veAsistente: false });
    expect(h).toContain('Lo que hizo solo');
  });
  it('sin viajes en ruta la frase omite esa parte (nunca «0 viajes»)', async () => {
    datos = completos();
    lect.enRuta = 0;
    const h = await pintar({ veAsistente: false });
    expect(h).toContain('Hoy hay 3 liquidaciones por revisar.');
    expect(h).not.toContain('0 viajes');
    lect.enRuta = 4;
  });
  it('un lector de insights caído se confiesa en «Requiere tu atención» (no es «sin pendientes»)', async () => {
    datos = { ...completos(), kpis: { ...completos().kpis!, porRevisar: 0 }, escalados: 0 };
    const h = await pintar({ veAsistente: false, fallidos: ['peajes'] });
    expect(h).toContain('Peajes: no se pudo leer');
    expect(h).toContain('No es «sin pendientes».');
  });
  it('perfil fiscal pospuesto: aviso con enlace a declararlo', async () => {
    datos = completos();
    const h = await pintar({ avisoFiscalPospuesto: true, veAsistente: false });
    expect(h).toContain('estímulo de peaje se muestra en $0');
    expect(h).toContain('/dashboard/onboarding');
    expect(await pintar({ veAsistente: false })).not.toContain('estímulo de peaje se muestra');
  });
  it('el dinero se pinta sin decimales', async () => {
    datos = completos();
    const h = await pintar();
    expect(h).toContain('$482,311');
    // Solo el texto visible: los trazos SVG de los iconos llevan decimales propios.
    expect(h.replace(/<svg[\s\S]*?<\/svg>/g, '')).not.toContain('.50');
  });
});

describe('Resumen v2 · página canónica del contrato visual', () => {
  it('usa el marco único: un h1, rejilla de FilaTarjetas, sin contenedor ni rejilla heredados', async () => {
    datos = completos();
    const h = await pintar();
    expect((h.match(/<h1/g) ?? []).length).toBe(1);
    // F26: el marco único lo pone el esqueleto de portada (`rv-esq rv-esq--portada` solo añade disposición).
    expect(h).toMatch(/^<main class="rv-marco rv-esq rv-esq--portada rv-inicio"/);
    // Fase 6a: tus agentes a todo lo ancho (12) · atención y diferencias (6-6) · lo reciente (6-6) · la serie (12).
    expect((h.match(/class="rv-fila-tarjetas"/g) ?? []).length).toBe(4);
    expect([...h.matchAll(/data-variante="([^"]+)"/g)].map((m) => m[1])).toEqual(['12', '6-6', '6-6', '12']);
    // ni el contenedor ni la rejilla ni la envoltura de cifras heredados (las piezas hijas conservan sus propias clases)
    expect(h).not.toMatch(/class="rv-res"|rv-res__fila|rv-res__kpis/);
    expect(h).not.toMatch(/class="[^"]*\bcard\b/);
  });
});
