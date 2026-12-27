// El chequeo amable del teléfono mira SOLO la propia flota (F75, 1049). Antes preguntaba por las demás y rechazaba con otro texto, y
// esa diferencia decía qué números trabajan en otra flota. Que un número identifique a una sola flota lo garantiza ahora la confirmación
// de su titular (`telefono_confirmar`) junto con el guardián 0951.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crearBaseEnMemoria, type BaseEnMemoria } from '@/lib/pruebas/tablas_en_memoria.fixture';

let base: BaseEnMemoria;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: async () => true }));
vi.mock('./config', () => ({ getConfig: vi.fn() }));
const anotarBitacora = vi.fn(async (_e: Record<string, unknown>) => true);
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: (e: Record<string, unknown>) => anotarBitacora(e) }));
const sendText = vi.fn(async (..._a: unknown[]) => 'wamid.1');
vi.mock('@/lib/meta/client', async (original) => ({ ...(await original<Record<string, unknown>>()), sendText: (...a: unknown[]) => sendText(...a) }));
const avisarOficina = vi.fn(async (..._a: unknown[]) => ({ enviado: true }));
vi.mock('@/lib/meta/aviso_oficina', () => ({ avisarOficina: (...a: unknown[]) => avisarOficina(...a), parametrosAvisoOficina: () => [] }));

const { comprobarTelefonoLibre, crearOperador, actualizarOperador } = await import('./administracion');

const MIA = '11111111-1111-4111-8111-111111111111';
const OTRA = '22222222-2222-4222-8222-222222222222';
const OP = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TEL = '525512345678';
const VIEJO = '525587654321';
const operador = (id: string) => base.tabla('operador').find((o) => o.id === id)!;

beforeEach(() => {
  base = crearBaseEnMemoria({ operador: [], app_user: [], vigia_contacto: [], tenant: [{ id: MIA, nombre: 'Flota Mía' }] }, [], { operador: { activo: true } });
  anotarBitacora.mockClear();
  sendText.mockClear(); avisarOficina.mockClear();
});

describe('comprobarTelefonoLibre: solo la propia flota', () => {
  it('lo que haya en otra flota (chofer, oficina o contacto) no cambia la respuesta ni se consulta', async () => {
    const libre = await comprobarTelefonoLibre(MIA, TEL);
    base.tabla('operador').push({ id: 'x', tenant_id: OTRA, nombre: 'Ajeno', telefono: TEL, activo: true });
    base.tabla('app_user').push({ id: 'u', tenant_id: OTRA, telefono: TEL, activo: true });
    base.tabla('vigia_contacto').push({ id: 'c', tenant_id: OTRA, telefono: TEL, estado: 'activo' });
    expect(await comprobarTelefonoLibre(MIA, TEL)).toEqual(libre);
    expect(base.bitacora.some((b) => b.tabla === 'vigia_contacto')).toBe(false);
  });

  it('la cuenta de oficina propia y activa se reconoce (un dueño que también maneja); una de baja, no', async () => {
    base.tabla('app_user').push({ id: 'u', tenant_id: MIA, telefono: TEL, activo: false });
    expect(await comprobarTelefonoLibre(MIA, TEL)).toEqual({ esDeOficina: false });
    base.tabla('app_user').push({ id: 'u2', tenant_id: MIA, telefono: TEL, activo: true });
    expect(await comprobarTelefonoLibre(MIA, TEL)).toEqual({ esDeOficina: true });
  });

  it('un número propio ya por confirmar en otra ficha se dice; uno rechazado hace poco no se puede volver a pedir', async () => {
    const f = { id: OP, tenant_id: MIA, nombre: 'Ana', telefono: 'sin-tel:aaaaaaaaaaaaaaaaaaaa', telefono_pendiente: TEL, telefono_pendiente_en: new Date().toISOString(), telefono_rechazado_en: null as string | null, activo: true };
    base.tabla('operador').push(f);
    await expect(comprobarTelefonoLibre(MIA, TEL)).rejects.toThrow(/Ana/);
    operador(OP).telefono_rechazado_en = new Date().toISOString();
    await expect(comprobarTelefonoLibre(MIA, TEL)).rejects.toThrow(/no reconoce el registro/);
    await expect(comprobarTelefonoLibre(MIA, TEL, OP)).rejects.toThrow(/no reconoce el registro/);
  });

  it('el «no la conozco» sobrevive a cambiar de número y volver, y a la baja y reactivación: la ficha ya no lo dice, la base sí', async () => {
    base.tabla('operador').push({ id: OP, tenant_id: MIA, nombre: 'Ana', telefono: 'sin-tel:aaaaaaaaaaaaaaaaaaaa', telefono_pendiente: null, telefono_pendiente_en: null, telefono_rechazado_en: null, activo: true });
    const pedidos: unknown[] = [];
    base.rpcRespuesta('telefonos_rechazados', (a) => { pedidos.push(a); return { data: [TEL], error: null }; });
    await expect(comprobarTelefonoLibre(MIA, TEL)).rejects.toThrow(/no reconoce el registro/);
    await expect(actualizarOperador(MIA, OP, { telefono: TEL })).rejects.toThrow(/no reconoce el registro/);
    await expect(crearOperador(MIA, { nombre: 'Otra ficha', telefono: TEL })).rejects.toThrow(/no reconoce el registro/);
    expect(operador(OP).telefono_pendiente).toBeNull();
    expect(base.tabla('operador')).toHaveLength(1);
    expect(pedidos[0]).toEqual({ p_tenant: MIA, p_telefonos: [TEL] });
    await expect(comprobarTelefonoLibre(MIA, VIEJO)).resolves.toEqual({ esDeOficina: false });
  });

  it('sin poder leer los rechazos no se vuelve a pedir el número', async () => {
    for (const r of [{ data: null, error: { message: 'caída' } }, { data: null, error: null }]) {
      base.rpcRespuesta('telefonos_rechazados', () => r);
      await expect(comprobarTelefonoLibre(MIA, TEL)).rejects.toThrow(/telefonosRechazados/);
    }
  });

  it('si no pudo leer, FALLA CERRADO', async () => {
    base.fallarProxima('app_user', 'select', { message: 'caída' });
    await expect(comprobarTelefonoLibre(MIA, TEL)).rejects.toThrow(/no se pudo comprobar/);
  });
});

