// Los umbrales de jornada de la flota: solo quien administra, vacío = null (nunca 0), y sin poder leerlos no se ofrece guardar encima.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const m = vi.hoisted(() => ({
  rol: 'flota_admin', perfil: null as string | null, correo: 'dueno@flota.test' as string | null, cae: false,
  politica: null as unknown, guardar: vi.fn(), bitacora: vi.fn(), alerta: null as unknown, guardarAlerta: vi.fn(),
}));
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('REDIRECT'); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => ({ tenantId: 't1', rol: m.rol, userId: 'u1' }) }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => m.perfil }));
vi.mock('@/lib/likida/jornada/firma', () => ({ correoDelUsuario: async () => m.correo }));
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: (...a: unknown[]) => m.bitacora(...a) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/jornada/repo', () => ({
  leerPolitica: async () => { if (m.cae) throw new Error('caída'); return m.politica; },
  guardarPolitica: (...a: unknown[]) => m.guardar(...a),
}));

vi.mock('@/lib/likida/jornada/alerta_tope_datos', () => ({
  leerConfigAlerta: async () => { if (m.cae) throw new Error('caída'); return m.alerta; },
  guardarConfigAlerta: (...a: unknown[]) => m.guardarAlerta(...a),
}));

const { SeccionAlertaJornada, SeccionUmbralesJornada } = await import('./jornada');
type Guardar = Parameters<typeof import('./jornada-forma').FormaUmbralesJornada>[0]['guardar'];
const seccion = async () => await SeccionUmbralesJornada({ sp: {}, tenantId: 't1' }) as ReactElement<{ children: ReactElement<{ guardar: Guardar }> }>;
const guardar = async (c: Record<string, string>) => {
  const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v);
  return (await seccion()).props.children.props.guardar(null, f);
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(m, { rol: 'flota_admin', perfil: null, correo: 'dueno@flota.test', cae: false, politica: null, alerta: null });
  m.guardar.mockResolvedValue({ ok: true });
  m.guardarAlerta.mockResolvedValue(null);
});

describe('umbrales de jornada de la flota', () => {
  it('el dueño guarda; lo vacío viaja como null', async () => {
    expect(await guardar({ horasMaxJornada: '10.5', minutosMinDescanso: '', horasMinEntreJornadas: '', fundamento: ' Cláusula 14 ' })).toMatchObject({ ok: true });
    expect(m.guardar).toHaveBeenCalledWith({
      tenantId: 't1', horasMaxJornada: 10.5, minutosMinDescanso: null, horasMinEntreJornadas: null, fundamento: 'Cláusula 14',
      usuarioId: 'u1', usuarioEmail: 'dueno@flota.test',
    });
    expect(m.bitacora.mock.calls[0][0]).toMatchObject({ accion: 'jornada.politica_declarada', tenantId: 't1' });
  });

  it('encargado, contador, sin correo o con el perfil de cinco agentes: no escribe', async () => {
    for (const rol of ['encargado', 'contador']) { m.rol = rol; expect(await guardar({ horasMaxJornada: '10' })).toMatchObject({ ok: false }); }
    m.rol = 'flota_admin'; m.correo = null;
    expect(await guardar({ horasMaxJornada: '10' })).toMatchObject({ ok: false });
    m.correo = 'dueno@flota.test'; m.perfil = 'cinco_agentes';
    expect(await guardar({ horasMaxJornada: '10' })).toMatchObject({ ok: false });
    expect(m.guardar).not.toHaveBeenCalled();
  });

  it('rechaza lo que la base rebotaría (y lo que no es número) en vez de guardarlo como «no declarado»', async () => {
    const malos: Array<Record<string, string>> = [{ horasMaxJornada: '0' }, { horasMaxJornada: '25' }, { horasMaxJornada: 'diez' }, { minutosMinDescanso: '30.5' }, { minutosMinDescanso: '1441' }, { horasMinEntreJornadas: '-1' }];
    for (const c of malos) {
      expect(await guardar(c), JSON.stringify(c)).toMatchObject({ ok: false });
    }
    expect(m.guardar).not.toHaveBeenCalled();
  });

  it('un fallo de la base se dice sin su texto crudo; una lectura caída no ofrece la forma', async () => {
    m.guardar.mockResolvedValue({ ok: false, error: 'deadlock detected' });
    expect(await guardar({ horasMaxJornada: '10' })).toMatchObject({ ok: false, error: expect.not.stringContaining('deadlock') });
    m.cae = true;
    const h = renderToStaticMarkup(await seccion());
    expect(h).toContain('No se pudieron leer los umbrales');
    expect(h).not.toContain('<form');
  });
});

