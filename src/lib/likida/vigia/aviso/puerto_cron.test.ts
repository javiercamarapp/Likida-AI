import { beforeEach, describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// EL PUERTO REAL, DE PUNTA A PUNTA: el barrido de verdad + generador + cambios + entrega sobre una base en memoria; solo Meta es un doble.
// Lo que más importa: una flota que ya traía el aviso «encendido» y en modo autónomo NO arma ni manda nada sin sus llaves (1047).
// Datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

type Fila = Record<string, unknown>;
const base = vi.hoisted(() => ({ t: {} as Record<string, Array<Record<string, unknown>>>, faltan: new Set<string>(), fallan: new Set<string>(), n: 0 }));

function consulta(tabla: string) {
  const filtros: Array<(r: Fila) => boolean> = [];
  let op = 'select'; let datos: Fila = {}; let uno = false; let rango: [number, number] | null = null;
  const cmp = (a: unknown, b: unknown): number => {
    const [x, y] = [Date.parse(String(a)), Date.parse(String(b))];
    return !Number.isNaN(x) && !Number.isNaN(y) ? x - y : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  };
  const uso = (f: (r: Fila) => boolean) => { filtros.push(f); return b; };
  const nulo = (v: unknown) => v === null || v === undefined;
  const ejecutar = (): { data: unknown; error: { message: string; code?: string } | null } => {
    if (base.faltan.has(tabla)) return { data: null, error: { message: 'no existe', code: '42P01' } };
    if (base.fallan.has(tabla)) return { data: null, error: { message: 'base caída', code: 'XX000' } };
    const t = (base.t[tabla] ??= []);
    if (op === 'insert') {
      if (tabla === 'vigia_aviso' && t.some((r) => r.fila_id === datos.fila_id && r.huella === datos.huella)) return { data: null, error: { message: 'dup', code: '23505' } };
      t.push({ id: `av-${++base.n}`, creado_en: AHORA.toISOString(), intentos: 0, reclamo_token: null, reclamo_expira_en: null, aprobado_por: null, error: null, enviado_en: null, ...datos });
      return { data: null, error: null };
    }
    const hits = t.filter((r) => filtros.every((f) => f(r)));
    if (op === 'update') for (const r of hits) Object.assign(r, datos, datos.estado && datos.estado !== 'aprobado' ? { reclamo_token: null, reclamo_expira_en: null } : {});
    const out = rango ? hits.slice(rango[0], rango[1] + 1) : hits;
    return { data: uno ? (out[0] ?? null) : out.map((r) => ({ ...r })), error: null };
  };
  const b = {
    select: () => b, order: () => b,
    limit: (n: number) => { rango = [0, n - 1]; return b; }, range: (a: number, z: number) => { rango = [a, z]; return b; },
    maybeSingle: () => { uno = true; return b; },
    eq: (k: string, v: unknown) => uso((r) => r[k] === v), neq: (k: string, v: unknown) => uso((r) => r[k] !== v),
    in: (k: string, vs: unknown[]) => uso((r) => vs.includes(r[k])),
    is: (k: string, v: unknown) => uso((r) => (r[k] ?? null) === v),
    not: (k: string, _op: string, _v: null) => uso((r) => !nulo(r[k])),
    gte: (k: string, v: unknown) => uso((r) => !nulo(r[k]) && cmp(r[k], v) >= 0), lte: (k: string, v: unknown) => uso((r) => !nulo(r[k]) && cmp(r[k], v) <= 0),
    lt: (k: string, v: unknown) => uso((r) => !nulo(r[k]) && cmp(r[k], v) < 0),
    or: (e: string) => {
      if (e.startsWith('reclamo_token.is.null,')) return uso((r) => nulo(r.reclamo_token) || cmp(r.reclamo_expira_en, AHORA) <= 0);
      const m = /^aprobado_por\.not\.is\.null,creado_en\.gte\."(.+)"$/.exec(e);
      if (!m) throw new Error(`or no soportado: ${e}`);
      return uso((r) => !nulo(r.aprobado_por) || cmp(r.creado_en, m[1]) >= 0);
    },
    insert: (d: Fila) => { op = 'insert'; datos = d; return b; }, update: (d: Fila) => { op = 'update'; datos = d; return b; },
    then: (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve().then(ejecutar).then(ok, ko),
  };
  return b;
}
function rpc(nombre: string, p: Fila) {
  const a = (base.t.vigia_aviso ?? []).find((r) => r.tenant_id === p.p_tenant && r.id === p.p_id);
  if (nombre === 'vigia_aviso_reclamar') {
    const c = (base.t.vigia_aviso_config ?? []).find((r) => r.tenant_id === p.p_tenant);
    if (!a || a.estado !== 'aprobado' || a.reclamo_token || c?.habilitado !== true) return Promise.resolve({ data: [], error: null });
    Object.assign(a, { reclamo_token: 'tok', reclamo_expira_en: '2099-01-01T00:00:00Z', intentos: Number(a.intentos) + 1 });
    return Promise.resolve({ data: [{ o_id: a.id, o_token: 'tok' }], error: null });
  }
  if (nombre === 'vigia_aviso_cerrar') {
    if (!a || a.reclamo_token !== p.p_token) return Promise.resolve({ data: false, error: null });
    Object.assign(a, { estado: p.p_estado, error: p.p_error ?? null, enviado_en: p.p_estado === 'enviado' ? AHORA.toISOString() : null, reclamo_token: null, reclamo_expira_en: null });
    return Promise.resolve({ data: true, error: null });
  }
  throw new Error(`rpc no soportada: ${nombre}`);
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: consulta, rpc }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const perfil = vi.hoisted(() => ({ valor: null as string | null, standby: new Set<string>() }));
vi.mock('@/lib/auth/perfil_tenant', async () => ({
  ...(await vi.importActual<typeof import('@/lib/auth/perfil_tenant')>('@/lib/auth/perfil_tenant')),
  perfilDeTenant: async () => perfil.valor, moduloEnStandBy: async (t: string) => perfil.standby.has(t),
}));
const enviar = vi.hoisted(() => vi.fn());
vi.mock('@/lib/meta/enviar_con_fallback', async () => ({
  ...(await vi.importActual<typeof import('@/lib/meta/enviar_con_fallback')>('@/lib/meta/enviar_con_fallback')), enviarConFallback: enviar,
}));

const { barridoVigia } = await import('../servicio');
const { escenario } = await import('../repo.fixture');
const { crearPuertoAvisosCron, resultadoDeAviso, ERROR_INTERRUMPIDO } = await import('./puerto_cron');

const AHORA = new Date('2026-10-05T14:00:00Z'); // 08:00 en Ciudad de México
const T = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const DUENA = 'u-duena';
const AYER = '2026-10-04T12:00:00Z';
const avisos = () => base.t.vigia_aviso ?? [];
const filaProg = (o: Fila = {}): Fila => ({
  id: 'f1', tenant_id: T, fecha: '2026-10-05', tipo: 'EXPORTACION', cliente: 'Cliente  Uno', consignatario: null, caja: 'CJ-1', unidad: 'U-101',
  cita_en: '2026-10-05T20:00:00Z', cita_texto: null, transito: 'patio', ccp: 'listo', visible: true, primera_vez: '2026-10-05T13:00:00Z', ...o,
});
const llaves = (o: Fila = {}): Fila => ({ tenant_id: T, armar_desde: AYER, armar_por: DUENA, enviar_desde: null, enviar_por: null, ...o });
const confirmados = (n: number, o: Fila = {}): Fila[] => Array.from({ length: n }, (_, i) => ({
  id: `h${i}`, tenant_id: T, fila_id: `vieja-${i}`, cliente_id: 'c1', version: 1, huella: `h${i}`, estado: 'enviado', canal: 'cliente_1a1', texto: 'x',
  datos: {}, motivo: null, aprobado_por: 'u1', creado_en: '2026-09-01T00:00:00Z', intentos: 1, ...o,
}));

/** La configuración «vieja»: encendido, autónomo y WhatsApp directo, como si alguien la hubiera dejado así cuando no hacía nada. */
function sembrar() {
  base.t = {
    vigia_config: [{ tenant_id: T, habilitado: true }],
    vigia_aviso_config: [{ tenant_id: T, habilitado: true, modo: 'autonomo', canal_default: 'cliente_1a1', ccp_listos: ['listo'], exigir_transito: false, secciones: ['EXPORTACION'],
      horas_antes_cita: null, zona: 'America/Mexico_City', ventana_envio: {}, autonomo_min_confirmaciones: 5, max_reenvios: 3, debounce_min: 10 }],
    vigia_aviso_automatico: [], vigia_aviso: [], vigia_politica_datos: [], vigia_dato_viaje_manual: [], programa_despacho_cambio: [],
    tenant: [{ id: T, nombre: 'Flota Sintética', razon_social: null }],
    programa_despacho_fila: [filaProg()],
    vigia_cliente_alias: [{ id: 'al1', tenant_id: T, cliente_id: 'c1', campo: 'cliente', texto_normalizado: 'CLIENTE UNO' }],
    vigia_contacto: [{ id: 'ct1', tenant_id: T, cliente_id: 'c1', telefono: '5212899900001', nombre: 'Contacto', estado: 'activo', consentimiento_en: AYER, optout_en: null }],
    unidad: [{ id: 'un1', tenant_id: T, numero_economico: 'U-101', placas: 'AAA-111', activo: true }],
    vigia_caja: [{ id: 'cj1', tenant_id: T, numero: 'CJ-1', placas: 'BBB-222', estado: 'cargada' }],
    operador: [{ id: 'op1', tenant_id: T, nombre: 'Operador Uno', telefono: '5212899900002', licencia: 'LIC1', licencia_vence: null }],
    viaje: [{ id: 'v1', tenant_id: T, unidad_id: 'un1', operador_id: 'op1', fecha_inicio: '2026-10-05', estatus: 'abierto', regreso_en: null, rechazado_en: null }],
  };
}
const correr = (o: Parameters<typeof crearPuertoAvisosCron>[0] = {}) =>
  barridoVigia({ repo: escenario().repo, ahora: () => AHORA, avisos: crearPuertoAvisosCron({ ahora: () => AHORA, ...o }) }, { mantenimiento: true });

beforeEach(() => {
  base.faltan.clear(); base.fallan.clear(); base.n = 0; perfil.valor = null; perfil.standby.clear();
  enviar.mockReset(); enviar.mockResolvedValue({ ok: true, via: 'plantilla', id: 'wamid' });
  sembrar();
});

describe('publicar esto no manda ni arma nada', () => {
  it('encendido + autónomo + WhatsApp directo de antes, sin llaves: cero avisos y cero mensajes', async () => {
    base.t.vigia_aviso = confirmados(20);
    base.t.vigia_aviso.push({ ...confirmados(1)[0], id: 'viejo-aprobado', fila_id: 'f1', huella: 'z', estado: 'aprobado', intentos: 0, reclamo_token: null });
    const r = await correr();
    expect(r).toMatchObject({ avisosCreados: 0, avisosEnviados: 0, avisosConError: false });
    expect(avisos()).toHaveLength(21);
    expect(enviar).not.toHaveBeenCalled();
  });
  it('sin la 1047 aplicada: igual, y no es un error', async () => {
    base.faltan.add('vigia_aviso_automatico');
    expect(await correr()).toMatchObject({ avisosCreados: 0, avisosEnviados: 0, avisosConError: false });
    expect(avisos()).toHaveLength(0);
  });
  it('con la llave pero el Vigía apagado, el aviso apagado o el agente en «Próximamente»: nada', async () => {
    base.t.vigia_aviso_automatico = [llaves()];
    base.t.vigia_config[0].habilitado = false;
    await correr();
    base.t.vigia_config[0].habilitado = true; base.t.vigia_aviso_config[0].habilitado = false;
    await correr();
    base.t.vigia_aviso_config[0].habilitado = true; perfil.standby.add(T);
    await correr();
    expect(avisos()).toHaveLength(0);
  });
});

describe('llave 1: armar y dejar en la bandeja', () => {
  beforeEach(() => { base.t.vigia_aviso_automatico = [llaves()]; });

  it('arma el aviso con los datos de la base y espera a una persona, aunque la config diga «autónomo»', async () => {
    base.t.vigia_aviso = confirmados(20);
    expect(await correr()).toMatchObject({ avisosCreados: 1, avisosEnviados: 0 });
    const a = avisos().find((x) => x.fila_id === 'f1')!;
    expect(a).toMatchObject({ estado: 'pendiente_confirmacion', cliente_id: 'c1', canal: 'cliente_1a1' });
    expect((a.datos as Fila).valores).toMatchObject({ caja: 'CJ-1', placas_caja: 'BBB-222', unidad: 'U-101', placas_unidad: 'AAA-111', operador_nombre: 'Operador Uno' });
    expect(JSON.stringify(a)).not.toMatch(/LIC1|5212899900002/);
    expect(enviar).not.toHaveBeenCalled();
    expect(await correr()).toMatchObject({ avisosCreados: 0 }); // idempotente
  });
  it('lo que confirmó una persona sale una sola vez, con plantilla y sin hacerse pasar por respuesta', async () => {
    await correr();
    Object.assign(avisos()[0], { estado: 'aprobado', aprobado_por: 'u1', aprobado_en: AHORA.toISOString() });
    expect(await correr()).toMatchObject({ avisosEnviados: 1 });
    expect(await correr()).toMatchObject({ avisosEnviados: 0 });
    expect(enviar).toHaveBeenCalledTimes(1);
    expect(enviar.mock.calls[0][0]).toBe('5212899900001');
    expect(enviar.mock.calls[0][1]).toMatchObject({ esRespuesta: false, contexto: 'vigia.aviso' });
    expect(avisos()[0]).toMatchObject({ estado: 'enviado' });
  });
  it('fuera del horario de envío espera; con un horario ilegible tampoco sale', async () => {
    await correr();
    Object.assign(avisos()[0], { estado: 'aprobado', aprobado_por: 'u1' });
    base.t.vigia_aviso_config[0].ventana_envio = { desde: '09:00', hasta: '18:00' };
    expect(await correr()).toMatchObject({ avisosEnviados: 0, avisosOmitidos: 1 });
    base.t.vigia_aviso_config[0].ventana_envio = { desde: '8am' };
    expect(await correr()).toMatchObject({ avisosEnviados: 0, avisosOmitidos: 1 });
    expect(enviar).not.toHaveBeenCalled();
    expect(avisos()[0].estado).toBe('aprobado');
  });
  it('nada retroactivo: ni citas pasadas ni servicios sin hora que ya estaban en el programa al encender', async () => {
    base.t.vigia_aviso_automatico = [llaves({ armar_desde: '2026-10-05T13:30:00Z' })];
    base.t.programa_despacho_fila = [
      filaProg({ id: 'pasada', caja: 'A', cita_en: '2026-10-05T10:00:00Z' }),
      filaProg({ id: 'sin-hora-vieja', caja: 'B', cita_en: null, primera_vez: '2026-10-05T12:00:00Z' }),
      filaProg({ id: 'sin-hora-nueva', caja: 'C', cita_en: null, primera_vez: '2026-10-05T13:45:00Z' }),
      filaProg({ id: 'manana', caja: 'D', cita_en: null, fecha: '2026-10-06', primera_vez: '2026-10-05T12:00:00Z' }),
    ];
    await correr();
    expect(avisos().map((a) => a.fila_id).sort()).toEqual(['manana', 'sin-hora-nueva']);
  });
  it('nombre sin ligar → sin destinatario; al ligarlo pasa a revisión, nunca a aprobado', async () => {
    const liga = base.t.vigia_cliente_alias; base.t.vigia_cliente_alias = [];
    await correr();
    expect(avisos()[0]).toMatchObject({ estado: 'sin_destinatario', cliente_id: null });
    base.t.vigia_cliente_alias = liga;
    await correr();
    expect(avisos()).toHaveLength(1);
    expect(avisos()[0]).toMatchObject({ estado: 'pendiente_confirmacion', cliente_id: 'c1' });
  });
  it('un aviso armado sin cliente no se le asigna a uno que tiene oculto un dato que ya lleva', async () => {
    const liga = base.t.vigia_cliente_alias; base.t.vigia_cliente_alias = [];
    await correr();
    base.t.vigia_cliente_alias = liga;
    base.t.vigia_politica_datos = [{ id: 'p1', tenant_id: T, cliente_id: 'c1', campo: 'operador', visible: false, updated_by: DUENA, created_at: AYER }];
    await correr();
    expect(avisos()[0].estado).toBe('sin_destinatario');
  });
  it('la política de la flota manda: lo que se ocultó no viaja, y si no se puede leer no se arma nada', async () => {
    base.t.vigia_politica_datos = [{ id: 'p1', tenant_id: T, cliente_id: null, campo: 'operador', visible: false, updated_by: DUENA, created_at: AYER }];
    await correr();
    expect(avisos()[0].texto).not.toContain('Operador Uno');
    sembrar(); base.t.vigia_aviso_automatico = [llaves()]; base.fallan.add('vigia_politica_datos');
    expect(await correr()).toMatchObject({ avisosCreados: 0, avisosConError: true });
  });
  it('dos operadores para la misma unidad el mismo día: no se adivina', async () => {
    base.t.viaje.push({ ...base.t.viaje[0], id: 'v2', operador_id: 'op2' });
    await correr();
    expect((avisos()[0].datos as Fila).faltantes).toContain('sin_operador');
  });
});

describe('llave 2: enviar sin revisión', () => {
  beforeEach(() => { base.t.vigia_aviso_automatico = [llaves({ enviar_desde: AYER, enviar_por: DUENA })]; });

  it('sale solo únicamente cuando el cliente ya se lo ganó', async () => {
    base.t.vigia_aviso = confirmados(4);
    expect(await correr()).toMatchObject({ avisosCreados: 1, avisosEnviados: 0 });
    sembrar(); base.t.vigia_aviso_automatico = [llaves({ enviar_desde: AYER, enviar_por: DUENA })]; base.t.vigia_aviso = confirmados(5);
    expect(await correr()).toMatchObject({ avisosCreados: 1, avisosEnviados: 1 });
    expect(enviar).toHaveBeenCalledTimes(1);
  });
  it('no aplica por copia al ejecutivo ni bajo el perfil restringido', async () => {
    base.t.vigia_aviso = confirmados(9); base.t.vigia_aviso_config[0].canal_default = 'ejecutivo_copia';
    await correr();
    expect(avisos().at(-1)!.estado).toBe('pendiente_confirmacion');
    base.t.vigia_aviso = confirmados(9); base.t.vigia_aviso_config[0].canal_default = 'cliente_1a1'; perfil.valor = 'cinco_agentes';
    await correr();
    expect(avisos().at(-1)!.estado).toBe('pendiente_confirmacion');
    expect(enviar).not.toHaveBeenCalled();
  });
  it('apagarla detiene lo que se había aprobado solo y aún no salía', async () => {
    base.t.vigia_aviso = confirmados(5); base.t.vigia_aviso_config[0].ventana_envio = { desde: '09:00', hasta: '18:00' };
    await correr();
    expect(avisos().at(-1)).toMatchObject({ estado: 'aprobado', aprobado_por: null });
    base.t.vigia_aviso_config[0].ventana_envio = {}; base.t.vigia_aviso_automatico = [llaves()];
    await correr();
    expect(enviar).not.toHaveBeenCalled();
    expect(avisos().at(-1)!.estado).toBe('aprobado');
  });
  it('el contacto se vuelve a leer en cada envío: si se dio de baja a media pasada, lo siguiente ya no sale', async () => {
    base.t.vigia_aviso_automatico = [llaves({ enviar_desde: AYER })];
    base.t.vigia_aviso = confirmados(5);
    base.t.programa_despacho_fila = [filaProg(), filaProg({ id: 'f2', caja: 'CJ-2', unidad: 'U-102' })];
    base.t.unidad.push({ ...base.t.unidad[0], id: 'un2', numero_economico: 'U-102' });
    base.t.vigia_caja.push({ ...base.t.vigia_caja[0], id: 'cj2', numero: 'CJ-2' });
    base.t.viaje.push({ ...base.t.viaje[0], id: 'v2', unidad_id: 'un2' });
    enviar.mockImplementation(async () => {
      Object.assign(base.t.vigia_contacto[0], { estado: 'baja', optout_en: AHORA.toISOString() });
      return { ok: true, via: 'plantilla', id: 'wamid' };
    });
    await correr();
    expect(avisos().filter((a) => a.creado_en === AHORA.toISOString()).map((a) => a.estado).sort()).toEqual(['enviado', 'fallido']);
    expect(enviar).toHaveBeenCalledTimes(1);
  });
  it('si se apaga entre listar y reclamar, tampoco sale', async () => {
    base.t.vigia_aviso = confirmados(5); base.t.vigia_aviso_config[0].ventana_envio = { desde: '09:00', hasta: '18:00' };
    await correr();
    base.t.vigia_aviso_config[0].ventana_envio = {};
    const [f] = await crearPuertoAvisosCron({ ahora: () => AHORA }).flotas(10);
    const [a] = await f.aprobados(10);
    base.t.vigia_aviso_automatico = [llaves()];
    expect(await f.entrega.reclamar(a.id)).toBeNull();
  });
});

describe('nunca se reenvía a ciegas ni sale algo viejo', () => {
  const aprobado = (o: Fila = {}): Fila => ({ ...confirmados(1)[0], id: 'a1', fila_id: 'f1', huella: 'q', estado: 'aprobado', intentos: 0, reclamo_token: null, reclamo_expira_en: null,
    creado_en: '2026-10-05T13:00:00Z', datos: { valores: { caja: 'CJ-1', placas_caja: 'BBB-222', estado_caja: 'cargada', unidad: 'U-101', placas_unidad: 'AAA-111', operador_nombre: 'Operador Uno' }, cita: '2026-10-05T20:00:00Z' }, ...o });
  beforeEach(() => { base.t.vigia_aviso_automatico = [llaves()]; });

  it('un envío que quedó a medias pasa a «no se pudo enviar» para revisión', async () => {
    base.t.vigia_aviso = [aprobado({ intentos: 1, reclamo_token: 'otro', reclamo_expira_en: '2026-10-05T13:50:00Z' })];
    await correr();
    expect(avisos()[0]).toMatchObject({ estado: 'fallido', error: ERROR_INTERRUMPIDO });
    expect(enviar).not.toHaveBeenCalled();
  });
  it('cita pasada: se descarta; caja cambiada: no sale con los datos viejos', async () => {
    base.t.programa_despacho_fila = [filaProg({ cita_en: '2026-10-05T13:30:00Z' })];
    base.t.vigia_aviso = [aprobado()];
    await correr();
    expect(avisos()[0].estado).toBe('descartado');
    base.t.programa_despacho_fila = [filaProg({ caja: 'CJ-9' })];
    base.t.programa_despacho_cambio = [{ tenant_id: T, fila_id: 'f1', campo: 'caja', antes: 'CJ-1', despues: 'CJ-9', en: '2026-10-05T13:59:00Z' }];
    base.t.vigia_aviso = [aprobado()];
    await correr();
    expect(avisos()[0].estado).toBe('aprobado'); // espera la calma
    base.t.programa_despacho_cambio[0].en = '2026-10-05T13:20:00Z';
    await correr();
    expect(avisos()[0].estado).toBe('reemplazado');
    expect(avisos()[1]).toMatchObject({ estado: 'pendiente_confirmacion', version: 2 });
    expect(enviar).not.toHaveBeenCalled();
  });
});

describe('aislamiento y reloj', () => {
  it('una flota que no se puede leer no tumba a la otra ni al barrido', async () => {
    base.t.vigia_aviso_automatico = [llaves({ tenant_id: T2 }), llaves()];
    base.t.vigia_config.push({ tenant_id: T2, habilitado: true });
    // T2 no tiene configuración de aviso: se salta. T sí corre.
    expect(await correr()).toMatchObject({ avisosCreados: 1, avisosConError: false });
    base.fallan.add('vigia_config');
    expect(await correr()).toMatchObject({ avisosConError: true, cortadoPorReloj: false });
  });
  it('si la lista de flotas falla, el barrido termina igual y lo reporta', async () => {
    base.fallan.add('vigia_aviso_automatico');
    expect(await correr()).toMatchObject({ avisosConError: true });
  });
  it('sin tiempo no se arma ni se entrega nada a medias', async () => {
    base.t.vigia_aviso_automatico = [llaves()];
    let n = 0;
    expect(await correr({ sinTiempo: () => ++n > 1 })).toMatchObject({ avisosCreados: 0 });
    expect(avisos()).toHaveLength(0);
  });
  it('dos flotas: cada una arma lo suyo con sus datos', async () => {
    for (const t of ['vigia_config', 'vigia_aviso_config', 'unidad', 'vigia_caja']) base.t[t].push({ ...base.t[t][0], id: `${t}-2`, tenant_id: T2 });
    base.t.vigia_aviso_automatico = [llaves(), llaves({ tenant_id: T2 })];
    base.t.programa_despacho_fila.push(filaProg({ id: 'f2', tenant_id: T2 }));
    await correr();
    expect(avisos().map((a) => [a.tenant_id, a.fila_id, a.estado]).sort()).toEqual([[T, 'f1', 'pendiente_confirmacion'], [T2, 'f2', 'sin_destinatario']]);
  });
});

describe('resultadoDeAviso', () => {
  const r = (o: Partial<Parameters<typeof resultadoDeAviso>[0]>) => resultadoDeAviso({ estado: 'enviado', aprobadoPor: 'u1', motivo: null, datos: {}, ...o });
  it('solo cuenta lo que confirmó una persona; corregir, descartar o fallar reinicia; lo de la máquina no dice nada', () => {
    expect(r({})).toBe('confirmado_sin_editar');
    expect(r({ aprobadoPor: null })).toBeNull();
    expect(r({ datos: { editado_por_persona: true } })).toBe('editado');
    expect(r({ estado: 'fallido' })).toBe('fallido');
    expect(r({ estado: 'descartado', motivo: 'descartado por una persona' })).toBe('editado');
    expect(r({ estado: 'descartado', motivo: 'el dato volvió a lo ya avisado' })).toBeNull();
  });
});
