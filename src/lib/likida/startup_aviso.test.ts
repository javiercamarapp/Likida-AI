import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 6 · CRÍTICO del rubro legal — EL DETECTOR SIN CABLE.
//
// El commit de la ronda 5 diagnosticó bien y escribió DOS funciones:
//
//   · `revisarAvisoIntegral`  — revisión de FORMA, sin red. Un dominio bien
//     escrito y SIN REGISTRAR la pasa.
//   · `sondearAvisoIntegral`  — la única que prueba existencia.
//
// El comentario de la segunda dice dónde va: "en un arranque, en un preflight
// de despliegue o en un cron, donde un fallo se puede mirar". Ese arranque no
// existía. La función solo la llamaban sus propias pruebas.
//
// Mientras tanto el tenant real de producción cita `flotademo.mx`,
// que responde NXDOMAIN, y el aviso simplificado se la manda al operador igual
// — junto con la respuesta ARCO, que apunta al mismo sitio.
//
// Es el mismo modo de falla que el flush de Sentry en operabilidad: mecanismo
// correcto, probado en aislamiento, sin cable. Por eso esta prueba mira EL
// CABLE.
// ═══════════════════════════════════════════════════════════════════════════

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger }));

const getDatosResponsable = vi.fn();
vi.mock('./repo', () => ({ getDatosResponsable }));

const sondearAvisoIntegral = vi.fn();
vi.mock('./privacidad', () => ({ sondearAvisoIntegral }));

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));

const { verificarAvisoDePrivacidad } = await import('./startup');

const RESPONSABLE = {
  razonSocial: 'Flota Demo SA de CV',
  domicilio: 'Av. Vallarta 1234, Guadalajara, Jalisco',
  urlAvisoIntegral: 'https://flotademo.mx/aviso-de-privacidad',
};

beforeEach(() => {
  logger.info.mockReset(); logger.warn.mockReset(); logger.error.mockReset();
  getDatosResponsable.mockReset(); sondearAvisoIntegral.mockReset();
  process.env.DEMO_TENANT_ID = '11111111-1111-1111-1111-111111111111';
});
afterEach(() => { delete process.env.DEMO_TENANT_ID; });

