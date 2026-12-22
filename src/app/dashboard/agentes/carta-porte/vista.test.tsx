import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

import { AvisoCatalogosSat, DETALLE_CATALOGOS_SAT, TEXTO_CATALOGOS_SAT_VACIOS, TEXTO_CATALOGOS_SAT_NO_LEIDOS } from './aviso-catalogos';
import { Canales, Exportacion, Perfiles, type BuzonVista } from './ajustes';
import { ViajesSinCcp } from './sin-ccp';
import { VistaCartaPorte } from './vista';
import { filaDeDocumento, filaDeViaje, filtrarFilas, pasaFiltroEnvio, pestanaDeEnvioViejo, pestanaDeViaje, rotuloEnvio, type ContextoFilas } from './filas';
import { TR_ES } from '../i18n-agentes';
import { CATALOGOS_SAT_VALIDACION, estadoCatalogosSat } from '@/lib/likida/carta_porte_docs/catalogos_sat';
import { validarExtraccion } from '@/lib/likida/carta_porte_docs/validacion';
import { extraccionAtlasOk } from '@/lib/likida/carta_porte_docs/documentos_sinteticos.fixture';
import type { DocumentoFila } from '@/lib/likida/carta_porte_docs/repo';
import type { ViajeCcp } from '@/lib/likida/carta_porte_datos';

const accion = async () => null;
const acciones = { subir: accion, procesar: accion, activarBuzon: accion, guardarRemitentes: accion, guardarExport: accion, borrarExport: accion, volverVersion: accion } as unknown as Parameters<typeof Canales>[0]['acciones'];
const t = TR_ES.t;

const doc = (over: Partial<DocumentoFila> = {}): DocumentoFila => ({
  id: 'd1', canal: 'correo', formato: 'excel', nombreArchivo: 'plan-atlas.xlsx', bytes: 2048, estado: 'por_revisar', clienteId: 'c1', riesgoInyeccion: false, validacion: validarExtraccion(extraccionAtlasOk()),
  viajeId: null, intentos: 1, ultimoError: null, rechazoMotivo: null, createdAt: '2026-10-01T16:00:00.000Z', ...over,
} as unknown as DocumentoFila);
const ctx = (over: Partial<ContextoFilas> = {}): ContextoFilas => ({ t, clientes: new Map([['c1', 'Grupo Boreal']]), folios: { v1: 'F-1' }, envios: {}, sinConexion: false, ...over });
const viaje = (necesita: 'si' | 'no' | 'falta_declarar', b: { borrador: unknown; faltantes?: unknown[]; fallas?: unknown[] }): ViajeCcp => ({
  viajeId: 'v1', folio: 'F-1', origen: 'Mérida', destino: 'Puebla', clienteNombre: 'Grupo Boreal', decision: { necesita, pendientes: [] }, borrador: { faltantes: [], fallas: [], ...b },
} as unknown as ViajeCcp);

