import { beforeEach, expect, it, vi } from 'vitest';

// La bandeja vieja redirige a la pantalla nueva; sus acciones viven en `agentes/carta-porte/acciones-documentos.ts` y sus lecturas en `lecturas.ts`. Cada server action RE-RESUELVE la sesión y exige el área (la forma de la página no es
// una puerta), usa el tenant y el usuario de la SESIÓN —jamás los de la forma— y no se traga un error de lectura.
const dobles = vi.hoisted(() => ({
  revalidatePath: vi.fn(), rateLimit: vi.fn(async () => true),
  recibirDocumento: vi.fn(), procesarDocumento: vi.fn(),
}));
let sesion: { tenantId: string; rol: string; userId: string } = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };

vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => sesion }));
vi.mock('next/navigation', () => ({ redirect: (r: string) => { throw new Error(`REDIRECT:${r}`); } }));
vi.mock('next/cache', () => ({ revalidatePath: dobles.revalidatePath }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: dobles.rateLimit }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/carta_porte_docs/repo', async () => (await import('@/lib/likida/carta_porte_docs/repo_falso.fixture')).api);
vi.mock('@/lib/likida/carta_porte_docs/servicio', async (orig) => ({
  ...(await orig<typeof import('@/lib/likida/carta_porte_docs/servicio')>()),
  recibirDocumento: dobles.recibirDocumento, procesarDocumento: dobles.procesarDocumento,
}));

import { estado, reset } from '@/lib/likida/carta_porte_docs/repo_falso.fixture';
import * as repo from '@/lib/likida/carta_porte_docs/repo';
import PaginaDocumentos from './page';
import { accionesDeDocumentos } from '../../agentes/carta-porte/acciones-documentos';
import { leerAjustesCp, leerDocumentosCp } from '../../agentes/carta-porte/lecturas';

const fd = (c: Record<string, string | File>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };
const U = '11111111-1111-4111-8111-111111111111';
const acciones = () => accionesDeDocumentos({}, 't-1');

beforeEach(() => {
  vi.clearAllMocks(); reset();
  sesion = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };
  dobles.rateLimit.mockResolvedValue(true);
  dobles.recibirDocumento.mockResolvedValue({ ok: true, documentoId: U, duplicado: false, estado: 'recibido', formato: 'pdf_texto' });
  dobles.procesarDocumento.mockResolvedValue({ ok: true, estado: 'por_revisar', origen: 'llm', nivel: 1, costoUsd: 0, listoParaAprobar: true });
  process.env.RESEND_EMAIL_DOMAIN = 'mail.likida.test';
});

it.each(['contador', 'vendedor'])('%s no puede ver la página: redirect antes de leer nada', async (rol) => {
  sesion = { ...sesion, rol };
  await expect(PaginaDocumentos({ searchParams: Promise.resolve({}) })).rejects.toThrow('REDIRECT:/dashboard');
  expect(estado.llamadas).toEqual([]);
});

it('la liga vieja conserva la flota y abre la pestaña donde vive hoy ese envío', async () => {
  const ir = (sp: Record<string, string>) => PaginaDocumentos({ searchParams: Promise.resolve(sp) });
  await expect(ir({ tenant: 'abc', envio: 'rechazado_tms' })).rejects.toThrow(/^REDIRECT:\/dashboard\/agentes\/carta-porte\?(?=.*tenant=abc)(?=.*tab=fallidas)/);
  await expect(ir({ envio: 'en_curso' })).rejects.toThrow(/(?=.*tab=listas)(?=.*envio=en_curso)/);
  await expect(ir({ mios: '1' })).rejects.toThrow(/(?=.*tab=por-revisar)(?=.*mios=1)/);
});

it('una lectura caída es `null` (nunca una bandeja vacía)', async () => {
  const roto = vi.spyOn(repo, 'listarDocumentos').mockRejectedValue(new Error('base caída'));
  expect(await leerDocumentosCp('t-1', 'por-revisar')).toBeNull();
  roto.mockRestore();
  const caido = vi.spyOn(repo, 'buzonDeFlota').mockRejectedValueOnce(new Error('base caída'));
  expect(await leerAjustesCp('t-1')).toBeNull();
  caido.mockRestore();
});

