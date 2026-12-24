// ═══════════════════════════════════════════════════════════════════════════
// LA JORNADA EN LA FICHA DEL OPERADOR, POR LA PUERTA REAL: se arma la sección, se sacan sus server actions y se llaman como un POST
// directo. Lo que importa: el jefe con patio solo corrige lo de SU patio (lo dice la base), lo ilegible se niega, el perfil de cinco
// agentes no la opera, nada se escribe sin motivo, fuente ni firma, y una lectura caída no se pinta como «sin registro».
// ═══════════════════════════════════════════════════════════════════════════
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Asiento } from '@/lib/likida/jornada/modelo';

const NORTE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OP = '00000000-0000-4000-8000-0000000000a1';
const JD_NORTE = '00000000-0000-4000-8000-0000000000d1';
const JD_SUR = '00000000-0000-4000-8000-0000000000d2';
const AS_NORTE = '00000000-0000-4000-8000-0000000000e1';
const AS_SUR = '00000000-0000-4000-8000-0000000000e2';

const m = vi.hoisted(() => ({
  rol: 'flota_admin', perfil: null as string | null, patioJefe: null as string | null | undefined,
  patioOperador: null as string | null, terminalCae: false, correo: 'jefe@flota.test' as string | null,
  dias: [] as unknown[], truncada: false, leeCae: false, politica: null as unknown,
  asientos: [] as unknown[] | null, dia: '2026-12-10' as string | null,
  anular: vi.fn(), cerrar: vi.fn(), asentar: vi.fn(), asegurar: vi.fn(), bitacora: vi.fn(),
}));

vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('REDIRECT'); }, useRouter: () => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => ({ tenantId: 't1', rol: m.rol, userId: 'u1' }) }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => m.perfil }));
vi.mock('@/lib/likida/terminales', () => ({
  terminalDeUsuario: async () => m.patioJefe,
  terminalDeRegistro: async (_t: string, tenant: string, id: string) => {
    if (m.terminalCae) throw new Error('timeout de la base');
    return tenant === 't1' && id === OP ? { encontrado: true, terminalId: m.patioOperador } : { encontrado: false, terminalId: null };
  },
  terminalDeJornada: async (_tenant: string, ref: { jornadaId?: string; asientoId?: string }) => {
    if (m.terminalCae) throw new Error('timeout de la base');
    if (ref.jornadaId === JD_NORTE || ref.asientoId === AS_NORTE) return { encontrado: true, terminalId: NORTE, jornadaId: JD_NORTE };
    if (ref.jornadaId === JD_SUR || ref.asientoId === AS_SUR) return { encontrado: true, terminalId: SUR, jornadaId: JD_SUR };
    return { encontrado: false, terminalId: null, jornadaId: null };
  },
}));
vi.mock('@/lib/likida/jornada/firma', () => ({ correoDelUsuario: async () => m.correo }));
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: (...a: unknown[]) => m.bitacora(...a) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/jornada/repo', () => ({
  RECHAZOS_DEL_REGISTRO: new Set(['Ese día no existe en tu flota o ya estaba cerrado.']),
  leerJornadas: async () => { if (m.leeCae) throw new Error('caída'); return { dias: m.dias, truncada: m.truncada }; },
  leerPolitica: async () => m.politica,
  diaDeJornada: async () => m.dia,
  asientosDeJornada: async () => m.asientos,
  anularAsiento: (...a: unknown[]) => m.anular(...a),
  cerrarDia: (...a: unknown[]) => m.cerrar(...a),
  asentarMarca: (...a: unknown[]) => m.asentar(...a),
  asegurarDiaJornada: (...a: unknown[]) => m.asegurar(...a),
}));

const { SeccionJornada, veJornada } = await import('./jornada');
type Props = Parameters<typeof import('./jornada-vista').VistaJornadaOperador>[0];
const seccion = async (extra: { sp?: Record<string, string>; hasta?: string } = {}) =>
  await SeccionJornada({ sp: extra.sp ?? {}, tenantId: 't1', rol: m.rol, userId: 'u1', operadorId: OP, hasta: extra.hasta }) as ReactElement<Props>;