describe('en qué pestaña cae y qué dice cada renglón', () => {
  it('un viaje solo es «lista» si no necesita complemento o si su borrador pasa sin fallas', () => {
    expect(pestanaDeViaje(viaje('no', { borrador: null }))).toBe('listas');
    expect(pestanaDeViaje(viaje('si', { borrador: {} }))).toBe('listas');
    expect(pestanaDeViaje(viaje('si', { borrador: {}, fallas: [{ campo: 'PlacaVM', detalle: 'x', fundamento: 'y' }] }))).toBe('por-revisar');
    expect(pestanaDeViaje(viaje('si', { borrador: null, faltantes: ['a', 'b'] }))).toBe('por-revisar');
    expect(pestanaDeViaje(viaje('falta_declarar', { borrador: null }))).toBe('por-revisar');
    // «Qué falta» nombra el dato, sin claves de catálogo ni explicaciones largas.
    expect(filaDeViaje(viaje('si', { borrador: null, faltantes: ['Placas de la unidad — se capturan en Unidades.'] }), t).falta).toBe('Falta: Placas de la unidad');
    expect(filaDeViaje(viaje('si', { borrador: null, faltantes: ['2 renglón(es) de mercancía sin clave c_ClaveProdServCP — la clave la da tu cliente.', 'Kilómetros del viaje (TotalDistRec y DistanciaRecorrida del destino).', 'RFC del remitente — x', 'RFC del destinatario — x'] }), t).falta)
      .toBe('Falta: 2 renglones de mercancía sin clave de producto, Kilómetros del viaje y 2 más');
    expect(filaDeViaje(viaje('si', { borrador: {}, fallas: [{ campo: 'NumLicencia', detalle: 'x', fundamento: 'y' }] }), t).falta).toBe('Falta: Licencia del operador');
  });

  it('un documento dice qué falta; lo que falló dice por qué y ofrece reintentar mientras queden intentos', () => {
    expect(filaDeDocumento(doc(), ctx())).toMatchObject({ cliente: 'Grupo Boreal', viaje: null, porRevisar: true, lectura: null });
    expect(filaDeDocumento(doc({ estado: 'fallido', validacion: null, ultimoError: 'Archivo ilegible' }), ctx())).toMatchObject({ falta: 'Archivo ilegible', lectura: 'reintentar', tono: 'critico' });
    expect(filaDeDocumento(doc({ estado: 'fallido', validacion: null, intentos: 5 }), ctx()).lectura).toBeNull();
    expect(filaDeDocumento(doc({ estado: 'recibido', validacion: null }), ctx()).lectura).toBe('leer');
  });

  it('un documento con instrucciones para un modelo lo dice', () => {
    expect(filaDeDocumento(doc({ riesgoInyeccion: true }), ctx()).pendientes).toContain(t('cpp.f.instrucciones'));
  });

  it('un aprobado que el TMS rechazó se ve como fallido', () => {
    expect(filaDeDocumento(doc({ estado: 'aprobado', viajeId: 'v1' }), ctx({ envios: { d1: 'rechazado_tms' } }))).toMatchObject({ tono: 'critico', viaje: 'F-1', falta: t('cpp.f.tms_rechazo') });
  });

  it('sin conexión con el TMS nada se afirma «en curso»: se rotula «por conectar»', () => {
    expect(rotuloEnvio('listo', true, t)).toBe(t('cpp.envio.por_conectar'));
    expect(rotuloEnvio('listo', false, t)).toBe(t('cpp.envio.en_curso'));
    expect(rotuloEnvio(undefined, false, t)).toBe(t('cpp.envio.sin_envio'));
  });

  it('embarque y asignación salen en el detalle solo si existen', () => {
    const f = filaDeDocumento(doc(), ctx({ linaje: { d1: { rol: 'hijo', indice: 1, total: 2, clave: 'ATL-1' } }, asignados: {}, revisores: new Map() }));
    expect(f.detalle.map((d) => d[1]).join('|')).toMatch(/1.*2.*ATL-1/);
    expect(f.detalle).toContainEqual([t('cpp.d.asignado'), t('cpp.d.todos')]);
    expect(filaDeDocumento(doc(), ctx()).detalle.map((d) => d[0])).not.toContain(t('cpp.d.asignado'));
  });

  it('cliente y búsqueda filtran documentos y viajes por igual, sin acentos', () => {
    const filas = [filaDeDocumento(doc(), ctx()), filaDeDocumento(doc({ id: 'd2', clienteId: null, nombreArchivo: 'otro.pdf' }), ctx()), filaDeViaje(viaje('no', { borrador: null }), t)];
    expect(filtrarFilas(filas, { cliente: { id: 'c1', nombre: 'Grupo Boreal' } }).map((f) => f.clave)).toEqual(['d-d1', 'v-v1']);
    expect(filtrarFilas(filas, { q: 'merida' }).map((f) => f.clave)).toEqual(['v-v1']);
  });

  it('el filtro de envío y las ligas viejas de la bandeja', () => {
    expect(pasaFiltroEnvio(undefined, 'sin_envio')).toBe(true);
    expect(pasaFiltroEnvio('listo', 'en_curso')).toBe(true);
    expect(pasaFiltroEnvio('enviado', 'subido_a_mano')).toBe(false);
    expect(pestanaDeEnvioViejo('rechazado_tms')).toEqual({ tab: 'fallidas' });
    expect(pestanaDeEnvioViejo('subido_a_mano')).toEqual({ tab: 'listas', envio: 'subido_a_mano' });
    expect(pestanaDeEnvioViejo('x')).toEqual({ tab: 'por-revisar' });
  });
});

