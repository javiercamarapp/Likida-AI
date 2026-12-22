import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// /admin/crecimiento — cada bloque lee lo suyo y cae por su lado. Lo que se vigila: una lectura caída NUNCA se pinta como «no hay nada»,
// ningún cero tiene cara de medición y un solo <h1> (el del marco). Fase 4f: el gasto de IA, las comisiones, las cohortes y lo no medido salen.
const dobles = vi.hoisted(() => ({
  getResumenNegocio: vi.fn(), getAdquisicion: vi.fn(), listarCampanasConTotal: vi.fn(), getResumenProspectos: vi.fn(),
  getEmbudoActivacion: vi.fn(), getCohortesUso: vi.fn(), requireSuperadmin: vi.fn(),
}));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: dobles.requireSuperadmin }));
vi.mock('@/lib/admin/negocio', () => ({ getResumenNegocio: dobles.getResumenNegocio }));
vi.mock('@/lib/admin/adquisicion', () => ({ getAdquisicion: dobles.getAdquisicion }));
vi.mock('@/lib/admin/campanas', () => ({
  listarCampanasConTotal: dobles.listarCampanasConTotal,
  estadoIntegracionAds: () => ({ metaConfigurada: false, googleConfigurada: false, nota: '' }),
  pausarCampana: vi.fn(), refrescarGastoMeta: vi.fn(),
}));
// w15/perf: el embudo lee el RESUMEN compartido (una sola lectura de la cartera viva), no 15 conteos aparte.
vi.mock('@/lib/admin/prospectos-mapa', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/prospectos-mapa')>()), getResumenProspectos: dobles.getResumenProspectos }));
vi.mock('@/lib/admin/instrumentacion', () => ({ getEmbudoActivacion: dobles.getEmbudoActivacion, getCohortesUso: dobles.getCohortesUso }));
vi.mock('./acciones', () => ({ accionPausarCampana: vi.fn(), accionRefrescarGasto: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { BloqueActivacion, BloqueCampanas, BloqueCifrasCrecimiento, BloqueCostoLead, BloqueEmbudoAdquisicion } from './bloques';
import { ControlCampanas } from './campanas';
import CrecimientoPage from './page';

const resumen = (total: number, porEtapa: Record<string, number>) => ({ generadoEn: 'x', total, porEtapa, conTelefono: 0, conDecisor: 0, sinPlaza: 0, porEntidad: {} });
const html = async (bloque: () => Promise<React.ReactElement> | React.ReactElement) => renderToStaticMarkup(await bloque());
const CAMPANA = { id: 'c-1', canal: 'meta' as const, idExterno: 'x', nombre: 'Campaña A', presupuestoAprobadoUsd: 100, cplObjetivoUsd: 5, estado: 'activa' as const, aprobadoPorEmail: null, aprobadoEn: null, gastoRealUsd: null, gastoMedidoEn: null };

beforeEach(() => {
  vi.clearAllMocks();
  dobles.requireSuperadmin.mockResolvedValue({ rol: 'superadmin' });
  dobles.getResumenNegocio.mockResolvedValue({ tenants: 1, flotas: [{ id: 't-1' }], porDia: [{ dia: '2026-11-01', costoUsd: 1, tokens: 10 }, { dia: '2026-11-02', costoUsd: 2, tokens: 20 }], viajesProcesados: 4, tokensIn: 5, tokensOut: 5, tendenciaTokens: null });
  dobles.getResumenProspectos.mockResolvedValue(resumen(10, { nuevo: 10 }));
  dobles.getAdquisicion.mockResolvedValue({ porFuente: [], alertas: [], sinFuenteDeDatos: [] });
  dobles.listarCampanasConTotal.mockResolvedValue({ campanas: [], total: 0 });
  dobles.getEmbudoActivacion.mockResolvedValue({ altas: 4, activadas: 1, dePago: 0 });
  dobles.getCohortesUso.mockResolvedValue({ filas: [], desdeMedicion: null });
});

describe('embudo de adquisición', () => {
  it('lectura caída: lo dice y no afirma que no haya prospectos', async () => {
    dobles.getResumenProspectos.mockRejectedValue(new Error('caída'));
    const h = await html(BloqueEmbudoAdquisicion);
    expect(h).toContain('No se pudo leer la cartera de prospectos');
    expect(h).toContain('no significa que no haya prospectos');
  });
  it('sin cierres no inventa una conversión', async () => {
    const h = await html(BloqueEmbudoAdquisicion);
    expect(h).toContain('Aún no hay cierres');
    expect(h).not.toMatch(/Conversión a cierre: 0/);
  });
  it('(16) barras SOLO para las etapas con gente, proporcionales y de color; las que valen 0 se dicen en una línea', async () => {
    dobles.getResumenProspectos.mockResolvedValue(resumen(130, { nuevo: 100, contactado: 25, negociacion: 5 }));
    const h = await html(BloqueEmbudoAdquisicion);
    expect(h).toContain('130 prospectos del censo');
    // Tres etapas con gente = tres barras; 'negociacion' (alias histórico) suma en «Propuesta».
    expect(h.match(/class="fun-r"/g)).toHaveLength(3);
    expect(h).toContain('Propuesta');
    for (const ancho of ['100.0%', '25.0%', '5.0%']) expect(h, ancho).toContain(`width:${ancho}`);
    // Las siete etapas en cero NO son siete filas: van en una frase.
    expect(h).toContain('Sin prospectos todavía en: Cita agendada, Cita reprogramada');
  });
  it('(6) el total del título y la fila «Nuevo» son LA misma cifra (una sola lectura)', async () => {
    dobles.getResumenProspectos.mockResolvedValue(resumen(33_148, { nuevo: 33_148 }));
    const h = await html(BloqueEmbudoAdquisicion);
    expect(h).toContain('33,148 prospectos del censo');
    expect((h.match(/33,148/g) ?? []).length).toBe(2);
    expect(h).not.toContain('33,153');
    expect(h).not.toContain('33,676');
  });
  it('sin prospectos dice qué falta', async () => {
    dobles.getResumenProspectos.mockResolvedValue(resumen(0, {}));
    expect(await html(BloqueEmbudoAdquisicion)).toContain('Sin prospectos en el censo');
  });
});

describe('activación', () => {
  it('el embudo de activación dice en claro que aún no hay suscripciones activas', async () => {
    const h = await html(BloqueActivacion);
    expect(h).toContain('Todavía no hay suscripciones activas');
  });
  it('el embudo de activación son barras de 6 px con la cifra exacta de cada etapa y la conversión contra la anterior', async () => {
    const h = await html(BloqueActivacion);
    expect(h).toContain('class="hbars"');
    expect(h).toContain('· 25%');
    expect(h).toContain('· 0%'); // de pago: 0 de 1 activada; es un cero real, no un faltante
  });
  it('con los tres conteos en cero dice que el cero es real, no «sin datos»', async () => {
    dobles.getEmbudoActivacion.mockResolvedValue({ altas: 0, activadas: 0, dePago: 0 });
    const h = await html(BloqueActivacion);
    expect(h).toContain('las tres etapas valen cero');
    expect(h).not.toContain('class="hbars"');
  });
  it('lectura caída: no se pinta como cero flotas', async () => {
    dobles.getEmbudoActivacion.mockResolvedValue(null);
    expect(await html(BloqueActivacion)).toContain('NO significa que haya cero flotas');
  });
});

describe('costo por lead y campañas', () => {
  it('adquisición caída: lo dice', async () => {
    dobles.getAdquisicion.mockResolvedValue(null);
    expect(await html(BloqueCostoLead)).toContain('NO significa que no haya alertas');
  });
  it('campañas caídas: lo dicen y no afirman que no haya', async () => {
    dobles.listarCampanasConTotal.mockResolvedValue(null);
    expect(await html(BloqueCampanas)).toContain('NO significa que no haya');
  });
  it('el costo por lead sin dato dice «no disponible», nunca $0', async () => {
    dobles.getAdquisicion.mockResolvedValue({ porFuente: [{ fuente: 'ads', leads: 3, ultimoCapturado: '2026-11-01T00:00:00Z', costo: null, costoNota: 'falta integración de gasto' }], alertas: [], sinFuenteDeDatos: [] });
    const h = await html(BloqueCostoLead);
    expect(h).toContain('no disponible');
    expect(h).toContain('falta integración de gasto');
  });
});

describe('cifras', () => {
  it('Fase 4f: tres cifras propias; los tokens viven en Consumo y aquí no se repiten', async () => {
    const cifras = await html(BloqueCifrasCrecimiento);
    expect(cifras).toContain('Viajes procesados');
    expect(cifras).not.toContain('Tokens usados');
    // Fase 6b: una lectura directa no se rotula «Observado» (rótulo, cifra y una línea).
    expect(cifras).not.toContain('Observado');
  });
});

describe('ControlCampanas', () => {
  const props = { integracion: { metaConfigurada: true }, leadsAds: 0, pausar: vi.fn(), refrescar: vi.fn() };
  it('pausar tiene efecto externo: el botón abre una confirmación (el diálogo nace cerrado)', () => {
    const h = renderToStaticMarkup(<ControlCampanas {...props} campanas={[CAMPANA]} />);
    expect(h).toMatch(/<button[^>]*>Pausar<\/button>/);
    expect(h).not.toMatch(/<dialog[^>]*\sopen/);
    expect(props.pausar).not.toHaveBeenCalled();
  });
  it('sin gasto medido dice «sin medir» y «sin gasto medido», nunca $0', () => {
    const h = renderToStaticMarkup(<ControlCampanas {...props} campanas={[CAMPANA]} />);
    expect(h).toContain('sin medir');
    expect(h).toContain('sin gasto medido');
  });
  it('sin conexión con Meta lo dice y no ofrece medir el gasto', () => {
    const h = renderToStaticMarkup(<ControlCampanas {...props} integracion={{ metaConfigurada: false }} campanas={[CAMPANA]} />);
    expect(h).toContain('Sin conexión con Meta Ads');
    expect(h).not.toContain('Actualizar gasto desde Meta');
    expect(h).not.toContain('META_ADS_TOKEN');
  });
  it('cero campañas explica que activar exige la aprobación de una persona', () => {
    const h = renderToStaticMarkup(<ControlCampanas {...props} campanas={[]} />);
    expect(h).toContain('Sin campañas registradas');
    expect(h).toContain('solo se activa con la aprobación de una persona');
  });
});

describe('la página', () => {
  it('exige superadmin, monta UN <h1> con el nombre del menú y ningún marcado de v1', async () => {
    const h = renderToStaticMarkup(await CrecimientoPage());
    expect(dobles.requireSuperadmin).toHaveBeenCalled();
    expect((h.match(/<h1/g) ?? []).length).toBe(1);
    expect(h).toContain('>Reportes</h1>');
    expect(h).toContain('Adquisición');
    expect(h).not.toContain('class="card p-');
    // Fase 4f: abre con la cifra real y sin los bloques que repetían otras pantallas o decían lo que no se mide.
    expect(h).toContain('Prospectos en el embudo: 10; flotas dadas de alta: 4, de pago: 0.');
    for (const fuera of ['Comisiones de vendedores', 'Lo que esta página', 'Retención por cohortes', 'No es una métrica de usuarios']) expect(h, fuera).not.toContain(fuera);
  });
  it('sin sesión de superadmin no lee nada', async () => {
    // La prueba anterior deja lecturas asíncronas en vuelo (cada bloque espera su traductor); se dejan terminar y se limpian antes de medir esta.
    await new Promise((r) => setTimeout(r, 20));
    vi.clearAllMocks();
    dobles.requireSuperadmin.mockRejectedValue(new Error('REDIRECT'));
    await expect(CrecimientoPage()).rejects.toThrow('REDIRECT');
    expect(dobles.getResumenNegocio).not.toHaveBeenCalled();
  });
});
