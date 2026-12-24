import { describe, it, expect, vi, beforeEach } from 'vitest';

// El acceso a datos del Vigía contra un CLIENTE GRABADOR de Supabase: no hay base,
// pero sí se ve exactamente qué se le pregunta y con qué filtros. Lo que se fija:
// el aislamiento por tenant en TODA consulta, el mapeo de filas, el reclamo
// condicional, la idempotencia por clave y las validaciones de las acciones.

interface Llamada { tabla: string; op: string; filtros: Array<[string, string, unknown]>; valores?: unknown; rango?: [number, number] }
let llamadas: Llamada[] = [];
let respuesta: (l: Llamada) => { data: unknown; error: { message: string; code?: string } | null } = () => ({ data: [], error: null });

function constructor(tabla: string) {
  const l: Llamada = { tabla, op: 'select', filtros: [] };
  const b: Record<string, unknown> = {};
  const encadenar = (nombre: string) => (...a: unknown[]) => {
    if (['eq', 'neq', 'in', 'is', 'not', 'gte', 'lt', 'or'].includes(nombre)) l.filtros.push([nombre, String(a[0]), a[1]]);
    if (nombre === 'range') l.rango = [Number(a[0]), Number(a[1])];
    return b;
  };
  for (const m of ['select', 'eq', 'neq', 'in', 'is', 'not', 'gte', 'lt', 'or', 'order', 'limit', 'range']) b[m] = encadenar(m);
  b.insert = (v: unknown) => { l.op = 'insert'; l.valores = v; return b; };
  b.update = (v: unknown) => { l.op = 'update'; l.valores = v; return b; };
  b.upsert = (v: unknown) => { l.op = 'upsert'; l.valores = v; return b; };
  b.maybeSingle = () => { llamadas.push(l); return Promise.resolve(unaFila(respuesta(l))); };
  b.single = () => { llamadas.push(l); return Promise.resolve(unaFila(respuesta(l))); };
  b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => { llamadas.push(l); return Promise.resolve(respuesta(l)).then(ok, ko); };
  return b;
}
function unaFila(r: { data: unknown; error: unknown }) {
  return { ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data };
}
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (t: string) => constructor(t),
    rpc: (nombre: string, args: unknown) => {
      const l: Llamada = { tabla: `rpc:${nombre}`, op: 'rpc', filtros: [], valores: args };
      llamadas.push(l);
      return Promise.resolve(respuesta(l));
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../contactos', () => ({
  telefonoDeUsuario: vi.fn(async (u: string) => (u === 'u-ger' ? '5215599990000' : null)),
  telefonoJefeDe: vi.fn(async () => '525511112222'),
}));

const repoMod = await import('./repo');
const cupo = vi.hoisted(() => vi.fn(async () => true));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: cupo }));
const { crearRepoVigia, estatusViajeReal, aConfig, aContacto, validarConfig, telefonoDeAllowlist, altaContactoVigia, bajaManualContacto, suprimirContactoVigia, cargarTablero, cargarHiloConversacion, guardarDirectorVigia, quitarDirectorVigia, guardarConfigVigia, validarServicio, guardarServicioVigia, quitarServicioVigia, fijarTurnoDirector, listarFestivos, guardarFestivo } = repoMod;
const { T1, T2, CLIENTE_A, VIAJE_1 } = await import('./datos.fixture');
const { reiniciarCachePerfil } = await import('@/lib/auth/perfil_tenant');

const tiene = (l: Llamada, op: string, col: string, valor?: unknown) =>
  l.filtros.some(([o, c, v]) => o === op && c === col && (valor === undefined || JSON.stringify(v) === JSON.stringify(valor)));

beforeEach(() => { llamadas = []; reiniciarCachePerfil(); respuesta = () => ({ data: [], error: null }); });

describe('AISLAMIENTO: toda consulta a una tabla con tenant filtra por él', () => {
  const TABLAS_CON_TENANT = ['vigia_config', 'vigia_contacto', 'vigia_conversacion', 'vigia_mensaje', 'vigia_evento', 'viaje', 'posicion', 'pod', 'factura_emitida', 'cliente', 'app_user', 'tenant', 'vigia_director', 'vigia_aviso_correo', 'vigia_servicio_cliente'];

  /** Las únicas dos que cruzan flotas A PROPÓSITO (rotuladas en el código). */
  const EXENTAS = new Set(['contactoPorTelefono', 'conversacionesEnEspera', 'aprobadosAtorados', 'correosVencidos']);

  it('cada método del repo (salvo las que cruzan flotas a propósito) filtra por tenant_id en cada consulta', async () => {
    const repo = crearRepoVigia();
    const id = '12345678-1234-4234-8234-123456789abc';
    const ahora = new Date('2026-10-01T18:00:00Z');
    const contacto = { id, tenantId: T1, clienteId: CLIENTE_A, telefono: '525511110001', nombre: 'x', gerenteUserId: 'u-ger', estado: 'activo' as const, consentimientoEn: 'x', optoutEn: null, avisoPrivacidadEn: null };
    // Respuestas con forma suficiente para que ningún método se detenga antes de consultar.
    respuesta = (l) => {
      if (l.tabla === 'vigia_conversacion') return { data: [{ id, tenant_id: T1, contacto_id: id, cliente_id: CLIENTE_A, estado: 'activa' }], error: null };
      if (l.tabla === 'vigia_mensaje' && l.op === 'insert') return { data: { id }, error: null };
      return { data: [], error: null };
    };
    const metodos: Array<[string, () => Promise<unknown>]> = [
      ['config', () => repo.config(T1)],
      ['nombreFlota', () => repo.nombreFlota(T1)],
      ['nombreCliente', () => repo.nombreCliente(T1, CLIENTE_A)],
      ['conversacion', () => repo.conversacion(T1, id)],
      ['mensaje', () => repo.mensaje(T1, id)],
      ['contactoDe', () => repo.contactoDe(T1, id)],
      ['ultimoEntranteId', () => repo.ultimoEntranteId(T1, id)],
      ['entrantesRecientes', () => repo.entrantesRecientes(T1, id, ahora, 10)],
      ['anotarClasificacion', () => repo.anotarClasificacion(T1, id, { intencion: 'eta', confianza: 0.9, clasificador: 'reglas', senales: [] })],
      ['crearSaliente', () => repo.crearSaliente(T1, { conversacionId: id, respuestaA: id, autor: 'agente', texto: 't', estado: 'pendiente_aprobacion', intencion: 'eta', riesgo: 'bajo', datosRespaldo: null, senales: [], autoenviado: false, aprobadoPor: null })],
      ['reclamarEstado', () => repo.reclamarEstado(T1, id, ['pendiente_aprobacion'], 'aprobado', { aprobadoPor: 'u' })],
      ['marcarEnviado', () => repo.marcarEnviado(T1, id, { via: 'texto', wamid: 'w', ahora })],
      ['marcarFallido', () => repo.marcarFallido(T1, id, 'x')],
      ['marcarAvisoGerente', () => repo.marcarAvisoGerente(T1, id, ahora)],
      ['aprobacionesSinEditar', () => repo.aprobacionesSinEditar(T1, 'ubicacion')],
      ['pendientesDeHilo', () => repo.pendientesDeHilo(T1, id)],
      ['actualizarConversacion', () => repo.actualizarConversacion(T1, id, { control: 'humano' })],
      ['marcarRespondida', () => repo.marcarRespondida(T1, id, ahora)],
      ['marcarRespondidaConCorte', () => repo.marcarRespondida(T1, id, ahora, ahora.toISOString())],
      ['cerrarConversacion', () => repo.cerrarConversacion(T1, id, ahora)],
      ['evento', () => repo.evento(T1, { tipo: 'entrante' })],
      ['registrarOptOut', () => repo.registrarOptOut(T1, id, ahora)],
      ['marcarAvisoPrivacidad', () => repo.marcarAvisoPrivacidad(T1, id, ahora)],
      ['destinatarioNivel2', () => repo.destinatarioNivel(T1, contacto, 2)],
      ['destinatariosNivel1', () => repo.destinatariosNivel(T1, contacto, 1)],
      ['destinatariosNivel2', () => repo.destinatariosNivel(T1, contacto, 2)],
      ['servicioCliente', () => repo.destinatariosServicioCliente(T1, CLIENTE_A)],
      ['reclamarCorreo', () => repo.reclamarCorreo(T1, { conversacionId: id, clave: 'k', nivel: 1, directorId: null, destino: 'a@b.mx', datos: { cliente: 'x', motivo: 'sin_respuesta', minutos: 1, nivel: 1 } })],
      ['cerrarCorreo', () => repo.cerrarCorreo(T1, id, id, 'enviado', null)],
      ['guardarDirector', () => guardarDirectorVigia(T1, 'u', null, { nivel: 1, nombre: 'x', telefono: null, correo: 'a@b.mx' })],
      ['quitarDirector', () => quitarDirectorVigia(T1, id)],
      ['guardarServicio', () => guardarServicioVigia(T1, 'u', null, { clienteId: null, nombre: 'x', telefono: null, correo: 'a@b.example', activo: true })],
      ['quitarServicio', () => quitarServicioVigia(T1, id)],
      ['viajesEnCurso', () => estatusViajeReal.viajesEnCurso({ tenantId: T1, clienteId: CLIENTE_A })],
      ['estatus', () => estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: id })],
      ['altaContacto', () => altaContactoVigia(T1, 'u', { clienteId: CLIENTE_A, telefono: '5511110001', nombre: null, gerenteUserId: 'u-ger', consentimiento: true })],
      ['bajaManual', () => bajaManualContacto(T1, 'u', id)],
      ['tablero', () => cargarTablero(T1)],
      ['hilo', () => cargarHiloConversacion(T1, id)],
    ];
    for (const [nombre, f] of metodos) {
      llamadas = [];
      await f().catch(() => {}); // algunos paran al leer una fila vacía; lo que importa es lo que preguntaron
      expect(llamadas.length, `${nombre} no consultó nada`).toBeGreaterThan(0);
      for (const l of llamadas) {
        if (l.tabla.startsWith('rpc:') || l.tabla === 'factura_viaje') continue; // factura_viaje no tiene tenant_id: hereda el de su factura
        if (l.op === 'insert') { expect(JSON.stringify(l.valores), `${nombre} → insert en ${l.tabla}`).toContain(T1); continue; }
        if (l.op === 'upsert') { expect(JSON.stringify(l.valores), `${nombre}`).toContain(T1); continue; }
        if (!TABLAS_CON_TENANT.includes(l.tabla)) continue;
        const colTenant = l.tabla === 'tenant' ? 'id' : 'tenant_id';
        expect(tiene(l, 'eq', colTenant, T1) || tiene(l, 'in', 'tenant_id'), `${nombre} → ${l.op} ${l.tabla} sin filtro de tenant: ${JSON.stringify(l.filtros)}`).toBe(true);
      }
    }
    expect(EXENTAS.size).toBe(4);
  });

  it('las que cruzan flotas a propósito lo hacen por la llave correcta y devuelven filas con su propio tenant', async () => {
    const repo = crearRepoVigia();
    await repo.contactoPorTelefono('+52 1 55 1111 0001');
    expect(llamadas[0].tabla).toBe('vigia_contacto');
    expect(tiene(llamadas[0], 'eq', 'telefono', '525511110001')).toBe(true); // 521 → 52: la forma de la allowlist
    expect(tiene(llamadas[0], 'in', 'estado', ['activo', 'baja'])).toBe(true);
    llamadas = [];
    await repo.aprobadosAtorados(new Date(), 10);
    expect(tiene(llamadas[0], 'eq', 'estado', 'aprobado') && tiene(llamadas[0], 'eq', 'direccion', 'saliente')).toBe(true);
    llamadas = [];
    await repo.correosVencidos(10, new Date('2026-10-01T18:00:00Z'));
    expect(llamadas[0]).toMatchObject({ tabla: 'rpc:vigia_correos_vencidos', valores: { p_limite: 10, p_ahora: '2026-10-01T18:00:00.000Z' } });
  });

  it('el estatus del viaje SOLO se lee si el viaje es de ese tenant Y de ese cliente', async () => {
    await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 });
    const v = llamadas.find((l) => l.tabla === 'viaje')!;
    expect(tiene(v, 'eq', 'id', VIAJE_1)).toBe(true);
    expect(tiene(v, 'eq', 'tenant_id', T1)).toBe(true);
    expect(tiene(v, 'eq', 'cliente_id', CLIENTE_A)).toBe(true);
    llamadas = [];
    await estatusViajeReal.viajesEnCurso({ tenantId: T2, clienteId: CLIENTE_A });
    expect(tiene(llamadas[0], 'eq', 'tenant_id', T2) && tiene(llamadas[0], 'eq', 'cliente_id', CLIENTE_A)).toBe(true);
  });

  it('un viaje que no es de ese cliente: null y NO se consulta posición, POD ni factura', async () => {
    respuesta = () => ({ data: null, error: null });
    expect(await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 })).toBeNull();
    expect(llamadas.map((l) => l.tabla)).toEqual(['viaje']);
  });
});

