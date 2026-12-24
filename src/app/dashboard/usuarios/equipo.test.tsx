import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DecidirIntegraciones, Equipo, type PersonaEquipo } from './equipo';
import { ROLES_INVITABLES, OPCION_NOMINA } from '@/lib/auth/invitar';

// EQUIPO Y USUARIOS, PROBADA SOBRE EL RENDER. Lo que se fija: administrar es CONTROL y solo se ofrece a quien puede; lo que no se pudo
// leer dice «sin dato» (nunca «sin activar» ni «nunca ha entrado»); y una lectura caída no se pinta como equipo vacío.

const accion = async () => null;
const acciones = { invitar: accion, cambiarRol: accion, darDeBaja: accion, reactivar: accion, reenviarAcceso: accion, cerrarSesiones: accion };

const persona = (o: Partial<PersonaEquipo> = {}): PersonaEquipo => ({
  id: 'u-1', nombre: 'Ana Ruiz', email: 'ana@flota.mx', rol: 'contador', rolNombre: 'Contador', telefono: '524771234567', estado: 'activa',
  acceso: { ultimo: '20 dic 2026, 09:10', dosPasos: true }, esYo: false, ...o,
});
const pintar = (p: Partial<Parameters<typeof Equipo>[0]> = {}) => renderToStaticMarkup(
  <Equipo titulo="Equipo y usuarios" sub="" personas={[persona()]} puedeAdministrar roles={ROLES_INVITABLES} rolesInvitar={ROLES_INVITABLES} acciones={acciones} {...p} />,
);
const tabla = (html: string) => html.match(/<tbody>[\s\S]*?<\/tbody>/)![0];

describe('quién administra', () => {
  it('con permiso hay «Invitar persona» y la ficha ofrece rol, baja, reenvío y cierre de sesiones', () => {
    const html = pintar({ abrir: 'u-1' });
    expect(html).toContain('Invitar persona');
    for (const texto of ['Guardar rol', 'Dar de baja', 'Reenviar acceso', 'Cerrar sus sesiones']) expect(html).toContain(texto);
  });

  it('sin permiso no se ofrece ninguna acción y se dice por qué', () => {
    const html = pintar({ puedeAdministrar: false, abrir: 'u-1' });
    for (const texto of ['Invitar persona', 'Guardar rol', 'Dar de baja', 'Reenviar acceso', 'Cerrar sus sesiones']) expect(html).not.toContain(texto);
    expect(html).toContain('decisión del dueño de la flota');
  });

  it('una cuenta bloqueada (la propia, una de Likida) dice el motivo y no ofrece acciones', () => {
    const html = pintar({ personas: [persona({ esYo: true, bloqueo: 'Tu propia cuenta la administra otro dueño.' })], abrir: 'u-1' });
    expect(html).toContain('la administra otro dueño');
    expect(html).toContain('(tú)');
    for (const texto of ['Guardar rol', 'Dar de baja', 'Cerrar sus sesiones']) expect(html).not.toContain(texto);
  });

  it('una cuenta de baja sigue en la lista y solo ofrece reactivar', () => {
    const html = pintar({ personas: [persona({ estado: 'baja', bajaDesde: '15 oct 2026' })], abrir: 'u-1' });
    expect(tabla(html)).toContain('De baja');
    expect(html).toContain('15 oct 2026');
    expect(html).toContain('Reactivar');
    for (const texto of ['Guardar rol', 'Reenviar acceso', 'Cerrar sus sesiones']) expect(html).not.toContain(texto);
  });

  it('el personal de Likida solo tiene baja: ni cambio de rol, ni reenvío, ni cierre de sesiones', () => {
    const html = pintar({ personas: [persona({ rol: 'vendedor', rolNombre: 'Vendedor', soloAcceso: true })], abrir: 'u-1' });
    expect(html).toContain('Dar de baja');
    for (const texto of ['Guardar rol', 'Reenviar acceso', 'Cerrar sus sesiones']) expect(html).not.toContain(texto);
  });
});

