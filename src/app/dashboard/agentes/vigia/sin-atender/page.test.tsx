import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

let sesion = { tenantId: 't-sesion', rol: 'flota_admin', userId: 'u-sesion' };
const resolverEfectivo = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: resolverEfectivo }));
vi.mock('@/lib/auth/tenant-atado', () => ({ firmarFlotaPintada: vi.fn(() => 'firma') }));
const puedeVerRuta = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/visibilidad', () => ({ puedeVerRuta }));
vi.mock('next/navigation', () => ({ redirect: vi.fn((u: string) => { throw new Error(`REDIRECT ${u}`); }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/errores', () => ({ mensajeParaPantalla: (_e: unknown, que: string) => `No se pudo ${que}` }));
const revisar = vi.hoisted(() => vi.fn());
const leerConfig = vi.hoisted(() => vi.fn());
vi.mock('@/lib/likida/vigia/sin_atender_aviso/acciones', () => ({ revisarSinAtender: revisar, VISTA_PREVIA_PANTALLA: 80, depsSinAtenderReales: { puertoConfig: { leer: leerConfig } } }));
vi.mock('@/lib/likida/vigia/sin_atender_aviso/interruptor', () => ({ resumenHabilitado: vi.fn(async () => ({ ok: false, motivo: 'bandera_apagada' })) }));
vi.mock('./acciones', () => ({ revisarSinAtenderAccion: vi.fn(), enviarResumenAccion: vi.fn(), guardarConfigAccion: vi.fn() }));

const Pagina = (await import('./page')).default;
const { ContenidoSinAtender } = await import('./contenido');
const { TR_ES } = await import('../../i18n-agentes');
const { crudos, resultado, alerta } = await import('@/lib/likida/vigia/sin_atender_aviso/fixtures');

type Props = { guardada: { equipoNombres: string[]; resumenCorreoHabilitado: boolean }; configLeida: boolean; error: string | null; resultado: unknown; puedeEnviar: boolean; correoEncendido: boolean; gruposRevisados: number; sufijo: string };
/** La vista vive en la Bandeja (`?origen=exportados`), que le pasa la flota y el rol ya resueltos por su propia puerta. */
async function props(): Promise<Props> {
  return ((await ContenidoSinAtender({ tenantId: sesion.tenantId, userId: sesion.userId, rol: sesion.rol, sufijo: '', tr: TR_ES })) as ReactElement<Props>).props;
}

beforeEach(() => {
  vi.clearAllMocks();
  sesion = { tenantId: 't-sesion', rol: 'flota_admin', userId: 'u-sesion' };
  resolverEfectivo.mockImplementation(async () => sesion);
  puedeVerRuta.mockReturnValue(true);
  leerConfig.mockResolvedValue(null);
  revisar.mockResolvedValue({ ok: true, revision: { resultado: resultado([alerta()]), gruposRevisados: 2, gruposOmitidos: 0, clienteDeChat: new Map(), crudos: crudos() } });
});

describe('la página «sin atender»', () => {
  it('rol sin ruta: redirige al inicio y no lee chats', async () => {
    puedeVerRuta.mockReturnValue(false);
    await expect(Pagina({ searchParams: Promise.resolve({}) })).rejects.toThrow(/^REDIRECT \/dashboard$/);
    expect(revisar).not.toHaveBeenCalled();
  });
  it('la ruta retirada lleva a los chats exportados de la Bandeja y conserva la flota', async () => {
    await expect(Pagina({ searchParams: Promise.resolve({ tenant: 'otro' }) })).rejects.toThrow('REDIRECT /dashboard/agentes/vigia/bandeja?tenant=otro&origen=exportados');
    expect(revisar).not.toHaveBeenCalled();
  });
  it('lee la flota que le pasa la Bandeja, sin ajustes', async () => {
    const p = await props();
    expect(revisar).toHaveBeenCalledWith('t-sesion', {}, 80);
    expect(p.gruposRevisados).toBe(2);
    expect(p.error).toBeNull();
  });
  it('solo quien administra puede enviar; el correo apagado se refleja', async () => {
    expect((await props()).puedeEnviar).toBe(true);
    sesion = { ...sesion, rol: 'encargado' };
    const p = await props();
    expect(p.puedeEnviar).toBe(false);
    expect(p.correoEncendido).toBe(false);
  });
  it('si la lectura falla: lo dice en llano y no lanza', async () => {
    revisar.mockRejectedValue(new Error('boom'));
    const p = await props();
    expect(p.error).toBe('No se pudo revisar las conversaciones');
    expect(p.resultado).toBeNull();
  });
  it('lee lo guardado de la flota de la sesión; sin fila o con la base caída la pantalla no lanza', async () => {
    leerConfig.mockResolvedValue({ equipoNombres: ['Operador 1'], resumenCorreoHabilitado: true });
    const p = await props();
    expect(leerConfig).toHaveBeenCalledWith('t-sesion');
    expect(p.guardada).toMatchObject({ equipoNombres: ['Operador 1'], resumenCorreoHabilitado: true });
    expect(p.configLeida).toBe(true);
    leerConfig.mockResolvedValue(null);
    expect((await props()).guardada).toMatchObject({ equipoNombres: [], resumenCorreoHabilitado: false });
    leerConfig.mockRejectedValue(new Error('caída'));
    const mal = await props();
    expect(mal.configLeida).toBe(false);
    expect(mal.guardada.resumenCorreoHabilitado).toBe(false);
  });
});