describe('estatusViajeReal: mapeo y honestidad', () => {
  const fila = { id: VIAJE_1, folio: 'F-1042', origen: 'Guadalajara', destino: 'Monterrey', estatus: 'abierto', unidad_id: 'un1', llegada_en: null, descarga_en: null, regreso_en: null };
  const responder = (extra: Partial<Record<string, { data: unknown; error: { message: string } | null }>> = {}) => {
    respuesta = (l) => extra[l.tabla] ?? (l.tabla === 'viaje' ? { data: [fila], error: null } : { data: [], error: null });
  };

  it('arma etapa, último hito y posición reales; no hay ETA (no existe en Likida)', async () => {
    responder({
      viaje: { data: [{ ...fila, llegada_en: '2026-10-01T16:00:00Z', descarga_en: '2026-10-01T17:00:00Z' }], error: null },
      posicion: { data: [{ lat: 21.1, lng: -101.6, medida_en: '2026-10-01T17:50:00Z' }], error: null },
      pod: { data: [{ id: 'p1' }], error: null },
    });
    const e = (await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 }))!;
    expect(e).toMatchObject({ folio: 'F-1042', etapa: 'descargando', etaIso: null, podRecibido: true, facturaEmitida: false });
    expect(e.ultimoHito).toEqual({ tipo: 'descarga', en: '2026-10-01T17:00:00Z' });
    expect(e.posicion).toEqual({ lat: 21.1, lng: -101.6, medidaEn: '2026-10-01T17:50:00Z' });
    expect(e.documentos).toEqual([{ nombre: 'Comprobante de entrega (POD)', estado: 'entregado' }]);
  });

  it('sin unidad no se consulta posición; sin filas de GPS la posición es null (nunca coordenadas inventadas)', async () => {
    responder({ viaje: { data: [{ ...fila, unidad_id: null }], error: null } });
    const e = (await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 }))!;
    expect(e.posicion).toBeNull();
    expect(llamadas.some((l) => l.tabla === 'posicion')).toBe(false);
    llamadas = [];
    responder();
    expect((await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 }))!.posicion).toBeNull();
  });

  it('una fila de GPS con forma rara se ignora (no se inventa una posición)', async () => {
    responder({ posicion: { data: [{ lat: '21', lng: null, medida_en: 5 }], error: null } });
    expect((await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 }))!.posicion).toBeNull();
  });

  it('un error de lectura de POD/factura es `null` («no sé»), NO «no hay»', async () => {
    responder({ pod: { data: null, error: { message: 'timeout' } }, factura_emitida: { data: null, error: { message: 'timeout' } } });
    const e = (await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 }))!;
    expect(e.podRecibido).toBeNull();
    expect(e.documentos).toBeNull();
    expect(e.facturaEmitida).toBeNull();
  });

  it('un error al leer el viaje o la posición LANZA (no se disfraza de «sin viaje» ni de «sin GPS»)', async () => {
    responder({ viaje: { data: null, error: { message: 'caída' } } });
    await expect(estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 })).rejects.toThrow(/caída/);
    responder({ posicion: { data: null, error: { message: 'caída gps' } } });
    await expect(estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 })).rejects.toThrow(/caída gps/);
  });

  it('la factura se encuentra también por la liga factura_viaje', async () => {
    respuesta = (l) => {
      if (l.tabla === 'viaje') return { data: [fila], error: null };
      if (l.tabla === 'factura_viaje') return { data: [{ factura_id: 'f1' }], error: null };
      if (l.tabla === 'factura_emitida') return { data: tiene(l, 'in', 'id') ? [{ id: 'f1' }] : [], error: null };
      return { data: [], error: null };
    };
    expect((await estatusViajeReal.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 }))!.facturaEmitida).toBe(true);
  });

  it('viajesEnCurso: solo en curso y sin regreso; el error lanza', async () => {
    responder({ viaje: { data: [{ id: 'a', folio: 'F-1', origen: 'X', destino: 'Y' }], error: null } });
    expect(await estatusViajeReal.viajesEnCurso({ tenantId: T1, clienteId: CLIENTE_A })).toEqual([{ viajeId: 'a', folio: 'F-1', origen: 'X', destino: 'Y' }]);
    expect(tiene(llamadas[0], 'in', 'estatus', ['abierto', 'en_cuadre'])).toBe(true);
    expect(tiene(llamadas[0], 'is', 'regreso_en', null)).toBe(true);
    responder({ viaje: { data: null, error: { message: 'x' } } });
    await expect(estatusViajeReal.viajesEnCurso({ tenantId: T1, clienteId: CLIENTE_A })).rejects.toThrow();
  });
});

describe('mapeos y config', () => {
  it('sin fila de config: APAGADO (falla cerrado)', async () => {
    respuesta = () => ({ data: null, error: null });
    const c = await crearRepoVigia().config(T1);
    expect(c).toMatchObject({ tenantId: T1, habilitado: false, modoAprobacion: 'siempre' });
  });
  // CT-A345-23 (IN4-23): el autoenvio esta bloqueado solo al GUARDAR; una fila que llegue con `autoenviar_bajo_riesgo` por otra via
  // (SQL a mano, API, copia) se autoenviaria. Bajo `cinco_agentes` la lectura la fuerza a `siempre`.
  it('CT-A345-23: con perfil cinco_agentes una fila en autoenviar_bajo_riesgo se lee como «siempre»; sin perfil se respeta', async () => {
    const fila = { tenant_id: T1, habilitado: true, modo_aprobacion: 'autoenviar_bajo_riesgo', autoenviar_min_aprobaciones: 3 };
    respuesta = (l) => (l.tabla === 'tenant_perfil' ? { data: { perfil: 'cinco_agentes' }, error: null } : { data: fila, error: null });
    expect(await crearRepoVigia().config(T1)).toMatchObject({ habilitado: true, modoAprobacion: 'siempre', autoenviarMinAprobaciones: 3 });
    reiniciarCachePerfil();
    respuesta = (l) => (l.tabla === 'tenant_perfil' ? { data: null, error: null } : { data: fila, error: null });
    expect(await crearRepoVigia().config(T1)).toMatchObject({ modoAprobacion: 'autoenviar_bajo_riesgo' });
  });
  it('CT-A345-23: si el perfil no se puede leer, se asume el restrictivo y el autoenvio tampoco sale', async () => {
    const fila = { tenant_id: T1, habilitado: true, modo_aprobacion: 'autoenviar_bajo_riesgo' };
    respuesta = (l) => (l.tabla === 'tenant_perfil' ? { data: null, error: { message: 'caída' } } : { data: fila, error: null });
    expect((await crearRepoVigia().config(T1)).modoAprobacion).toBe('siempre');
  });
  it('un error de la base al leer config LANZA (no se lee como «apagado por defecto» ni «encendido»)', async () => {
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(crearRepoVigia().config(T1)).rejects.toThrow(/caída/);
  });
  it('aConfig: valores basura caen a los defaults seguros, nunca a «encendido»', () => {
    expect(aConfig({ tenant_id: T1 })).toMatchObject({ respaldoCorreo: false });
    expect(aConfig({ tenant_id: T1, respaldo_correo: 'true' })).toMatchObject({ respaldoCorreo: false });
    expect(aConfig({ tenant_id: T1, respaldo_correo: true })).toMatchObject({ respaldoCorreo: true });
    expect(aConfig({ tenant_id: T1 })).toMatchObject({ habilitado: false, modoAprobacion: 'siempre', slaRespuestaMin: 30, escalarNivel2Min: 60, retencionDias: 180 });
    expect(aConfig({ tenant_id: T1, habilitado: 'true', modo_aprobacion: 'otra_cosa' })).toMatchObject({ habilitado: false, modoAprobacion: 'siempre' });
    expect(aConfig({ tenant_id: T1, habilitado: true, modo_aprobacion: 'autoenviar_bajo_riesgo', sla_respuesta_min: 15 })).toMatchObject({ habilitado: true, modoAprobacion: 'autoenviar_bajo_riesgo', slaRespuestaMin: 15 });
  });
  it('aContacto: un estado desconocido NO se vuelve «activo»… se vuelve activo solo si dice activo', () => {
    expect(aContacto({ id: '1', tenant_id: T1, cliente_id: 'c', telefono: '52x', estado: 'baja' }).estado).toBe('baja');
    expect(aContacto({ id: '1', tenant_id: T1, cliente_id: 'c', telefono: '52x', estado: 'suprimido' }).estado).toBe('suprimido');
  });
});

describe('contactoPorTelefono: activo gana a baja; ninguno → null', () => {
  it('devuelve el activo si hay uno y una baja', async () => {
    respuesta = () => ({ data: [
      { id: 'b', tenant_id: T2, cliente_id: 'c', telefono: '525511110001', estado: 'baja' },
      { id: 'a', tenant_id: T1, cliente_id: 'c', telefono: '525511110001', estado: 'activo' },
    ], error: null });
    expect((await crearRepoVigia().contactoPorTelefono('525511110001'))!.id).toBe('a');
  });
  it('sin filas: null; con error: lanza', async () => {
    expect(await crearRepoVigia().contactoPorTelefono('525511110001')).toBeNull();
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(crearRepoVigia().contactoPorTelefono('525511110001')).rejects.toThrow();
  });
});

