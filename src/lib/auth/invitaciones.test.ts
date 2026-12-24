// F80: la lista del equipo enseña lo mismo se haya creado o no una cuenta detrás de la invitación.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { crearBaseEnMemoria, type BaseEnMemoria } from '@/lib/pruebas/tablas_en_memoria.fixture';

let base: BaseEnMemoria;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
const { anotarInvitacion, cerrarInvitacion, componerEquipo, cuentaPropia, invitacionViva, leerInvitaciones } = await import('./invitaciones');

const T = 't-1';
const v = { email: 'Ana@Flota.test', nombre: 'Ana', rol: 'contador' };
const persona = (id: string, email: string) => ({ id, email });
const HOY = new Date('2026-12-24T18:00:00Z');
beforeEach(() => { base = crearBaseEnMemoria({ invitacion: [], app_user: [] }); });

describe('componerEquipo', () => {
  it('con cuenta propia recién creada y sin ella, la lista es idéntica', async () => {
    await anotarInvitacion(T, 'u-dueno', v, HOY);
    const invs = await leerInvitaciones(T);
    const dueno = persona('u-dueno', 'dueno@flota.test');
    const accesos = new Map([['u-dueno', { ultimoAcceso: '2026-12-24T10:00:00Z', dosPasos: true }], ['u-ana', { ultimoAcceso: null, dosPasos: false }]]);
    const conCuenta = componerEquipo([dueno, persona('u-ana', 'ana@flota.test')], invs, accesos);
    const sinCuenta = componerEquipo([dueno], invs, accesos);
    expect(conCuenta).toEqual(sinCuenta);
    expect(conCuenta.pendientes).toHaveLength(1);
    // Si Auth no contestó por esa persona tampoco se distingue.
    expect(componerEquipo([dueno, persona('u-ana', 'ana@flota.test')], invs, new Map())).toEqual(sinCuenta);
  });

  it('cuando entra pasa a ser persona y su invitación se da por aceptada; un acceso anterior a la invitación no cuenta', async () => {
    const id = await anotarInvitacion(T, 'u-dueno', v, HOY);
    const invs = await leerInvitaciones(T);
    const con = (ultimoAcceso: string) => componerEquipo([persona('u-ana', 'ana@flota.test')], invs, new Map([['u-ana', { ultimoAcceso, dosPasos: false }]]));
    expect(con('2026-12-20T00:00:00Z').personas).toEqual([]);
    expect(con('2026-12-24T19:00:00Z')).toMatchObject({ personas: [{ id: 'u-ana' }], pendientes: [], aceptadas: [id] });
  });

  it('cancelada: desaparece en los dos casos, también la cuenta que nadie usó', async () => {
    const id = await anotarInvitacion(T, 'u-dueno', v, HOY);
    await cerrarInvitacion(T, id, 'revocada');
    const invs = await leerInvitaciones(T);
    expect(componerEquipo([persona('u-ana', 'ana@flota.test')], invs, new Map())).toEqual(componerEquipo([], invs, new Map()));
    expect(componerEquipo([], invs, new Map()).pendientes).toEqual([]);
  });

  it('una cuenta sin invitación anotada (las de siempre) se enseña igual que antes', () => {
    expect(componerEquipo([persona('u', 'x@flota.test')], [], new Map()).personas).toHaveLength(1);
  });
});

describe('anotar y leer', () => {
  it('invitar otra vez al mismo correo renueva el renglón, no lo duplica', async () => {
    const a = await anotarInvitacion(T, 'u', v, HOY);
    const b = await anotarInvitacion(T, 'u', { ...v, rol: 'encargado' }, new Date('2026-12-25T00:00:00Z'));
    expect(b).toBe(a);
    expect(base.tabla('invitacion')).toHaveLength(1);
    expect(base.tabla('invitacion')[0]).toMatchObject({ email: 'ana@flota.test', rol: 'encargado' });
  });

  it('todo va anclado a la flota', async () => {
    const id = await anotarInvitacion(T, 'u', v, HOY);
    base.tabla('app_user').push({ id: 'x', tenant_id: 't-2', email: 'ana@flota.test', rol: 'contador', activo: true });
    expect(await invitacionViva('t-2', id)).toBeNull();
    expect(await leerInvitaciones('t-2')).toEqual([]);
    expect(await cuentaPropia(T, 'ana@flota.test')).toBeNull();
  });

  it('si no se pudo leer, lanza', async () => {
    base.fallarProxima('invitacion', 'select', { message: 'caída' });
    await expect(leerInvitaciones(T)).rejects.toThrow(/caída/);
  });
});
