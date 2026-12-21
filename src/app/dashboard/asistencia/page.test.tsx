import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// ═══════════════════════════════════════════════════════════════════════════
// /dashboard/asistencia (Mesa de control) — CERO cobertura de la PÁGINA
// (mesa_control.ts ya tiene prueba). Tres server actions detrás de la puerta
// compartida gate(): tomar control, reescalar, cerrar con nota. Nada de esto
// marca 911 ni la aseguradora — sólo decide sobre el expediente.
// ═══════════════════════════════════════════════════════════════════════════

type Elemento = ReactElement<Record<string, unknown>>;

const dobles = vi.hoisted(() => ({
  listarMesaAsistencia: vi.fn(),
  tomarControlMesa: vi.fn(),
  resolverDesdeMesa: vi.fn(),
  reescalarDesdeMesa: vi.fn(),
  revalidatePath: vi.fn(),
}));

let sesion: { tenantId: string; rol: string; userId: string } = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };

vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => sesion }));
vi.mock('next/navigation', () => ({ redirect: (ruta: string) => { throw new Error(`REDIRECT:${ruta}`); }, useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: dobles.revalidatePath }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/mesa_control', async (importar) => ({
  ...(await importar<typeof import('@/lib/likida/mesa_control')>()),
  listarMesaAsistencia: dobles.listarMesaAsistencia,
  tomarControlMesa: dobles.tomarControlMesa,
  resolverDesdeMesa: dobles.resolverDesdeMesa,
  reescalarDesdeMesa: dobles.reescalarDesdeMesa,
}));

// El directorio y las pestañas leen por su cuenta y tienen sus propias pruebas.
vi.mock('./directorio', () => ({ DirectorioEmergencias: () => null }));
vi.mock('@/app/dashboard/agentes/piezas/pestanas', () => ({ PestanasAgente: () => null }));

import { readFileSync } from 'node:fs';
import { FormaConAviso } from '@/app/dashboard/agentes/piezas';
import { BotonAccionMesa } from './boton-accion';
import PaginaMesaControl from './page';

function formularios(nodo: ReactNode, salida: Elemento[] = []): Elemento[] {
  if (Array.isArray(nodo)) { for (const hijo of nodo) formularios(hijo, salida); return salida; }
  if (!isValidElement<Record<string, unknown>>(nodo)) return salida;
  if (nodo.type === 'form') salida.push(nodo);
  formularios(nodo.props.children as ReactNode, salida);
  // F26: el expediente y sus botones viven en el cajón de vista rápida (`?ver=`), que el esqueleto recibe por prop.
  formularios(nodo.props.vistaRapida as ReactNode, salida);
  return salida;
}
function formasConAviso(nodo: ReactNode, salida: Elemento[] = []): Elemento[] {
  if (Array.isArray(nodo)) { for (const hijo of nodo) formasConAviso(hijo, salida); return salida; }
  if (!isValidElement<Record<string, unknown>>(nodo)) return salida;
  if (nodo.type === FormaConAviso) salida.push(nodo);
  formasConAviso(nodo.props.children as ReactNode, salida);
  // F26: el expediente y sus botones viven en el cajón de vista rápida (`?ver=`), que el esqueleto recibe por prop.
  formasConAviso(nodo.props.vistaRapida as ReactNode, salida);
  return salida;
}

function botonesMesa(nodo: ReactNode, salida: Elemento[] = []): Elemento[] {
  if (Array.isArray(nodo)) { for (const hijo of nodo) botonesMesa(hijo, salida); return salida; }
  if (!isValidElement<Record<string, unknown>>(nodo)) return salida;
  if (nodo.type === BotonAccionMesa) salida.push(nodo);
  botonesMesa(nodo.props.children as ReactNode, salida);
  // F26: el expediente y sus botones viven en el cajón de vista rápida (`?ver=`), que el esqueleto recibe por prop.
  botonesMesa(nodo.props.vistaRapida as ReactNode, salida);
  return salida;
}
type Accion = (previo: unknown, fd: FormData) => Promise<{ ok?: string; error?: string } | null>;