it('los ajustes traen el buzón con su dirección', async () => {
  await repo.crearBuzon('t-1', 'abcdefghjkmnpqrstvwxyz23');
  expect((await leerAjustesCp('t-1'))?.buzon).toMatchObject({ direccion: 'cp-abcdefghjkmnpqrstvwxyz23@mail.likida.test', activo: true });
});

/** Siembra `n` documentos del tenant con el estado y el día dados (el más viejo primero en el reloj: `i` crece hacia atrás). */
async function sembrar(n: number, estadoDoc: 'aprobado' | 'por_revisar' | 'fallido', desdeIndice: number, hoy = Date.now()) {
  const base = await repo.insertarDocumento('t-1', {
    id: U, canal: 'manual', formato: 'pdf_texto', nombreArchivo: 'base.pdf', mime: 'application/pdf', bytes: 1, sha256: 'h-base', storageRuta: 't-1/x',
    clienteId: null, remitente: null, asunto: null, remitenteReconocido: null, retenerHasta: '2030-01-01',
  } as never);
  estado.docs.delete(U);
  for (let i = 0; i < n; i++) {
    const id = `00000000-0000-4000-8000-${String(desdeIndice + i).padStart(12, '0')}`;
    estado.docs.set(id, { ...base.documento, id, sha256: `h-${id}`, estado: estadoDoc, createdAt: new Date(hoy - (desdeIndice + i) * 60_000).toISOString() });
  }
}

it('A37-A3-14 / A37-S16-02: un por_revisar viejo no se pierde detrás de los aprobados recientes, y los conteos son los de la base', async () => {
  await sembrar(204, 'aprobado', 1);
  await sembrar(1, 'por_revisar', 5000);
  await sembrar(1, 'fallido', 6000);
  const r = (await leerDocumentosCp('t-1', 'por-revisar'))!;
  expect(r.filas.map((f) => f.estado)).toEqual(['por_revisar']);
  expect(r.conteos).toEqual({ 'por-revisar': 1, listas: 204, fallidas: 1 });
  expect((await leerDocumentosCp('t-1', 'fallidas'))!.filas.map((f) => f.estado)).toEqual(['fallido']);
});

it('otra flota no ve estos documentos', async () => {
  await sembrar(3, 'por_revisar', 1);
  expect((await leerDocumentosCp('t-2', 'por-revisar'))!.filas).toEqual([]);
});

it('el aprobado que el TMS rechazó sale de Listas y entra a Fallidas', async () => {
  await sembrar(2, 'aprobado', 1);
  const id = '00000000-0000-4000-8000-000000000001';
  const a = vi.spyOn(repo, 'enviosEnEstado').mockImplementation(async (_t: string, e: string) => (e === 'rechazado_tms' ? { total: 1, documentoIds: [id] } : { total: 0, documentoIds: [] }));
  const b = vi.spyOn(repo, 'estadoEnvioPorDocumento').mockResolvedValue({ [id]: 'rechazado_tms' });
  const listas = (await leerDocumentosCp('t-1', 'listas'))!;
  expect(listas.filas.map((f) => f.id)).not.toContain(id);
  expect(listas.conteos).toMatchObject({ listas: 1, fallidas: 1 });
  expect((await leerDocumentosCp('t-1', 'fallidas'))!.filas.map((f) => f.id)).toEqual([id]);
  a.mockRestore(); b.mockRestore();
});

it('subir: usa el tenant y el usuario de la SESIÓN (no los de la forma), lee el documento y avisa', async () => {
  const a = acciones();
  const r = await a.subir(null, fd({ archivo: new File([new Uint8Array([1, 2, 3])], 'orden.pdf'), clienteId: U, tenantId: 'OTRO', userId: 'OTRO-U' }));
  expect(dobles.recibirDocumento).toHaveBeenCalledWith('t-1', expect.objectContaining({ canal: 'manual', nombre: 'orden.pdf', clienteId: U, actorId: 'u-1' }));
  expect(dobles.procesarDocumento).toHaveBeenCalledWith('t-1', U, {});
  expect(r).toMatchObject({ ok: true });
  expect(dobles.revalidatePath).toHaveBeenCalledWith('/dashboard/agentes/carta-porte');
});

