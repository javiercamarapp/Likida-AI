import { describe, it, expect, vi } from 'vitest';
import { atenderMensajeCliente, hashTelefono } from './servicio';
import { atenderTomaPorAviso } from './tomar_por_aviso';
import { escenario, type RepoEnMemoria } from './repo.fixture';
import { AHORA, T1, T2 } from './datos.fixture';
import type { DepsVigia } from './puertos';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

// B1: «Yo me encargo» lo puede apretar quien RECIBE el aviso (lista de la flota) o una cuenta con el rol del agente; nadie más.
const COORDINADOR = '525500000021';
const AJENO = '525500000099';

async function conHilo() {
  const { repo } = escenario();
  const deps: DepsVigia = {
    repo, ahora: () => AHORA,
    enviarCliente: async () => ({ ok: true, via: 'texto', id: 'w', ventana: 'abierta' }),
    enviar: (async () => ({ ok: true, via: 'botones', id: 'w', motivo: 'ventana_abierta', ventana: 'abierta' })) as unknown as DepsVigia['enviar'],
  };
  await atenderMensajeCliente({ from: '525511110001', type: 'text', text: 'quiero hablar con una persona', waMessageId: 'wamid.1', timestampMs: AHORA.getTime() }, deps);
  return { repo, deps, boton: `vig_tomo:${repo.entrantes()[0].id}` };
}
const hilo = (repo: RepoEnMemoria) => [...repo.conversaciones.values()][0];

describe('atenderTomaPorAviso', () => {
  it.each([1, 2] as const)('la persona del nivel %i toma el hilo sin tener cuenta, y queda quién fue', async (nivel) => {
    const { repo, deps, boton } = await conHilo();
    repo.agregarDirector(T1, nivel, { telefono: COORDINADOR, nombre: 'Coordinación Ejemplo' });
    const r = await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton, tenantId: T1 }, deps);
    expect(r).toContain('el hilo es tuyo');
    expect(r).not.toContain('/dashboard');
    expect(hilo(repo)).toMatchObject({ control: 'humano', tomadaPor: null });
    expect(repo.eventosDe('tomada')).toEqual([expect.objectContaining({
      tenantId: T1, destinatarioHash: hashTelefono(COORDINADOR), detalle: { via: 'aviso_whatsapp', nombre: 'Coordinación Ejemplo' },
    })]);
  });

  it('una cuenta con rol servicio_cliente lo toma a su nombre; dada de baja o con otro rol, no', async () => {
    const { repo, deps, boton } = await conHilo();
    repo.cuentasPorTelefono = [{ tenantId: T1, userId: 'u-sac', nombre: 'SAC', telefono: COORDINADOR, rol: 'servicio_cliente' }];
    expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton, tenantId: null }, deps)).toContain('/dashboard/agentes/vigia');
    expect(hilo(repo)).toMatchObject({ control: 'humano', tomadaPor: 'u-sac' });

    const b = await conHilo();
    for (const c of [{ rol: 'servicio_cliente', activo: false }, { rol: 'contador', activo: true }]) {
      b.repo.cuentasPorTelefono = [{ tenantId: T1, userId: 'x', nombre: null, telefono: COORDINADOR, ...c }];
      expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: b.boton, tenantId: null }, b.deps)).toBeNull();
    }
    expect(hilo(b.repo).control).toBe('agente');
  });

  it('un número que no está en la lista, o que está en la de OTRA flota, no toma nada', async () => {
    const { repo, deps, boton } = await conHilo();
    repo.agregarDirector(T2, 1, { telefono: COORDINADOR, nombre: 'De otra flota' });
    expect(await atenderTomaPorAviso({ telefono: AJENO, texto: boton, tenantId: null }, deps)).toBeNull();
    expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton, tenantId: null }, deps)).toBeNull();
    expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton, tenantId: T2 }, deps)).toBeNull();
    expect(hilo(repo).control).toBe('agente');
  });

  it('la lista no sirve para aprobar ni descartar respuestas', async () => {
    const { repo, deps, boton } = await conHilo();
    repo.agregarDirector(T1, 1, { telefono: COORDINADOR, nombre: 'Coordinación' });
    for (const p of ['vig_ok', 'vig_no']) expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton.replace('vig_tomo', p), tenantId: T1 }, deps)).toBeNull();
  });

  it('flota en «Próximamente»: se consume sin contestar ni tocar el hilo; un fallo de lectura se dice', async () => {
    const { repo, deps, boton } = await conHilo();
    repo.agregarDirector(T1, 1, { telefono: COORDINADOR, nombre: 'Coordinación' });
    expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton, tenantId: T1 }, { ...deps, enStandBy: async () => true })).toBe('');
    expect(hilo(repo).control).toBe('agente');
    repo.fallaEn.quienPuedeTomar = true;
    expect(await atenderTomaPorAviso({ telefono: COORDINADOR, texto: boton, tenantId: T1 }, deps)).toContain('No pude completar eso ahora');
  });
});