describe('recibir / reclamar / evento / crearSaliente', () => {
  it('recibir: lee la fila de la RPC (atómica) y rechaza una forma rara (migración sin aplicar)', async () => {
    respuesta = () => ({ data: [{ mensaje_id: 'm1', conversacion_id: 'c1', duplicado: true }], error: null });
    expect(await crearRepoVigia().recibir({ tenantId: T1, contactoId: 'ct', wamid: 'w', tipo: 'texto', texto: 'hola', ahora: new Date('2026-10-01T18:00:00Z') }))
      .toEqual({ mensajeId: 'm1', conversacionId: 'c1', duplicado: true });
    expect(llamadas[0].valores).toMatchObject({ p_tenant: T1, p_contacto: 'ct', p_wamid: 'w', p_texto: 'hola' });
    respuesta = () => ({ data: [], error: null });
    await expect(crearRepoVigia().recibir({ tenantId: T1, contactoId: 'ct', wamid: null, tipo: 'texto', texto: '', ahora: new Date() })).rejects.toThrow(/0400/);
    respuesta = () => ({ data: null, error: { message: 'contacto no autorizado para el vigía' } });
    await expect(crearRepoVigia().recibir({ tenantId: T1, contactoId: 'ct', wamid: null, tipo: 'texto', texto: '', ahora: new Date() })).rejects.toThrow(/no autorizado/);
  });

  it('reclamarEstado: UPDATE condicional por estado; cero filas = «otro lo ganó» (null), no error', async () => {
    const repo = crearRepoVigia();
    respuesta = () => ({ data: [], error: null });
    expect(await repo.reclamarEstado(T1, 'm1', ['pendiente_aprobacion', 'borrador'], 'aprobado', { aprobadoPor: 'u' })).toBeNull();
    const l = llamadas[0];
    expect(l.op).toBe('update');
    expect(tiene(l, 'in', 'estado', ['pendiente_aprobacion', 'borrador'])).toBe(true);
    expect(tiene(l, 'eq', 'direccion', 'saliente')).toBe(true);
    expect(l.valores).toMatchObject({ estado: 'aprobado', aprobado_por: 'u' });
    expect((l.valores as Record<string, unknown>).aprobado_en).toEqual(expect.any(String));
    respuesta = () => ({ data: [{ id: 'm1', tenant_id: T1, conversacion_id: 'c', direccion: 'saliente', autor: 'agente', estado: 'aprobado', created_at: 'x', texto: 't' }], error: null });
    expect((await repo.reclamarEstado(T1, 'm1', ['pendiente_aprobacion'], 'aprobado'))!.estado).toBe('aprobado');
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(repo.reclamarEstado(T1, 'm1', ['pendiente_aprobacion'], 'aprobado')).rejects.toThrow();
  });

  it('evento: una clave repetida (23505) NO inserta y devuelve false; otro error lanza', async () => {
    const repo = crearRepoVigia();
    expect(await repo.evento(T1, { tipo: 'escalada', clave: 'k', nivel: 1 })).toBe(true);
    respuesta = () => ({ data: null, error: { message: 'duplicate key', code: '23505' } });
    expect(await repo.evento(T1, { tipo: 'escalada', clave: 'k', nivel: 1 })).toBe(false);
    // sin clave, un 23505 NO es el sello: lanza
    await expect(repo.evento(T1, { tipo: 'entrante' })).rejects.toThrow();
    respuesta = () => ({ data: null, error: { message: 'otra cosa' } });
    await expect(repo.evento(T1, { tipo: 'escalada', clave: 'k' })).rejects.toThrow();
  });

  it('crearSaliente: 23505 (ya hay respuesta del agente a ese entrante) devuelve el existente con creado=false', async () => {
    const repo = crearRepoVigia();
    let n = 0;
    respuesta = (l) => {
      n += 1;
      if (l.op === 'insert') return { data: null, error: { message: 'dup', code: '23505' } };
      return { data: [{ id: 'previo' }], error: null };
    };
    expect(await repo.crearSaliente(T1, { conversacionId: 'c', respuestaA: 'e1', autor: 'agente', texto: 't', estado: 'pendiente_aprobacion', intencion: null, riesgo: null, datosRespaldo: null, senales: [], autoenviado: false, aprobadoPor: null }))
      .toEqual({ id: 'previo', creado: false });
    expect(n).toBe(2);
    const previo = llamadas[1];
    expect(tiene(previo, 'eq', 'tenant_id', T1) && tiene(previo, 'eq', 'respuesta_a', 'e1') && tiene(previo, 'eq', 'autor', 'agente')).toBe(true);
  });

  it('aprobacionesSinEditar cuenta SOLO envíos reales aprobados por una persona y sin editar', async () => {
    respuesta = () => ({ data: null, error: null, count: 4 } as never);
    await crearRepoVigia().aprobacionesSinEditar(T1, 'ubicacion');
    const l = llamadas[0];
    expect(tiene(l, 'eq', 'editado', false) && tiene(l, 'eq', 'autoenviado', false) && tiene(l, 'eq', 'estado', 'enviado') && tiene(l, 'eq', 'intencion', 'ubicacion')).toBe(true);
    expect(tiene(l, 'not', 'aprobado_por')).toBe(true);
  });

  it('destinatarioNivel: nivel 1 = responsable del cliente, o el jefe; nivel 2 = dueño activo con teléfono', async () => {
    const repo = crearRepoVigia();
    const base = { id: 'c', tenantId: T1, clienteId: CLIENTE_A, telefono: '525511110001', nombre: null, estado: 'activo' as const, consentimientoEn: 'x', optoutEn: null, avisoPrivacidadEn: null };
    expect(await repo.destinatarioNivel(T1, { ...base, gerenteUserId: 'u-ger' }, 1)).toEqual({ userId: 'u-ger', telefono: '525599990000' });
    expect(await repo.destinatarioNivel(T1, { ...base, gerenteUserId: 'otro' }, 1)).toEqual({ userId: null, telefono: '525511112222' });
    expect(await repo.destinatarioNivel(T1, { ...base, gerenteUserId: null }, 1)).toEqual({ userId: null, telefono: '525511112222' });
    respuesta = () => ({ data: [{ id: 'd1', telefono: '+52 55 8888 7777', activo: false }, { id: 'd2', telefono: '5215588889999', activo: true }], error: null });
    expect(await repo.destinatarioNivel(T1, { ...base, gerenteUserId: null }, 2)).toEqual({ userId: 'd2', telefono: '525588889999' });
    respuesta = () => ({ data: [], error: null });
    expect(await repo.destinatarioNivel(T1, { ...base, gerenteUserId: null }, 2)).toBeNull();
  });

  it('conversacionesEnEspera: descarta filas sin config encendida o sin contacto de SU flota', async () => {
    const conv = (id: string, tenant: string, contacto: string) => ({ id, tenant_id: tenant, contacto_id: contacto, cliente_id: 'c', estado: 'activa', sin_respuesta_desde: '2026-10-01T10:00:00Z' });
    respuesta = (l) => {
      if (l.tabla === 'vigia_conversacion') return { data: [conv('c1', T1, 'k1'), conv('c2', T2, 'k2'), conv('c3', T1, 'k3')], error: null };
      if (l.tabla === 'vigia_config') return { data: [{ tenant_id: T1, habilitado: true }], error: null }; // T2 sin config encendida
      if (l.tabla === 'vigia_contacto') return { data: [
        { id: 'k1', tenant_id: T1, cliente_id: 'c', telefono: '525511110001', estado: 'activo' },
        { id: 'k2', tenant_id: T2, cliente_id: 'c', telefono: '525511110002', estado: 'activo' },
        { id: 'k3', tenant_id: T2, cliente_id: 'c', telefono: '525511110003', estado: 'activo' }, // contacto de OTRA flota colgado de una conv de T1
      ], error: null };
      return { data: [], error: null };
    };
    const filas = await crearRepoVigia().conversacionesEnEspera(100, new Date('2026-10-01T18:00:00Z'));
    expect(filas.map((f) => f.conversacion.id)).toEqual(['c1']);
    expect(filas[0].config.tenantId).toBe(T1);
  });
});

describe('conversacionesEnEspera / expirarCiclosInactivos: la cola no se tapa', () => {
  const ahora = new Date('2026-10-01T18:00:00Z');
  const cfg = (tenant: string, sla: number) => ({ tenant_id: tenant, habilitado: true, sla_respuesta_min: sla, sla_critico_min: 10, escalar_nivel2_min: 60 });

  it('A37-S59-03: con cientos de hilos los contactos se piden en TANDAS (la URL de un .in() gigante falla y tumbaba el barrido)', async () => {
    const N = 450;
    const conv = (i: number) => ({ id: `c${i}`, tenant_id: T1, contacto_id: `k${i}`, cliente_id: 'c', estado: 'activa', sin_respuesta_desde: '2026-10-01T10:00:00Z', escalamiento_nivel: 0, entradas_sin_respuesta: 1, molestia_nivel: 0 });
    respuesta = (l) => {
      if (l.tabla === 'vigia_config') return { data: [cfg(T1, 30)], error: null };
      if (l.tabla === 'vigia_conversacion') {
        return { data: Array.from({ length: N }, (_, i) => conv(i)), error: null };
      }
      if (l.tabla === 'vigia_contacto') {
        const ids = (l.filtros.find(([o, c]) => o === 'in' && c === 'id')?.[2] ?? []) as string[];
        return { data: ids.map((id) => ({ id, tenant_id: T1, cliente_id: 'c', telefono: '5255111100', estado: 'activo' })), error: null };
      }
      return { data: [], error: null };
    };
    const filas = await crearRepoVigia().conversacionesEnEspera(1000, ahora);
    const consultas = llamadas.filter((l) => l.tabla === 'vigia_contacto');
    expect(consultas.length).toBeGreaterThan(1);
    for (const q of consultas) expect(((q.filtros.find(([o, c]) => o === 'in' && c === 'id')?.[2]) as string[]).length).toBeLessThanOrEqual(200);
    expect(filas).toHaveLength(N);
  });

  it('pide solo lo que no llegó al nivel 2, por flota y desde su propio plazo corto, y lo ordena por vencimiento', async () => {
    const conv = (id: string, tenant: string, desde: string, contacto: string) => ({ id, tenant_id: tenant, contacto_id: contacto, cliente_id: 'c', estado: 'activa', sin_respuesta_desde: desde, escalamiento_nivel: 0, entradas_sin_respuesta: 1, molestia_nivel: 0 });
    respuesta = (l) => {
      if (l.tabla === 'vigia_config') return { data: [cfg(T1, 30), cfg(T2, 1440)], error: null };
      // La flota B (plazo de 24 h) trae el hilo MÁS viejo, que aún no vence; la A trae uno más nuevo que ya venció.
      if (l.tabla === 'vigia_conversacion') return { data: [conv('lento', T2, '2026-10-01T02:00:00Z', 'k2'), conv('vencido', T1, '2026-10-01T17:20:00Z', 'k1')], error: null };
      if (l.tabla === 'vigia_contacto') return { data: [
        { id: 'k1', tenant_id: T1, cliente_id: 'c', telefono: '525511110001', estado: 'activo' },
        { id: 'k2', tenant_id: T2, cliente_id: 'c', telefono: '525511110002', estado: 'activo' },
      ], error: null };
      return { data: [], error: null };
    };
    const filas = await crearRepoVigia().conversacionesEnEspera(1, ahora);
    expect(filas.map((f) => f.conversacion.id)).toEqual(['vencido']);
    const q = llamadas.find((l) => l.tabla === 'vigia_conversacion')!;
    expect(tiene(q, 'lt', 'escalamiento_nivel', 2)).toBe(true);
    expect(tiene(q, 'eq', 'estado', 'activa')).toBe(true);
    const alcance = String(q.filtros.find(([o]) => o === 'or')?.[1]);
    expect(alcance).toContain(`tenant_id.eq.${T1}`);
    expect(alcance).toContain(`tenant_id.eq.${T2}`);
    // El corte de la flota A es su plazo corto (10 min, el crítico), el de la B su plazo de 24 h menos nada: min(1440, 10) = 10.
    expect(alcance).toContain('sin_respuesta_desde.lte.2026-10-01T17:50:00.000Z');
    expect(alcance).toContain('molestia_nivel.gte.2');
  });

  it('R09-1: lee la cola por PÁGINAS hasta agotarla: una crítica más nueva que llena de hilos viejos del plazo largo sí entra', async () => {
    const conv = (id: string, tenant: string, desde: string, contacto: string) => ({ id, tenant_id: tenant, contacto_id: contacto, cliente_id: 'c', estado: 'activa', sin_respuesta_desde: desde, escalamiento_nivel: 0, entradas_sin_respuesta: 1, molestia_nivel: 0 });
    const contactos = [{ id: 'k1', tenant_id: T1, cliente_id: 'c', telefono: '525511110001', estado: 'activo' }, { id: 'k2', tenant_id: T2, cliente_id: 'c', telefono: '525511110002', estado: 'activo' }];
    // limite = 1 → páginas de 3. Pág. 0 y 1: seis hilos viejos de la flota de plazo largo (aún no vencen). Pág. 2: la crítica vencida de la flota A.
    const paginas = [
      [conv('l1', T2, '2026-10-01T01:00:00Z', 'k2'), conv('l2', T2, '2026-10-01T01:01:00Z', 'k2'), conv('l3', T2, '2026-10-01T01:02:00Z', 'k2')],
      [conv('l4', T2, '2026-10-01T01:03:00Z', 'k2'), conv('l5', T2, '2026-10-01T01:04:00Z', 'k2'), conv('l6', T2, '2026-10-01T01:05:00Z', 'k2')],
      [conv('critica', T1, '2026-10-01T17:20:00Z', 'k1')],
    ];
    respuesta = (l) => {
      if (l.tabla === 'vigia_config') return { data: [cfg(T1, 30), cfg(T2, 1440)], error: null };
      if (l.tabla === 'vigia_conversacion') return { data: paginas[(l.rango?.[0] ?? 0) / 3] ?? [], error: null };
      if (l.tabla === 'vigia_contacto') return { data: contactos, error: null };
      return { data: [], error: null };
    };
    const filas = await crearRepoVigia().conversacionesEnEspera(1, ahora);
    expect(filas.map((f) => f.conversacion.id)).toEqual(['critica']);
    expect(llamadas.filter((l) => l.tabla === 'vigia_conversacion').map((l) => l.rango)).toEqual([[0, 2], [3, 5], [6, 8]]);
  });

  it('R09-7: las flotas encendidas se leen por páginas (más de 1,000 no se quedan sin barrer)', async () => {
    const flota = (n: number) => cfg(`f-${String(n).padStart(5, '0')}`, 30);
    respuesta = (l) => {
      if (l.tabla === 'vigia_config') {
        const [a, b] = l.rango ?? [0, 0];
        return { data: Array.from({ length: Math.max(0, Math.min(b, 1199) - a + 1) }, (_, i) => flota(a + i)), error: null }; // 1,200 flotas encendidas
      }
      return { data: [], error: null };
    };
    await crearRepoVigia().conversacionesEnEspera(10, ahora);
    expect(llamadas.filter((l) => l.tabla === 'vigia_config').map((l) => l.rango)).toEqual([[0, 499], [500, 999], [1000, 1499]]);
    // y las 1,200 llegaron a la consulta de conversaciones: 30 tandas de 40 flotas
    expect(llamadas.filter((l) => l.tabla === 'vigia_conversacion')).toHaveLength(30);
    const ultima = String(llamadas.filter((l) => l.tabla === 'vigia_conversacion').at(-1)!.filtros.find(([o]) => o === 'or')?.[1]);
    expect(ultima).toContain('tenant_id.eq.f-01199');
  });

  it('sin ninguna flota con el agente encendido no consulta conversaciones', async () => {
    respuesta = () => ({ data: [], error: null });
    expect(await crearRepoVigia().conversacionesEnEspera(100, ahora)).toEqual([]);
    expect(llamadas.some((l) => l.tabla === 'vigia_conversacion')).toBe(false);
  });

  it('expirarCiclosInactivos cierra solo con la condición repetida (si el cliente escribió en medio, no se cierra) y devuelve lo cerrado', async () => {
    respuesta = (l) => {
      if (l.tabla === 'vigia_conversacion' && l.op === 'select') return { data: [{ id: 'a', tenant_id: T1 }, { id: 'b', tenant_id: T2 }], error: null };
      if (l.tabla === 'vigia_conversacion' && l.op === 'update') return { data: tiene(l, 'eq', 'id', 'a') ? [{ id: 'a' }] : [], error: null };
      return { data: [], error: null };
    };
    const cerradas = await crearRepoVigia().expirarCiclosInactivos(new Date('2026-09-24T18:00:00Z'), 100, ahora);
    expect(cerradas).toEqual([{ tenantId: T1, id: 'a' }]);
    const up = llamadas.filter((l) => l.op === 'update');
    expect(up).toHaveLength(2);
    for (const u of up) {
      expect(tiene(u, 'eq', 'estado', 'activa')).toBe(true);
      expect(tiene(u, 'lt', 'sin_respuesta_desde')).toBe(true);
      expect(u.filtros.some(([o, c]) => o === 'eq' && c === 'tenant_id')).toBe(true);
    }
  });
});