describe('la pantalla', () => {
  const pintar = (over: Partial<Parameters<typeof VistaCartaPorte>[0]> = {}) => renderToStaticMarkup(
    <VistaCartaPorte tab="por-revisar" base={{ tenant: 'abc' }} cifras={{ llegaronHoy: 0, porRevisar: 1, enviados: 0, fallidas: 0 }} conteos={{ 'por-revisar': 1, listas: 0, fallidas: 0 }}
      filtros={{ cliente: '', q: '', envio: 'todos', clientes: [], opcionesEnvio: [], mios: null }} filas={[filaDeDocumento(doc(), ctx())]} totalFiltrado={1} pagina={1} sinTraer={0}
      fuentesCaidas={[]} vacioInicial={false} procesar={null} {...over} />);

  it('tres pestañas que conservan la flota, y ninguna acción de timbrar', () => {
    const h = pintar();
    for (const p of ['por-revisar', 'listas', 'fallidas']) expect(h).toContain(`/dashboard/agentes/carta-porte?tenant=abc&amp;tab=${p}`);
    expect(h).toContain('plan-atlas.xlsx');
    expect(h).not.toMatch(/<button[^>]*>[^<]*[Tt]imbrar|Timbradas/);
  });

  it('con una fuente caída lo dice, sus cifras son «sin dato» y nunca se pinta como bandeja vacía', () => {
    const h = pintar({ filas: [], totalFiltrado: 0, fuentesCaidas: ['documentos'], cifras: { llegaronHoy: null, porRevisar: null, enviados: null, fallidas: null }, conteos: { 'por-revisar': null, listas: null, fallidas: null } });
    expect(h).toContain(t('cpp.no_leido.documentos'));
    expect(h).not.toContain(t('cpp.vacio.pestana'));
    expect(h.match(/sin dato/gi)!.length).toBeGreaterThanOrEqual(4);
  });

  it('lo que no se trajo se dice al pie', () => {
    expect(pintar({ sinTraer: 37 })).toContain('37');
  });

  it('«Mis casos» solo aparece si la flota asigna revisores', () => {
    expect(pintar()).not.toContain(t('cpp.mis_casos'));
    expect(pintar({ filtros: { cliente: '', q: '', envio: 'todos', clientes: [], opcionesEnvio: [], mios: true } })).toContain('mios=1');
  });
});