// F26: la mesa lista en tabla y abre el expediente en el cajón de `?ver=`; las pruebas miran el expediente de `i-1`.
const SP = Promise.resolve({ ver: 'i-1' });
const fd = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };
const INC = {
  id: 'i-1', tipo: 'accidente', prioridad: 'critica', nivelEscalado: 1, operadorNombre: 'Juan',
  unidadRotulo: null, viajeFolio: null, abiertaEn: '2026-01-01T00:00:00Z', hayLesionados: false,
  soloCamara: false, descripcion: null, reconocidaEn: null, reconocidaPorNombre: null, eventos: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  sesion = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };
  dobles.listarMesaAsistencia.mockResolvedValue([]);
});

it.each(['contador', 'vendedor'])('%s no puede ver la página: redirect antes de tocar la base', async (rol) => {
  sesion = { tenantId: 't-1', rol, userId: 'u-1' };
  await expect(PaginaMesaControl({ searchParams: SP })).rejects.toThrow('REDIRECT:/dashboard');
  expect(dobles.listarMesaAsistencia).not.toHaveBeenCalled();
});

it('una lectura caída no ofrece botones de intervención — no se decide sobre lo que no se ve', async () => {
  dobles.listarMesaAsistencia.mockRejectedValueOnce(new Error('caída'));
  const pagina = await PaginaMesaControl({ searchParams: SP });
  expect(formularios(pagina)).toHaveLength(0);
  expect(botonesMesa(pagina)).toHaveLength(0);
  expect(formasConAviso(pagina)).toHaveLength(0);
});

it('tomar el control: manda tenant/usuario de la SESIÓN, id por el form', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  dobles.tomarControlMesa.mockResolvedValue({ ok: true });
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [tomarControl] = botonesMesa(pagina);
  await (tomarControl.props.accion as Accion)(null, fd({ id: 'i-1', tenantId: 'OTRO' }));
  expect(dobles.tomarControlMesa).toHaveBeenCalledWith('t-1', 'i-1', 'u-1');
  expect(dobles.revalidatePath).toHaveBeenCalledWith('/dashboard/asistencia');
});

it('A37-S16-06: si la mesa rechaza tomar el control (ya lo tiene otra persona, o falla la base), el error LLEGA a la pantalla', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  dobles.tomarControlMesa.mockResolvedValue({ error: 'Ya la tomó otra persona.' });
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [tomarControl] = botonesMesa(pagina);
  expect(await (tomarControl.props.accion as Accion)(null, fd({ id: 'i-1' }))).toEqual({ error: 'Ya la tomó otra persona.' });
});

it('A37-S16-06: lo mismo al subir de nivel', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  dobles.reescalarDesdeMesa.mockResolvedValue({ error: 'No se pudo subir el nivel.' });
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [, reescalar] = botonesMesa(pagina);
  expect(await (reescalar.props.accion as Accion)(null, fd({ id: 'i-1', nivel: '2' }))).toEqual({ error: 'No se pudo subir el nivel.' });
});

it('reescalar: manda tenant/usuario de la SESIÓN, id y nivel por el form', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  dobles.reescalarDesdeMesa.mockResolvedValue({ ok: true });
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [, reescalar] = botonesMesa(pagina);
  await (reescalar.props.accion as Accion)(null, fd({ id: 'i-1', nivel: '2', tenantId: 'OTRO' }));
  expect(dobles.reescalarDesdeMesa).toHaveBeenCalledWith('t-1', 'i-1', 'u-1', 2);
});

it('A37-S16-05: «subir de nivel» dice con texto VISIBLE que registra y no avisa a nadie', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  const html = renderToStaticMarkup((await PaginaMesaControl({ searchParams: SP })) as ReactElement);
  expect(html).toContain('Registrar nivel 2 (no avisa)');
  expect(html).not.toContain('Subir a nivel');
  expect(html).toMatch(/no manda ningún aviso/);
});

it('cerrar con nota: manda tenant/usuario de la SESIÓN, nota obligatoria por el form', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  dobles.resolverDesdeMesa.mockResolvedValue({ ok: 'Cerrada.' });
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [cerrar] = formasConAviso(pagina);
  const accion = cerrar.props.accion as (previo: unknown, fd: FormData) => Promise<{ ok?: string; error?: string }>;
  const r = await accion(null, fd({ id: 'i-1', nota: 'Se atendió, sin lesionados.', tenantId: 'OTRO' }));
  expect(dobles.resolverDesdeMesa).toHaveBeenCalledWith('t-1', 'i-1', 'u-1', 'Se atendió, sin lesionados.');
  expect(r).toEqual({ ok: 'Cerrada.' });
});

