import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarcoPagina } from '../ui-v2/componentes/marco-pagina';

// Las pantallas del prototipo traen sus pestañas; el respaldo solo sale en una ruta que todavía no está en RUTAS_PROTO.
let proto = false;
vi.mock('../ui-proto/marco/rutas-proto', () => ({ esRutaProto: () => proto }));
let ruta = '/admin/crons';
vi.mock('next/navigation', () => ({ usePathname: () => ruta }));
const { default: ProveedorMarcoAdmin, pestanasDeRuta, areaDeRutaAdmin } = await import('./pestanas-admin');
const { ProveedorConteosPestanas } = await import('./conteos-pestanas-contexto');
const { conteosDePestanas } = await import('./conteos-pestanas');

const pagina = () => renderToStaticMarkup(<ProveedorMarcoAdmin><p>contenido</p></ProveedorMarcoAdmin>);
const paginaConMarco = () => renderToStaticMarkup(<ProveedorMarcoAdmin><MarcoPagina titulo="Relojes"><p>contenido</p></MarcoPagina></ProveedorMarcoAdmin>);

describe('ProveedorMarcoAdmin (PestanasHub del admin)', () => {
  it('pantalla sin MarcoPagina: pinta las pestañas del grupo como respaldo y marca la actual', () => {
    ruta = '/admin/crons';
    const html = pagina();
    expect(html).toContain('aria-label="Secciones de Salud"');
    expect(html).toContain('href="/admin/integraciones"');
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*>Relojes</);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  });
  it('una pantalla del prototipo no lleva la barra vieja encima de su título', () => {
    ruta = '/admin/crons';
    proto = true;
    try { expect(pagina()).toBe('<p>contenido</p>'); } finally { proto = false; }
  });
  it('pantalla con MarcoPagina: la barra va DENTRO del marco, bajo el encabezado', () => {
    ruta = '/admin/crons';
    const html = paginaConMarco();
    const marco = html.indexOf('<main');
    expect(html.indexOf('</header>')).toBeGreaterThan(marco);
    expect(html.indexOf('rv-marco__pestanas')).toBeGreaterThan(html.indexOf('</header>'));
    expect(html.indexOf('rv-marco__pestanas')).toBeLessThan(html.indexOf('</main>'));
    // El respaldo del SSR sigue en el HTML (lo oculta el CSS y lo retira el cliente al hidratar), pero el marco trae la suya.
    expect(html).toContain('Secciones de Salud');
  });
  it('el área sale de SECCIONES (la misma etiqueta que el sidebar)', () => {
    ruta = '/admin/crons';
    expect(areaDeRutaAdmin('/admin/agentes')).toBe('Sistema');
    expect(areaDeRutaAdmin('/admin/consumo')).toBe('Finanzas');
    expect(areaDeRutaAdmin('/admin')).toBeNull();
    expect(paginaConMarco()).toContain('rv-encabezado__rotulo');
  });
  it('rutas con parámetro cuentan por prefijo y las pestañas sin dato no inventan conteo', () => {
    const v = pestanasDeRuta('/admin/corridas/abc');
    expect(v?.actual).toBe('/admin/corridas');
    expect(v?.pestanas.every((p) => p.conteo == null)).toBe(true);
  });
  it('no pinta nada en una página de grupo único o fuera de los grupos', () => {
    ruta = '/admin/flotas';
    expect(pagina()).not.toContain('<nav');
    ruta = '/admin';
    expect(pagina()).not.toContain('<nav');
  });
});

describe('áreas y pestañas del árbol final', () => {
  it('Integraciones y Corridas son del área Sistema (pestañas de Salud); Equipo está en el menú de la cuenta, sin área', () => {
    expect(areaDeRutaAdmin('/admin/integraciones')).toBe('Sistema');
    expect(areaDeRutaAdmin('/admin/equipo')).toBeNull();
    expect(areaDeRutaAdmin('/admin/corridas/abc')).toBe('Sistema');
  });
  it('Salud reúne sus siete pestañas', () => {
    const v = pestanasDeRuta('/admin/integraciones');
    expect(v?.pestanas.map((p) => p.nombre)).toEqual(['Estado', 'Relojes', 'Agentes', 'Corridas', 'Conexiones', 'Privacidad', 'Bitácora']);
    expect(v?.actual).toBe('/admin/integraciones');
  });
  it('Reportes une el Tablero y el Cierre del back-office con Crecimiento: el área y las tres pestañas salen de rutas.ts; la entidad es de Contabilidad', () => {
    expect(areaDeRutaAdmin('/admin/back-office')).toBe('Finanzas');
    expect(areaDeRutaAdmin('/admin/back-office/cierre')).toBe('Finanzas');
    expect(areaDeRutaAdmin('/admin/back-office/entidad')).toBe('Finanzas');
    const v = pestanasDeRuta('/admin/back-office/cierre');
    expect(v?.pestanas.map((p) => p.nombre)).toEqual(['Tablero', 'Cierre mensual', 'Adquisición']);
    expect(v?.actual).toBe('/admin/back-office/cierre');
    expect(pestanasDeRuta('/admin/back-office')?.actual).toBe('/admin/back-office');
  });
  it('Flotas (sin pestañas) y su ficha no pintan barra', () => {
    expect(pestanasDeRuta('/admin/flotas')).toBeNull();
    expect(pestanasDeRuta('/admin/flotas/xyz')).toBeNull();
  });
});