describe('respuestas rápidas (0647)', () => {
  it('lee SOLO las aprobadas de esa flota, hasta 200, y las mapea', async () => {
    respuesta = () => ({ data: [{ id: 'r1', tema: 'tarifa', pregunta: '¿Cuánto cuesta?', texto: 'Te cotizamos hoy.', usos: 3 }], error: null });
    const r = await crearRepoVigia().respuestasRapidas(T1);
    expect(r).toEqual([{ id: 'r1', tema: 'tarifa', pregunta: '¿Cuánto cuesta?', texto: 'Te cotizamos hoy.', usos: 3 }]);
    const q = llamadas.find((l) => l.tabla === 'vigia_respuesta_rapida')!;
    expect(tiene(q, 'eq', 'tenant_id', T1)).toBe(true);
    expect(tiene(q, 'eq', 'estado', 'aprobada')).toBe(true);
  });

  it('base sin la 0647 (tabla o función inexistente) o con un error de lectura: sin respuestas, sin lanzar', async () => {
    for (const code of ['42P01', 'PGRST205', '42883', 'PGRST202', 'XX000']) {
      respuesta = () => ({ data: null, error: { message: 'x', code } });
      expect(await crearRepoVigia().respuestasRapidas(T1)).toEqual([]);
      await expect(crearRepoVigia().usarRespuestaRapida(T1, 'r1')).resolves.toBeUndefined();
    }
  });

  it('cuenta el uso por la función de la base (atómica) con el tenant', async () => {
    respuesta = () => ({ data: true, error: null });
    await crearRepoVigia().usarRespuestaRapida(T1, 'r1');
    const l = llamadas.find((x) => x.tabla === 'rpc:vigia_respuesta_rapida_usar')!;
    expect(l.valores).toEqual({ p_tenant: T1, p_id: 'r1' });
  });
});

describe('validaciones de las acciones de la flota', () => {
  const ok = { modoAprobacion: 'siempre', autoenviarMinAprobaciones: 5, slaRespuestaMin: 30, escalarNivel2Min: 60, retencionDias: 180, habilitado: true, avisoPrivacidadUrl: '' };

  it('validarConfig acepta lo válido y normaliza la liga vacía a null', () => {
    expect(validarConfig(ok)).toEqual({ ok: true, valor: { ...ok, avisoPrivacidadUrl: null, slaCriticoMin: 10, molestiaAvisoNivel: 2, respaldoCorreo: false } });
    expect(validarConfig({ ...ok, respaldoCorreo: true })).toMatchObject({ ok: true, valor: { respaldoCorreo: true } });
    expect(validarConfig({ ...ok, respaldoCorreo: 'true' })).toMatchObject({ ok: true, valor: { respaldoCorreo: false } });
    expect(validarConfig({ ...ok, slaCriticoMin: '8', molestiaAvisoNivel: '3' })).toMatchObject({ ok: true, valor: { slaCriticoMin: 8, molestiaAvisoNivel: 3 } });
    expect(validarConfig({ ...ok, slaRespuestaMin: '45', modoAprobacion: 'autoenviar_bajo_riesgo', avisoPrivacidadUrl: ' https://flota.mx/privacidad ' }))
      .toMatchObject({ ok: true, valor: { slaRespuestaMin: 45, modoAprobacion: 'autoenviar_bajo_riesgo', avisoPrivacidadUrl: 'https://flota.mx/privacidad' } });
  });
  it('validarConfig rechaza fuera de rango, no enteros, modos inventados y ligas no https', () => {
    const malos: Array<Record<string, unknown>> = [
      { modoAprobacion: 'siempre_autoenviar' }, { autoenviarMinAprobaciones: 0 }, { autoenviarMinAprobaciones: 101 }, { slaRespuestaMin: 4 },
      { slaRespuestaMin: 1441 }, { slaRespuestaMin: 30.5 }, { slaRespuestaMin: 'abc' }, { escalarNivel2Min: 4 }, { retencionDias: 29 }, { retencionDias: 731 },
      { slaCriticoMin: 1 }, { slaCriticoMin: 1441 }, { slaCriticoMin: 'diez' }, { molestiaAvisoNivel: 1 }, { molestiaAvisoNivel: 4 },
      { avisoPrivacidadUrl: 'http://x.mx' }, { avisoPrivacidadUrl: 'javascript:alert(1)' }, { avisoPrivacidadUrl: 'https://x.mx/a b' },
    ];
    for (const m of malos) expect(validarConfig({ ...ok, ...m }).ok, JSON.stringify(m)).toBe(false);
  });
  it('habilitado solo con `true` estricto (un string «true» no enciende)', () => {
    expect(validarConfig({ ...ok, habilitado: 'true' })).toMatchObject({ ok: true, valor: { habilitado: false } });
  });

  it('telefonoDeAllowlist: 52+10; acepta 10 dígitos, 521 y formatos con signos; rechaza lo demás', () => {
    expect(telefonoDeAllowlist('55 1111 0001')).toBe('525511110001');
    expect(telefonoDeAllowlist('+52 1 55 1111 0001')).toBe('525511110001');
    expect(telefonoDeAllowlist('525511110001')).toBe('525511110001');
    for (const m of ['', '123', '55111100019', 'abc', '+1 415 555 0000', '52551111000']) expect(telefonoDeAllowlist(m), m).toBeNull();
  });
});

