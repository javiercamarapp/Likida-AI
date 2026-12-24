import { beforeEach, describe, expect, it, vi } from 'vitest';

// La edición en línea de una fila del catálogo (T-A3-22): misma disciplina que la importación — vuelve a resolver la
// sesión, usa SIEMPRE el tenant de la sesión, valida con las reglas del CSV y deja bitácora sin datos de terceros.
const C1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
const CAJENO = 'cccccccc-cccc-4ccc-8ccc-cccccccccc99';
const sesion = { actual: { tenantId: 't-sesion', userId: 'u-sesion', rol: 'flota_admin' } };
const { resolver, bitacora, puerto } = vi.hoisted(() => ({
  resolver: vi.fn(),
  bitacora: vi.fn(async () => true),
  puerto: {
    clientes: vi.fn(), existentes: vi.fn(), aplicarLote: vi.fn(),
  },
}));
// MX-002: la acción resuelve con la flota PINTADA y firmada (campo oculto `flota_pintada`), no con el «ver como» del formulario.
vi.mock('@/lib/auth/tenant-atado', () => ({ resolverTenantAtadoFirmado: resolver, CAMPO_FLOTA_PINTADA: 'flota_pintada', MENSAJE_FLOTA_CAMBIO: 'La flota que estás viendo cambió.' }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: vi.fn(async () => true) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: bitacora }));
vi.mock('@/lib/likida/carta_porte_docs/catalogo_puerto', () => ({ puertoSupabase: () => puerto }));

const nuevos = vi.hoisted(() => ({ actualizar: vi.fn(), clientes: { actuales: vi.fn(), crear: vi.fn(), cambiar: vi.fn() }, distancias: { clientes: vi.fn(), existentes: vi.fn(), aplicarLote: vi.fn() }, regla: vi.fn(), sitio: vi.fn(), crear: vi.fn() }));
vi.mock('@/lib/likida/carta_porte_docs/clientes_puerto', () => ({ puertoClientesSupabase: () => nuevos.clientes, actualizarDatosCliente: nuevos.actualizar }));
vi.mock('@/lib/likida/carta_porte_docs/catalogo_distancias_puerto', () => ({ puertoDistanciasSupabase: () => nuevos.distancias }));
vi.mock('@/lib/likida/carta_porte_docs/tramo_puerto', () => ({ TIPOS_SITIO: ['patio_propio', 'frontera'], guardarReglaTramo: nuevos.regla, guardarSitioTramo: nuevos.sitio }));
vi.mock('@/lib/likida/clientes', async (orig) => ({ ...(await orig<typeof import('@/lib/likida/clientes')>()), crearCliente: nuevos.crear }));

import { guardarClienteCatalogo, guardarFilaCatalogo, guardarReglaTramoCatalogo, guardarSitioTramoCatalogo, importarCatalogoCsv } from './actions';

const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };
const PRODUCTO = { tipo: 'producto', cliente_id: C1, modo: 'nuevo', c_sku: 'SKU-1', c_bienes_transp: '25172500', c_clave_unidad: 'H87', c_material_peligroso: 'no' };

beforeEach(() => {
  vi.clearAllMocks();
  sesion.actual = { tenantId: 't-sesion', userId: 'u-sesion', rol: 'flota_admin' };
  resolver.mockImplementation(async () => sesion.actual);
  puerto.clientes.mockImplementation(async () => [{ id: C1, nombre: 'Cliente Uno' }]);
  puerto.existentes.mockImplementation(async () => []);
  puerto.aplicarLote.mockImplementation(async () => {});
  nuevos.crear.mockResolvedValue('cli-nuevo'); nuevos.actualizar.mockResolvedValue(undefined); nuevos.regla.mockResolvedValue(undefined); nuevos.sitio.mockResolvedValue(undefined);
});

