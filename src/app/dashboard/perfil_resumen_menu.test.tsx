import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ Y EL RESUMEN BAJO EL PERFIL `cinco_agentes` (0770).
// ═══════════════════════════════════════════════════════════════════════════

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(''),
  redirect: (d: string) => { throw new Error(`REDIRECT:${d}`); },
}));

const { menuDashboardProto } = await import('./marco/menu-dashboard');
const { FICHAS_CINCO_AGENTES } = await import('./inicio-cinco-fichas');
const { RUTAS_PERFIL_CINCO_AGENTES, moduloProximamenteDeRuta, rutaProximamente } = await import('@/lib/auth/visibilidad');
// Un módulo «próximamente» (fase 1) enlaza a su pantalla de anuncio, no a la función.
const destinoEnMenu = (href: string) => { const m = moduloProximamenteDeRuta('cinco_agentes', href); return m ? rutaProximamente(m) : href; };
const enlacesPermitidos = () => [...Object.keys(RUTAS_PERFIL_CINCO_AGENTES), ...['vigia', 'conductor'].map((m) => rutaProximamente(m as 'vigia'))];

/** Todo lo que el marco ofrece (píldora, riel, dock, cuenta, buscador y Pregúntale). */
const marco = (perfil: 'cinco_agentes' | null) => {
  const m = menuDashboardProto({ rol: 'flota_admin', perfil });
  const destinos = [...m.grupos.flatMap((g) => g.items), ...m.rail, ...m.dock, ...m.menuCuenta];
  return { hrefs: [...destinos.map((d) => d.href), ...m.buscables.map((b) => b.href), ...(m.preguntale ? [m.preguntale] : [])], proximamente: destinos.filter((d) => d.proximamente) };
};
const PROHIBIDAS = [
  '/dashboard/facturacion', '/dashboard/clientes', '/dashboard/suscripcion',
  '/dashboard/sesiones-mcp', '/dashboard/agentes/facturas', '/dashboard/agentes/cobranza',
  '/dashboard/agentes/proveedores', '/dashboard/timbrado', '/dashboard/descarga-sat', '/dashboard/configuracion',
  '/dashboard/rentabilidad', '/dashboard/reglas', '/dashboard/convenios', '/dashboard/jornada',
  // Ola 1 · A1: '/dashboard/llaves-api', '/dashboard/usuarios' y '/dashboard/patios' ya están en la lista cerrada del perfil (base).
];

describe('menú', () => {
  it('CON perfil, ningún enlace apunta fuera de la lista cerrada', () => {
    const { hrefs } = marco('cinco_agentes');
    expect(hrefs.length).toBeGreaterThan(5);
    for (const h of hrefs) expect(enlacesPermitidos(), h).toContain(h);
    for (const p of PROHIBIDAS) expect(hrefs, p).not.toContain(p);
    expect(hrefs).toContain('/dashboard/chat'); // «Pregúntale» se abrió al perfil el 11-nov (D12)
  });

  it('CON perfil alcanza los cinco agentes y no los de stand-by; SIN perfil sí trae facturas, cobranza y proveedores', () => {
    const con = marco('cinco_agentes').hrefs;
    for (const f of FICHAS_CINCO_AGENTES) expect(con, f.nombre).toContain(destinoEnMenu(f.href));
    const deComprobantes = ['/dashboard/agentes/facturas', '/dashboard/agentes/cobranza', '/dashboard/agentes/proveedores'];
    for (const p of deComprobantes) expect(con, p).not.toContain(p);
    for (const p of deComprobantes) expect(marco(null).hrefs, p).toContain(p);
  });
});

describe('Resumen', () => {
  it('las cinco fichas apuntan a rutas permitidas del perfil y no hablan de dinero ni de chat', () => {
    expect(FICHAS_CINCO_AGENTES).toHaveLength(5);
    for (const f of FICHAS_CINCO_AGENTES) {
      expect(Object.keys(RUTAS_PERFIL_CINCO_AGENTES), f.nombre).toContain(f.href);
      expect(`${f.nombre} ${f.descripcion}`).not.toMatch(/\$|plan|precio|suscripci|chat|factur|cobranza/i);
    }
  });
});

describe('/dashboard bajo el perfil', () => {
  beforeEach(() => vi.resetModules());

  async function pagina(perfil: string | null, onboardingCompleto: boolean) {
    vi.doMock('@/lib/auth/tenant-efectivo', () => ({
      resolverTenantEfectivo: async () => ({ tenantId: 't1', tenantNombre: null, nombre: 'Ana', rol: 'flota_admin', tenantExiste: true }),
    }));
    vi.doMock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => perfil, agentesProximamenteDeTenant: async () => [] }));
    vi.doMock('@/lib/likida/repo', () => ({ getPerfilCrudo: async () => ({}) }));
    vi.doMock('@/lib/likida/perfil/preguntas', () => ({ onboardingFiscalListo: () => onboardingCompleto, onboardingPospuesto: () => false }));
    vi.doMock('./inicio-insights', () => ({ leerInsightsResumen: async () => ({ principales: [], fallidos: [] }) }));
    vi.doMock('./inicio-proto', () => ({ InicioProto: function InicioProto() { return null; } }));
    const { default: Pagina } = await import('./page');
    return Pagina({ searchParams: Promise.resolve({}) }) as Promise<{ type: { name: string }; props: Record<string, unknown> }>;
  }

  // 21-dic-2026: un solo Inicio (el del prototipo) para toda flota; con perfil recibe ese perfil y limita a él agentes y enlaces.
  it('con perfil muestra el Inicio con ese perfil y NO manda al onboarding (que está en stand-by)', async () => {
    const el = await pagina('cinco_agentes', false);
    expect(el.type.name).toBe('InicioProto');
    expect(el.props.perfil).toBe('cinco_agentes');
  });

  it('con perfil el Inicio recibe el rol (que decide qué ve) y ningún veDinero fijo', async () => {
    const el = await pagina('cinco_agentes', false);
    expect(el.props.veDinero).toBeUndefined();
    expect(el.props.rol).toBe('flota_admin');
  });

  it('sin perfil el dueño recibe el mismo Inicio, sin perfil', async () => {
    const el = await pagina(null, true);
    expect(el.type.name).toBe('InicioProto');
    expect(el.props).toMatchObject({ rol: 'flota_admin', perfil: null });
  });

  it('sin perfil y con el onboarding pendiente manda al onboarding, como siempre', async () => {
    await expect(pagina(null, false)).rejects.toThrow('REDIRECT:/dashboard/onboarding');
  });

});

describe('«Próximamente» en el menú (A4/A5 encendidos el 18-oct-2026)', () => {
  it('con o sin perfil, los agentes enlazan directo a su función, sin etiqueta «Próximamente»', () => {
    for (const perfil of ['cinco_agentes', null] as const) {
      const { hrefs, proximamente } = marco(perfil);
      for (const p of ['/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/agentes/carta-porte', '/dashboard/agentes/vigia', '/dashboard/agentes/conductores']) expect(hrefs, p).toContain(p);
      expect(proximamente).toEqual([]);
      for (const p of ['/dashboard/proximamente/vigia', '/dashboard/proximamente/conductor']) expect(hrefs, p).not.toContain(p);
    }
  });
});
