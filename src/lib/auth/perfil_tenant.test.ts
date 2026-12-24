import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// El perfil de tenant (0770) VISTO DESDE LOS GUARDAS: la lectura (con su caché
// y su falla cerrada) y lo que cada puerta hace con ella.
// ═══════════════════════════════════════════════════════════════════════════

const redirect = vi.fn((_: string) => { throw new Error('NEXT_REDIRECT'); });
vi.mock('next/navigation', () => ({ redirect: (a: string) => redirect(a) }));

type Resp = { data: unknown; error: { message: string; code?: string } | null };
let porTenant = new Map<string, Resp>();
let lista: Resp = { data: [], error: null };
let lecturas = 0;
/** Para el test de `acotada()`: cuando está prendido, la consulta de `tenantsConPerfil()` nunca resuelve por su cuenta —
 *  solo el tope de `acotada` (con temporizadores falsos) la hace contestar. */
let colgarLista = false;
/** «Próximamente» por flota (1038): filas de `tenant_agente_proximamente` por tenant (sin entrada = ninguna). */
let proxPorTenant = new Map<string, Resp>();
let lecturasProx = 0;
const rpc = vi.fn(async (_f: string, _a: Record<string, unknown>): Promise<Resp> => ({ data: true, error: null }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: (f: string, a: Record<string, unknown>) => rpc(f, a),
    from: (t: string) => {
      if (t === 'tenant_agente_proximamente') {
        const q: Record<string, unknown> = {};
        let tid = '';
        q.select = () => q;
        q.eq = (_c: string, v: string) => { tid = v; return q; };
        q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
          lecturasProx++;
          return Promise.resolve(proxPorTenant.get(tid) ?? { data: [], error: null }).then(res, rej);
        };
        return q;
      }
      expect(t).toBe('tenant_perfil');
      const b: Record<string, unknown> = {};
      let tenant: string | null = null;
      b.select = () => b;
      b.eq = (_c: string, v: string) => { tenant = v; return b; };
      b.maybeSingle = async () => { lecturas++; return porTenant.get(tenant ?? '') ?? { data: null, error: null }; };
      b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
        (colgarLista ? new Promise(() => {}) : Promise.resolve(lista)).then(res, rej);
      return b;
    },
  }),
}));
const logs = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger: logs }));

const m = await import('./perfil_tenant');

beforeEach(() => {
  m.reiniciarCachePerfil();
  m.reiniciarCacheProximamente();
  proxPorTenant = new Map();
  lecturasProx = 0;
  porTenant = new Map();
  lista = { data: [], error: null };
  lecturas = 0;
  colgarLista = false;
  redirect.mockClear();
});

const CON = 't-con';
const SIN = 't-sin';
function conPerfil() { porTenant.set(CON, { data: { perfil: 'cinco_agentes' }, error: null }); }

describe('perfilDeTenant', () => {
  it('sin fila = null (comportamiento de siempre); con fila = el perfil', async () => {
    conPerfil();
    expect(await m.perfilDeTenant(SIN)).toBeNull();
    expect(await m.perfilDeTenant(CON)).toBe('cinco_agentes');
    expect(await m.perfilDeTenant(null)).toBeNull();
    expect(await m.perfilDeTenant(undefined)).toBeNull();
  });

  it('cachea por tenant dentro del TTL y relee al vencer', async () => {
    conPerfil();
    await m.perfilDeTenant(CON, 1000);
    await m.perfilDeTenant(CON, 1000 + m.TTL_PERFIL_MS - 1);
    expect(lecturas).toBe(1);
    await m.perfilDeTenant(CON, 1000 + m.TTL_PERFIL_MS + 1);
    expect(lecturas).toBe(2);
  });

  it('un cambio de perfil se nota al vencer el TTL', async () => {
    expect(await m.perfilDeTenant(CON, 0)).toBeNull();
    conPerfil();
    expect(await m.perfilDeTenant(CON, m.TTL_PERFIL_MS + 1)).toBe('cinco_agentes');
  });

  it('FALLA CERRADO: si la lectura falla y nunca se leyó, asume el perfil restrictivo, y no lo cachea', async () => {
    porTenant.set(CON, { data: null, error: { message: 'caída' } });
    expect(await m.perfilDeTenant(CON, 0)).toBe('cinco_agentes');
    expect(logs.warn).toHaveBeenCalled();
    porTenant.set(CON, { data: null, error: null });
    expect(await m.perfilDeTenant(CON, 1)).toBeNull(); // se recuperó: no quedó pegado el error
  });

  it('si la lectura falla y ya había un valor conocido, conserva ese valor', async () => {
    expect(await m.perfilDeTenant(SIN, 0)).toBeNull();
    porTenant.set(SIN, { data: null, error: { message: 'caída' } });
    expect(await m.perfilDeTenant(SIN, m.TTL_PERFIL_MS + 1)).toBeNull();
  });

  it('la tabla aún no existe (0770 sin aplicar): es "sin perfil", no un error que restrinja a todos', async () => {
    porTenant.set(SIN, { data: null, error: { message: 'relation does not exist', code: '42P01' } });
    expect(await m.perfilDeTenant(SIN)).toBeNull();
    m.reiniciarCachePerfil();
    porTenant.set(SIN, { data: null, error: { message: 'no encontrada', code: 'PGRST205' } });
    expect(await m.perfilDeTenant(SIN)).toBeNull();
  });

  it('un valor de perfil desconocido se trata como restringido, no como "sin perfil"', async () => {
    porTenant.set(CON, { data: { perfil: 'inventado' }, error: null });
    expect(await m.perfilDeTenant(CON)).toBe('cinco_agentes');
  });
});