describe('guardarFilaCatalogo', () => {
  it('si la flota pintada ya no es la de la sesión (o no viene firmada), se niega y no toca la base', async () => {
    resolver.mockImplementation(async () => null);
    expect(await guardarFilaCatalogo(null, fd(PRODUCTO))).toEqual({ ok: false, error: 'La flota que estás viendo cambió.' });
    expect(puerto.clientes).not.toHaveBeenCalled();
    expect(puerto.aplicarLote).not.toHaveBeenCalled();
  });

  it('un rol sin acceso a la operación es rechazado sin tocar la base', async () => {
    sesion.actual.rol = 'contador';
    expect(await guardarFilaCatalogo(null, fd(PRODUCTO))).toEqual({ ok: false, error: 'Tu rol no puede administrar el catálogo de Carta Porte.' });
    expect(puerto.clientes).not.toHaveBeenCalled();
    expect(puerto.aplicarLote).not.toHaveBeenCalled();
  });

  it('gatea con la ruta del catálogo y escribe SIEMPRE con el tenant y el usuario de la sesión, nunca los del formulario', async () => {
    const r = await guardarFilaCatalogo(null, fd({ ...PRODUCTO, tenant_id: 'otra-flota', tenant: 'otra-flota', actor: 'otro', flota_pintada: 'firma-pintada' }));
    expect(r).toEqual({ ok: true, mensaje: 'Agregado al catálogo.' });
    expect(resolver).toHaveBeenCalledWith('/dashboard/agentes/carta-porte/catalogo', 'firma-pintada');
    expect(puerto.clientes).toHaveBeenCalledWith('t-sesion');
    expect(puerto.aplicarLote).toHaveBeenCalledWith('t-sesion', 'producto', [expect.objectContaining({ cliente_id: C1, sku: 'SKU-1', bienes_transp: '25172500', clave_unidad: 'H87' })], 'u-sesion');
  });

  it('un cliente que no es de la flota, un tipo desconocido y una fila inválida se rechazan sin escribir', async () => {
    expect(await guardarFilaCatalogo(null, fd({ ...PRODUCTO, cliente_id: CAJENO }))).toEqual({ ok: false, error: 'Ese cliente no es de tu flota.' });
    expect(await guardarFilaCatalogo(null, fd({ ...PRODUCTO, tipo: 'otro' }))).toMatchObject({ ok: false });
    const rfc = await guardarFilaCatalogo(null, fd({ tipo: 'parte', cliente_id: C1, modo: 'nuevo', c_rol: 'remitente', c_alias: 'Planta', c_rfc: 'MALO' }));
    expect(rfc).toMatchObject({ ok: false, error: expect.stringMatching(/RFC «MALO» no tiene forma válida/) });
    const formula = await guardarFilaCatalogo(null, fd({ ...PRODUCTO, c_sku: '=cmd' }));
    expect(formula).toMatchObject({ ok: false, error: expect.stringMatching(/fórmula/) });
    expect(puerto.aplicarLote).not.toHaveBeenCalled();
  });

  it('A37-S12-03: «agregar» una clave que ya existe NO la sobrescribe en silencio', async () => {
    puerto.existentes.mockImplementation(async () => [{ cliente_id: C1, sku: 'SKU-1' }]);
    const r = await guardarFilaCatalogo(null, fd({ ...PRODUCTO, modo: 'nuevo' }));
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/ya existe.*edít/i) });
    expect(puerto.aplicarLote).not.toHaveBeenCalled();
    // Y si no existe, se agrega.
    puerto.existentes.mockImplementation(async () => []);
    expect(await guardarFilaCatalogo(null, fd({ ...PRODUCTO, modo: 'nuevo' }))).toEqual({ ok: true, mensaje: 'Agregado al catálogo.' });
  });

  it('editar solo cambia una fila que existe (no crea una a escondidas) y deja la clave natural como estaba', async () => {
    const sinFila = await guardarFilaCatalogo(null, fd({ ...PRODUCTO, modo: 'editar' }));
    expect(sinFila).toEqual({ ok: false, error: 'Esa fila ya no existe. Recarga la pantalla.' });
    puerto.existentes.mockImplementation(async () => [{ cliente_id: C1, sku: 'SKU-1' }]);
    const ok = await guardarFilaCatalogo(null, fd({ ...PRODUCTO, modo: 'editar', c_clave_unidad: 'KGM' }));
    expect(ok).toEqual({ ok: true, mensaje: 'Cambios guardados en el catálogo.' });
    expect(puerto.aplicarLote).toHaveBeenCalledTimes(1);
  });

  it('el número interno del cliente se guarda por cliente (sin clave natural extra)', async () => {
    puerto.existentes.mockImplementation(async () => [{ cliente_id: C1, numero_interno: '10001' }]);
    const r = await guardarFilaCatalogo(null, fd({ tipo: 'cliente_numero', cliente_id: C1, modo: 'editar', c_numero_interno: '20002', c_activo: 'si' }));
    expect(r).toMatchObject({ ok: true });
    expect(puerto.aplicarLote).toHaveBeenCalledWith('t-sesion', 'cliente_numero', [expect.objectContaining({ cliente_id: C1, numero_interno: '20002', activo: true })], 'u-sesion');
  });

  it('deja bitácora con solo el tipo y el modo: ni SKU, ni nombres, ni RFC', async () => {
    await guardarFilaCatalogo(null, fd({ tipo: 'parte', cliente_id: C1, modo: 'nuevo', c_rol: 'destinatario', c_alias: 'Planta Secreta Ejemplo', c_rfc: 'XAXX010101000' })); // grep-limpio:ok
    expect(bitacora).toHaveBeenCalledWith(expect.objectContaining({ accion: 'ccp.catalogo_editado', tenantId: 't-sesion', detalle: { tipo: 'parte', modo: 'nuevo' } }), expect.anything());
    expect(JSON.stringify(bitacora.mock.calls)).not.toMatch(/Secreta|XAXX/);
  });

  it('un error de la base se dice en claro, sin filtrar el detalle técnico', async () => {
    puerto.aplicarLote.mockImplementation(async () => { throw new Error('conexión rechazada 10.0.0.1'); });
    const r = await guardarFilaCatalogo(null, fd(PRODUCTO));
    expect(r?.ok).toBe(false);
    expect(JSON.stringify(r)).not.toContain('10.0.0.1');
  });
});