describe('altaContactoVigia', () => {
  const alta = { clienteId: CLIENTE_A, telefono: '55 1111 0001', nombre: '  María  ', gerenteUserId: null, consentimiento: true };

  it('sin la constancia de consentimiento NO hay alta (y no toca la base)', async () => {
    const r = await altaContactoVigia(T1, 'u', { ...alta, consentimiento: false });
    expect(r).toMatchObject({ ok: false });
    expect(llamadas).toEqual([]);
  });
  it('teléfono inválido: error, sin tocar la base', async () => {
    expect((await altaContactoVigia(T1, 'u', { ...alta, telefono: '123' })).ok).toBe(false);
    expect(llamadas).toEqual([]);
  });
  it('un cliente que no es de ESTA flota no se da de alta', async () => {
    respuesta = (l) => (l.tabla === 'cliente' ? { data: null, error: null } : { data: [], error: null });
    const r = await altaContactoVigia(T1, 'u', alta);
    expect(r).toEqual({ ok: false, error: 'Ese cliente no es de tu flota.' });
    expect(llamadas.some((l) => l.op === 'insert')).toBe(false);
    expect(tiene(llamadas[0], 'eq', 'tenant_id', T1)).toBe(true);
  });
  it('un responsable que no es de ESTA flota no se acepta', async () => {
    respuesta = (l) => (l.tabla === 'cliente' ? { data: [{ id: CLIENTE_A }], error: null } : l.tabla === 'app_user' ? { data: null, error: null } : { data: [], error: null });
    const r = await altaContactoVigia(T1, 'u', { ...alta, gerenteUserId: 'u-ajeno' });
    expect(r).toEqual({ ok: false, error: 'Ese responsable no es de tu flota.' });
    expect(tiene(llamadas.find((l) => l.tabla === 'app_user')!, 'eq', 'tenant_id', T1)).toBe(true);
  });
  it('alta correcta: queda PENDIENTE hasta que el titular confirme (F90), con hash y bitácora SIN el teléfono', async () => {
    respuesta = (l) => {
      if (l.tabla === 'cliente') return { data: [{ id: CLIENTE_A }], error: null };
      if (l.tabla === 'vigia_contacto' && l.op === 'insert') return { data: { id: 'nuevo' }, error: null };
      return { data: [], error: null };
    };
    const r = await altaContactoVigia(T1, 'u-dueno', alta);
    expect(r).toEqual({ ok: true, valor: { id: 'nuevo' } });
    const ins = llamadas.find((l) => l.tabla === 'vigia_contacto' && l.op === 'insert')!;
    expect(ins.valores).toMatchObject({ tenant_id: T1, cliente_id: CLIENTE_A, telefono: '525511110001', nombre: 'María', estado: 'pendiente', consentimiento_origen: 'alta_flota' });
    expect((ins.valores as Record<string, unknown>).telefono_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(ins.valores).not.toHaveProperty('consentimiento_en'); // la fecha la pone la confirmación del titular, no la casilla
    const ev = llamadas.find((l) => l.tabla === 'vigia_evento')!;
    expect(JSON.stringify(ev.valores)).not.toContain('525511110001');
    expect(ev.valores).toMatchObject({ tipo: 'alta', actor_user_id: 'u-dueno' });
  });
  // F67: sustituye a la prueba del 23505 («ya está en uso»), que contestaba si el número era contacto de otra flota.
  it('solo mira la propia flota: ahí dice si ya está autorizado, y un pendiente propio se renueva sin duplicar', async () => {
    let propio: unknown[] = [{ id: 'c1', estado: 'activo' }];
    respuesta = (l) => {
      if (l.tabla === 'cliente') return { data: [{ id: CLIENTE_A }], error: null };
      if (l.tabla === 'vigia_contacto' && l.op === 'select') return { data: propio, error: null };
      return { data: [{ id: 'c1' }], error: null };
    };
    expect(await altaContactoVigia(T1, 'u', alta)).toEqual({ ok: false, error: 'Ese número ya está autorizado en tu flota.' });
    const lectura = llamadas.find((l) => l.tabla === 'vigia_contacto')!;
    expect(tiene(lectura, 'eq', 'tenant_id', T1)).toBe(true);
    propio = [{ id: 'c1', estado: 'pendiente' }];
    llamadas = [];
    expect(await altaContactoVigia(T1, 'u', alta)).toEqual({ ok: true, valor: { id: 'c1' } });
    expect(llamadas.some((l) => l.op === 'insert')).toBe(false);
  });
  it('a quien le dijo «no la conozco» a esta flota no se le vuelve a registrar ni se le renueva', async () => {
    for (const propio of [[], [{ id: 'c1', estado: 'pendiente' }]]) {
      llamadas = [];
      respuesta = (l) => {
        if (l.tabla === 'cliente') return { data: [{ id: CLIENTE_A }], error: null };
        if (l.tabla === 'rpc:telefonos_rechazados') return { data: ['525511110001'], error: null };
        return { data: propio, error: null };
      };
      expect(await altaContactoVigia(T1, 'u', alta)).toMatchObject({ ok: false, error: expect.stringMatching(/no reconoce el registro/) });
      expect(llamadas.find((l) => l.op === 'rpc')!.valores).toEqual({ p_tenant: T1, p_telefonos: ['525511110001'] });
      expect(llamadas.some((l) => l.op === 'insert' || l.op === 'update')).toBe(false);
    }
  });
  it('con el cupo por hora agotado no consulta contactos ni escribe', async () => {
    cupo.mockResolvedValueOnce(false);
    respuesta = (l) => (l.tabla === 'cliente' ? { data: [{ id: CLIENTE_A }], error: null } : { data: [], error: null });
    expect(await altaContactoVigia(T1, 'u', alta)).toMatchObject({ ok: false, error: expect.stringMatching(/Demasiados contactos/) });
    expect(llamadas.some((l) => l.tabla === 'vigia_contacto')).toBe(false);
  });
  it('un contacto pendiente se lee como pendiente, nunca como activo', () => {
    expect(aContacto({ id: 'c', tenant_id: T1, cliente_id: CLIENTE_A, telefono: '525511110001', estado: 'pendiente' }).estado).toBe('pendiente');
  });
});

describe('baja manual y supresión ARCO', () => {
  it('baja manual: solo contactos activos o por confirmar de la flota; cierra sus hilos; bitácora con hash', async () => {
    respuesta = (l) => (l.tabla === 'vigia_contacto' ? { data: [{ telefono_hash: 'a'.repeat(64) }], error: null } : { data: [], error: null });
    expect(await bajaManualContacto(T1, 'u', 'ct1')).toBe(true);
    const upd = llamadas.find((l) => l.tabla === 'vigia_contacto')!;
    expect(tiene(upd, 'eq', 'tenant_id', T1) && tiene(upd, 'in', 'estado', ['activo', 'pendiente'])).toBe(true);
    const conv = llamadas.find((l) => l.tabla === 'vigia_conversacion')!;
    expect(tiene(conv, 'eq', 'tenant_id', T1)).toBe(true);
    expect(llamadas.find((l) => l.tabla === 'vigia_evento')!.valores).toMatchObject({ tipo: 'baja_manual', destinatario_hash: 'a'.repeat(64) });
  });
  it('baja manual de un contacto inexistente o de otra flota: false, sin efectos', async () => {
    expect(await bajaManualContacto(T1, 'u', 'ajeno')).toBe(false);
    expect(llamadas.filter((l) => l.op === 'insert')).toEqual([]);
  });
  it('suprimir: usa la RPC con el tenant del llamador; «inexistente» → null; otro error lanza', async () => {
    respuesta = () => ({ data: { mensajes: 7, conversaciones: 2 }, error: null });
    expect(await suprimirContactoVigia(T1, 'ct1')).toEqual({ mensajes: 7, conversaciones: 2 });
    expect(llamadas[0]).toMatchObject({ tabla: 'rpc:vigia_suprimir_contacto', valores: { p_tenant: T1, p_contacto: 'ct1' } });
    respuesta = () => ({ data: null, error: { message: 'contacto inexistente en esta flota', code: 'P0001' } });
    expect(await suprimirContactoVigia(T2, 'ct1')).toBeNull();
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(suprimirContactoVigia(T1, 'ct1')).rejects.toThrow();
  });
});

describe('cargarTablero', () => {
  it('arma conversaciones, cola de aprobación y el tiempo de primera respuesta REAL (sin muestra = null, no 0)', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
    respuesta = (l) => {
      switch (l.tabla) {
        case 'vigia_config': return { data: [{ tenant_id: T1, habilitado: true }], error: null };
        case 'vigia_conversacion': return { data: [{ id: id(1), tenant_id: T1, contacto_id: id(2), cliente_id: CLIENTE_A, estado: 'activa', control: 'agente', sin_respuesta_desde: '2026-10-01T17:00:00Z', molestia_nivel: 2, molestia_motivos: ['insistencia'], escalamiento_nivel: 1 }], error: null };
        case 'vigia_contacto': return { data: [{ id: id(2), tenant_id: T1, cliente_id: CLIENTE_A, telefono: '525511110001', nombre: 'María', estado: 'activo', consentimiento_en: 'x' }], error: null };
        case 'cliente': return { data: [{ id: CLIENTE_A, nombre: 'Compras Acme' }], error: null };
        case 'vigia_mensaje': {
          if (tiene(l, 'eq', 'direccion', 'entrante') && tiene(l, 'in', 'conversacion_id')) return { data: [{ conversacion_id: id(1), texto: '¿dónde va?', created_at: '2026-10-01T17:00:00Z' }], error: null };
          if (tiene(l, 'eq', 'estado', 'pendiente_aprobacion')) return { data: [{ id: id(3), tenant_id: T1, conversacion_id: id(1), direccion: 'saliente', autor: 'agente', estado: 'pendiente_aprobacion', respuesta_a: id(4), texto: 'borrador', intencion: 'ubicacion', riesgo: 'bajo', senales: [], created_at: '2026-10-01T17:01:00Z' }], error: null };
          if (tiene(l, 'eq', 'estado', 'enviado')) return { data: [{ respuesta_a: id(4), enviado_en: '2026-10-01T17:10:00Z' }, { respuesta_a: id(5), enviado_en: '2026-10-01T17:40:00Z' }], error: null };
          if (tiene(l, 'in', 'id')) return { data: [{ id: id(4), texto: '¿dónde va?', created_at: '2026-10-01T17:00:00Z' }, { id: id(5), texto: 'x', created_at: '2026-10-01T17:00:00Z' }], error: null };
          return { data: [], error: null };
        }
        default: return { data: [], error: null };
      }
    };
    const t = await cargarTablero(T1, new Date('2026-10-01T18:00:00Z'));
    expect(t.config.habilitado).toBe(true);
    expect(t.conversaciones).toHaveLength(1);
    expect(t.conversaciones[0]).toMatchObject({ clienteNombre: 'Compras Acme', contactoNombre: 'María', molestiaNivel: 2, escalamientoNivel: 1, ultimoMensajeCliente: '¿dónde va?' });
    expect(t.pendientes).toHaveLength(1);
    expect(t.pendientes[0]).toMatchObject({ borrador: 'borrador', mensajeCliente: '¿dónde va?', clienteNombre: 'Compras Acme', riesgo: 'bajo' });
    expect(t.respuesta).toEqual({ muestra: 2, promedioMin: 25, medianaMin: 40 });
    expect(t.contactos[0]).toMatchObject({ telefonoTerminacion: '0001', nombre: 'María' });
    // el teléfono completo NUNCA viaja al tablero
    expect(JSON.stringify(t)).not.toContain('525511110001');
  });

  it('sin respuestas enviadas: la muestra es 0 y los promedios son null (no un 0 que parezca medición)', async () => {
    const t = await cargarTablero(T1);
    expect(t.respuesta).toEqual({ muestra: 0, promedioMin: null, medianaMin: null });
    expect(t.config.habilitado).toBe(false);
  });
});

describe('cargarHiloConversacion (bandeja de atención)', () => {
  const conv = '00000000-0000-4000-8000-000000000001';
  it('lee solo los mensajes de ESA conversación y de esta flota, y los entrega del más antiguo al más reciente', async () => {
    respuesta = () => ({ data: [
      { id: 'm2', tenant_id: T1, conversacion_id: conv, direccion: 'saliente', autor: 'agente', estado: 'pendiente_aprobacion', texto: 'propuesta', created_at: '2026-10-01T17:01:00Z' },
      { id: 'm1', tenant_id: T1, conversacion_id: conv, direccion: 'entrante', autor: 'cliente', estado: 'recibido', texto: '¿dónde va?', created_at: '2026-10-01T17:00:00Z' },
    ], error: null });
    llamadas = [];
    const h = await cargarHiloConversacion(T1, conv);
    expect(h.map((m) => m.id)).toEqual(['m1', 'm2']);
    expect(h[0]).toMatchObject({ direccion: 'entrante', autor: 'cliente', texto: '¿dónde va?' });
    expect(h[1]).toMatchObject({ direccion: 'saliente', estado: 'pendiente_aprobacion' });
    const l = llamadas.find((x) => x.tabla === 'vigia_mensaje')!;
    expect(tiene(l, 'eq', 'tenant_id', T1)).toBe(true);
    expect(tiene(l, 'eq', 'conversacion_id', conv)).toBe(true);
  });
  it('una base caída lanza: no se lee como «sin mensajes»', async () => {
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(cargarHiloConversacion(T1, conv)).rejects.toThrow();
  });
});

