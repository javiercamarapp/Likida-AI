// Lo que queda de un CFDI ya emitido: cancelar y liberar, con sus dos puertas (área y verbo) y el segundo factor. Timbrar ya no vive en el panel.
import { isValidElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({
  ctx: {} as Record<string, unknown>,
  sesion: { tenantId: 't-1', rol: 'contador', userId: 'u-1' } as null | Record<string, string>,
  ve: true, timbra: true, paso: null as string | null,
  timbrarViaje: vi.fn(), liberar: vi.fn(), cancelar: vi.fn(), confirmar: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => ({ tenantId: 't-1', rol: 'contador', userId: 'u-1' }) }));
vi.mock('@/lib/auth/tenant-atado', () => ({ resolverTenantAtadoAccion: async () => d.sesion, MENSAJE_FLOTA_CAMBIO: 'cambio de flota' }));
vi.mock('@/lib/auth/visibilidad', () => ({ puedeVerRuta: () => d.ve }));
vi.mock('@/lib/auth/permisos', () => ({ puedeTimbrar: () => d.timbra }));
vi.mock('@/lib/auth/stepup', () => ({ exigirStepUpAccion: async () => d.paso }));
vi.mock('@/lib/likida/carta_porte_cancelacion', () => ({
  solicitarCancelacionTimbre: (...a: unknown[]) => d.cancelar(...a), confirmarCancelacionTimbre: (...a: unknown[]) => d.confirmar(...a),
}));
vi.mock('@/lib/likida/administracion', () => ({ mensajeParaPantalla: (e: Error) => `ERR ${e.message}` }));
vi.mock('@/lib/likida/carta_porte_timbre', () => ({
  leerContextoTimbre: async () => d.ctx,
  guardarReceptorFiscal: vi.fn(),
  timbrarViaje: (...a: unknown[]) => d.timbrarViaje(...a),
  liberarReservaTimbre: (...a: unknown[]) => d.liberar(...a),
  motivoDeReservaViva: () => 'en curso', MINUTOS_MIN_LIBERAR_RESERVA: 30,
}));

import { SeccionTimbrado } from './timbrar';

type Acc = (previo: null, fd: FormData) => Promise<{ ok?: string; error?: string }>;
function accion(nodo: ReactNode, boton: RegExp): Acc | undefined {
  if (Array.isArray(nodo)) return nodo.map((n) => accion(n, boton)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(nodo)) return;
  if (typeof nodo.props.boton === 'string' && boton.test(nodo.props.boton)) return nodo.props.accion as Acc;
  return accion(nodo.props.children as ReactNode, boton);
}
function prop(nodo: ReactNode, nombre: string): Acc | undefined {
  if (Array.isArray(nodo)) return nodo.map((n) => prop(n, nombre)).find(Boolean);
  if (!isValidElement<Record<string, unknown>>(nodo)) return;
  if (typeof nodo.props[nombre] === 'function') return nodo.props[nombre] as Acc;
  return prop(nodo.props.children as ReactNode, nombre);
}
const V = { viajeId: 'v-1' } as never;
const base = () => ({
  emisor: { modo: 'sandbox' }, receptor: {}, clienteId: 'c-1', ingresoFlete: 1000, timbreVigente: null, reservaPendiente: null,
  pac: { configurado: true, proveedor: 'sw', pareceSandbox: true },
});
const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };
const pintar = async () => SeccionTimbrado({ v: V, searchParams: {} }) as Promise<ReactNode>;

beforeEach(() => {
  vi.clearAllMocks();
  d.ctx = base(); d.sesion = { tenantId: 't-1', rol: 'contador', userId: 'u-1' }; d.ve = true; d.timbra = true; d.paso = null;
});

describe('aquí no se timbra', () => {
  it('con todo listo para emitir no hay botón ni acción que llame al PAC', async () => {
    const nodo = await pintar();
    expect(accion(nodo, /[Tt]imbrar|Emitir/)).toBeUndefined();
    expect(d.timbrarViaje).not.toHaveBeenCalled();
  });
});

describe('liberar el bloqueo y cancelar', () => {
  it('liberar exige el verbo y manda la declaración de haber verificado en el PAC', async () => {
    d.ctx = { ...base(), reservaPendiente: { uuidFiscal: null, reservadoEn: 'ayer' } };
    d.liberar.mockResolvedValue({ ok: true });
    const a = (await accion(await pintar(), /Liberar el bloqueo/))!;
    d.timbra = false;
    expect((await a(null, fd({ verificadoEnPac: 'on' }))).error).toMatch(/no puede liberar/);
    expect(d.liberar).not.toHaveBeenCalled();
    d.timbra = true;
    await a(null, fd({ verificadoEnPac: 'on' }));
    expect(d.liberar).toHaveBeenLastCalledWith('t-1', 'v-1', { id: 'u-1' }, true);
    await a(null, fd({}));
    expect(d.liberar).toHaveBeenLastCalledWith('t-1', 'v-1', { id: 'u-1' }, false);
  });
  it('cancelar exige verbo y segundo factor; confirmar manda lo verificado en el SAT', async () => {
    d.ctx = { ...base(), timbreVigente: { modo: 'produccion', uuidFiscal: 'U', fechaTimbrado: 'hoy', proveedor: 'sw', cancelacion: null } };
    d.cancelar.mockResolvedValue({ ok: true, mensaje: 'solicitada' });
    d.confirmar.mockResolvedValue({ ok: true, mensaje: 'cancelado' });
    const nodo = await pintar();
    const cancelar = prop(nodo, 'cancelar');
    expect(cancelar).toBeTypeOf('function');
    d.timbra = false;
    expect((await cancelar!(null, fd({ motivo: '02' }))).error).toMatch(/no puede cancelar/);
    d.timbra = true; d.paso = 'Falta el segundo factor.';
    expect((await cancelar!(null, fd({ motivo: '02' }))).error).toBe('Falta el segundo factor.');
    expect(d.cancelar).not.toHaveBeenCalled();
    d.paso = null;
    expect((await cancelar!(null, fd({ motivo: '01', folioSustitucion: 'UUID-2' }))).ok).toBe('solicitada');
    expect(d.cancelar).toHaveBeenLastCalledWith('t-1', 'v-1', { id: 'u-1' }, { motivo: '01', folioSustitucion: 'UUID-2' });
  });
});