describe('las tres formas nuevas: cliente, regla y sitio', () => {
  const ACCIONES = [
    ['cliente', guardarClienteCatalogo, { modo: 'nuevo', nombre: 'Cliente Tres' }, () => nuevos.crear],
    ['regla', guardarReglaTramoCatalogo, { cliente_id: C1, destinoExportacion: 'frontera' }, () => nuevos.regla],
    ['sitio', guardarSitioTramoCatalogo, { cliente_id: C1, tipo_sitio: 'frontera', c_alias: 'Cruce' }, () => nuevos.sitio],
  ] as const;

  it.each(ACCIONES)('%s: sin la flota firmada o con un rol sin acceso no escribe; con acceso usa el tenant de la sesión', async (_n, accion, campos, espia) => {
    resolver.mockImplementationOnce(async () => null);
    expect(await accion(null, fd(campos))).toMatchObject({ ok: false });
    sesion.actual.rol = 'contador';
    expect(await accion(null, fd(campos))).toMatchObject({ ok: false });
    expect(espia()).not.toHaveBeenCalled();
    sesion.actual.rol = 'flota_admin';
    expect(await accion(null, fd({ ...campos, tenant_id: 'otra-flota' }))).toMatchObject({ ok: true });
    expect(espia().mock.calls[0][0]).toBe('t-sesion');
  });

  it('regla, sitio y edición de un cliente que no es de la flota se rechazan', async () => {
    for (const [accion, campos] of [[guardarReglaTramoCatalogo, { destinoExportacion: 'frontera' }], [guardarSitioTramoCatalogo, { tipo_sitio: 'frontera', c_alias: 'X' }], [guardarClienteCatalogo, { modo: 'editar', nombre: 'Cliente Tres' }]] as const) {
      expect(await accion(null, fd({ ...campos, cliente_id: CAJENO }))).toEqual({ ok: false, error: 'Ese cliente no es de tu flota.' });
    }
    expect(nuevos.regla).not.toHaveBeenCalled(); expect(nuevos.sitio).not.toHaveBeenCalled(); expect(nuevos.actualizar).not.toHaveBeenCalled();
  });

  it('alta con número interno: queda ligado al cliente nuevo; si el número falla, se dice que el alta sí quedó', async () => {
    const campos = { modo: 'nuevo', nombre: 'Cliente Tres', correo: 'tres@cliente.example', numero_interno: '300' };
    expect(await guardarClienteCatalogo(null, fd(campos))).toMatchObject({ ok: true });
    expect(puerto.aplicarLote).toHaveBeenCalledWith('t-sesion', 'cliente_numero', [{ cliente_id: 'cli-nuevo', numero_interno: '300' }], 'u-sesion');
    puerto.aplicarLote.mockImplementationOnce(async () => { throw new Error('caída'); });
    expect(await guardarClienteCatalogo(null, fd(campos))).toMatchObject({ ok: false, error: expect.stringContaining('quedó dado de alta') });
  });

  it('editar solo manda nombre, RFC y correo (no toca crédito ni contacto) y dice el choque con otro cliente; la bitácora no lleva datos', async () => {
    const campos = { modo: 'editar', cliente_id: C1, nombre: 'Cliente Uno', correo: 'uno@cliente.example' };
    expect(await guardarClienteCatalogo(null, fd(campos))).toEqual({ ok: true, mensaje: 'Datos del cliente guardados.' });
    expect(nuevos.actualizar).toHaveBeenCalledWith('t-sesion', C1, { nombre: 'Cliente Uno', rfc: null, correo: 'uno@cliente.example' });
    expect(JSON.stringify(bitacora.mock.calls)).not.toContain('uno@cliente');
    nuevos.actualizar.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }));
    expect(await guardarClienteCatalogo(null, fd(campos))).toEqual({ ok: false, error: 'Ya tienes otro cliente con ese nombre o ese RFC.' });
    expect(await guardarClienteCatalogo(null, fd({ ...campos, correo: 'sin-arroba' }))).toMatchObject({ ok: false });
  });

  it('una regla que no es de la lista no borra la guardada; vacía sí la quita', async () => {
    expect(await guardarReglaTramoCatalogo(null, fd({ cliente_id: C1, destinoExportacion: 'otra' }))).toMatchObject({ ok: false });
    expect(nuevos.regla).not.toHaveBeenCalled();
    expect(await guardarReglaTramoCatalogo(null, fd({ cliente_id: C1 }))).toMatchObject({ ok: true, mensaje: expect.stringContaining('Regla quitada') });
    expect(nuevos.regla).toHaveBeenCalledWith('t-sesion', C1, {}, 'u-sesion');
  });
});