describe('P14 · directores y correos de respaldo (0673/0674)', () => {
  const base = { id: 'c', tenantId: T1, clienteId: CLIENTE_A, telefono: '525511110001', nombre: null, estado: 'activo' as const, consentimientoEn: 'x', optoutEn: null, avisoPrivacidadEn: null };

  it('destinatariosNivel: la lista de la flota (teléfono y/o correo), en el nivel pedido y solo de esa flota', async () => {
    respuesta = (l) => (l.tabla === 'vigia_director'
      ? { data: [{ id: 'd1', nivel: 2, nombre: 'Dueña', telefono: '525588887777', correo: 'duena@flota.mx' }, { id: 'd2', nivel: 2, nombre: 'Beto', telefono: null, correo: 'beto@flota.mx' }], error: null }
      : { data: [], error: null });
    const r = await crearRepoVigia().destinatariosNivel(T1, { ...base, gerenteUserId: null }, 2);
    expect(r).toEqual([
      { userId: null, directorId: 'd1', nombre: 'Dueña', telefono: '525588887777', correo: 'duena@flota.mx' },
      { userId: null, directorId: 'd2', nombre: 'Beto', telefono: null, correo: 'beto@flota.mx' },
    ]);
    const q = llamadas.find((l) => l.tabla === 'vigia_director')!;
    expect(tiene(q, 'eq', 'tenant_id', T1) && tiene(q, 'eq', 'nivel', 2)).toBe(true);
    // con lista, no se consulta al dueño de siempre
    expect(llamadas.some((l) => l.tabla === 'app_user')).toBe(false);
  });

  it('nivel 1: el responsable asignado al cliente (con su correo) va junto a la lista, sin repetirse', async () => {
    respuesta = (l) => {
      if (l.tabla === 'vigia_director') return { data: [{ id: 'd1', nivel: 1, nombre: 'Ana', telefono: '525599990000', correo: null }], error: null };
      if (l.tabla === 'app_user') return { data: [{ telefono: '5215599990000', email: 'ana@flota.mx', activo: true }], error: null };
      return { data: [], error: null };
    };
    const r = await crearRepoVigia().destinatariosNivel(T1, { ...base, gerenteUserId: 'u-ger' }, 1);
    expect(r).toEqual([{ userId: 'u-ger', directorId: 'd1', nombre: 'Ana', telefono: '525599990000', correo: 'ana@flota.mx' }]);   // misma persona: un solo aviso con sus dos canales
    const u = llamadas.find((l) => l.tabla === 'app_user')!;
    expect(tiene(u, 'eq', 'tenant_id', T1) && tiene(u, 'eq', 'id', 'u-ger')).toBe(true);
  });

  it('sin lista ni asignado: el destino de siempre; con la tabla inexistente (sin 0673) también', async () => {
    respuesta = () => ({ data: [], error: null });
    expect(await crearRepoVigia().destinatariosNivel(T1, { ...base, gerenteUserId: null }, 1)).toEqual([{ userId: null, directorId: null, nombre: null, telefono: '525511112222', correo: null }]);
    for (const code of ['42P01', 'PGRST205']) {
      respuesta = (l) => (l.tabla === 'vigia_director' ? { data: null, error: { message: 'x', code } } : { data: [], error: null });
      expect(await crearRepoVigia().destinatariosNivel(T1, { ...base, gerenteUserId: null }, 1)).toHaveLength(1);
    }
    respuesta = (l) => (l.tabla === 'vigia_director' ? { data: null, error: { message: 'caída', code: 'XX000' } } : { data: [], error: null });
    await expect(crearRepoVigia().destinatariosNivel(T1, { ...base, gerenteUserId: null }, 1)).rejects.toThrow(/caída/);
  });

  it('reclamarCorreo: la RPC con el tenant y la llave; sin filas = otro lo lleva (null); un error LANZA', async () => {
    respuesta = () => ({ data: [{ o_id: 'id1', o_token: 'tok1' }], error: null });
    const a = { conversacionId: 'cv', clave: 'k', nivel: 2 as const, directorId: 'd1', destino: 'a@b.mx', datos: { cliente: 'X', motivo: 'molestia' as const, minutos: 3, nivel: 2 as const } };
    expect(await crearRepoVigia().reclamarCorreo(T1, a)).toEqual({ id: 'id1', token: 'tok1' });
    expect(llamadas[0]).toMatchObject({ tabla: 'rpc:vigia_correo_reclamar', valores: { p_tenant: T1, p_conversacion: 'cv', p_clave: 'k', p_nivel: 2, p_director: 'd1', p_destino: 'a@b.mx', p_datos: a.datos } });
    respuesta = () => ({ data: [], error: null });
    expect(await crearRepoVigia().reclamarCorreo(T1, a)).toBeNull();
    respuesta = () => ({ data: null, error: { message: 'sin función', code: '42883' } });
    await expect(crearRepoVigia().reclamarCorreo(T1, a)).rejects.toThrow(/sin función/);
  });

  it('cerrarCorreo: true solo si la base lo cerró con el token vigente', async () => {
    respuesta = () => ({ data: true, error: null });
    expect(await crearRepoVigia().cerrarCorreo(T1, 'id1', 'tok1', 'sin_configurar', 'falta')).toBe(true);
    expect(llamadas[0].valores).toEqual({ p_tenant: T1, p_id: 'id1', p_token: 'tok1', p_estado: 'sin_configurar', p_detalle: 'falta' });
    respuesta = () => ({ data: false, error: null });
    expect(await crearRepoVigia().cerrarCorreo(T1, 'id1', 'viejo', 'enviado', null)).toBe(false);
  });

  it('correosVencidos: mapea las filas (forma rara cae a valores seguros); sin la 0674 es lista vacía; otro error lanza', async () => {
    respuesta = () => ({ data: [{ o_tenant: T2, o_id: 'i', o_conversacion: 'c', o_clave: 'k', o_nivel: 2, o_director: null, o_destino: 'a@b.mx', o_datos: { cliente: 'Acme', motivo: 'inventado', minutos: 7, nivel: 2 } }], error: null });
    expect(await crearRepoVigia().correosVencidos(5, new Date())).toEqual([{
      tenantId: T2, id: 'i', conversacionId: 'c', clave: 'k', nivel: 2, directorId: null, destino: 'a@b.mx', datos: { cliente: 'Acme', motivo: 'sin_respuesta', minutos: 7, nivel: 2 },
    }]);
    respuesta = () => ({ data: null, error: { message: 'x', code: '42883' } });
    expect(await crearRepoVigia().correosVencidos(5, new Date())).toEqual([]);
    respuesta = () => ({ data: null, error: { message: 'caída', code: 'XX000' } });
    await expect(crearRepoVigia().correosVencidos(5, new Date())).rejects.toThrow(/caída/);
  });

  it('guardarDirectorVigia: pasa flota y usuario de la sesión; traduce tope, duplicado, ajeno y base sin migrar; lo demás lanza', async () => {
    const v = { nivel: 1 as const, nombre: 'Ana', telefono: '525511112222', correo: null };
    respuesta = () => ({ data: 'nuevo-id', error: null });
    expect(await guardarDirectorVigia(T1, 'u1', null, v)).toEqual({ ok: true, valor: { id: 'nuevo-id' } });
    expect(llamadas[0].valores).toEqual({ p_tenant: T1, p_id: null, p_nivel: 1, p_nombre: 'Ana', p_telefono: '525511112222', p_correo: null, p_usuario: 'u1' });
    for (const [code, texto] of [['54000', 'Ya hay 10'], ['23505', 'ya está en ese nivel'], ['P0002', 'No encontré'], ['42883', 'migración 0673']] as const) {
      respuesta = () => ({ data: null, error: { message: 'x', code } });
      expect(await guardarDirectorVigia(T1, 'u1', null, v)).toMatchObject({ ok: false, error: expect.stringContaining(texto) });
    }
    respuesta = () => ({ data: null, error: { message: 'caída', code: 'XX000' } });
    await expect(guardarDirectorVigia(T1, 'u1', null, v)).rejects.toThrow(/caída/);
  });

  it('quitarDirectorVigia: true/false según la base; un error lanza', async () => {
    respuesta = () => ({ data: true, error: null });
    expect(await quitarDirectorVigia(T1, 'd1')).toBe(true);
    expect(llamadas[0].valores).toEqual({ p_tenant: T1, p_id: 'd1' });
    respuesta = () => ({ data: false, error: null });
    expect(await quitarDirectorVigia(T1, 'd1')).toBe(false);
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(quitarDirectorVigia(T1, 'd1')).rejects.toThrow(/caída/);
  });

  it('guardarConfigVigia: con la 0673 guarda el interruptor; sin ella guarda lo demás y AVISA que el respaldo no se pudo guardar', async () => {
    const v = { habilitado: true, modoAprobacion: 'siempre' as const, autoenviarMinAprobaciones: 5, slaRespuestaMin: 30, escalarNivel2Min: 60, slaCriticoMin: 10, molestiaAvisoNivel: 2 as const, retencionDias: 180, avisoPrivacidadUrl: null, respaldoCorreo: true };
    respuesta = () => ({ data: null, error: null });
    await guardarConfigVigia(T1, 'u', v);
    expect((llamadas[0].valores as Record<string, unknown>).respaldo_correo).toBe(true);
    // base sin la 0673: la primera falla por columna inexistente, la segunda (sin ella) pasa
    llamadas = [];
    respuesta = (l) => ('respaldo_correo' in (l.valores as Record<string, unknown>) ? { data: null, error: { message: 'no existe la columna', code: '42703' } } : { data: null, error: null });
    await expect(guardarConfigVigia(T1, 'u', v)).rejects.toThrow(/migración 0673/);
    expect(llamadas.length).toBe(2);
    // sin pedir el respaldo, la base sin migrar guarda lo demás sin quejarse
    llamadas = [];
    await expect(guardarConfigVigia(T1, 'u', { ...v, respaldoCorreo: false })).resolves.toBeUndefined();
  });
});

describe('leerDatosUnidad (T-A4-24): unidad, caja y operador de UN viaje de UN cliente', () => {
  const { leerDatosUnidad } = repoMod;
  const U = 'uuuuuuuu-uuuu-4uuu-8uuu-uuuuuuuuuuu1';
  const OP = 'oooooooo-oooo-4ooo-8ooo-ooooooooooo1';
  const AHORA_ = new Date('2026-10-01T18:00:00Z');
  const pedir = () => leerDatosUnidad({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1, unidadId: U, ahora: AHORA_ });

  const mundo = (parche: Partial<Record<string, unknown>> = {}) => {
    const t: Record<string, unknown> = {
      viaje: { id: VIAJE_1, operador_id: OP, unidad_id: U },
      unidad: { numero_economico: 'C2-08', placas: 'XYZ789' },
      operador: { nombre: 'Operador Uno' },
      cliente: { nombre: 'Cliente Uno S.A.' },
      programa_despacho_fila: [{ id: 'f1', fecha: '2026-10-01', cliente: 'cliente  uno s.a.', caja: 'CJ-100', unidad: 'c2-08' }],
      vigia_caja: [{ numero: 'cj-100', placas: 'ABC123', estado: 'cargada' }],
      vigia_dato_viaje_manual: null,
      ...parche,
    };
    respuesta = (l) => ({ data: t[l.tabla] ?? [], error: null });
  };

  it('feliz: junta unidad, caja, placas, estado y operador de las fuentes del propio viaje', async () => {
    mundo();
    expect(await pedir()).toEqual({ caja: 'CJ-100', placasCaja: 'ABC123', estadoCaja: 'cargada', unidad: 'C2-08', placasUnidad: 'XYZ789', operador: 'Operador Uno' });
  });

  it('AISLAMIENTO: TODA consulta lleva tenant_id, y el viaje además el cliente', async () => {
    mundo();
    await pedir();
    expect(llamadas.map((l) => l.tabla).sort()).toEqual(['cliente', 'operador', 'programa_despacho_fila', 'unidad', 'viaje', 'vigia_caja', 'vigia_dato_viaje_manual'].sort());
    for (const l of llamadas) expect(tiene(l, 'eq', 'tenant_id', T1), `${l.tabla} sin tenant`).toBe(true);
    const v = llamadas.find((l) => l.tabla === 'viaje')!;
    expect(tiene(v, 'eq', 'cliente_id', CLIENTE_A)).toBe(true);
    expect(tiene(v, 'eq', 'id', VIAJE_1)).toBe(true);
  });

  it('un viaje que no es de ese cliente en esa flota: no lee nada más y no devuelve nada', async () => {
    mundo({ viaje: null });
    const r = await pedir();
    expect(Object.values(r).every((x) => x === null)).toBe(true);
    expect(llamadas.map((l) => l.tabla)).toEqual(['viaje']);
  });

  it('la fila del programa es de OTRO cliente (mismo número de unidad): NO se da su caja', async () => {
    mundo({ programa_despacho_fila: [{ id: 'f9', fecha: '2026-10-01', cliente: 'Cliente Dos', caja: 'CJ-AJENA', unidad: 'C2-08' }] });
    const r = await pedir();
    expect(r.caja).toBeNull();
    expect(r.placasCaja).toBeNull();
    expect(r.unidad).toBe('C2-08');
    expect(r.operador).toBe('Operador Uno');
    expect(llamadas.some((l) => l.tabla === 'vigia_caja')).toBe(false);
  });

  it('un cliente «casi igual» NO cuenta (solo la igualdad del texto normalizado)', async () => {
    mundo({ programa_despacho_fila: [{ id: 'f9', fecha: '2026-10-01', cliente: 'Cliente Uno Norte', caja: 'CJ-DUDOSA', unidad: 'C2-08' }] });
    expect((await pedir()).caja).toBeNull();
  });

  it('dos cajas distintas para la misma unidad y cliente el mismo día: no se adivina', async () => {
    mundo({ programa_despacho_fila: [
      { id: 'f1', fecha: '2026-10-01', cliente: 'Cliente Uno S.A.', caja: 'CJ-100', unidad: 'C2-08' },
      { id: 'f2', fecha: '2026-10-01', cliente: 'Cliente Uno S.A.', caja: 'CJ-200', unidad: 'C2-08' },
    ] });
    expect((await pedir()).caja).toBeNull();
  });

  it('la captura manual de la fila manda sobre el catálogo para placas y estado', async () => {
    mundo({ vigia_dato_viaje_manual: { operador_nombre: 'Otro Nombre', placas_unidad: 'MAN111', placas_caja: 'MAN222', estado_caja: 'en_patio' } });
    const r = await pedir();
    expect(r).toMatchObject({ placasCaja: 'MAN222', estadoCaja: 'en_patio', placasUnidad: 'MAN111', operador: 'Operador Uno' });
    const m = llamadas.find((l) => l.tabla === 'vigia_dato_viaje_manual')!;
    expect(tiene(m, 'eq', 'fila_id', 'f1')).toBe(true);
  });

  it('sin operador en el sistema, usa el capturado a mano', async () => {
    mundo({ operador: null, vigia_dato_viaje_manual: { operador_nombre: 'Capturado A Mano', placas_unidad: null, placas_caja: null, estado_caja: null } });
    expect((await pedir()).operador).toBe('Capturado A Mano');
  });

  it('las tablas de la 0795/0796 que aún no existen no aportan dato, pero tampoco rompen', async () => {
    mundo();
    const base = respuesta;
    respuesta = (l) => (['programa_despacho_fila', 'vigia_caja', 'vigia_dato_viaje_manual'].includes(l.tabla)
      ? { data: null, error: { message: 'no existe', code: '42P01' } } : base(l));
    const r = await pedir();
    expect(r).toEqual({ caja: null, placasCaja: null, estadoCaja: null, unidad: 'C2-08', placasUnidad: 'XYZ789', operador: 'Operador Uno' });
  });

  it('un error real de la base LANZA (no se lee como «no hay nada»)', async () => {
    mundo();
    const base = respuesta;
    respuesta = (l) => (l.tabla === 'unidad' ? { data: null, error: { message: 'caída', code: '57014' } } : base(l));
    await expect(pedir()).rejects.toThrow(/datos_unidad_unidad/);
  });

  it('el estatus real NO lee datos de la unidad si nadie los pidió, y si fallan devuelve el estatus con la unidad vacía', async () => {
    const { crearEstatusViajeReal } = repoMod;
    respuesta = (l) => (l.tabla === 'viaje' ? { data: [{ id: VIAJE_1, folio: 'F-1', origen: 'A', destino: 'B', estatus: 'abierto', unidad_id: U, llegada_en: null, descarga_en: null, regreso_en: null }], error: null } : { data: [], error: null });
    const lector = vi.fn(async () => { throw new Error('boom'); });
    const real = crearEstatusViajeReal({ conductor: async () => null, datosUnidad: lector });
    const sin = await real.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1 });
    expect(lector).not.toHaveBeenCalled();
    expect(sin).not.toHaveProperty('caja');
    const con = await real.estatus({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1, datosUnidad: true });
    expect(lector).toHaveBeenCalledWith({ tenantId: T1, clienteId: CLIENTE_A, viajeId: VIAJE_1, unidadId: U });
    expect(con).toMatchObject({ caja: null, unidad: null, operador: null });
  });
});