describe('exigirRutaDePerfil (páginas y server actions)', () => {
  it('sin perfil no hace nada, ni en una ruta de stand-by', async () => {
    await m.exigirRutaDePerfil(SIN, '/dashboard/facturacion');
    expect(redirect).not.toHaveBeenCalled();
  });
  it('con perfil: una ruta permitida pasa', async () => {
    conPerfil();
    await m.exigirRutaDePerfil(CON, '/dashboard/agentes/peajes');
    await m.exigirRutaDePerfil(CON, '/dashboard');
    expect(redirect).not.toHaveBeenCalled();
  });
  it('con perfil: stand-by y rutas nuevas rebotan a /dashboard (que siempre está permitido: no hay bucle)', async () => {
    conPerfil();
    for (const r of ['/dashboard/facturacion', '/dashboard/suscripcion', '/dashboard/politicas', '/dashboard/modulo-nuevo']) {
      redirect.mockClear();
      await expect(m.exigirRutaDePerfil(CON, r)).rejects.toThrow('NEXT_REDIRECT');
      expect(redirect).toHaveBeenCalledWith('/dashboard');
    }
  });
});

describe('apiDenegadaPorPerfil', () => {
  it('sin perfil nunca niega', async () => {
    expect(await m.apiDenegadaPorPerfil(SIN, '/api/dashboard/archivo')).toBe(false);
  });
  it('con perfil niega lo no declarado y deja pasar lo declarado', async () => {
    conPerfil();
    expect(await m.apiDenegadaPorPerfil(CON, '/api/dashboard/archivo')).toBe(true);
    expect(await m.apiDenegadaPorPerfil(CON, '/api/v1/clientes')).toBe(true);
    expect(await m.apiDenegadaPorPerfil(CON, '/api/export/poliza')).toBe(true);
    expect(await m.apiDenegadaPorPerfil(CON, '/api/v1/peajes/desgloses')).toBe(false);
    expect(await m.apiDenegadaPorPerfil(CON, '/api/export/liquidaciones')).toBe(false);
  });
});