describe('ajustes de salida', () => {
  const BUZON: BuzonVista = { direccion: 'cp-abc@mail.likida.test', activo: true, remitentes: ['cliente.ejemplo.test'], dominioConfigurado: true };
  const canales = (buzon: BuzonVista | null) => renderToStaticMarkup(<Canales buzon={buzon} acciones={acciones} />);

  it('canales: sin buzón ofrece activarlo; con buzón enseña la dirección; sin dominio lo dice', () => {
    expect(canales(null)).toMatch(/Activar buzón/);
    expect(canales(null)).not.toMatch(/cp-[a-z0-9]+@/);
    expect(canales(BUZON)).toContain('cp-abc@mail.likida.test');
    expect(canales(BUZON)).toContain('cliente.ejemplo.test');
    expect(canales(BUZON)).not.toMatch(/Activar buzón/);
    expect(canales({ ...BUZON, direccion: null, dominioConfigurado: false })).toMatch(/dominio de correo de Likida no está configurado/);
  });

  it('S-06: buzón activo con la lista de remitentes vacía avisa que no recibe nada', () => {
    expect(canales({ ...BUZON, remitentes: [] })).toContain('Sin remitentes autorizados');
    expect(canales(BUZON)).not.toContain('Sin remitentes autorizados');
  });

  it('perfiles con su historial de versiones y «volver a esta»', () => {
    const h = renderToStaticMarkup(<Perfiles acciones={acciones} perfiles={[{ id: 'p1', nombre: 'Atlas · excel', formato: 'excel', versionActiva: 2, mapeos: 15, versiones: [{ version: 2, nota: 'Nuevo: fecha_salida', mapeos: 15 }, { version: 1, nota: null, mapeos: 14 }] }]} />);
    expect(h).toMatch(/Atlas · excel/);
    expect(h).toMatch(/Nuevo: fecha_salida/);
    expect(h).toMatch(/Volver a esta/);
  });

  it('exportación: enlaces del estándar y de los formatos guardados con la flota; sin aprobados no hay descarga', () => {
    const configs = [{ id: 'cfg-1', nombre: 'Cliente demo', formato: 'csv' as const, config: {} }];
    const h = renderToStaticMarkup(<Exportacion configs={configs} acciones={acciones} apiSufijo="&tenant=abc" aprobados={1} />);
    expect(h).toContain('/api/export/carta-porte-docs?config=estandar&amp;formato=csv&amp;tenant=abc');
    expect(h).toContain('config=cfg-1&amp;formato=csv');
    expect(renderToStaticMarkup(<Exportacion configs={configs} acciones={acciones} apiSufijo="" aprobados={0} />)).not.toMatch(/config=estandar/);
  });
});

