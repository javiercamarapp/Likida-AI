import { describe, it, expect } from 'vitest';
import { ENFRIAMIENTO_REAPERTURA_H, NOTA_RESUELTO_SOLO, PREFIJO_BARRIDO, barrerSaludDeFlota, llaveBarrido, planBarrido, type DepsBarrido, type TareaDeSistema } from './barrido_salud';
import { AGENTES_VIGILADOS, resumirSalud, type EntradaSalud, type LatidoVisto } from './salud_agentes';
import { DESTINOS } from './escalamiento';

const AHORA = new Date('2026-10-02T15:00:00Z');
const T = 'f0000000-0000-4000-8000-000000000001';
const ok = (haceMin = 3): LatidoVisto => ({ estado: 'ok', haceMin, ultimoEstado: 'ok' });

/** Una flota sana: todos los latidos al día, sin fallas. */
function sana(sobre: Partial<EntradaSalud> = {}): EntradaSalud {
  const latidos: Record<string, LatidoVisto> = {};
  for (const a of AGENTES_VIGILADOS) if (a.cron) latidos[a.cron] = ok();
  return { ahora: AHORA, latidos, corridas: {}, enviosSinSalir: { vigiaFallidos24h: 0, buzonEntregasConProblema: 0 }, ...sobre };
}

/** La base de tareas en memoria: la unicidad de «una abierta por llave» es la del índice de la 0650. */
function armar(entradas: EntradaSalud[]) {
  let i = 0;
  const abiertas = new Map<string, TareaDeSistema & { nota?: string }>();
  const cerradas: string[] = [];
  const deps: DepsBarrido = {
    async salud() { return entradas[Math.min(i++, entradas.length - 1)]; },
    async abrirTarea(_t, t) { if (abiertas.has(t.dedupe)) return 'ya_abierta'; abiertas.set(t.dedupe, t); return 'creada'; },
    async tareasAbiertas() { return [...abiertas.keys()]; },
    async cerrarTarea(_t, dedupe, nota) { if (!abiertas.has(dedupe)) return false; abiertas.delete(dedupe); cerradas.push(`${dedupe}|${nota}`); return true; },
  };
  return { deps, abiertas, cerradas };
}