describe('la tabla dice la verdad de cada renglón', () => {
  it('sin nombre cae al correo', () => {
    expect(tabla(pintar({ personas: [persona({ nombre: null })] }))).toContain('ana@flota.mx');
  });

  it('acceso sin leer = «sin dato» en las dos columnas, nunca «Sin activar» ni «Nunca ha entrado»', () => {
    const t = tabla(pintar({ personas: [persona({ acceso: null })] }));
    expect(t.match(/sin dato/g)).toHaveLength(2);
    expect(t).not.toContain('Sin activar');
    expect(t).not.toContain('Nunca ha entrado');
  });

  it('acceso leído: dos pasos sin activar y nunca ha entrado son datos medidos', () => {
    const t = tabla(pintar({ personas: [persona({ acceso: { ultimo: null, dosPasos: false } })] }));
    expect(t).toContain('Sin activar');
    expect(t).toContain('Nunca ha entrado');
  });

  it('último acceso medido pero dos pasos sin leer: cada columna por su lado', () => {
    const t = tabla(pintar({ personas: [persona({ acceso: { ultimo: '20 dic 2026, 09:10', dosPasos: null } })] }));
    expect(t).toContain('20 dic 2026, 09:10');
    expect(t.match(/sin dato/g)).toHaveLength(1);
  });
});

describe('roles', () => {
  it('explica cada rol con su línea y no ofrece superadmin', () => {
    const html = pintar();
    expect(html).toContain('No ve un peso');
    expect(html).toContain('No despacha viajes');
    expect(html).not.toContain('value="superadmin"');
  });

  it('el selector de la ficha refleja el rol REAL aunque no esté entre los asignables', () => {
    const html = pintar({ personas: [persona({ rol: 'nomina', rolNombre: 'Nómina y RH' })], abrir: 'u-1' });
    expect(html).toContain('<option value="nomina" selected="">Nómina y RH</option>');
  });

  it('los roles de agente se ofrecen solo si la página los pasa', () => {
    expect(pintar()).not.toContain('Nómina y RH');
    expect(pintar({ rolesInvitar: [...ROLES_INVITABLES, OPCION_NOMINA] })).toContain('Nómina y RH');
  });
});

describe('lectura caída no es equipo vacío', () => {
  it('null dice que no se pudo leer y no ofrece invitar', () => {
    const html = pintar({ personas: null });
    expect(html).toContain('No se pudo cargar el equipo');
    expect(html).not.toContain('Sin personas con acceso');
    expect(html).not.toContain('Invitar persona');
  });

  it('el vacío real sí lo dice y deja invitar', () => {
    const html = pintar({ personas: [] });
    expect(html).toContain('Sin personas con acceso');
    expect(html).toContain('Invitar persona');
  });
});

describe('F41/F91: decidir sobre lo que sigue en uso', () => {
  it('enseña cada integración con su último uso, nada viene marcado y la forma manda qué lista se vio', () => {
    const html = renderToStaticMarkup(
      <DecidirIntegraciones accion={() => {}} campos={null} etiqueta="Confirmar la baja" pendiente={false}
        t={((k: string, v?: Record<string, unknown>) => `${k} ${Object.values(v ?? {}).join(' ')}`) as never}
        lista={[
          { id: 'llave:k1', tipo: 'llave', tenantId: 't', nombre: 'TMS', flota: null, ultimoUsoEn: '2026-12-20T18:00:00Z' },
          { id: 'gps:t', tipo: 'gps', tenantId: 't', nombre: null, flota: 'Flota sintética', ultimoUsoEn: null },
        ]} />,
    );
    expect(html).toContain('cta.eq.int_llave TMS');
    expect(html).toMatch(/cta\.eq\.int_uso [^<]*2026/);
    expect(html).toContain('Flota sintética');
    expect(html).toContain('cta.eq.int_sin_uso');
    expect(html).not.toContain('checked');
    for (const id of ['llave:k1', 'gps:t']) expect(html.match(new RegExp(`value="${id}"`, 'g'))).toHaveLength(2);
  });
});