describe('crearOperador: el número queda por confirmar', () => {
  it('nace con el marcador y el número en espera, exista o no en otra flota', async () => {
    base.tabla('operador').push({ id: 'x', tenant_id: OTRA, nombre: 'Ajeno', telefono: TEL, activo: true });
    const id = await crearOperador(MIA, { nombre: 'Juan Pérez', telefono: '5512345678' });
    expect(operador(id)).toMatchObject({ telefono_pendiente: TEL, telefono_rechazado_en: null });
    expect(String(operador(id).telefono)).toMatch(/^sin-tel:/);
  });

  it('el número de una cuenta de oficina propia entra directo', async () => {
    base.tabla('app_user').push({ id: 'u', tenant_id: MIA, telefono: TEL, activo: true });
    const id = await crearOperador(MIA, { nombre: 'Juan Pérez', telefono: '5512345678' });
    expect(operador(id).telefono).toBe(TEL);
    expect(operador(id).telefono_pendiente).toBeUndefined();
  });
});

describe('actualizarOperador: cambiar el número de alguien que ya tiene', () => {
  beforeEach(() => { base.tabla('operador').push({ id: OP, tenant_id: MIA, nombre: 'Ana Torres', telefono: VIEJO, activo: true, telefono_pendiente: null, telefono_pendiente_en: null, telefono_rechazado_en: null }); });

  it('el vigente NO cambia: el nuevo espera a su titular, queda en bitácora y se avisa al número anterior', async () => {
    base.tabla('app_user').push({ id: 'd', tenant_id: MIA, rol: 'flota_admin', telefono: '525500009999', activo: true });
    const r = await actualizarOperador(MIA, OP, { telefono: '5512345678' }, { id: 'u', rol: 'encargado' });
    expect(r).toEqual({ telefonoPorConfirmar: true });
    expect(operador(OP)).toMatchObject({ telefono: VIEJO, telefono_pendiente: TEL });
    expect(anotarBitacora.mock.calls.map(([e]) => e.accion)).toContain('operador.telefono_por_confirmar');
    expect(sendText.mock.calls.map(([a]) => a)).toEqual([VIEJO]);
    expect(avisarOficina.mock.calls.map(([a]) => a)).toEqual(['525500009999']); // no lo pidió el dueño: se entera
  });

  it('guardar la ficha otra vez con el mismo número vigente retira el cambio en espera; con el que ya esperaba no repite el aviso', async () => {
    await actualizarOperador(MIA, OP, { telefono: '5512345678' }, { rol: 'flota_admin' });
    sendText.mockClear();
    await actualizarOperador(MIA, OP, { telefono: '5512345678', licencia: 'L-1' }, { rol: 'flota_admin' });
    expect(sendText).not.toHaveBeenCalled();
    expect(operador(OP).telefono_pendiente).toBe(TEL);
    await actualizarOperador(MIA, OP, { telefono: VIEJO }, { rol: 'flota_admin' });
    expect(operador(OP)).toMatchObject({ telefono: VIEJO, telefono_pendiente: null });
  });

  it('poner el número de alguien de la oficina solo lo puede hacer el dueño', async () => {
    base.tabla('app_user').push({ id: 'u', tenant_id: MIA, telefono: TEL, activo: true });
    for (const rol of ['encargado', undefined]) {
      await expect(actualizarOperador(MIA, OP, { telefono: '5512345678' }, { rol })).rejects.toThrow(/Solo el dueño/);
    }
    expect(operador(OP).telefono).toBe(VIEJO);
    await actualizarOperador(MIA, OP, { telefono: '5512345678' }, { rol: 'flota_admin' });
    expect(operador(OP).telefono).toBe(TEL);
  });

  it('reactivar a quien hoy tiene su número en otra flota no falla ni lo cuenta: queda por confirmar', async () => {
    operador(OP).activo = false;
    base.fallarProxima('operador', 'update', { message: 'duplicate key value violates unique constraint "telefono_identidad_unica"' });
    const r = await actualizarOperador(MIA, OP, { activo: true });
    expect(r).toEqual({ telefonoPorConfirmar: true });
    expect(operador(OP)).toMatchObject({ activo: true, telefono_pendiente: VIEJO });
    expect(String(operador(OP).telefono)).toMatch(/^sin-tel:/);
  });
});