/** Las acciones que ve un dueño; después cada prueba cambia el rol o el patio, como haría un POST con una pantalla vieja. */
const acciones = async () => {
  const [rol, patio, cae] = [m.rol, m.patioJefe, m.terminalCae];
  m.rol = 'flota_admin'; m.terminalCae = false;
  const a = (await seccion()).props.acciones!;
  m.rol = rol; m.patioJefe = patio; m.terminalCae = cae;
  return a;
};
const html = async (extra?: { sp?: Record<string, string>; hasta?: string }) => renderToStaticMarkup(await seccion(extra));
const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };
const MARCA = { tipo: 'fin_jornada', momento: '2026-12-10T18:30', nota: 'me lo dijo por teléfono' };
const asiento = (o: Partial<Asiento>): Asiento => ({
  id: 'x', tipo: 'inicio_jornada', momento: '2026-12-10T14:00:00Z', procedencia: 'declarado_operador', origenRef: null, waMessageId: null, viajeId: null,
  registradoPorEmail: null, nota: null, corrigeA: null, anuladoEn: null, anuladoPorEmail: null, anuladoMotivo: null, ...o,
});
const diaDe = (dia: string, asientos: Asiento[], estado = 'abierto') => ({
  id: `jd-${dia}`, operadorId: OP, dia, estado, cerradoEn: null, cerradoPorEmail: null, conformeOperadorEn: null, conformeWaMessageId: null, asientos,
});
const nadaEscrito = () => { for (const f of [m.anular, m.cerrar, m.asentar, m.asegurar, m.bitacora]) expect(f).not.toHaveBeenCalled(); };

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-24T18:00:00Z'), toFake: ['Date'] });
  Object.assign(m, {
    rol: 'flota_admin', perfil: null, patioJefe: null, patioOperador: NORTE, terminalCae: false, correo: 'jefe@flota.test',
    dias: [], truncada: false, leeCae: false, politica: null, asientos: [], dia: '2026-12-10',
  });
  m.anular.mockResolvedValue({ ok: true }); m.cerrar.mockResolvedValue({ ok: true });
  m.asentar.mockResolvedValue('asentado'); m.asegurar.mockResolvedValue({ id: 'jd-nueva' }); m.bitacora.mockResolvedValue(true);
});

describe('quién la ve y a quién se le ofrece corregir', () => {
  it('el perfil de cinco agentes y los roles sin operación no la ven', async () => {
    expect(await veJornada('t1', 'flota_admin')).toBe(true);
    expect(await veJornada('t1', 'encargado')).toBe(true);
    expect(await veJornada('t1', 'contador')).toBe(false);
    m.perfil = 'cinco_agentes';
    expect(await veJornada('t1', 'flota_admin')).toBe(false);
  });

  it('jefe de su patio sí; de otro patio solo mira y se le dice; patio ilegible, nada', async () => {
    m.rol = 'encargado'; m.patioJefe = NORTE;
    expect((await seccion()).props.acciones).not.toBeNull();
    m.patioOperador = SUR;
    expect((await seccion()).props).toMatchObject({ acciones: null, otroPatio: true });
    m.patioJefe = undefined;
    expect((await seccion()).props.acciones).toBeNull();
    m.patioJefe = NORTE; m.terminalCae = true;
    expect((await seccion()).props.acciones).toBeNull();
  });

  it('los umbrales se enlazan solo para quien administra', async () => {
    expect((await seccion({ sp: { tenant: 't1' } })).props.hrefPolitica).toBe('/dashboard/agentes/liquidacion/configuracion?tenant=t1#jornada');
    m.rol = 'encargado';
    expect((await seccion()).props.hrefPolitica).toBeNull();
  });
});