describe('crons', () => {
  it('nombreDeCron toma el primer segmento bajo /api/cron', () => {
    expect(m.nombreDeCron('/api/cron/facturar/cola')).toBe('facturar');
    expect(m.nombreDeCron('/api/cron/vigia')).toBe('vigia');
  });
  it('los crons de A1–A3 no saltan a nadie (los de A4/A5 «próximamente» sí: ver perfil_proximamente.test.ts); los de stand-by saltan las flotas con perfil', async () => {
    lista = { data: [{ tenant_id: 'a' }, { tenant_id: 'b' }], error: null };
    expect((await m.tenantsConPerfilASaltar('peajes')).size).toBe(0);
    expect([...(await m.tenantsConPerfilASaltar('facturar'))].sort()).toEqual(['a', 'b']);
    expect(m.cronAplicaAPerfil('descarga-sat')).toBe(false);
  });
  it('un cron de stand-by NO corre si no se pudo leer quién tiene perfil (falla cerrado)', async () => {
    lista = { data: null, error: { message: 'caída' } };
    await expect(m.tenantsConPerfilASaltar('facturar')).rejects.toThrow(/no se pudo leer/);
    // los permitidos no leen la tabla: no dependen de ella
    await expect(m.tenantsConPerfilASaltar('peajes')).resolves.toEqual(new Set());
  });
  it('sinTenantsDePerfil filtra por id', () => {
    const filas = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(m.sinTenantsDePerfil(filas, new Set(['b']), (f) => f.id)).toEqual([{ id: 'a' }, { id: 'c' }]);
    expect(m.sinTenantsDePerfil(filas, new Set(), (f) => f.id)).toEqual(filas);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // AUDITORÍA del orquestador (hallazgo medio): `tenantsConPerfil()` era la única
  // consulta de TODA la ruta `/api/cron/escalar` sin `acotada()` — un cuelgue
  // solo lo paraba el backstop GLOBAL de 25s del cliente de Supabase, no el tope
  // fino de 8s del resto del cron. Esta prueba demuestra que SÍ tiene tope ahora:
  // una consulta que nunca resuelve por su cuenta contesta igual al vencer
  // `TOPE_CONSULTA_MS + GRACIA_TOPE_MS` (9.5s), con el mismo error-por-valor que
  // usa el resto del repo (nunca un `throw` nativo de fetch sin capturar).
  // ═══════════════════════════════════════════════════════════════════════════
  it('tenantsConPerfilASaltar (vía tenantsConPerfil) está acotada: una consulta colgada contesta al tope, no se queda esperando para siempre', async () => {
    colgarLista = true;
    vi.useFakeTimers();
    try {
      const p = m.tenantsConPerfilASaltar('facturar');
      // Antes del tope no ha contestado — si no estuviera acotada, nunca contestaría.
      await vi.advanceTimersByTimeAsync(9_000);
      let aun = true;
      p.then(() => { aun = false; }, () => { aun = false; });
      await Promise.resolve();
      expect(aun).toBe(true);
      // Al pasar TOPE_CONSULTA_MS (8s) + la gracia (1.5s) de `acotada`, contesta con el error-por-valor
      // (no una tabla inexistente) y `tenantsConPerfil` lo convierte en un throw: «no se pudo leer».
      await vi.advanceTimersByTimeAsync(600);
      await expect(p).rejects.toThrow(/no se pudo leer|sin respuesta/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('moduloEnStandBy: la puerta del WhatsApp de la fase 1 de «Próximamente»', () => {
  it('con la lista vacía (18-oct-2026: A4/A5 ya encendidos), ningún módulo está en stand-by', async () => {
    conPerfil();
    expect(await m.moduloEnStandBy(CON, 'conductor')).toBe(false);
    expect(await m.moduloEnStandBy(CON, 'vigia')).toBe(false);
    expect(await m.moduloEnStandBy(CON, 'liquidacion')).toBe(false);
    expect(await m.moduloEnStandBy(CON, 'peajes')).toBe(false);
  });

  it('sin perfil (o sin tenant) nada cambia: nunca está en stand-by', async () => {
    conPerfil();
    expect(await m.moduloEnStandBy(SIN, 'conductor')).toBe(false);
    expect(await m.moduloEnStandBy(null, 'vigia')).toBe(false);
  });

  it('un módulo que no está en MODULOS_PROXIMAMENTE_PERFIL nunca es stand-by por el perfil, ni con el perfil ilegible', async () => {
    porTenant.set(CON, { data: null, error: { message: 'timeout' } });
    expect(await m.moduloEnStandBy(CON, 'conductor')).toBe(false);
  });

  it('1038: con el agente marcado para ESA flota, su WhatsApp queda en stand-by (con o sin perfil); las demás flotas no cambian', async () => {
    proxPorTenant.set(SIN, { data: [{ agente: 'vigia' }, { agente: 'conductor' }], error: null });
    expect(await m.moduloEnStandBy(SIN, 'vigia')).toBe(true);
    expect(await m.moduloEnStandBy(SIN, 'conductor')).toBe(true);
    expect(await m.moduloEnStandBy(SIN, 'liquidacion')).toBe(false);
    expect(await m.moduloEnStandBy(CON, 'vigia')).toBe(false);
  });
});

describe('poner y quitar «Próximamente» desde /admin (1042)', () => {
  it('pasa la flota, el agente y QUIÉN lo hizo, y la siguiente lectura ya ve el cambio', async () => {
    await m.agentesProximamenteDeTenant(CON, 1000);
    proxPorTenant.set(CON, { data: [{ agente: 'peajes' }], error: null });
    expect(await m.fijarAgenteProximamente(CON, 'peajes', true, 'admin-1')).toBe(true);
    expect(rpc).toHaveBeenLastCalledWith('fijar_agente_proximamente', { p_tenant: CON, p_agente: 'peajes', p_proximamente: true, p_actor: 'admin-1' });
    expect(await m.agentesProximamenteDeTenant(CON, 1001)).toEqual(['peajes']);
  });
  it('sin cambio lo dice; con error lanza, no finge', async () => {
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await m.fijarAgenteProximamente(CON, 'peajes', false, 'admin-1')).toBe(false);
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    await expect(m.fijarAgenteProximamente(CON, 'peajes', false, 'admin-1')).rejects.toThrow();
  });
  it('la lectura de /admin lanza si la base falla: no enseña un estado inventado', async () => {
    proxPorTenant.set(CON, { data: null, error: { message: 'caída' } });
    await expect(m.leerAgentesProximamente(CON)).rejects.toThrow();
  });
});

describe('agentesProximamenteDeTenant (1038)', () => {
  it('sin filas = ninguno; con filas = los marcados, en orden canónico y sin valores desconocidos', async () => {
    expect(await m.agentesProximamenteDeTenant(SIN)).toEqual([]);
    expect(await m.agentesProximamenteDeTenant(null)).toEqual([]);
    proxPorTenant.set(CON, { data: [{ agente: 'conductor' }, { agente: 'inventado' }, { agente: 'vigia' }], error: null });
    expect(await m.agentesProximamenteDeTenant(CON)).toEqual(['vigia', 'conductor']);
  });

  it('cachea por tenant dentro del TTL y relee al vencer', async () => {
    proxPorTenant.set(CON, { data: [{ agente: 'vigia' }], error: null });
    await m.agentesProximamenteDeTenant(CON, 1000);
    await m.agentesProximamenteDeTenant(CON, 1000 + m.TTL_PERFIL_MS - 1);
    expect(lecturasProx).toBe(1);
    proxPorTenant.set(CON, { data: [], error: null });
    expect(await m.agentesProximamenteDeTenant(CON, 1000 + m.TTL_PERFIL_MS + 1)).toEqual([]);
  });

  it('la tabla aún no existe (1038 sin aplicar): ninguno, igual que hoy', async () => {
    proxPorTenant.set(CON, { data: null, error: { message: 'no existe', code: '42P01' } });
    expect(await m.agentesProximamenteDeTenant(CON)).toEqual([]);
  });

  it('FALLA CERRADO: ilegible sin valor previo = los seis; con valor previo = el previo; el error no se cachea', async () => {
    proxPorTenant.set(CON, { data: null, error: { message: 'caída' } });
    expect(await m.agentesProximamenteDeTenant(CON, 0)).toHaveLength(6);
    proxPorTenant.set(CON, { data: [{ agente: 'vigia' }], error: null });
    expect(await m.agentesProximamenteDeTenant(CON, 1)).toEqual(['vigia']);
    proxPorTenant.set(CON, { data: null, error: { message: 'caída' } });
    expect(await m.agentesProximamenteDeTenant(CON, m.TTL_PERFIL_MS + 2)).toEqual(['vigia']);
  });
});

describe('exigirRutaDePerfil — «Próximamente» por flota (1038)', () => {
  it('una ruta del agente marcado va a su pantalla «Próximamente», con o sin perfil; las demás pasan', async () => {
    proxPorTenant.set(SIN, { data: [{ agente: 'vigia' }, { agente: 'conductor' }], error: null });
    for (const [r, destino] of [
      ['/dashboard/agentes/vigia/bandeja', '/dashboard/proximamente/vigia'],
      ['/dashboard/agentes/conductores', '/dashboard/proximamente/conductor'],
      ['/dashboard/viajes-en-vivo', '/dashboard/proximamente/conductor'],
    ] as const) {
      await expect(m.exigirRutaDePerfil(SIN, r, 'flota_admin')).rejects.toThrow('NEXT_REDIRECT');
      expect(redirect).toHaveBeenLastCalledWith(destino);
    }
    redirect.mockClear();
    await m.exigirRutaDePerfil(SIN, '/dashboard/agentes/liquidacion', 'flota_admin');
    await m.exigirRutaDePerfil(SIN, '/dashboard/notificaciones', 'servicio_cliente');
    expect(redirect).not.toHaveBeenCalled();

    conPerfil();
    proxPorTenant.set(CON, { data: [{ agente: 'peajes' }], error: null });
    await expect(m.exigirRutaDePerfil(CON, '/dashboard/agentes/peajes/reclamacion', 'flota_admin')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/proximamente/peajes');
  });

  // La pantalla «Próximamente» gatea con `/dashboard` (T-PER-11), que un rol de agente no ve: si su agente está marcado, su casa son
  // sus notificaciones. Cada salto termina ahí, nunca de vuelta en el agente: sin bucle.
  it('el rol del agente marcado aterriza en sus notificaciones, sin bucle', async () => {
    proxPorTenant.set(SIN, { data: [{ agente: 'vigia' }], error: null });
    for (const destino of ['/dashboard/agentes/vigia', '/dashboard', '/dashboard/viajes']) {
      await expect(m.exigirRutaDePerfil(SIN, destino, 'servicio_cliente'), destino).rejects.toThrow('NEXT_REDIRECT');
      expect(redirect).toHaveBeenLastCalledWith('/dashboard/notificaciones');
    }
    await expect(m.exigirRutaDePerfil(SIN, '/dashboard/notificaciones', 'servicio_cliente')).resolves.toBeUndefined();
    // Con su agente encendido, su casa vuelve a ser su agente.
    await expect(m.exigirRutaDePerfil(SIN, '/dashboard/viajes', 'nomina')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/agentes/liquidacion');
  });
});

describe('exigirRutaDePerfil — los roles de agente (0949, 1037)', () => {
  it('Fase 3: sin perfil, un rol de agente opera SU agente y cualquier otra ruta rebota a su casa (ya no a /sin-acceso)', async () => {
    await expect(m.exigirRutaDePerfil(SIN, '/dashboard/agentes/liquidacion', 'nomina')).resolves.toBeUndefined();
    await expect(m.exigirRutaDePerfil(SIN, '/dashboard/agentes/peajes', 'finanzas')).resolves.toBeUndefined();
    await expect(m.exigirRutaDePerfil(SIN, '/dashboard/facturacion', 'nomina')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/agentes/liquidacion');
    await expect(m.exigirRutaDePerfil(SIN, '/dashboard/agentes/liquidacion', 'monitoreo')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/agentes/conductores');
  });

  it('con perfil, un rol cuyo agente queda en stand-by (Comprobantes) aterriza en lo de la persona, sin bucle', async () => {
    conPerfil();
    await expect(m.exigirRutaDePerfil(CON, '/dashboard/agentes/facturas', 'comprobantes')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/notificaciones');
    await expect(m.exigirRutaDePerfil(CON, '/dashboard/notificaciones', 'comprobantes')).resolves.toBeUndefined();
  });

  it('sin perfil los demás roles pasan como siempre (nada cambia para ellos)', async () => {
    for (const rol of ['flota_admin', 'encargado', 'contador', 'superadmin', undefined]) {
      await expect(m.exigirRutaDePerfil(SIN, '/dashboard/facturacion', rol)).resolves.toBeUndefined();
    }
    expect(redirect).not.toHaveBeenCalled();
  });

  it('con perfil, su ruta permitida pasa y cualquier otra rebota a su casa (la vista de conteos), sin bucle', async () => {
    conPerfil();
    await expect(m.exigirRutaDePerfil(CON, '/dashboard/agentes/liquidacion', 'nomina')).resolves.toBeUndefined();
    await expect(m.exigirRutaDePerfil(CON, '/dashboard/agentes/peajes', 'nomina')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/agentes/liquidacion');
    await expect(m.exigirRutaDePerfil(CON, '/dashboard/facturacion', 'nomina')).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenLastCalledWith('/dashboard/agentes/liquidacion');
  });
});