describe('conteos vivos en las pestañas', () => {
  const bandeja = (c: Record<string, number | null>) => ({ conteos: { arco: 0, corridasFallo: 0, talachas: 0, facturasProveedor: 0, ticketsAbiertos: 0, ticketsVencidos: 0, liquidacionesRevisar: 0, ...c } }) as never;
  it('Escalaciones lleva el total de la campana: 3 pendientes', () => {
    const c = conteosDePestanas(bandeja({ talachas: 2, liquidacionesRevisar: 1 }));
    expect(c['/admin/escalaciones'].conteo).toBe(3);
  });
  it('0 pendientes es un 0 leído (se mide y no hay nada) y no pide atención', () => {
    const c = conteosDePestanas(bandeja({}));
    expect(c['/admin/escalaciones']).toEqual({ conteo: 0, atencion: false });
  });
  it('lectura caída: conteo null («sin dato»), nunca 0; sin bandeja no hay conteos', () => {
    const caido = Object.fromEntries(['arco', 'corridasFallo', 'talachas', 'facturasProveedor', 'ticketsAbiertos', 'ticketsVencidos', 'liquidacionesRevisar'].map((k) => [k, null]));
    expect(conteosDePestanas(bandeja(caido))['/admin/escalaciones'].conteo).toBeNull();
    expect(conteosDePestanas(null)).toEqual({});
  });
  const cola = (c: Partial<{ pendientes: number; urgentes: number; frenaAlRunner: boolean }> = {}) => ({ pendientes: 0, urgentes: 0, frenaAlRunner: false, ...c });
  it('Aprobaciones lleva las piezas pendientes; pide atención si hay urgentes o si la bandeja ya frena al runner', () => {
    expect(conteosDePestanas(null, cola({ pendientes: 100, frenaAlRunner: true }))['/admin/aprobaciones']).toEqual({ conteo: 100, atencion: true });
    expect(conteosDePestanas(null, cola({ pendientes: 3, urgentes: 1 }))['/admin/aprobaciones']).toEqual({ conteo: 3, atencion: true });
    expect(conteosDePestanas(null, cola({ pendientes: 3 }))['/admin/aprobaciones']).toEqual({ conteo: 3, atencion: false });
    // 0 leído no es alerta aunque el runner estuviera frenado por otra razón.
    expect(conteosDePestanas(null, cola())['/admin/aprobaciones']).toEqual({ conteo: 0, atencion: false });
  });
  it('Tu turno lleva solo los envíos por aprobar: las escalaciones viven en Soporte y escalaciones, no se suman aquí', () => {
    const c = conteosDePestanas(bandeja({ talachas: 2 }), cola({ pendientes: 5 }));
    expect(c['/admin/tu-turno'].conteo).toBe(5);
    expect(c['/admin/escalaciones'].conteo).toBe(2);
    // Sin lectura de la cola, Tu turno no lleva número aunque haya escalaciones.
    expect(conteosDePestanas(bandeja({ talachas: 2 }), null)['/admin/tu-turno']).toBeUndefined();
    expect(conteosDePestanas(null, cola({ pendientes: 3, urgentes: 1 }))['/admin/tu-turno']).toEqual({ conteo: 3, atencion: true });
    expect(conteosDePestanas(bandeja({}), cola())['/admin/tu-turno']).toEqual({ conteo: 0, atencion: false });
  });
  it('se mezclan sobre las pestañas de la ruta; las demás pestañas quedan sin número', () => {
    const v = pestanasDeRuta('/admin/soporte', { '/admin/escalaciones': { conteo: 12, atencion: true } });
    const por = Object.fromEntries(v!.pestanas.map((p) => [p.nombre, p]));
    expect(por.Escalaciones.conteo).toBe(12);
    expect(por.Escalaciones.atencion).toBe(true);
    expect(por.Soporte.conteo).toBeUndefined();
  });
  it('el proveedor pinta el número de Escalaciones y NO pinta uno para una lectura caída', () => {
    ruta = '/admin/escalaciones';
    const con = renderToStaticMarkup(<ProveedorConteosPestanas valor={{ '/admin/escalaciones': { conteo: 12, atencion: true } }}><ProveedorMarcoAdmin><p>x</p></ProveedorMarcoAdmin></ProveedorConteosPestanas>);
    expect(con).toMatch(/Escalaciones[\s\S]{0,200}12/);
    const caido = renderToStaticMarkup(<ProveedorConteosPestanas valor={{ '/admin/escalaciones': { conteo: null } }}><ProveedorMarcoAdmin><p>x</p></ProveedorMarcoAdmin></ProveedorConteosPestanas>);
    expect(caido).toContain('Escalaciones');
    expect(caido).not.toMatch(/Escalaciones[\s\S]{0,200}>0</);
  });
});