describe('anular una marca', () => {
  it('firma, guarda el motivo y anota sobre la jornada REAL del asiento', async () => {
    const r = await (await acciones()).anular(null, fd({ asientoId: AS_NORTE, motivo: 'hora equivocada', jornadaId: JD_SUR }));
    expect(r).toMatchObject({ ok: true });
    expect(m.anular).toHaveBeenCalledWith({ tenantId: 't1', asientoId: AS_NORTE, motivo: 'hora equivocada', usuarioId: 'u1', usuarioEmail: 'jefe@flota.test' });
    expect(m.bitacora.mock.calls[0][0]).toMatchObject({ accion: 'jornada.marca_anulada', entidadId: JD_NORTE });
  });

  it('el jefe con patio no anula la de otro patio, ni una inexistente, ni con la base caída', async () => {
    const a = await acciones();
    m.rol = 'encargado'; m.patioJefe = NORTE;
    expect(await a.anular(null, fd({ asientoId: AS_SUR, motivo: 'hora equivocada' }))).toMatchObject({ ok: false, error: expect.stringMatching(/no es de tu patio/) });
    expect(await a.anular(null, fd({ asientoId: 'zzz', motivo: 'hora equivocada' }))).toMatchObject({ ok: false });
    m.terminalCae = true;
    const caida = await a.anular(null, fd({ asientoId: AS_NORTE, motivo: 'hora equivocada' }));
    expect(caida).toMatchObject({ ok: false });
    expect(JSON.stringify(caida)).not.toContain('timeout');
    nadaEscrito();
  });

  it('sin motivo, sin firma, sin rol, sin patio legible o con el perfil restringido no escribe', async () => {
    const a = await acciones();
    const intento = (motivo = 'hora equivocada') => a.anular(null, fd({ asientoId: AS_NORTE, motivo }));
    expect(await intento('mal')).toMatchObject({ ok: false });
    m.correo = null; expect(await intento()).toMatchObject({ ok: false }); m.correo = 'jefe@flota.test';
    m.rol = 'contador'; expect(await intento()).toMatchObject({ ok: false });
    m.rol = 'encargado'; m.patioJefe = undefined; expect(await intento()).toMatchObject({ ok: false });
    m.rol = 'flota_admin'; m.perfil = 'cinco_agentes'; expect(await intento()).toMatchObject({ ok: false });
    nadaEscrito();
  });

  it('el texto crudo de la base no llega a la pantalla', async () => {
    m.anular.mockResolvedValue({ ok: false, error: 'canceling statement due to statement timeout' });
    const r = await (await acciones()).anular(null, fd({ asientoId: AS_NORTE, motivo: 'hora equivocada' }));
    expect(r).toMatchObject({ ok: false, error: expect.not.stringContaining('statement') });
    expect(m.bitacora).not.toHaveBeenCalled();
  });
});