describe('T-A4-26 · destinatario de «servicio al cliente» (0798)', () => {
  const FILAS = [
    { id: 's1', nombre: 'Servicio Uno', telefono: '522899900001', correo: 'uno@flota.example' },
    { id: 's2', nombre: 'Servicio Dos', telefono: null, correo: 'dos@flota.example' },
  ];

  it('consulta con tenant_id, solo activos y los de ese cliente o «para todos»; devuelve teléfono y/o correo', async () => {
    respuesta = (l) => (l.tabla === 'vigia_servicio_cliente' ? { data: FILAS, error: null } : { data: [], error: null });
    const r = await crearRepoVigia().destinatariosServicioCliente(T1, CLIENTE_A);
    expect(r).toEqual([
      { userId: null, directorId: null, nombre: 'Servicio Uno', telefono: '522899900001', correo: 'uno@flota.example' },
      { userId: null, directorId: null, nombre: 'Servicio Dos', telefono: null, correo: 'dos@flota.example' },
    ]);
    const q = llamadas.find((l) => l.tabla === 'vigia_servicio_cliente')!;
    expect(tiene(q, 'eq', 'tenant_id', T1)).toBe(true);
    expect(tiene(q, 'eq', 'activo', true)).toBe(true);
    expect(tiene(q, 'or', 'cliente_id.is.null,cliente_id.eq.' + CLIENTE_A)).toBe(true);
  });

  it('no toca los niveles: no consulta vigia_director ni app_user', async () => {
    respuesta = () => ({ data: [], error: null });
    await crearRepoVigia().destinatariosServicioCliente(T1, CLIENTE_A);
    expect(llamadas.map((l) => l.tabla)).toEqual(['vigia_servicio_cliente']);
  });

  it('sin lista devuelve vacío (el llamador sigue con gerente/director); sin la migración también; un fallo real lanza', async () => {
    respuesta = () => ({ data: [], error: null });
    expect(await crearRepoVigia().destinatariosServicioCliente(T1, CLIENTE_A)).toEqual([]);
    for (const code of ['42P01', 'PGRST205']) {
      respuesta = () => ({ data: null, error: { message: 'x', code } });
      expect(await crearRepoVigia().destinatariosServicioCliente(T1, CLIENTE_A)).toEqual([]);
    }
    respuesta = () => ({ data: null, error: { message: 'caída', code: 'XX000' } });
    await expect(crearRepoVigia().destinatariosServicioCliente(T1, CLIENTE_A)).rejects.toThrow(/caída/);
  });

  it('un clienteId que no es uuid (o nulo) no entra al filtro: solo los «para todos»', async () => {
    respuesta = () => ({ data: [], error: null });
    for (const malo of ["x',cliente_id.neq.y", null]) {
      llamadas = [];
      await crearRepoVigia().destinatariosServicioCliente(T1, malo);
      const q = llamadas[0];
      expect(tiene(q, 'is', 'cliente_id', null)).toBe(true);
      expect(q.filtros.some(([o]) => o === 'or')).toBe(false);
    }
  });

  it('un contacto sin teléfono ni correo no cuenta, y el mismo WhatsApp repetido es una sola persona', async () => {
    respuesta = () => ({ data: [
      { id: 'a', nombre: 'A', telefono: '522899900001', correo: null },
      { id: 'b', nombre: 'B', telefono: '522899900001', correo: null },
      { id: 'c', nombre: 'C', telefono: null, correo: null },
    ], error: null });
    const r = await crearRepoVigia().destinatariosServicioCliente(T1, CLIENTE_A);
    expect(r).toHaveLength(1);
    expect(r[0].telefono).toBe('522899900001');
  });

  it('el tablero trae la lista (tolerante a una base sin 0798)', async () => {
    respuesta = (l) => (l.tabla === 'vigia_servicio_cliente'
      ? { data: [{ id: 's1', nombre: 'Servicio Uno', telefono: '522899900001', correo: null, cliente_id: null, activo: true }], error: null }
      : { data: [], error: null });
    const d = await cargarTablero(T1);
    expect(d.servicio).toEqual([{ id: 's1', nombre: 'Servicio Uno', telefono: '522899900001', correo: null, clienteId: null, activo: true }]);
    const q = llamadas.find((l) => l.tabla === 'vigia_servicio_cliente')!;
    expect(tiene(q, 'eq', 'tenant_id', T1)).toBe(true);
    respuesta = (l) => (l.tabla === 'vigia_servicio_cliente' ? { data: null, error: { message: 'x', code: '42P01' } } : { data: [], error: null });
    expect((await cargarTablero(T1)).servicio).toEqual([]);
  });

  it('validarServicio: nombre, al menos un canal, WhatsApp de 10 dígitos, correo, cliente uuid o vacío', () => {
    const ok = { clienteId: '', nombre: ' Ana  Pérez ', telefono: '28 9990 0001', correo: '', activo: true };
    expect(validarServicio(ok)).toEqual({ ok: true, valor: { clienteId: null, nombre: 'Ana Pérez', telefono: '522899900001', correo: null, activo: true } });
    expect(validarServicio({ ...ok, clienteId: CLIENTE_A })).toMatchObject({ ok: true, valor: { clienteId: CLIENTE_A } });
    expect(validarServicio({ ...ok, telefono: '', correo: '' })).toMatchObject({ ok: false });
    expect(validarServicio({ ...ok, telefono: '123' })).toMatchObject({ ok: false });
    expect(validarServicio({ ...ok, telefono: '', correo: 'sin-arroba' })).toMatchObject({ ok: false });
    expect(validarServicio({ ...ok, nombre: '   ' })).toMatchObject({ ok: false });
    expect(validarServicio({ ...ok, clienteId: "1'; drop" })).toMatchObject({ ok: false });
    expect(validarServicio({ ...ok, activo: false })).toMatchObject({ ok: true, valor: { activo: false } });
  });

  it('guardar llama a la RPC con el tenant de la sesión; el tope de 10 (54000) y el duplicado (23505) dan mensaje para la pantalla', async () => {
    respuesta = () => ({ data: 'nuevo-id', error: null });
    const v = { clienteId: null, nombre: 'Ana', telefono: '522899900001', correo: null, activo: true };
    expect(await guardarServicioVigia(T1, 'u1', null, v)).toEqual({ ok: true, valor: { id: 'nuevo-id' } });
    expect(llamadas[0]).toMatchObject({ tabla: 'rpc:vigia_servicio_guardar', valores: { p_tenant: T1, p_id: null, p_telefono: '522899900001', p_usuario: 'u1' } });
    respuesta = () => ({ data: null, error: { message: 'x', code: '54000' } });
    expect(await guardarServicioVigia(T1, 'u1', null, v)).toMatchObject({ ok: false, error: expect.stringContaining('10') });
    respuesta = () => ({ data: null, error: { message: 'x', code: '23505' } });
    expect(await guardarServicioVigia(T1, 'u1', null, v)).toMatchObject({ ok: false, error: expect.stringContaining('ya está') });
    respuesta = () => ({ data: null, error: { message: 'x', code: '42883' } });
    expect(await guardarServicioVigia(T1, 'u1', null, v)).toMatchObject({ ok: false, error: expect.stringContaining('0798') });
    respuesta = () => ({ data: null, error: { message: 'caída', code: 'XX000' } });
    await expect(guardarServicioVigia(T1, 'u1', null, v)).rejects.toThrow(/caída/);
  });

  it('quitar llama a la RPC con el tenant; false si no existe; un error lanza', async () => {
    respuesta = () => ({ data: true, error: null });
    expect(await quitarServicioVigia(T1, 'id1')).toBe(true);
    expect(llamadas[0]).toMatchObject({ tabla: 'rpc:vigia_servicio_quitar', valores: { p_tenant: T1, p_id: 'id1' } });
    respuesta = () => ({ data: false, error: null });
    expect(await quitarServicioVigia(T1, 'id1')).toBe(false);
    respuesta = () => ({ data: null, error: { message: 'caída' } });
    await expect(quitarServicioVigia(T1, 'id1')).rejects.toThrow(/caída/);
  });
});

describe('T-A4-31 · turnos de los directores (0798)', () => {
  const base = { id: 'c', tenantId: T1, clienteId: CLIENTE_A, telefono: 'sin-telefono', nombre: null, estado: 'activo' as const, consentimientoEn: 'x', optoutEn: null, avisoPrivacidadEn: null, gerenteUserId: null };
  const fila = (id: string, turno?: string) => ({ id, nivel: 2, nombre: `P-${id}`, telefono: null, correo: `${id}@flota.mx`, ...(turno ? { turno } : {}) });
  const MIERCOLES_MEDIODIA = new Date('2026-10-14T18:00:00Z');   // 12:00 en America/Mexico_City
  const MIERCOLES_NOCHE = new Date('2026-10-15T03:00:00Z');      // 21:00 en America/Mexico_City
  const SABADO_MEDIODIA = new Date('2026-10-17T18:00:00Z');

  const conLista = (filas: unknown[], extra?: { zona?: string | null; festivos?: string[]; noche?: { desde: number; hasta: number } | 'sin_columna' }) => {
    respuesta = (l) => {
      if (l.tabla === 'vigia_sin_atender_config') {
        if (extra?.noche === 'sin_columna') return { data: null, error: { message: 'column noche_desde_hora does not exist', code: '42703' } };
        return { data: extra?.noche ? { noche_desde_hora: extra.noche.desde, noche_hasta_hora: extra.noche.hasta } : null, error: null };
      }
      if (l.tabla === 'vigia_director') return { data: filas, error: null };
      if (l.tabla === 'tenant') return { data: [{ zona_horaria: extra?.zona ?? 'America/Mexico_City' }], error: null };
      if (l.tabla === 'vigia_festivo') return { data: (extra?.festivos ?? []).map((fecha) => ({ fecha })), error: null };
      return { data: [], error: null };
    };
  };
  const ids = async (ahora: Date) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(ahora);
    try { return (await crearRepoVigia().destinatariosNivel(T1, base, 2)).map((d) => d.directorId); } finally { vi.useRealTimers(); }
  };

  it('todos «siempre» (o sin la columna): igual que hoy, sin consultar zona ni festivos', async () => {
    conLista([fila('a'), fila('b', 'siempre')]);
    expect(await ids(MIERCOLES_NOCHE)).toEqual(['a', 'b']);
    expect(llamadas.some((l) => l.tabla === 'tenant' || l.tabla === 'vigia_festivo')).toBe(false);
  });

  it('pide la columna turno y, si la base no la tiene (sin 0798), relee la lista de siempre', async () => {
    let intentos = 0;
    respuesta = (l) => {
      if (l.tabla !== 'vigia_director') return { data: [], error: null };
      intentos += 1;
      return intentos === 1 ? { data: null, error: { message: 'column vigia_director.turno does not exist', code: '42703' } } : { data: [fila('a')], error: null };
    };
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a']);
    expect(intentos).toBe(2);
  });

  it('un director de noche solo recibe de noche; de día quedan los «siempre»', async () => {
    conLista([fila('a', 'siempre'), fila('b', 'noche')]);
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a']);
    conLista([fila('a', 'siempre'), fila('b', 'noche')]);
    expect(await ids(MIERCOLES_NOCHE)).toEqual(['a', 'b']);
  });

  it('festivos del calendario de la flota y fin de semana activan el turno festivos_y_fin_de_semana', async () => {
    const lista = [fila('a', 'siempre'), fila('c', 'festivos_y_fin_de_semana')];
    conLista(lista, { festivos: [] });
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a']);
    conLista(lista, { festivos: ['2026-10-14'] });
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a', 'c']);
    conLista(lista, { festivos: [] });
    expect(await ids(SABADO_MEDIODIA)).toEqual(['a', 'c']);
  });

  it('1005: la noche de la flota decide el turno (10 a 14 hace «noche» al mediodía; a las 21 ya no es noche)', async () => {
    const lista = [fila('a', 'siempre'), fila('b', 'noche')];
    conLista(lista, { noche: { desde: 10, hasta: 14 } });
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a', 'b']);
    conLista(lista, { noche: { desde: 10, hasta: 14 } });
    expect(await ids(MIERCOLES_NOCHE)).toEqual(['a']);
    const c = llamadas.find((l) => l.tabla === 'vigia_sin_atender_config')!;
    expect(tiene(c, 'eq', 'tenant_id', T1)).toBe(true);
  });

  it('1005: sin fila de configuración o sin la columna (base sin la 1005) la noche sigue siendo de 20 a 7', async () => {
    const lista = [fila('a', 'siempre'), fila('b', 'noche')];
    conLista(lista);
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a']);
    conLista(lista);
    expect(await ids(MIERCOLES_NOCHE)).toEqual(['a', 'b']);
    conLista(lista, { noche: 'sin_columna' });
    expect(await ids(MIERCOLES_NOCHE)).toEqual(['a', 'b']);
    conLista(lista, { noche: 'sin_columna' });
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['a']);
  });

  it('consulta zona y festivos SOLO de esa flota', async () => {
    conLista([fila('b', 'noche')]);
    await ids(MIERCOLES_NOCHE);
    const t = llamadas.find((l) => l.tabla === 'tenant')!;
    const f = llamadas.find((l) => l.tabla === 'vigia_festivo')!;
    expect(tiene(t, 'eq', 'id', T1)).toBe(true);
    expect(tiene(f, 'eq', 'tenant_id', T1)).toBe(true);
  });

  it('la zona de la flota manda: 21:00 en México es mediodía en Tokio', async () => {
    conLista([fila('a', 'siempre'), fila('b', 'noche')], { zona: 'Asia/Tokyo' });
    expect(await ids(new Date('2026-10-14T03:00:00Z'))).toEqual(['a']);
  });

  it('si el filtro deja el nivel vacío, caen TODOS (nunca sin destinatario) y no se cae al «destino de siempre»', async () => {
    conLista([fila('b', 'noche'), fila('c', 'festivos_y_fin_de_semana')]);
    expect(await ids(MIERCOLES_MEDIODIA)).toEqual(['b', 'c']);
  });

  it('sin tabla de festivos o sin zona (base sin 0798) no rompe: fin de semana y noche siguen funcionando', async () => {
    respuesta = (l) => {
      if (l.tabla === 'vigia_director') return { data: [fila('a', 'siempre'), fila('c', 'festivos_y_fin_de_semana')], error: null };
      if (l.tabla === 'vigia_festivo') return { data: null, error: { message: 'x', code: '42P01' } };
      if (l.tabla === 'tenant') return { data: null, error: { message: 'x', code: '42703' } };
      return { data: [], error: null };
    };
    expect(await ids(SABADO_MEDIODIA)).toEqual(['a', 'c']);
  });

  it('un error real de la base al leer festivos LANZA (fallar cerrado), no se lee como «sin festivos»', async () => {
    respuesta = (l) => {
      if (l.tabla === 'vigia_director') return { data: [fila('a', 'siempre'), fila('b', 'noche')], error: null };
      if (l.tabla === 'vigia_festivo') return { data: null, error: { message: 'caída', code: 'XX000' } };
      return { data: [{ zona_horaria: 'America/Mexico_City' }], error: null };
    };
    await expect(ids(MIERCOLES_NOCHE)).rejects.toThrow(/caída/);
  });
});