it('cerrar con nota: un error de la mesa (p. ej. sin control tomado) llega verbatim', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  dobles.resolverDesdeMesa.mockResolvedValue({ error: 'Toma el control antes de cerrar.' });
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [cerrar] = formasConAviso(pagina);
  const accion = cerrar.props.accion as (previo: unknown, fd: FormData) => Promise<{ ok?: string; error?: string }>;
  const r = await accion(null, fd({ id: 'i-1', nota: 'x' }));
  expect(r).toEqual({ error: 'Toma el control antes de cerrar.' });
});

it.each(['contador', 'vendedor'])('la puerta compartida gate() rechaza a %s en las tres acciones, aunque se invoquen directo', async (rol) => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  const pagina = await PaginaMesaControl({ searchParams: SP });
  const [tomarControl, reescalar] = botonesMesa(pagina);
  const [cerrar] = formasConAviso(pagina);
  sesion = { tenantId: 't-1', rol, userId: 'u-1' };

  expect(await (tomarControl.props.accion as Accion)(null, fd({ id: 'i-1' }))).toEqual({ error: 'Tu rol no puede intervenir desde la mesa de control.' });
  expect(await (reescalar.props.accion as Accion)(null, fd({ id: 'i-1', nivel: '2' }))).toEqual({ error: 'Tu rol no puede intervenir desde la mesa de control.' });
  const r = await (cerrar.props.accion as (previo: unknown, fd: FormData) => Promise<{ error?: string }>)(null, fd({ id: 'i-1', nota: 'x' }));

  expect(r).toEqual({ error: 'Tu rol no puede intervenir desde la mesa de control.' });
  expect(dobles.tomarControlMesa).not.toHaveBeenCalled();
  expect(dobles.reescalarDesdeMesa).not.toHaveBeenCalled();
  expect(dobles.resolverDesdeMesa).not.toHaveBeenCalled();
});

it('A37-S16-07: gate() no es una server action (ni endpoint invocable): vive a nivel de módulo, sin \'use server\'', () => {
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- lee la fuente del propio repo; la ruta es constante.
  const fuente = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8');
  expect(fuente).not.toMatch(/function gate\([^)]*\)[^{]*\{\s*'use server'/);
  expect(fuente).toMatch(/^async function gate\(/m);
});

it('sin emoji ni claves del sistema a la vista: la clase, la prioridad y los eventos salen en palabras de la oficina', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([{
    ...INC, tipo: 'emergencia_medica', prioridad: 'critica', hayLesionados: true,
    eventos: [{ tipo: 'evento_nuevo_sin_rotulo', detalle: null, creadoEn: '2026-01-01T00:00:00Z' }],
  }]);
  const html = renderToStaticMarkup((await PaginaMesaControl({ searchParams: SP })) as ReactElement);
  expect(html).toContain('Emergencia médica');
  expect(html).toContain('Con lesionados');
  expect(html).toContain('Prioridad crítica');
  expect(html).toContain('Evento nuevo sin rotulo');
  expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
  expect(html).not.toContain('emergencia_medica');
  expect(html).not.toContain('evento_nuevo_sin_rotulo');
  expect(html).not.toMatch(/prioridad critica/);
});

it('F26: la mesa lista las incidencias en tabla; el expediente (botones, cierre) solo sale con `?ver=` de una incidencia del tenant', async () => {
  dobles.listarMesaAsistencia.mockResolvedValue([INC]);
  const sinVer = await PaginaMesaControl({ searchParams: Promise.resolve({}) });
  expect(botonesMesa(sinVer)).toHaveLength(0);
  expect(renderToStaticMarkup(sinVer as ReactElement)).toContain('Vista rápida');
  const ajeno = await PaginaMesaControl({ searchParams: Promise.resolve({ ver: 'i-de-otra-flota' }) });
  expect(botonesMesa(ajeno)).toHaveLength(0);
});