describe('importarCatalogoCsv: clientes y distancias', () => {
  const csv = (tipo: string, texto: string, intencion: string) => { const f = fd({ tipo, intencion }); f.set('archivo', new File([texto], 'x.csv', { type: 'text/csv' })); return f; };
  it('clientes y distancias van a su propio importador; previsualizar no escribe', async () => {
    nuevos.clientes.actuales.mockResolvedValue([]);
    expect(await importarCatalogoCsv(null, csv('cliente', 'nombre\nCliente Tres\n', 'previsualizar'))).toMatchObject({ ok: true, aplicado: false, nuevas: 1, tipo: 'cliente' });
    expect(nuevos.clientes.crear).not.toHaveBeenCalled();
    nuevos.distancias.clientes.mockResolvedValue([{ id: C1, nombre: 'Cliente Uno' }]); nuevos.distancias.existentes.mockResolvedValue([]);
    expect(await importarCatalogoCsv(null, csv('distancia', 'cliente,tipo,origen,destino,km\nCliente Uno,cp,64000,78000,812\n', 'confirmar'))).toMatchObject({ ok: true, aplicado: true, tipo: 'distancia' });
    expect(nuevos.distancias.aplicarLote).toHaveBeenCalledWith('t-sesion', [expect.objectContaining({ cliente_id: C1, km: '812' })], 'u-sesion');
    expect(puerto.aplicarLote).not.toHaveBeenCalled();
  });
});