describe('T-A4-31 · turno y festivos: escritura', () => {
  it('fijarTurnoDirector: valida el turno, filtra por flota y reporta si no existe', async () => {
    expect((await fijarTurnoDirector(T1, 'd1', 'quincena')).ok).toBe(false);
    expect(llamadas).toHaveLength(0);
    respuesta = () => ({ data: [{ id: 'd1' }], error: null });
    expect(await fijarTurnoDirector(T1, 'd1', 'noche')).toEqual({ ok: true, valor: { id: 'd1' } });
    const u = llamadas.find((l) => l.op === 'update')!;
    expect(u.tabla).toBe('vigia_director');
    expect(u.valores).toEqual({ turno: 'noche' });
    expect(tiene(u, 'eq', 'tenant_id', T1) && tiene(u, 'eq', 'id', 'd1')).toBe(true);
    respuesta = () => ({ data: [], error: null });
    expect((await fijarTurnoDirector(T1, 'otro-tenant', 'noche')).ok).toBe(false);
    respuesta = () => ({ data: null, error: { message: 'x', code: '42703' } });
    expect(await fijarTurnoDirector(T1, 'd1', 'noche')).toMatchObject({ ok: false, error: expect.stringContaining('0798') });
  });

  it('guardarFestivo valida fecha y nombre; listarFestivos y quitarFestivo van acotados a la flota', async () => {
    expect((await guardarFestivo(T1, '2026-02-30', 'x')).ok).toBe(false);
    expect((await guardarFestivo(T1, '2026-09-16', '   ')).ok).toBe(false);
    expect(llamadas).toHaveLength(0);
    respuesta = () => ({ data: null, error: null });
    expect(await guardarFestivo(T1, '2026-09-16', ' Día  de la Independencia ')).toEqual({ ok: true, valor: { fecha: '2026-09-16' } });
    const up = llamadas.find((l) => l.op === 'upsert')!;
    expect(up.valores).toEqual({ tenant_id: T1, fecha: '2026-09-16', nombre: 'Día de la Independencia' });
    llamadas = [];
    respuesta = () => ({ data: [{ id: 'f1', fecha: '2026-09-16', nombre: 'X' }], error: null });
    expect(await listarFestivos(T1)).toEqual([{ id: 'f1', fecha: '2026-09-16', nombre: 'X' }]);
    expect(tiene(llamadas[0], 'eq', 'tenant_id', T1)).toBe(true);
    respuesta = () => ({ data: null, error: { message: 'x', code: '42P01' } });
    expect(await listarFestivos(T1)).toEqual([]);
  });
});

describe('0999: la configuración de «sin atender» por flota', () => {
  const FILA = { horario_atencion: { desdeHora: 8, hastaHora: 18 }, palabras_clave: ['retraso'], palabras_urgentes: [], equipo_nombres: ['Operador 1'], insistencia_min: 4, umbral_urgente_min: 20, resumen_correo_habilitado: true };
  const valor = { horarioAtencion: { desdeHora: 8, hastaHora: 18 }, palabrasClave: ['retraso'], palabrasUrgentes: [], equipoNombres: ['Operador 1'], insistenciaMin: 4, umbralUrgenteMin: 20, resumenCorreoHabilitado: true, umbralMin: null, umbralCriticoMin: null, nocheDesdeHora: null, nocheHastaHora: null };
  const conNuevas = { ...valor, umbralMin: 45, umbralCriticoMin: 15, nocheDesdeHora: 21, nocheHastaHora: 6 };

  it('lee SOLO la fila de la flota pedida (filtra por tenant_id) y la mapea', async () => {
    respuesta = () => ({ data: FILA, error: null });
    const c = await repoMod.leerConfigSinAtender(T1);
    expect(c).toMatchObject({ horarioAtencion: { desdeHora: 8, hastaHora: 18 }, equipoNombres: ['Operador 1'], insistenciaMin: 4, resumenCorreoHabilitado: true });
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]!.tabla).toBe('vigia_sin_atender_config');
    expect(tiene(llamadas[0]!, 'eq', 'tenant_id', T1)).toBe(true);
  });
  it('sin fila: todo apagado (falla cerrado)', async () => {
    respuesta = () => ({ data: null, error: null });
    expect(await repoMod.leerConfigSinAtender(T1)).toMatchObject({ horarioAtencion: null, equipoNombres: [], resumenCorreoHabilitado: false, insistenciaMin: 2 });
  });
  it.each(['42P01', 'PGRST205'])('tabla ausente (%s): valores de arranque en vez de error', async (code) => {
    respuesta = () => ({ data: null, error: { message: 'no existe la relación', code } });
    expect(await repoMod.leerConfigSinAtender(T1)).toMatchObject({ horarioAtencion: null, resumenCorreoHabilitado: false });
  });
  it('cualquier otro error LANZA: «no pude preguntar» no es «apagado»', async () => {
    respuesta = () => ({ data: null, error: { message: 'caída', code: '57014' } });
    await expect(repoMod.leerConfigSinAtender(T1)).rejects.toThrow(/sin_atender_config_leer/);
  });
  it('guarda con upsert por flota, con el tenant y el usuario que se le pasan, y sin tocar otra flota', async () => {
    respuesta = () => ({ data: null, error: null });
    const r = await repoMod.guardarConfigSinAtender(T1, 'u-1', valor);
    expect(r).toEqual({ ok: true, valor: { tenantId: T1 } });
    expect(llamadas).toHaveLength(1);
    expect(llamadas[0]).toMatchObject({ tabla: 'vigia_sin_atender_config', op: 'upsert' });
    expect(llamadas[0]!.valores).toMatchObject({ tenant_id: T1, updated_by: 'u-1', insistencia_min: 4, umbral_urgente_min: 20, resumen_correo_habilitado: true, equipo_nombres: ['Operador 1'], horario_atencion: { desdeHora: 8, hastaHora: 18 } });
  });
  it('guardar con la tabla ausente: mensaje llano, no lanza', async () => {
    respuesta = () => ({ data: null, error: { message: 'x', code: '42P01' } });
    const r = await repoMod.guardarConfigSinAtender(T1, null, valor);
    expect(r.ok).toBe(false);
  });
  it('guardar con otro error lanza', async () => {
    respuesta = () => ({ data: null, error: { message: 'caída', code: '57014' } });
    await expect(repoMod.guardarConfigSinAtender(T1, null, valor)).rejects.toThrow(/sin_atender_config_guardar/);
  });
  it('1005: lee y mapea plazos y noche; con las columnas nulas quedan null (se usa vigia_config y 20 a 7)', async () => {
    respuesta = () => ({ data: { ...FILA, umbral_min: 45, umbral_critico_min: 15, noche_desde_hora: 21, noche_hasta_hora: 6 }, error: null });
    expect(await repoMod.leerConfigSinAtender(T1)).toMatchObject({ umbralMin: 45, umbralCriticoMin: 15, nocheDesdeHora: 21, nocheHastaHora: 6 });
    respuesta = () => ({ data: { ...FILA, umbral_min: null, umbral_critico_min: null, noche_desde_hora: null, noche_hasta_hora: null }, error: null });
    expect(await repoMod.leerConfigSinAtender(T1)).toMatchObject({ umbralMin: null, umbralCriticoMin: null, nocheDesdeHora: null, nocheHastaHora: null });
  });
  it('1005: base sin la 1005 (42703 / PGRST204): reintenta con las columnas de la 0999 y no rompe', async () => {
    let n = 0;
    respuesta = () => (++n === 1 ? { data: null, error: { message: 'column umbral_min does not exist', code: '42703' } } : { data: FILA, error: null });
    expect(await repoMod.leerConfigSinAtender(T1)).toMatchObject({ insistenciaMin: 4, umbralMin: null, nocheDesdeHora: null });
    expect(n).toBe(2);
  });
  it('1005: guarda plazos y noche en el upsert', async () => {
    respuesta = () => ({ data: null, error: null });
    expect((await repoMod.guardarConfigSinAtender(T1, 'u-1', conNuevas)).ok).toBe(true);
    expect(llamadas[0]!.valores).toMatchObject({ umbral_min: 45, umbral_critico_min: 15, noche_desde_hora: 21, noche_hasta_hora: 6 });
  });
  it('1005: guardar sin la 1005 y SIN plazos ni noche: guarda como antes (reintento sin las columnas nuevas)', async () => {
    let n = 0;
    respuesta = () => (++n === 1 ? { data: null, error: { message: 'x', code: 'PGRST204' } } : { data: null, error: null });
    expect(await repoMod.guardarConfigSinAtender(T1, null, valor)).toEqual({ ok: true, valor: { tenantId: T1 } });
    expect(llamadas).toHaveLength(2);
    expect(llamadas[1]!.valores).not.toHaveProperty('umbral_min');
    expect(llamadas[1]!.valores).not.toHaveProperty('noche_desde_hora');
  });
  it('1005: guardar sin la 1005 CON plazos o noche: no pierde nada en silencio (ok:false, sin segundo intento)', async () => {
    respuesta = () => ({ data: null, error: { message: 'x', code: '42703' } });
    const r = await repoMod.guardarConfigSinAtender(T1, null, conNuevas);
    expect(r.ok).toBe(false);
    expect(llamadas).toHaveLength(1);
  });
  it('aislamiento: dos flotas leen cada una con su propio filtro', async () => {
    respuesta = () => ({ data: null, error: null });
    await repoMod.leerConfigSinAtender(T1);
    await repoMod.leerConfigSinAtender(T2);
    expect(llamadas.map((l) => l.filtros.find(([o, c]) => o === 'eq' && c === 'tenant_id')?.[2])).toEqual([T1, T2]);
  });
});