describe('el arranque comprueba que la liga del aviso EXISTE, no solo que esté bien escrita', () => {
  it('sonda la URL del tenant — antes esto no lo llamaba nadie', async () => {
    getDatosResponsable.mockResolvedValue(RESPONSABLE);
    sondearAvisoIntegral.mockResolvedValue({ abre: true });
    await verificarAvisoDePrivacidad();
    expect(sondearAvisoIntegral).toHaveBeenCalledWith(RESPONSABLE.urlAvisoIntegral);
  });

  it('con NXDOMAIN grita, en vez de dejar que el operador se tope con el error', async () => {
    // El caso REAL de producción el 28-jul-2026.
    getDatosResponsable.mockResolvedValue(RESPONSABLE);
    sondearAvisoIntegral.mockResolvedValue({ abre: false, motivo: 'fetch failed' });
    await verificarAvisoDePrivacidad();
    expect(logger.error).toHaveBeenCalledWith('startup.aviso_privacidad', expect.objectContaining({ motivo: 'fetch failed' }));
  });

  it('el aviso nombra el artículo y qué columna hay que corregir', async () => {
    getDatosResponsable.mockResolvedValue(RESPONSABLE);
    sondearAvisoIntegral.mockResolvedValue({ abre: false, motivo: 'http 404' });
    await verificarAvisoDePrivacidad();
    const msg = String(logger.error.mock.calls.at(-1)?.[1]?.msg ?? '');
    // Un diagnóstico que no dice qué tocar manda a alguien a buscar.
    expect(msg).toContain('url_aviso_privacidad');
    expect(msg).toMatch(/art\. 15|art\. 16|ARCO/);
  });

  it('si abre, lo dice y no ensucia el arranque', async () => {
    getDatosResponsable.mockResolvedValue(RESPONSABLE);
    sondearAvisoIntegral.mockResolvedValue({ abre: true });
    await verificarAvisoDePrivacidad();
    expect(logger.info).toHaveBeenCalledWith('startup.aviso_privacidad', { ok: true });
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('un timeout tras reintento es warn, no error: no prueba que la liga esté rota', async () => {
    getDatosResponsable.mockResolvedValue(RESPONSABLE);
    sondearAvisoIntegral.mockResolvedValue({ abre: false, motivo: 'The operation was aborted due to timeout', transitorio: true });
    await verificarAvisoDePrivacidad();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('startup.aviso_privacidad', expect.objectContaining({ motivo: expect.stringContaining('timeout') }));
  });

  it('la liga alojada se nombra con <tenant>, no con el UUID que el logger vuelve «id:...»', async () => {
    getDatosResponsable.mockResolvedValue({ ...RESPONSABLE, urlAvisoIntegral: 'https://app.likida.ai/aviso/11111111-1111-1111-1111-111111111111' });
    sondearAvisoIntegral.mockResolvedValue({ abre: false, motivo: 'http 404' });
    await verificarAvisoDePrivacidad();
    const msg = String(logger.error.mock.calls.at(-1)?.[1]?.msg ?? '');
    expect(msg).toContain('/aviso/<tenant>');
    expect(msg).not.toContain('11111111-1111');
  });

  it('C30 (30-nov-2026): la firma `k` de la liga alojada no se escribe en el log (es la llave de lectura del aviso)', async () => {
    getDatosResponsable.mockResolvedValue({ ...RESPONSABLE, urlAvisoIntegral: 'https://app.likida.ai/aviso/11111111-1111-1111-1111-111111111111?k=FIRMAsecretaDeLaLiga22' });
    sondearAvisoIntegral.mockResolvedValue({ abre: false, motivo: 'http 404' });
    await verificarAvisoDePrivacidad();
    const msg = String(logger.error.mock.calls.at(-1)?.[1]?.msg ?? '');
    expect(msg).toContain('/aviso/<tenant>?k=<firma>');
    expect(msg).not.toContain('FIRMAsecreta');
  });

  it('un tenant que no existe se dice y no se sondea nada', async () => {
    getDatosResponsable.mockResolvedValue(null);
    await verificarAvisoDePrivacidad();
    expect(sondearAvisoIntegral).not.toHaveBeenCalled();
    expect(String(logger.warn.mock.calls.at(-1)?.[1]?.msg ?? '')).toContain('DEMO_TENANT_ID');
  });

  it('sin razón social ni domicilio YA NO bloquea (auditoría ola 1, #10): avisa con warn y sigue al sondeo de la liga', async () => {
    getDatosResponsable.mockResolvedValue({ razonSocial: '', domicilio: '', urlAvisoIntegral: 'https://app.likida.ai/aviso/x', contactoPrivacidad: null });
    sondearAvisoIntegral.mockResolvedValue({ abre: true });
    await verificarAvisoDePrivacidad();
    expect(String(logger.warn.mock.calls.find((c) => c[0] === 'startup.aviso_privacidad')?.[1]?.msg ?? '')).toContain('no se bloquea');
    expect(sondearAvisoIntegral).toHaveBeenCalled();
  });
});

describe('no puede tumbar el arranque', () => {
  it('un fallo de la consulta se degrada a warn, no a excepción', async () => {
    getDatosResponsable.mockImplementation(() => { throw new Error('fetch failed'); });
    await expect(verificarAvisoDePrivacidad()).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith('startup.aviso_privacidad_skip', expect.anything());
  });

  // 27-dic-2026: Vercel congela la instancia al responder; el sondeo sin esperar despierta con la siguiente petición y su tope vence en el acto.
  it('si la instancia se congeló a media consulta, no acusa a la base: queda en info', async () => {
    vi.useFakeTimers();
    try {
      getDatosResponsable.mockImplementation(async () => { vi.setSystemTime(Date.now() + 5 * 60_000); throw new Error('getDatosResponsable: TimeoutError: The operation was aborted due to timeout'); });
      await verificarAvisoDePrivacidad();
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith('startup.sondeo_interrumpido', { sondeo: 'aviso_privacidad', transcurridoMs: 300_000 });
      // Con el proceso vivo (el tope venció a los 8 s), sigue siendo aviso.
      getDatosResponsable.mockImplementation(async () => { vi.setSystemTime(Date.now() + 8_100); throw new Error('TimeoutError: timeout'); });
      await verificarAvisoDePrivacidad();
      expect(logger.warn).toHaveBeenCalledWith('startup.aviso_privacidad_skip', expect.anything());
    } finally { vi.useRealTimers(); }
  });

  // C20 (auditoría 30-nov-2026): una DEMO_TENANT_ID que no resuelve es un hueco de CONFIGURACIÓN (el panel ya enseña
  // AvisoSinFlota), no una falla: como error llenaba Sentry y los logs (883 en 7 días, una por arranque en frío) y tapaba los reales.
  it('C20: DEMO_TENANT_ID sin flota se avisa como warn, no como error', async () => {
    getDatosResponsable.mockResolvedValue(null);
    await verificarAvisoDePrivacidad();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('startup.aviso_privacidad', expect.objectContaining({ msg: expect.stringContaining('DEMO_TENANT_ID') }));
  });

  it('sin DEMO_TENANT_ID no hace nada: de esa ausencia ya avisa arranque.ts', async () => {
    delete process.env.DEMO_TENANT_ID;
    await verificarAvisoDePrivacidad();
    expect(getDatosResponsable).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
