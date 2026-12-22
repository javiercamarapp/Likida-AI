import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

type Elemento = ReactElement<Record<string, unknown>>;

// ═══════════════════════════════════════════════════════════════════════════
// /dashboard/emergencias — CERO cobertura hasta esta prueba (ni componente ni
// navegador), pese a ser el directorio de vida-o-muerte que el escalamiento
// consulta (grúa, póliza de siniestros, contacto de un familiar). Las
// funciones de escritura ya están probadas (emergencias.test.ts); lo que
// falta es la PUERTA compartida `gate()` — las seis server actions deben
// rechazar un POST directo de un rol sin permiso, y ninguna debe ofrecer sus
// formularios cuando la lectura falló (capturar a ciegas invita a duplicar).
// ═══════════════════════════════════════════════════════════════════════════

const dobles = vi.hoisted(() => ({
  crearProveedorEmergencia: vi.fn(),
  borrarProveedorEmergencia: vi.fn(),
  marcarProveedorVerificado: vi.fn(),
  guardarPoliza: vi.fn(),
  crearContactoEmergencia: vi.fn(),
  borrarContactoEmergencia: vi.fn(),
  listarProveedoresEmergencia: vi.fn(),
  polizaVigenteDe: vi.fn(),
  listarContactosEmergencia: vi.fn(),
  revalidatePath: vi.fn(),
}));

let sesion: { tenantId: string; rol: string; userId: string } = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };

vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => sesion }));
vi.mock('next/navigation', () => ({ redirect: (ruta: string) => { throw new Error(`REDIRECT:${ruta}`); } }));
vi.mock('next/cache', () => ({ revalidatePath: dobles.revalidatePath }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            order: () => ({
              range: async () => ({ data: [{ id: 'op-1', nombre: 'Juan' }], error: null, count: 1 }),
            }),
          }),
        }),
      }),
    }),
  }),
}));
vi.mock('@/lib/likida/emergencias', async (importar) => ({
  ...(await importar<typeof import('@/lib/likida/emergencias')>()),
  crearProveedorEmergencia: dobles.crearProveedorEmergencia,
  borrarProveedorEmergencia: dobles.borrarProveedorEmergencia,
  marcarProveedorVerificado: dobles.marcarProveedorVerificado,
  guardarPoliza: dobles.guardarPoliza,
  crearContactoEmergencia: dobles.crearContactoEmergencia,
  borrarContactoEmergencia: dobles.borrarContactoEmergencia,
  listarProveedoresEmergencia: dobles.listarProveedoresEmergencia,
  polizaVigenteDe: dobles.polizaVigenteDe,
  listarContactosEmergencia: dobles.listarContactosEmergencia,
}));

import { FormaConAviso } from '@/app/dashboard/agentes/piezas';
import { AccionFila } from './accion-fila';
import { DirectorioEmergencias } from './directorio';
import PaginaRetirada from '../emergencias/page';

/** El directorio tal como lo monta «Asistencia y emergencias»: la flota ya resuelta por la página. */
const Directorio = () => DirectorioEmergencias({ sp: {}, tenantId: 't-1' });

/** Aplana el árbol ya renderizado a la lista, EN ORDEN, de todo elemento
 *  `<form>` nativo — cada uno lleva su `action` (la server action real,
 *  cerrada por closure) tal como React la invocaría en un submit real. */
function formularios(nodo: ReactNode, salida: Elemento[] = []): Elemento[] {
  if (Array.isArray(nodo)) { for (const hijo of nodo) formularios(hijo, salida); return salida; }
  if (!isValidElement<Record<string, unknown>>(nodo)) return salida;
  if (nodo.type === 'form') salida.push(nodo);
  formularios(nodo.props.children as ReactNode, salida);
  formularios(nodo.props.acciones as ReactNode, salida); // las formas de alta viven en el cajón del encabezado de cada tarjeta
  return salida;
}

/** Todo `<FormaConAviso>` del árbol, con su `boton` (texto estable e
 *  inequívoco: "Guardar/Reemplazar póliza", "Agregar proveedor", "Agregar
 *  contacto") y su `accion` (la server action real cerrada por closure). */
function formasConAviso(nodo: ReactNode, salida: Elemento[] = []): Elemento[] {
  if (Array.isArray(nodo)) { for (const hijo of nodo) formasConAviso(hijo, salida); return salida; }
  if (!isValidElement<Record<string, unknown>>(nodo)) return salida;
  if (nodo.type === FormaConAviso) salida.push(nodo);
  formasConAviso(nodo.props.children as ReactNode, salida);
  formasConAviso(nodo.props.acciones as ReactNode, salida); // las formas de alta viven en el cajón del encabezado de cada tarjeta
  return salida;
}

