import { describe, expect, it } from 'vitest';
import { conteosDePestanas } from './conteos-pestanas';
import { SECCIONES } from './rutas';

/** La sección y la entrada del menú a la que pertenece una dirección (la propia o la de una de sus pestañas). */
function lugar(href: string) {
  for (const s of SECCIONES) for (const it of s.items) {
    if (it.href === href || it.pestanas?.some((p) => p.href === href)) return { seccion: s, entrada: it };
  }
  return null;
}
const pestanas = (href: string) => lugar(href)?.entrada.pestanas?.map((p) => p.nombre);

describe('áreas y pestañas del árbol de /admin', () => {
  it('Integraciones, Corridas, Agentes y Consumo son del área Sistema; Equipo está en el menú de la cuenta, sin área', () => {
    for (const h of ['/admin/integraciones', '/admin/corridas', '/admin/agentes', '/admin/consumo']) expect(lugar(h)?.seccion.titulo, h).toBe('Sistema');
    expect(lugar('/admin/equipo')).toBeNull();
    expect(lugar('/admin')).toBeNull();
  });
  it('Salud reúne sus siete pestañas', () => {
    expect(pestanas('/admin/integraciones')).toEqual(['Estado', 'Relojes', 'Agentes', 'Corridas', 'Conexiones', 'Privacidad', 'Bitácora']);
  });
  it('Reportes une la Actualización a inversionistas y el Cierre con Crecimiento; la entidad también es de Finanzas', () => {
    for (const h of ['/admin/back-office', '/admin/back-office/cierre', '/admin/back-office/entidad']) expect(lugar(h)?.seccion.titulo, h).toBe('Finanzas');
    expect(pestanas('/admin/back-office/cierre')).toEqual(['Cierre mensual', 'Actualización a inversionistas', 'Adquisición de clientes']);
  });
  it('Flotas no tiene pestañas hermanas', () => {
    expect(pestanas('/admin/flotas') ?? []).toHaveLength(0);
  });
});

describe('conteos vivos del menú', () => {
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
  it('Tu turno (oculta) ya no lleva número: la cola se cuenta una sola vez, en Aprobaciones, sin sumar escalaciones', () => {
    const c = conteosDePestanas(bandeja({ talachas: 2 }), cola({ pendientes: 5 }));
    expect(c['/admin/aprobaciones'].conteo).toBe(5);
    expect(c['/admin/tu-turno']).toBeUndefined();
    expect(c['/admin/escalaciones'].conteo).toBe(2);
    // Sin lectura de la cola, Aprobaciones no lleva número aunque haya escalaciones.
    expect(conteosDePestanas(bandeja({ talachas: 2 }), null)['/admin/aprobaciones']).toBeUndefined();
  });
});