describe('qué agentes vigila el barrido', () => {
  it('carta-porte-docs ENTRA: su cron ya late cada 5 min y un documento sin procesar no hace ruido', () => {
    const cp = AGENTES_VIGILADOS.find((a) => a.id === 'carta_porte');
    expect(cp).toMatchObject({ cron: 'carta-porte-docs', corridas: null, pantalla: '/dashboard/agentes/carta-porte', destino: 'jefe_de_trafico' });
  });

  it('todo agente vigilado tiene un destino del dominio cerrado y su pantalla', () => {
    for (const a of AGENTES_VIGILADOS) {
      expect(DESTINOS as readonly string[], a.id).toContain(a.destino);
      expect(a.pantalla, a.id).toMatch(/^\/dashboard\//);
    }
  });

  it('un latido vencido de carta-porte-docs es una falla y se le avisa al jefe de tráfico', () => {
    const e = sana({ latidos: { ...sana().latidos!, 'carta-porte-docs': { estado: 'vencido', haceMin: 40, ultimoEstado: 'ok' } } });
    const plan = planBarrido(e);
    expect(plan.abrir).toHaveLength(1);
    expect(plan.abrir[0]).toMatchObject({ agente: 'carta_porte', destino: 'jefe_de_trafico', dedupe: 'barrido:carta_porte' });
    expect(plan.abrir[0].resumen).toMatch(/dejó de latir/);
    expect(plan.abrir[0].resumen).toContain('/dashboard/agentes/carta-porte');
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Hallazgo medio del orquestador (auditoría): GPS, Jornada (motor y alerta de tope) y Reglas tenían latido propio
  // y `alertarOperador` AL EQUIPO DE LIKIDA, pero no estaban en `AGENTES_VIGILADOS` — una caída ahí nunca abría una
  // tarea `falla_de_agente` visible para LA FLOTA. Mismo molde que la prueba de carta-porte-docs arriba: cada uno
  // vencido abre su propia tarea con el destino y la pantalla correctas.
  // ═══════════════════════════════════════════════════════════════════════════
  it.each([
    { id: 'gps', cron: 'gps', pantalla: '/dashboard/viajes-en-vivo' },
    { id: 'jornada', cron: 'jornada', pantalla: '/dashboard/operadores' },
    { id: 'jornada_alertas', cron: 'jornada-alertas', pantalla: '/dashboard/operadores' },
    { id: 'reglas', cron: 'escalar', pantalla: '/dashboard/reglas' },
  ])('un latido vencido de $cron (agente $id) es una falla y abre su propia tarea', ({ id, cron, pantalla }) => {
    const e = sana({ latidos: { ...sana().latidos!, [cron]: { estado: 'vencido', haceMin: 40, ultimoEstado: 'ok' } } });
    const plan = planBarrido(e);
    const propia = plan.abrir.find((a) => a.agente === id);
    expect(propia, `agente ${id} (cron ${cron}) debería abrir tarea`).toBeDefined();
    expect(propia).toMatchObject({ agente: id, destino: 'jefe_de_trafico', dedupe: `barrido:${id}` });
    expect(propia!.resumen).toMatch(/dejó de latir/);
    expect(propia!.resumen).toContain(pantalla);
  });

  it('GPS, Jornada (motor y alerta) y Reglas están en AGENTES_VIGILADOS con el cron correcto', () => {
    const porId = new Map(AGENTES_VIGILADOS.map((a) => [a.id, a]));
    expect(porId.get('gps')).toMatchObject({ cron: 'gps', corridas: null });
    expect(porId.get('jornada')).toMatchObject({ cron: 'jornada', corridas: null });
    expect(porId.get('jornada_alertas')).toMatchObject({ cron: 'jornada-alertas', corridas: null });
    // Reglas (vigilante.ts) no tiene cron propio: corre dentro de `escalar` (`vigilarReglas`, llamado desde
    // `cron/escalar/route.ts`), así que su latido es el de ese cron.
    expect(porId.get('reglas')).toMatchObject({ cron: 'escalar', corridas: null });
  });
});

describe('qué es una falla y qué no', () => {
  it('son fallas: latido vencido, último latido en fallo, corrida fallida, 3 corridas fallidas y respuestas del Vigía sin salir', () => {
    const e = sana({
      latidos: { ...sana().latidos!, 'conductor-hitos': { estado: 'vencido', haceMin: 95, ultimoEstado: 'ok' }, peajes: { estado: 'ok', haceMin: 2, ultimoEstado: 'fallo' } },
      corridas: { cobranza: [{ estado: 'fallo', inicio: '2026-10-02T14:00:00Z', fin: '2026-10-02T14:01:00Z', error: 'Meta rechazó la plantilla' }] },
      enviosSinSalir: { vigiaFallidos24h: 4, buzonEntregasConProblema: 0 },
    });
    const ids = planBarrido(e).abrir.map((a) => a.agente).sort();
    expect(ids).toEqual(['cobranza', 'conductor', 'peajes', 'vigia']);
  });

  it('NO son fallas: nunca ha latido, corrida a medias, sin datos, lecturas que no se pudieron hacer ni entregas del buzón', () => {
    const e = sana({
      latidos: { ...sana().latidos!, 'liquidaciones-externas': { estado: 'sin_latido', haceMin: null, ultimoEstado: null } },
      corridas: { facturas: [{ estado: 'parcial', inicio: '2026-10-02T14:00:00Z', fin: null, error: null }], liquidacion: null },
      enviosSinSalir: { vigiaFallidos24h: null, buzonEntregasConProblema: 12 },
    });
    expect(planBarrido(e).abrir).toEqual([]);
    // y los problemas siguen visibles para quien pregunta al asistente
    const r = resumirSalud(e);
    expect(r.agentes.find((a) => a.agente === 'buzon')!.problemas.join(' ')).toMatch(/12 entregas/);
  });
});

describe('el barrido de una flota', () => {
  const caida = (): EntradaSalud => sana({ latidos: { ...sana().latidos!, vigia: { estado: 'vencido', haceMin: 50, ultimoEstado: 'ok' } } });

  it('abre UNA tarea por agente caído para la persona que le toca, y barrer otra vez no la duplica', async () => {
    const { deps, abiertas } = armar([caida()]);
    const r1 = await barrerSaludDeFlota(T, AHORA, deps);
    expect(r1).toMatchObject({ abiertas: 1, yaAbiertas: 0, cerradas: 0 });
    expect([...abiertas.keys()]).toEqual([llaveBarrido('vigia')]);
    expect(abiertas.get('barrido:vigia')!.destino).toBe('mesa_de_control');
    const r2 = await barrerSaludDeFlota(T, AHORA, deps);
    expect(r2).toMatchObject({ abiertas: 0, yaAbiertas: 1 });
    expect(abiertas.size).toBe(1);
  });

  it('cuando el agente se recupera la tarea se cierra sola, diciéndolo', async () => {
    const { deps, abiertas, cerradas } = armar([caida(), sana()]);
    await barrerSaludDeFlota(T, AHORA, deps);
    const r = await barrerSaludDeFlota(T, AHORA, deps);
    expect(r.cerradas).toBe(1);
    expect(abiertas.size).toBe(0);
    expect(cerradas[0]).toMatch(/Se resolvió solo/);
  });

  it('una lectura ciega NO cierra: «no sé» no es «sano»', async () => {
    const ciega = sana({ latidos: null });
    const { deps, abiertas } = armar([caida(), ciega]);
    await barrerSaludDeFlota(T, AHORA, deps);
    const r = await barrerSaludDeFlota(T, AHORA, deps);
    expect(r.cerradas).toBe(0);
    expect(abiertas.has('barrido:vigia')).toBe(true);
  });

  it('solo cierra las tareas del barrido: la del asistente (otra llave) no se toca', async () => {
    const { deps, abiertas } = armar([sana()]);
    abiertas.set('mesa_de_control|posible_emergencia|v1', { destino: 'mesa_de_control', resumen: 'x', dedupe: 'mesa_de_control|posible_emergencia|v1' });
    abiertas.set(`${PREFIJO_BARRIDO}vigia`, { destino: 'mesa_de_control', resumen: 'x', dedupe: 'barrido:vigia' });
    const r = await barrerSaludDeFlota(T, AHORA, deps);
    expect(r.cerradas).toBe(1);
    expect([...abiertas.keys()]).toEqual(['mesa_de_control|posible_emergencia|v1']);
  });

  it('con la tabla sin migrar no insiste y lo dice', async () => {
    const { deps } = armar([caida()]);
    const r = await barrerSaludDeFlota(T, AHORA, { ...deps, abrirTarea: async () => 'no_disponible' });
    expect(r.noDisponible).toBe(true);
  });

  it('el resumen de la tarea no lleva números largos ni ligas aunque el error de la corrida los traiga', () => {
    const e = sana({ corridas: { cobranza: [{ estado: 'fallo', inicio: '2026-10-02T14:00:00Z', fin: null, error: 'falló con 5215551234567 en https://x.test/a?t=1' }] } });
    const t = planBarrido(e).abrir.find((a) => a.agente === 'cobranza')!;
    expect(t.resumen).not.toMatch(/\d{10}/);
    expect(t.resumen).not.toMatch(/https?:/);
    expect(t.resumen.length).toBeLessThanOrEqual(300);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Ronda 09 · adversarial: el latido es GLOBAL del entorno. Un fallo de un cron abría tareas (y correos) en todas las flotas, usaran o no
// el agente, y al volver a la normalidad se cerraban y se reabrían con otro correo en bucle.
// ═══════════════════════════════════════════════════════════════════════════
describe('un latido global no abre tareas en flotas que no usan el agente', () => {
  const vigiaCaido = (usa?: Record<string, boolean>): EntradaSalud =>
    sana({ latidos: { ...sana().latidos!, vigia: { estado: 'ok', haceMin: 1, ultimoEstado: 'fallo' } }, ...(usa ? { usa } : {}) });

  it('con el Vigía apagado en la flota, su último latido en fallo se ve como problema pero NO abre tarea', () => {
    const e = vigiaCaido({ vigia: false });
    expect(planBarrido(e).abrir).toEqual([]);
    expect(resumirSalud(e).agentes.find((a) => a.agente === 'vigia')!.problemas.join(' ')).toMatch(/último latido reportó un fallo/);
  });

  it('un latido vencido tampoco abre tarea en la flota que no usa ese agente', () => {
    const e = sana({ latidos: { ...sana().latidos!, peajes: { estado: 'vencido', haceMin: 90, ultimoEstado: 'ok' } }, usa: { peajes: false } });
    expect(planBarrido(e).abrir).toEqual([]);
  });

  it('la flota que SÍ lo usa (o sin dato de uso) conserva la falla', () => {
    expect(planBarrido(vigiaCaido({ vigia: true })).abrir.map((a) => a.agente)).toEqual(['vigia']);
    expect(planBarrido(vigiaCaido()).abrir.map((a) => a.agente)).toEqual(['vigia']);
  });

  it('lo que es de la flota (sus corridas, sus envíos sin salir) sigue abriendo tarea aunque el latido no cuente', () => {
    const e = sana({
      usa: { vigia: false, cobranza: false },
      corridas: { cobranza: [{ estado: 'fallo', inicio: '2026-10-02T14:00:00Z', fin: null, error: 'x' }] },
      enviosSinSalir: { vigiaFallidos24h: 3, buzonEntregasConProblema: 0 },
    });
    expect(planBarrido(e).abrir.map((a) => a.agente).sort()).toEqual(['cobranza', 'vigia']);
  });
});

describe('anti-rebote: una falla que va y viene no abre, cierra y reabre con un correo cada vez', () => {
  const caida = (): EntradaSalud => sana({ latidos: { ...sana().latidos!, vigia: { estado: 'ok', haceMin: 1, ultimoEstado: 'fallo' } } });

  function conHistorial(entradas: EntradaSalud[]) {
    const base = armar(entradas);
    const cierres: Array<{ dedupe: string; en: number; nota: string }> = [];
    const deps: DepsBarrido = {
      ...base.deps,
      async cerrarTarea(t, dedupe, nota) { const ok = await base.deps.cerrarTarea(t, dedupe, nota); if (ok) cierres.push({ dedupe, en: AHORA.getTime(), nota }); return ok; },
      async cerradaSolaDesde(_t, dedupe, desde) { return cierres.some((c) => c.dedupe === dedupe && c.nota === NOTA_RESUELTO_SOLO && c.en >= desde.getTime()); },
    };
    return { deps, abiertas: base.abiertas, cierres };
  }

  it('abre, se resuelve sola, y una recaída dentro de la ventana NO abre otra tarea', async () => {
    const { deps, abiertas, cierres } = conHistorial([caida(), sana(), caida()]);
    expect((await barrerSaludDeFlota(T, AHORA, deps)).abiertas).toBe(1);
    expect((await barrerSaludDeFlota(T, AHORA, deps)).cerradas).toBe(1);
    const r = await barrerSaludDeFlota(T, new Date(AHORA.getTime() + 3_600_000), deps);
    expect(r).toMatchObject({ abiertas: 0, enfriadas: 1 });
    expect(abiertas.size).toBe(0);
    expect(cierres).toHaveLength(1);
  });

  it('pasada la ventana, la falla nueva SÍ abre tarea', async () => {
    const { deps } = conHistorial([caida(), sana(), caida()]);
    await barrerSaludDeFlota(T, AHORA, deps);
    await barrerSaludDeFlota(T, AHORA, deps);
    const r = await barrerSaludDeFlota(T, new Date(AHORA.getTime() + (ENFRIAMIENTO_REAPERTURA_H + 1) * 3_600_000), deps);
    expect(r).toMatchObject({ abiertas: 1, enfriadas: 0 });
  });

  it('una falla que SIGUE no se afecta: su tarea sigue abierta y no cuenta como enfriada', async () => {
    const { deps } = conHistorial([caida()]);
    await barrerSaludDeFlota(T, AHORA, deps);
    expect(await barrerSaludDeFlota(T, AHORA, deps)).toMatchObject({ abiertas: 0, yaAbiertas: 1, enfriadas: 0 });
  });
});

// A85-AGE-01 / A85-AGE-02 (auditoría 85, 27-dic-2026).
describe('un agente apagado a propósito no es «al día» ni cierra tareas', () => {
  const apagado: LatidoVisto = { estado: 'ok', haceMin: 3, ultimoEstado: 'saltado', apagado: true };
  const todoApagado = (): EntradaSalud => sana({ latidos: Object.fromEntries(Object.keys(sana().latidos!).map((k) => [k, apagado])) });

  it('con el interruptor global apagado todos se reportan «apagado» y nadie cuenta como sano', () => {
    const r = resumirSalud(todoApagado());
    expect(r.agentes.every((a) => a.estado === 'apagado')).toBe(true);
    expect(r.apagados).toBe(AGENTES_VIGILADOS.length);
    expect(planBarrido(todoApagado())).toEqual({ abrir: [], sanos: [] });
  });

  it('el barrido NO cierra con «se resolvió solo» la tarea de un agente que se apagó', async () => {
    const vencido = sana({ latidos: { ...sana().latidos!, gps: { estado: 'vencido', haceMin: 40, ultimoEstado: 'ok' } } });
    const m = armar([vencido, todoApagado()]);
    await barrerSaludDeFlota(T, AHORA, m.deps);
    const r = await barrerSaludDeFlota(T, AHORA, m.deps);
    expect(r.cerradas).toBe(0);
    expect([...m.abiertas.keys()]).toContain('barrido:gps');
  });

  it('la palanca de cobranza apaga solo a cobranza, aunque `escalar` siga latiendo', () => {
    const r = resumirSalud(sana({ apagados: ['cobranza'] }));
    expect(r.agentes.filter((a) => a.estado === 'apagado').map((a) => a.agente)).toEqual(['cobranza']);
    expect(planBarrido(sana({ apagados: ['cobranza'] })).sanos).not.toContain('cobranza');
  });

  it('un salto que no declara interruptor sigue sin contar como apagado', () => {
    const e = sana({ latidos: { ...sana().latidos!, gps: { estado: 'ok', haceMin: 3, ultimoEstado: 'saltado', apagado: false } } });
    expect(resumirSalud(e).agentes.find((a) => a.agente === 'gps')!.estado).toBe('al_dia');
  });
});

describe('cobranza se vigila con el cron que de verdad la despacha', () => {
  it('`escalar` vencido es falla de cobranza; el runner no', () => {
    const con = (cron: string) => planBarrido(sana({ latidos: { ...sana().latidos!, [cron]: { estado: 'vencido', haceMin: 300, ultimoEstado: 'ok' } } })).abrir.map((a) => a.agente);
    expect(con('escalar')).toContain('cobranza');
    expect(con('runner')).not.toContain('cobranza');
  });
});