describe('agregar una marca', () => {
  it('en un día con expediente: hora del centro de México, firmada como captura de oficina', async () => {
    expect(await (await acciones()).capturar(null, fd({ ...MARCA, jornadaId: JD_NORTE }))).toMatchObject({ ok: true });
    expect(m.asegurar).not.toHaveBeenCalled();
    expect(m.asentar.mock.calls[0][0]).toMatchObject({
      jornadaId: JD_NORTE, tenantId: 't1', tipo: 'fin_jornada', procedencia: 'capturado_contralor', registradoPorEmail: 'jefe@flota.test', corrigeA: null,
    });
    expect(m.asentar.mock.calls[0][0].momento.toISOString()).toBe('2026-12-11T00:30:00.000Z');
  });

  it('en un día sin expediente lo abre para ESTE operador, en el día de la fecha', async () => {
    expect(await (await acciones()).capturar(null, fd({ ...MARCA, operadorId: 'otro' }))).toMatchObject({ ok: true });
    expect(m.asegurar).toHaveBeenCalledWith('t1', OP, '2026-12-10');
    expect(m.asentar.mock.calls[0][0]).toMatchObject({ jornadaId: 'jd-nueva' });
  });

  it('una marca rechazada no abre un expediente vacío: sin fuente, 30 de febrero, futura, tipo ajeno', async () => {
    const a = await acciones();
    for (const c of [{ nota: '' }, { momento: '' }, { momento: '2026-02-30T08:00' }, { momento: '2026-12-25T08:00' }, { tipo: 'siesta' }]) {
      expect(await a.capturar(null, fd({ ...MARCA, ...c })), JSON.stringify(c)).toMatchObject({ ok: false });
    }
    nadaEscrito();
  });

  it('fuera del día del expediente, corrigiendo una marca viva o sin poder leer el día: no escribe', async () => {
    const a = await acciones();
    expect(await a.capturar(null, fd({ ...MARCA, jornadaId: JD_NORTE, momento: '2026-12-15T08:00' }))).toMatchObject({ ok: false });
    m.asientos = [asiento({ id: 'viva' })];
    expect(await a.capturar(null, fd({ ...MARCA, jornadaId: JD_NORTE, corrigeA: 'viva' }))).toMatchObject({ ok: false });
    m.asientos = null;
    expect(await a.capturar(null, fd({ ...MARCA, jornadaId: JD_NORTE, corrigeA: 'viva' }))).toMatchObject({ ok: false });
    m.dia = null;
    expect(await a.capturar(null, fd({ ...MARCA, jornadaId: JD_NORTE }))).toMatchObject({ ok: false });
    nadaEscrito();
  });

  it('el jefe con patio no agrega en otro patio, ni por jornada ni abriendo el día', async () => {
    const a = await acciones();
    m.rol = 'encargado'; m.patioJefe = NORTE; m.patioOperador = SUR;
    expect(await a.capturar(null, fd({ ...MARCA, jornadaId: JD_SUR }))).toMatchObject({ ok: false });
    expect(await a.capturar(null, fd(MARCA))).toMatchObject({ ok: false });
    nadaEscrito();
  });

  it('una marca duplicada se explica y no deja bitácora', async () => {
    m.asentar.mockResolvedValue('ya_estaba');
    expect(await (await acciones()).capturar(null, fd({ ...MARCA, jornadaId: JD_NORTE }))).toMatchObject({ ok: false, error: expect.stringMatching(/Anúlala primero/) });
    expect(m.bitacora).not.toHaveBeenCalled();
  });
});

describe('cerrar el día', () => {
  it('cierra con firma; otro patio no; ya cerrado se dice con sus palabras', async () => {
    const a = await acciones();
    expect(await a.cerrar(null, fd({ jornadaId: JD_NORTE }))).toMatchObject({ ok: true });
    expect(m.cerrar).toHaveBeenCalledWith({ tenantId: 't1', jornadaId: JD_NORTE, usuarioId: 'u1', usuarioEmail: 'jefe@flota.test' });
    m.cerrar.mockResolvedValue({ ok: false, error: 'Ese día no existe en tu flota o ya estaba cerrado.' });
    expect(await a.cerrar(null, fd({ jornadaId: JD_NORTE }))).toMatchObject({ error: expect.stringMatching(/ya estaba cerrado/) });
    m.cerrar.mockClear();
    m.rol = 'encargado'; m.patioJefe = NORTE;
    expect(await a.cerrar(null, fd({ jornadaId: JD_SUR }))).toMatchObject({ ok: false });
    expect(m.cerrar).not.toHaveBeenCalled();
  });
});