describe('Agente de Carta Porte: «Viajes salidos sin Carta Porte» (T-A3-66)', () => {
  const listado = {
    vacio: false, total: 2,
    grupos: [{ clienteId: 'c1', clienteNombre: 'Cliente Ejemplo A', masAntiguoHoras: 80, colorMax: 'rojo' as const, viajes: [
      { viajeId: 'v1', folio: 'F-1', salidaEn: '2026-03-07T10:00:00Z', horas: 80, dias: 3, color: 'rojo' as const, localAbierto: false },
      { viajeId: 'v2', folio: 'F-2', salidaEn: '2026-03-10T10:00:00Z', horas: 5, dias: 0, color: 'verde' as const, localAbierto: true },
    ] }],
  };
  const pintarSin = (sinCcp: Parameters<typeof ViajesSinCcp>[0]['listado']) => renderToStaticMarkup(<ViajesSinCcp listado={sinCcp} />);

  it('del que más lleva al que menos, con su cliente, sus horas y la descarga del CSV con sus columnas', () => {
    const html = pintarSin(listado);
    expect(html).toContain('Viajes salidos sin Carta Porte');
    expect(html).toContain('Cliente Ejemplo A');
    expect(html).toContain('F-1');
    expect(html.indexOf('F-1')).toBeLessThan(html.indexOf('F-2'));
    expect(html).toContain('local abierto');
    expect(html).toContain('3 días');
    expect(html).toContain('5 h');
    expect(html).not.toContain('80 h');
    expect(html).toContain('download="viajes-sin-carta-porte.csv"');
    expect(decodeURIComponent(html.match(/href="data:text\/csv;charset=utf-8,([^"]+)"/)![1]!)).toContain('Cliente,Folio,Salida');
  });

  it('sin viajes dice el estado vacío y no ofrece descarga; con la lectura caída lo dice y no finge «sin pendientes»', () => {
    const vacio = pintarSin({ vacio: true, total: 0, grupos: [] });
    expect(vacio).toContain('No hay viajes salidos sin Carta Porte');
    expect(vacio).not.toContain('Descargar reporte');
    const caido = pintarSin('no_leido');
    expect(caido).toContain('No se pudo leer la lista de viajes salidos sin Carta Porte');
    expect(caido).not.toContain('No hay viajes salidos');
  });

  it('A37-S32-06: una lista truncada lo dice y nunca afirma «no hay viajes» (aunque no quede ninguno visible)', () => {
    const recortada = pintarSin({ ...listado, truncado: true });
    expect(recortada).toContain('La lista está incompleta');
    expect(recortada).toContain('F-1');
    const vaciaRecortada = pintarSin({ vacio: true, total: 0, grupos: [], truncado: true });
    expect(vaciaRecortada).toContain('La lista está incompleta');
    expect(vaciaRecortada).not.toContain('No hay viajes salidos');
    expect(pintarSin(listado)).not.toContain('La lista está incompleta');
  });

  it('A3-01 (cierre100): sin viajes importados del TMS dice «Sin datos del TMS», NO «No hay viajes» ni un 0, ni descarga', () => {
    const html = pintarSin({ vacio: true, total: 0, grupos: [], sinDatosTms: { motivo: 'sin_viajes', ultimoImportadoEn: null, horasDesdeImportacion: null } });
    expect(html).toContain('Sin datos del TMS');
    expect(html).not.toContain('No hay viajes salidos');
    expect(html).not.toContain('Descargar reporte');
    expect(html).not.toMatch(/· 0</);
  });

  it('A3-01: con la importación vieja avisa que la lista puede estar atrasada y no pinta el estado vacío verde', () => {
    const html = pintarSin({ vacio: true, total: 0, grupos: [], sinDatosTms: { motivo: 'importacion_vieja', ultimoImportadoEn: '2026-03-01T00:00:00Z', horasDesdeImportacion: 200 } });
    expect(html).toContain('puede estar atrasada');
    expect(html).not.toContain('No hay viajes salidos');
  });

  it('A3-02: muestra «N de M viajes ligados» y alerta cuando casi ninguno liga', () => {
    const ok = pintarSin({ ...listado, ligadosPorFolio: { ligados: 8, total: 10 } });
    expect(ok).toContain('8 de 10 viajes ligados');
    expect(ok).not.toContain('Casi ningún viaje liga');
    const mal = pintarSin({ ...listado, ligadosPorFolio: { ligados: 0, total: 40 } });
    expect(mal).toContain('0 de 40 viajes ligados');
    expect(mal).toContain('Casi ningún viaje liga');
  });
});

describe('Carta Porte: aviso de catálogos SAT sin cargar (CT-A345-04)', () => {
  const html = (c: Record<string, number> | 'no_leido') => renderToStaticMarkup(<AvisoCatalogosSat catalogosSat={c} />);
  const todosEn = (n: number) => Object.fromEntries(CATALOGOS_SAT_VALIDACION.map((c) => [c.catalogo, n]));

  it('con todos los catálogos vacíos lo dice, con el conteo por catálogo, y aclara que «sin fallas» no es «verificado»', () => {
    const h = html({});
    expect(h).toContain(TEXTO_CATALOGOS_SAT_VACIOS);
    expect(TEXTO_CATALOGOS_SAT_VACIOS.length).toBeLessThan(60);
    expect(DETALLE_CATALOGOS_SAT).toContain('no significa que sus claves estén verificadas');
    expect(h).toContain(DETALLE_CATALOGOS_SAT);
    expect(h).not.toMatch(/timbr/i);
    expect(h).toContain('data-catalogos-sat="vacios"');
    for (const c of CATALOGOS_SAT_VALIDACION) expect(h).toContain(`${c.nombre}: sin cargar`);
  });

  it('con algunos vacíos nombra cuáles faltan y cuántas claves tiene el resto', () => {
    const h = html({ ...todosEn(10), c_Colonia: 0 });
    expect(h).toContain('data-catalogos-sat="parcial"');
    expect(h).toContain('Colonias: sin cargar');
    expect(h).toContain('Códigos postales: 10 claves');
  });

  it('con todos cargados no pinta aviso', () => {
    expect(html(todosEn(5))).not.toContain('data-catalogos-sat');
    expect(estadoCatalogosSat(todosEn(5)).vacios).toEqual([]);
  });

  it('lectura caída: lo confiesa y no finge ni cargados ni vacíos', () => {
    const h = html('no_leido');
    expect(h).toContain(TEXTO_CATALOGOS_SAT_NO_LEIDOS);
    expect(h).toContain('data-catalogos-sat="no_leido"');
  });
});