describe('aviso de tope de jornada', () => {
  const base = { umbralAvisoPct: '80', umbralCriticoPct: '95', canalEncargado: 'whatsapp', canalOperador: 'ninguno' };
  const alerta = async () => await SeccionAlertaJornada({ sp: {}, tenantId: 't1' }) as ReactElement<{ children: ReactElement<{ guardar: Guardar }> }>;
  const guardarAlerta = async (c: Record<string, string>) => {
    const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v);
    return (await alerta()).props.children.props.guardar(null, f);
  };

  it('sin fila sale apagado; con el aviso encendido la forma lo muestra y guardar sin la casilla lo apaga', async () => {
    expect(renderToStaticMarkup(await alerta())).not.toContain('checked');
    m.alerta = { activa: true, topeHoras: 8, umbralAvisoPct: 70, umbralCriticoPct: 90, canalEncargado: 'correo', canalOperador: 'ninguno', correoEncargado: 'jefe@flota.test' };
    const h = renderToStaticMarkup(await alerta());
    expect(h).toContain('checked');
    expect(h).toContain('jefe@flota.test');
    expect(await guardarAlerta(base)).toMatchObject({ ok: true, mensaje: expect.stringContaining('apagado') });
    expect(m.guardarAlerta).toHaveBeenCalledWith('t1', {
      activa: false, topeHoras: null, umbralAvisoPct: 80, umbralCriticoPct: 95, canalEncargado: 'whatsapp', canalOperador: 'ninguno', correoEncargado: null,
    }, { id: 'u1', email: 'dueno@flota.test' });
  });

  it('solo quien administra; con cinco agentes o sin correo confirmado no escribe', async () => {
    for (const rol of ['encargado', 'contador']) { m.rol = rol; expect(await guardarAlerta({ ...base, activa: 'on' })).toMatchObject({ ok: false }); }
    m.rol = 'flota_admin'; m.correo = null;
    expect(await guardarAlerta(base)).toMatchObject({ ok: false });
    m.correo = 'dueno@flota.test'; m.perfil = 'cinco_agentes';
    expect(await guardarAlerta(base)).toMatchObject({ ok: false });
    expect(m.guardarAlerta).not.toHaveBeenCalled();
  });

  it('rechaza porcentajes invertidos, tope fuera de rango, correo faltante y encenderlo sin nadie a quien avisar', async () => {
    const malos: Record<string, string>[] = [{ umbralAvisoPct: '95', umbralCriticoPct: '80' }, { umbralAvisoPct: '' }, { topeHoras: '0' }, { topeHoras: '13' }, { topeHoras: 'ocho' },
      { canalEncargado: 'ambos' }, { activa: 'on', canalEncargado: 'ninguno' }];
    for (const c of malos) expect(await guardarAlerta({ ...base, ...c }), JSON.stringify(c)).toMatchObject({ ok: false });
    expect(m.guardarAlerta).not.toHaveBeenCalled();
  });

  it('una lectura caída no ofrece la forma', async () => {
    m.cae = true;
    expect(renderToStaticMarkup(await alerta())).not.toContain('<form');
  });
});