describe('lo que se pinta', () => {
  it('una lectura caída se dice y no parece «sin registro»', async () => {
    m.leeCae = true;
    const h = await html();
    expect(h).toContain('No se pudo leer el registro de jornada');
    expect(h).not.toContain('Sin registro en estas semanas');
    expect(h).not.toContain('Semana contra el tope');
  });

  it('cada hora con su procedencia; sin fin no hay total inventado; un fin de madrugada lleva su fecha', async () => {
    m.dias = [
      diaDe('2026-12-21', [asiento({ momento: '2026-12-21T14:00:00Z' })]),
      diaDe('2026-12-22', [asiento({ id: 'a', momento: '2026-12-22T14:00:00Z', procedencia: 'gps' }), asiento({ id: 'b', tipo: 'fin_jornada', momento: '2026-12-23T07:10:00Z' })]),
    ];
    const h = await html();
    expect(h).toContain('Derivado del GPS de la unidad');
    expect(h).toContain('no se puede calcular');
    expect(h).toMatch(/<td[^>]*>23.dic\S* 01:10/);
    expect(h).toContain('sin descanso reportado');
    expect(h).toContain('Posible exceso');
  });

  it('una semana completa se evalúa contra el tope; con huecos no concluye; recortada no se evalúa', async () => {
    const jornada = (dia: string, horas: number) => diaDe(dia, [
      asiento({ id: `${dia}i`, momento: `${dia}T12:00:00Z` }),
      asiento({ id: `${dia}a`, tipo: 'inicio_descanso', momento: `${dia}T15:00:00Z` }),
      asiento({ id: `${dia}b`, tipo: 'fin_descanso', momento: `${dia}T16:00:00Z` }),
      asiento({ id: `${dia}f`, tipo: 'fin_jornada', momento: new Date(Date.parse(`${dia}T13:00:00Z`) + horas * 3_600_000).toISOString() }),
    ]);
    m.dias = ['14', '15', '16', '17', '18', '19', '20'].map((d) => jornada(`2026-12-${d}`, 9));
    const p = (await seccion()).props;
    expect(p.lectura!.semanas).toHaveLength(1);
    expect(p.lectura!.semanas![0]).toMatchObject({ desde: '2026-12-14', diasSinExpediente: [], riesgo: { horasMedidas: 63, topeOrdinariaHoras: 48, veredicto: 'exceso' } });
    m.dias = m.dias.slice(0, 3);
    expect(await html()).toContain('faltan 4 días sin registro');
    m.truncada = true;
    expect((await seccion()).props.lectura!.semanas).toBeNull();
    expect(await html()).toContain('No se evaluó ninguna semana');
  });

  it('las anuladas se cuentan en el detalle y la ventana conserva la flota', async () => {
    const h = await html({ sp: { tenant: 't-9', rol: 'encargado' }, hasta: '2026-12-13' });
    expect(h).toContain('?tenant=t-9&amp;rol=encargado&amp;jh=2026-11-22#jornada');
    expect(h).toContain('Siguientes');
    expect(await html()).not.toContain('Siguientes');
  });
});

describe('el panel del día', () => {
  it('enseña las anuladas con quién y por qué, y sin acciones no pinta formularios', async () => {
    const { PanelDia } = await import('./jornada-formas');
    m.dias = [diaDe('2026-12-10', [
      asiento({ id: 'v' }),
      asiento({ id: 'n', tipo: 'fin_jornada', anuladoEn: '2026-12-11T14:00:00Z', anuladoPorEmail: 'quien@flota.test', anuladoMotivo: 'hora equivocada' }),
    ])];
    const p = (await seccion()).props;
    const fila = p.lectura!.filas[0];
    const solo = renderToStaticMarkup(<PanelDia fila={fila} acciones={null} />);
    expect(solo).toContain('1 marca anulada');
    expect(solo).toContain('quien@flota.test');
    expect(solo).not.toContain('<form');
    // Las frases del motor no enseñan identificadores internos.
    m.dias = [diaDe('2026-12-11', [asiento({ id: 'g', procedencia: 'gps', momento: '2026-12-11T14:00:00Z' }), asiento({ id: 'h', tipo: 'fin_jornada', momento: '2026-12-11T20:00:00Z' })])];
    const mezclada = renderToStaticMarkup(<PanelDia fila={(await seccion()).props.lectura!.filas[0]} acciones={null} />);
    expect(mezclada).toContain('inicio: derivado del GPS de la unidad; fin: declarado por el operador');
    expect(mezclada).not.toContain('declarado_operador');
    const conAcciones = renderToStaticMarkup(<PanelDia fila={fila} acciones={p.acciones} />);
    expect(conAcciones).toContain('name="motivo"');
    expect(conAcciones).toContain('Cerrar el día');
    // Sin hora precargada: una hora por omisión, firmada sin mirar, es una cifra inventada.
    expect(conAcciones).toMatch(/<input[^>]*type="datetime-local"[^>]*>/);
    expect(conAcciones).not.toMatch(/type="datetime-local"[^>]*value="2/);
  });
});