/** Las acciones de FILA (verificar, quitar): componentes `AccionFila` con la server action real en `accion`. */
function accionesFila(nodo: ReactNode, salida: Elemento[] = []): Elemento[] {
  if (Array.isArray(nodo)) { for (const hijo of nodo) accionesFila(hijo, salida); return salida; }
  if (!isValidElement<Record<string, unknown>>(nodo)) return salida;
  if (nodo.type === AccionFila) salida.push(nodo);
  accionesFila(nodo.props.children as ReactNode, salida);
  accionesFila(nodo.props.acciones as ReactNode, salida); // las formas de alta viven en el cajón del encabezado de cada tarjeta
  // Ronda 8: proveedores y contactos son TABLAS; sus acciones viven en las celdas (funciones de columna), que se evalúan fila por fila como lo haría la tabla.
  const columnas = nodo.props.columnas as Array<{ celda: (f: unknown) => ReactNode }> | undefined;
  const filas = nodo.props.filas as unknown[] | undefined;
  if (Array.isArray(columnas) && Array.isArray(filas)) for (const f of filas) for (const c of columnas) accionesFila(c.celda(f), salida);
  return salida;
}
const deFila = (pagina: ReactNode, etiqueta: string) => {
  const e = accionesFila(pagina).find((x) => x.props.etiqueta === etiqueta);
  if (!e) throw new Error(`No hay una acción de fila «${etiqueta}»`);
  return e;
};

const SP = Promise.resolve({});
const fd = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
type Accion2 = (previo: unknown, fd: FormData) => Promise<{ ok: string } | { error: string }>;
type Accion1 = (previo: unknown, fd: FormData) => Promise<{ ok: string } | { error: string }>;

beforeEach(() => {
  vi.clearAllMocks();
  sesion = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };
  dobles.listarProveedoresEmergencia.mockResolvedValue([]);
  dobles.polizaVigenteDe.mockResolvedValue(null);
  dobles.listarContactosEmergencia.mockResolvedValue([]);
});

it.each(['contador', 'vendedor'])('la ruta retirada no deja pasar a %s: redirect al inicio', async (rol) => {
  sesion = { tenantId: 't-1', rol, userId: 'u-1' };
  await expect(PaginaRetirada({ searchParams: SP })).rejects.toThrow(/^REDIRECT:\/dashboard$/);
});