it('subir: un cliente que no es uuid se ignora; sin archivo, vacío o pesado se rechaza ANTES de tocar nada', async () => {
  const a = acciones();
  await a.subir(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf'), clienteId: "'; drop table--" }));
  expect(dobles.recibirDocumento).toHaveBeenCalledWith('t-1', expect.objectContaining({ clienteId: null }));
  dobles.recibirDocumento.mockClear();
  expect(await a.subir(null, fd({ clienteId: '' }))).toMatchObject({ ok: false, error: 'Elige un archivo.' });
  expect(await a.subir(null, fd({ archivo: new File([], 'vacio.pdf') }))).toMatchObject({ ok: false, error: 'Elige un archivo.' });
  expect(await a.subir(null, fd({ archivo: new File([new Uint8Array(9 * 1024 * 1024 + 1)], 'gigante.pdf') }))).toMatchObject({ ok: false, error: expect.stringMatching(/9 MB/) });
  expect(dobles.recibirDocumento).not.toHaveBeenCalled();
});

it('subir: el mismo archivo no se duplica ni se vuelve a leer; un rechazo del servicio llega verbatim', async () => {
  const a = acciones();
  dobles.recibirDocumento.mockResolvedValueOnce({ ok: true, documentoId: U, duplicado: true, estado: 'por_revisar', formato: 'pdf_texto' });
  expect(await a.subir(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf') }))).toMatchObject({ ok: true, mensaje: expect.stringMatching(/no se duplicó/) });
  expect(dobles.procesarDocumento).not.toHaveBeenCalled();
  dobles.recibirDocumento.mockResolvedValueOnce({ ok: false, motivo: 'formato', mensaje: 'El archivo está vacío.' });
  expect(await a.subir(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf') }))).toEqual({ ok: false, error: 'El archivo está vacío.' });
});

it('subir: si guarda pero no puede leer, lo dice y el documento queda en la bandeja', async () => {
  dobles.procesarDocumento.mockResolvedValueOnce({ ok: false, motivo: 'presupuesto', mensaje: 'El presupuesto de IA de hoy se agotó.', permanente: false });
  const r = await acciones().subir(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf') }));
  expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Se guardó, pero no se pudo leer: El presupuesto/) });
});

it('subir: el límite de ritmo se aplica por flota', async () => {
  dobles.rateLimit.mockResolvedValueOnce(false);
  const r = await acciones().subir(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf') }));
  expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Demasiados/) });
  expect(dobles.rateLimit).toHaveBeenCalledWith('cp-docs-subir:t-1', 30, 60_000);
  expect(dobles.recibirDocumento).not.toHaveBeenCalled();
});

it.each(['contador', 'vendedor'])('TODAS las acciones rechazan a %s aunque se invoquen directo', async (rol) => {
  const a = acciones();
  sesion = { ...sesion, rol };
  for (const [nombre, accion] of Object.entries(a)) {
    const r = await accion(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf'), documentoId: U, nombre: 'x', formato: 'csv', config: '{}', id: U, perfilId: U, version: '1' }));
    expect(r, nombre).toEqual({ ok: false, error: 'Tu rol no puede administrar los documentos de Carta Porte.' });
  }
  expect(dobles.recibirDocumento).not.toHaveBeenCalled();
  expect(estado.buzones.size).toBe(0);
});

// A37-S16-03: configurar el buzón, los formatos de exportación y la versión del perfil es de quien administra la cuenta.
it('A37-S16-03: el encargado sube y lee documentos, pero NO configura (cinco acciones de configuración rechazadas)', async () => {
  await repo.crearBuzon('t-1', 'abcdefghjkmnpqrstvwxyz23');
  await repo.guardarExportConfig('t-1', { nombre: 'Cliente demo', formato: 'csv', config: { columnas: [{ encabezado: 'Folio', campo: 'folio_cliente' }] } });
  const a = acciones();
  sesion = { ...sesion, rol: 'encargado' };
  const forma = fd({ remitentes: '', nombre: 'x', formato: 'csv', config: JSON.stringify({ columnas: [{ encabezado: 'Folio', campo: 'folio_cliente' }] }), id: estado.exportConfigs[0].id, perfilId: U, version: '1' });
  for (const nombre of ['activarBuzon', 'guardarRemitentes', 'guardarExport', 'borrarExport', 'volverVersion'] as const) {
    expect(await a[nombre](null, forma), nombre).toEqual({ ok: false, error: 'Configurar los documentos de Carta Porte es del dueño de la flota.' });
  }
  expect(estado.exportConfigs).toHaveLength(1);
  expect(estado.buzones.get('t-1')!.remitentesPermitidos).toEqual([]);
  // Lo operativo sigue abierto al encargado.
  expect(await a.subir(null, fd({ archivo: new File([new Uint8Array([1])], 'a.pdf') }))).toMatchObject({ ok: true });
});

it('procesar: solo documentos de LA flota y con uuid', async () => {
  const a = acciones();
  expect(await a.procesar(null, fd({ documentoId: 'no-uuid' }))).toMatchObject({ ok: false });
  expect(await a.procesar(null, fd({ documentoId: U }))).toMatchObject({ ok: false, error: 'Ese documento no está en tu flota.' });
  expect(dobles.procesarDocumento).not.toHaveBeenCalled();
});

it('activar el buzón crea UNO por flota (idempotente) con un token del alfabeto de la casa', async () => {
  const a = acciones();
  await a.activarBuzon(null, fd({}));
  await a.activarBuzon(null, fd({}));
  expect(estado.buzones.size).toBe(1);
  expect(estado.buzones.get('t-1')!.token).toMatch(/^[abcdefghjkmnpqrstvwxyz2-9]{24}$/);
});

it('remitentes: se normalizan, se quitan duplicados y se validan', async () => {
  await repo.crearBuzon('t-1', 'abcdefghjkmnpqrstvwxyz23');
  const a = acciones();
  expect(await a.guardarRemitentes(null, fd({ remitentes: 'Ana@Cliente.com\n@cliente.com\ncliente.com\nana@cliente.com\n' }))).toMatchObject({ ok: true });
  expect(estado.buzones.get('t-1')!.remitentesPermitidos).toEqual(['ana@cliente.com', '@cliente.com', 'cliente.com']);
  expect(await a.guardarRemitentes(null, fd({ remitentes: 'esto no es un correo' }))).toMatchObject({ ok: false });
  expect(await a.guardarRemitentes(null, fd({ remitentes: Array.from({ length: 51 }, (_, i) => `a${i}@x.com`).join('\n') }))).toMatchObject({ ok: false, error: 'Máximo 50 remitentes.' });
  expect(estado.buzones.get('t-1')!.remitentesPermitidos).toHaveLength(3);
});

it('exportación: valida el mapeo (JSON, formato, campos) y lo guarda ligado a la flota', async () => {
  const a = acciones();
  const bueno = JSON.stringify({ columnas: [{ encabezado: 'Folio', campo: 'folio_cliente' }] });
  expect(await a.guardarExport(null, fd({ nombre: 'Cliente demo', formato: 'csv', config: bueno }))).toMatchObject({ ok: true });
  expect(estado.exportConfigs).toEqual([expect.objectContaining({ tenantId: 't-1', nombre: 'Cliente demo', formato: 'csv' })]);
  expect(await a.guardarExport(null, fd({ nombre: 'X', formato: 'csv', config: '{no json' }))).toEqual({ ok: false, error: 'El mapeo no es un JSON válido.' });
  expect(await a.guardarExport(null, fd({ nombre: 'X', formato: 'xml', config: bueno }))).toMatchObject({ ok: false });
  expect(await a.guardarExport(null, fd({ nombre: '', formato: 'csv', config: bueno }))).toMatchObject({ ok: false });
  expect(await a.guardarExport(null, fd({ nombre: 'X', formato: 'csv', config: JSON.stringify({ columnas: [{ encabezado: 'A', campo: 'password' }] }) }))).toMatchObject({ ok: false, error: expect.stringMatching(/no es un campo exportable/) });
  expect(estado.exportConfigs).toHaveLength(1);
  const id = estado.exportConfigs[0].id;
  expect(await a.borrarExport(null, fd({ id: 'no-uuid' }))).toMatchObject({ ok: false });
  void id;
});

it('volver de versión: solo con uuid y versión válida', async () => {
  const a = acciones();
  expect(await a.volverVersion(null, fd({ perfilId: 'x', version: '1' }))).toMatchObject({ ok: false });
  expect(await a.volverVersion(null, fd({ perfilId: U, version: '0' }))).toMatchObject({ ok: false });
  expect(await a.volverVersion(null, fd({ perfilId: U, version: '1' }))).toMatchObject({ ok: false, error: 'Esa versión no existe en tu flota.' });
});