it.each(['flota_admin', 'superadmin', 'encargado'])('la ruta retirada lleva a %s a «Asistencia y emergencias», con su contexto', async (rol) => {
  sesion = { tenantId: 't-1', rol, userId: 'u-1' };
  await expect(PaginaRetirada({ searchParams: Promise.resolve({ tenant: 't-1', abrir: 'poliza' }) })).rejects.toThrow('REDIRECT:/dashboard/asistencia?tenant=t-1&abrir=poliza#directorio');
  await expect(PaginaRetirada({ searchParams: Promise.resolve({ abrir: '//malo' }) })).rejects.toThrow(/^REDIRECT:\/dashboard\/asistencia#directorio$/);
});

it('una lectura caída no ofrece los formularios — capturar a ciegas invita a duplicar', async () => {
  dobles.listarProveedoresEmergencia.mockRejectedValueOnce(new Error('caída'));
  const pagina = await Directorio();
  expect(formularios(pagina)).toHaveLength(0);
  expect(accionesFila(pagina)).toHaveLength(0);
});

/** Distingue las tres `<FormaConAviso>` por su texto de botón, que es
 *  ESTABLE e inequívoco sin importar cuántos proveedores/contactos existan. */
function accionDelBoton(pagina: ReactNode, patron: RegExp): Accion1 {
  const forma = formasConAviso(pagina).find((f) => patron.test(String(f.props.boton)));
  if (!forma) throw new Error(`No se encontró un FormaConAviso con botón que matchee ${patron}`);
  return forma.props.accion as Accion1;
}

it('alta de proveedor: manda el tenant de la SESIÓN, ignora el del form', async () => {
  dobles.crearProveedorEmergencia.mockResolvedValue(undefined);
  const pagina = await Directorio();
  const accion = accionDelBoton(pagina, /Agregar proveedor/);
  const r = await accion(null, fd({
    tipo: 'grua', nombre: 'Grúas García', telefono: '3312345678', tenantId: 'OTRO',
  }));
  expect(dobles.crearProveedorEmergencia).toHaveBeenCalledWith('t-1', expect.objectContaining({
    tipo: 'grua', nombre: 'Grúas García', telefono: '3312345678',
  }));
  expect(r).toEqual(expect.objectContaining({ ok: expect.stringContaining('sin confirmar') }));
  expect(dobles.revalidatePath).toHaveBeenCalledWith('/dashboard/asistencia');
});

it('guardar póliza: manda el tenant de la SESIÓN, no el del form', async () => {
  dobles.guardarPoliza.mockResolvedValue(undefined);
  const pagina = await Directorio();
  const accion = accionDelBoton(pagina, /póliza/i);
  const r = await accion(null, fd({
    aseguradora: 'GNP', numeroPoliza: 'P-1', telefonoSiniestros: '8009999999', tenantId: 'OTRO',
  }));
  expect(dobles.guardarPoliza).toHaveBeenCalledWith('t-1', expect.objectContaining({ aseguradora: 'GNP', numeroPoliza: 'P-1' }));
  expect(r).toEqual(expect.objectContaining({ ok: expect.stringContaining('escalamiento') }));
});

it('verificar proveedor: el botón "Verificado" invoca marcarProveedorVerificado con el userId de la SESIÓN', async () => {
  dobles.listarProveedoresEmergencia.mockResolvedValue([
    { id: 'p-1', tipo: 'grua', nombre: 'Grúas García', telefono: '1', radioKm: null, verificadoEn: null, lat: null, lng: null, notas: null },
  ]);
  dobles.marcarProveedorVerificado.mockResolvedValue(undefined);
  const pagina = await Directorio();
  const verificar = deFila(pagina, 'Verificado').props.accion as Accion2;
  const r = await verificar(null, fd({ id: 'p-1', userId: 'OTRO-USUARIO' }));
  expect(dobles.marcarProveedorVerificado).toHaveBeenCalledWith('t-1', 'p-1', 'u-1');
  expect(dobles.revalidatePath).toHaveBeenCalledWith('/dashboard/asistencia');
  expect(r).toEqual({ ok: expect.stringContaining('verificado') });
});

it('borrar proveedor: id viaja por el form, tenant por la sesión', async () => {
  dobles.listarProveedoresEmergencia.mockResolvedValue([
    { id: 'p-1', tipo: 'grua', nombre: 'Grúas García', telefono: '1', radioKm: null, verificadoEn: '2026-01-01T00:00:00Z', lat: null, lng: null, notas: null },
  ]);
  dobles.borrarProveedorEmergencia.mockResolvedValue(undefined);
  const pagina = await Directorio();
  // Ya verificado: no hay acción de "verificar", solo la de quitar.
  expect(accionesFila(pagina).map((x) => x.props.etiqueta)).toEqual(['Quitar']);
  const borrar = deFila(pagina, 'Quitar').props.accion as Accion2;
  const r = await borrar(null, fd({ id: 'p-1' }));
  expect(dobles.borrarProveedorEmergencia).toHaveBeenCalledWith('t-1', 'p-1');
  expect(r).toEqual({ ok: expect.stringContaining('quitado') });
});

// ── SEGURIDAD: antes, verificar y quitar devolvían `void` y se tragaban el error; quitar salía de un clic ────────────────────────
it('un fallo al verificar, quitar un proveedor o quitar un contacto LLEGA a la pantalla (antes se tragaba)', async () => {
  dobles.listarProveedoresEmergencia.mockResolvedValue([
    { id: 'p-1', tipo: 'grua', nombre: 'G', telefono: '1', radioKm: null, verificadoEn: null, lat: null, lng: null, notas: null },
  ]);
  dobles.listarContactosEmergencia.mockResolvedValue([
    { id: 'c-1', operadorId: 'op-1', operadorNombre: 'Juan', nombre: 'Ana', telefono: '1', parentesco: null, avisarSiLesionados: false },
  ]);
  dobles.marcarProveedorVerificado.mockRejectedValue(new Error('la base no contestó'));
  dobles.borrarProveedorEmergencia.mockRejectedValue(new Error('la base no contestó'));
  dobles.borrarContactoEmergencia.mockRejectedValue(new Error('la base no contestó'));
  const pagina = await Directorio();
  const quitar = accionesFila(pagina).filter((x) => x.props.etiqueta === 'Quitar');
  expect(quitar).toHaveLength(2);
  for (const a of [deFila(pagina, 'Verificado'), ...quitar]) {
    const r = await (a.props.accion as Accion2)(null, fd({ id: 'x' }));
    expect(r).toHaveProperty('error');
    expect((r as { error: string }).error).not.toBe('');
  }
  expect(dobles.revalidatePath).not.toHaveBeenCalled();
});

it('quitar un proveedor o un contacto pide confirmación con su alcance; verificar (que no corta nada) no', async () => {
  dobles.listarProveedoresEmergencia.mockResolvedValue([
    { id: 'p-1', tipo: 'grua', nombre: 'Grúas García', telefono: '1', radioKm: null, verificadoEn: null, lat: null, lng: null, notas: null },
  ]);
  dobles.listarContactosEmergencia.mockResolvedValue([
    { id: 'c-1', operadorId: 'op-1', operadorNombre: 'Juan', nombre: 'Ana', telefono: '1', parentesco: null, avisarSiLesionados: true },
  ]);
  const pagina = await Directorio();
  const quitar = accionesFila(pagina).filter((x) => x.props.etiqueta === 'Quitar');
  expect(quitar).toHaveLength(2);
  for (const q of quitar) {
    const c = q.props.confirmar as { titulo: string; descripcion: string; etiquetaConfirmar: string };
    expect(c.titulo).toMatch(/Quitar a /);
    expect(c.descripcion.length).toBeGreaterThan(40);
    expect(q.props.tono).toBe('peligro');
  }
  expect(deFila(pagina, 'Verificado').props.confirmar).toBeUndefined();
});

it('alta de contacto: manda el tenant de la SESIÓN', async () => {
  dobles.crearContactoEmergencia.mockResolvedValue(undefined);
  const pagina = await Directorio();
  const accion = accionDelBoton(pagina, /Agregar contacto/);
  const r = await accion(null, fd({
    operadorId: 'op-1', nombre: 'Ana', telefono: '3312345678', avisarSiLesionados: 'si', tenantId: 'OTRO',
  }));
  expect(dobles.crearContactoEmergencia).toHaveBeenCalledWith('t-1', expect.objectContaining({ operadorId: 'op-1', avisarSiLesionados: true }));
  expect(r).toEqual({ ok: 'Contacto guardado.' });
});

it('borrar contacto: id viaja por el form, tenant por la sesión', async () => {
  dobles.listarContactosEmergencia.mockResolvedValue([
    { id: 'c-1', operadorId: 'op-1', operadorNombre: 'Juan', nombre: 'Ana', telefono: '1', parentesco: null, avisarSiLesionados: false },
  ]);
  dobles.borrarContactoEmergencia.mockResolvedValue(undefined);
  const pagina = await Directorio();
  const borrarContacto = deFila(pagina, 'Quitar').props.accion as Accion2;
  const r = await borrarContacto(null, fd({ id: 'c-1' }));
  expect(dobles.borrarContactoEmergencia).toHaveBeenCalledWith('t-1', 'c-1');
  expect(r).toEqual({ ok: 'Contacto quitado.' });
});

it.each(['contador', 'vendedor'])('la puerta compartida `gate()` rechaza a %s en las seis acciones, aunque se invoquen directo', async (rol) => {
  dobles.listarProveedoresEmergencia.mockResolvedValue([
    { id: 'p-1', tipo: 'grua', nombre: 'G', telefono: '1', radioKm: null, verificadoEn: null, lat: null, lng: null, notas: null },
  ]);
  dobles.listarContactosEmergencia.mockResolvedValue([
    { id: 'c-1', operadorId: 'op-1', operadorNombre: 'Juan', nombre: 'Ana', telefono: '1', parentesco: null, avisarSiLesionados: false },
  ]);
  const pagina = await Directorio();
  const verificar = deFila(pagina, 'Verificado').props.accion as Accion2;
  const [borrarProv, borrarCont] = accionesFila(pagina).filter((x) => x.props.etiqueta === 'Quitar').map((x) => x.props.accion as Accion2);
  const altaProveedor = accionDelBoton(pagina, /Agregar proveedor/);
  const guardarPolizaAction = accionDelBoton(pagina, /póliza/i);

  sesion = { tenantId: 't-1', rol, userId: 'u-1' };

  expect(await altaProveedor(null, fd({ tipo: 'grua', nombre: 'x', telefono: '1' })))
    .toEqual({ error: 'Tu rol no puede editar el directorio de emergencia.' });
  expect(await guardarPolizaAction(null, fd({ aseguradora: 'x', numeroPoliza: 'x', telefonoSiniestros: 'x' })))
    .toEqual({ error: 'Tu rol no puede editar el directorio de emergencia.' });
  const rechazo = { error: 'Tu rol no puede editar el directorio de emergencia.' };
  expect(await verificar(null, fd({ id: 'p-1' }))).toEqual(rechazo);
  expect(await borrarProv(null, fd({ id: 'p-1' }))).toEqual(rechazo);
  expect(await borrarCont(null, fd({ id: 'c-1' }))).toEqual(rechazo);
  expect(dobles.crearProveedorEmergencia).not.toHaveBeenCalled();
  expect(dobles.guardarPoliza).not.toHaveBeenCalled();
  expect(dobles.marcarProveedorVerificado).not.toHaveBeenCalled();
  expect(dobles.borrarProveedorEmergencia).not.toHaveBeenCalled();
  expect(dobles.borrarContactoEmergencia).not.toHaveBeenCalled();
});

it('con el directorio vacío, la frase lo dice y no hay cifras en cero', async () => {
  const html = renderToStaticMarkup(await Directorio() as Elemento);
  expect(html).toContain('Aún no hay póliza, grúas ni contactos de emergencia; agrega el primero.');
  expect(html).not.toContain('class="kpi');
});
