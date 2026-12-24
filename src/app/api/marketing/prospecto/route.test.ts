import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// La ruta pública de captura de la calculadora — se prueba como PUERTA:
// honeypot, límite de tasa, y que el pipeline REAL de validación
// (`validarProspecto`, sin doblar) reciba lo que el formulario mandó. Lo que
// se dobla: la base, el límite, la alerta.
// ═══════════════════════════════════════════════════════════════════════════

let limiteOk = true;
// rateLimit en miniatura (contador por llave): los topes diarios (F10) se prueban contra él, no contra un «sí» fijo.
const contadores = new Map<string, number>();
let ipActual = '1.2.3.4';
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (key: string, limit: number) => {
    if (!limiteOk) return false;
    const n = (contadores.get(key) ?? 0) + 1;
    contadores.set(key, n);
    return n <= limit;
  },
  cubetaActual: async (key: string) => contadores.get(key) ?? 0,
  clientIp: () => ipActual,
  bodyExcede: () => false,
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const alertas: Array<[string, Record<string, unknown>]> = [];
const textosDeAlerta: Array<{ asunto: string; titulo: string } | undefined> = [];
vi.mock('@/lib/observability/alerta', () => ({
  alertarOperador: async (e: string, d: Record<string, unknown>, t?: { asunto: string; titulo: string }) => { alertas.push([e, d]); textosDeAlerta.push(t); return true; },
}));

// crearProspecto se dobla (escribe base); validarProspecto es el REAL — así
// la ruta no puede divergir del pipeline de ventas.
const creados: Array<{ p: unknown; fuente: string; atribucion?: Record<string, string> | null; revision?: string | null }> = [];
let fallaCrear = false;
vi.mock('@/lib/likida/vendedores', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/likida/vendedores')>();
  return {
    ...real,
    crearProspecto: async (p: unknown, fuente: string, atribucion?: Record<string, string> | null, revision?: string | null) => {
      if (fallaCrear) throw new Error('base caída');
      creados.push({ p, fuente, atribucion, ...(revision ? { revision } : {}) });
      // Un id DISTINTO por prospecto, como en la base real: así una alerta que lo llevara en su detalle se vería única.
      return `prospecto-${creados.length}`;
    },
  };
});

const eventos: Array<Record<string, unknown>> = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({ insert: async (v: Record<string, unknown>) => { eventos.push(v); return { error: null }; } }),
  }),
}));

let motivoTurnstile = 'apagado';
vi.mock('@/lib/seguridad/turnstile', () => ({ verificarTurnstile: async () => ({ ok: true, modo: 'observar', motivo: motivoTurnstile }) }));
const porRevisar = () => creados.filter((x) => x.revision).map((x) => x.revision);

const { POST } = await import('./route');
const { logger } = await import('@/lib/logger');
const cupos = await import('@/lib/seguridad/cupos_formularios_publicos');
const real = await vi.importActual<typeof import('@/lib/observability/alerta')>('@/lib/observability/alerta');

function pedir(cuerpo: unknown): Request {
  return new Request('https://x/api/marketing/prospecto', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(cuerpo),
  });
}

const VALIDO = {
  nombre: 'Ana Torres', empresa: 'Transportes Prueba', correo: 'ana@prueba.mx',
  telefono: '', sitioWeb: '',
  cifras: { litrosDieselMes: 10000, gastoDieselMesMxn: null, gastoCasetasMesMxn: 116000, unidades: 35 },
};

beforeEach(() => {
  limiteOk = true;
  fallaCrear = false;
  contadores.clear();
  ipActual = '1.2.3.4';
  creados.length = 0;
  alertas.length = 0;
  textosDeAlerta.length = 0;
  eventos.length = 0;
  vi.mocked(logger.info).mockClear();
  vi.mocked(logger.warn).mockClear();
  vi.mocked(logger.error).mockClear();
});

describe('POST /api/marketing/prospecto', () => {
  it('captura válida → prospecto con fuente landing, cifras en notas, conversión y aviso el mismo día', async () => {
    const res = await POST(pedir(VALIDO));
    expect(res.status).toBe(200);
    expect(creados).toHaveLength(1);
    expect(creados[0].fuente).toBe('landing');
    const p = creados[0].p as { empresa: string; notas: string | null };
    expect(p.empresa).toBe('Transportes Prueba');
    expect(p.notas).toContain('calculadora');
    expect(p.notas).toContain('10000');
    expect(eventos).toEqual([{ pagina: 'calculadora', evento: 'conversion' }]);
    expect(alertas).toHaveLength(1);
    expect(alertas[0][0]).toBe('prospecto.landing');
  });

  // F16: antes la fuente iba fija en 'landing' y un lead de anuncio contaba como orgánico.
  it('guarda utm_* y el canal que sale de la atribución', async () => {
    await POST(pedir({ ...VALIDO, atribucion: { utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'nov', ruta: '/calculadora', raro: 'se descarta' } }));
    expect(creados[0].fuente).toBe('ads-meta');
    expect(creados[0].atribucion).toEqual({ utm_source: 'facebook', utm_medium: 'cpc', utm_campaign: 'nov', ruta: '/calculadora' });
  });
  it('un click id manda sobre el utm_source escrito a mano', async () => {
    await POST(pedir({ ...VALIDO, atribucion: { utm_source: 'facebook', gclid: 'abc' } }));
    expect(creados[0].fuente).toBe('ads-google');
  });
  it('utm sin plataforma conocida es campaña, y sin atribución sigue siendo landing', async () => {
    await POST(pedir({ ...VALIDO, atribucion: { utm_source: 'boletin', utm_campaign: 'oct' } }));
    expect(creados[0].fuente).toBe('campana');
    creados.length = 0;
    await POST(pedir(VALIDO));
    expect(creados[0].fuente).toBe('landing');
    expect(creados[0].atribucion).toBeNull();
  });
  it('una atribución con forma ajena se descarta sin romper la captura', async () => {
    const res = await POST(pedir({ ...VALIDO, atribucion: ['utm_source=x'] }));
    expect(res.status).toBe(200);
    expect(creados[0].fuente).toBe('landing');
  });

  it('cifras ausentes van como "sin dato" en notas — jamás como 0', async () => {
    await POST(pedir({ ...VALIDO, cifras: {} }));
    const p = creados[0].p as { notas: string | null };
    expect(p.notas).toContain('sin dato');
    expect(p.notas).not.toMatch(/: \$?0[.,]/);
  });

  it('honeypot lleno → 200 SIN escribir nada (no se le enseña al bot)', async () => {
    const res = await POST(pedir({ ...VALIDO, sitioWeb: 'http://spam.example' }));
    expect(res.status).toBe(200);
    expect(creados).toHaveLength(0);
    expect(alertas).toHaveLength(0);
  });

  it('sin correo NI teléfono → 400 con el motivo (no hay a dónde mandar la copia)', async () => {
    const res = await POST(pedir({ ...VALIDO, correo: '', telefono: '' }));
    expect(res.status).toBe(400);
    expect(creados).toHaveLength(0);
  });

  it('la validación REAL del pipeline rebota el correo malformado con su mensaje', async () => {
    const res = await POST(pedir({ ...VALIDO, correo: 'no-es-correo' }));
    expect(res.status).toBe(400);
    const cuerpo = await res.json() as { error: string };
    expect(cuerpo.error).toContain('correo');
    expect(creados).toHaveLength(0);
  });

  it('sin empresa → 400 (lo único obligatorio del pipeline sigue mandando aquí)', async () => {
    const res = await POST(pedir({ ...VALIDO, empresa: '  ' }));
    expect(res.status).toBe(400);
  });

  it('límite de tasa → 429 sin escribir', async () => {
    limiteOk = false;
    const res = await POST(pedir(VALIDO));
    expect(res.status).toBe(429);
    expect(creados).toHaveLength(0);
  });

  it('base caída → 500 honesto, sin alerta fantasma', async () => {
    fallaCrear = true;
    const res = await POST(pedir(VALIDO));
    expect(res.status).toBe(500);
    expect(alertas).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Escaneo Claude Security (2-dic-2026) · F10 y F55 — cada POST anónimo era una fila, un evento de conversión y un correo
// «urgente» al operador, sin más freno que 5 por 10 minutos por IP (que IPs rotativas esquivan).
// ═══════════════════════════════════════════════════════════════════════════
/** Un visitante distinto cada vez: otra IP, otro correo, otra empresa. */
const visitante = (i: number) => ({ ...VALIDO, empresa: `Empresa ${i}`, correo: `visitante${i}@prueba.mx` });
const desde = (ip: string) => { ipActual = ip; };

describe('F10 — los topes de lo que una petición anónima puede escribir', () => {
  it('una IP que se reinicia el tope por ventana minuto tras minuto gasta como MUCHO su presupuesto diario', async () => {
    for (let ventana = 0; ventana < 12; ventana++) {
      contadores.delete(`marketing-prospecto:${ipActual}`); // pasan 10 minutos: el tope de 5 por ventana se reinicia
      for (let i = 0; i < 5; i++) await POST(pedir(visitante(ventana * 5 + i)));
    }
    expect(creados.length).toBeLessThanOrEqual(cupos.ALTAS_POR_IP_DIA);
    expect(contadores.get(cupos.LLAVE_TOPE_ALTAS_CALCULADORA) ?? 0).toBeLessThanOrEqual(cupos.ALTAS_POR_IP_DIA);
  });

  it('la IP topada recibe 429 con el mismo mensaje de «demasiados intentos» y no escribe nada más', async () => {
    contadores.set(cupos.llaveIpDiaCalculadora('1.2.3.4'), cupos.ALTAS_POR_IP_DIA);
    const res = await POST(pedir(VALIDO));
    expect(res.status).toBe(429);
    expect((await res.json() as { error: string }).error).toContain('intentos');
    expect(creados).toHaveLength(0);
    expect(eventos).toHaveLength(0);
    expect(alertas).toHaveLength(0);
  });

  it('el MISMO correo no abre filas sin fin aunque cambie de IP: pasado el tope se guarda por revisar, sin aviso ni conversión (F81)', async () => {
    const misma = { ...VALIDO, correo: 'ana@prueba.mx' };
    const respuestas: number[] = [];
    for (let i = 0; i < cupos.ENVIOS_POR_CONTACTO_DIA + 2; i++) {
      desde(`10.0.0.${i}`);
      respuestas.push((await POST(pedir({ ...misma, empresa: `Empresa ${i}` }))).status);
    }
    expect(creados).toHaveLength(cupos.ENVIOS_POR_CONTACTO_DIA + 2);
    expect(porRevisar()).toEqual(['repetido', 'repetido']);
    expect(eventos).toHaveLength(cupos.ENVIOS_POR_CONTACTO_DIA);
    expect(alertas).toHaveLength(cupos.ENVIOS_POR_CONTACTO_DIA);
    expect(new Set(respuestas)).toEqual(new Set([200])); // al script no se le dice qué lo frenó
    expect(logger.info).toHaveBeenCalledWith('marketing.prospecto_por_revisar', expect.any(Object));
  });

  it('mayúsculas y espacios no esquivan el tope por correo', async () => {
    for (let i = 0; i < cupos.ENVIOS_POR_CONTACTO_DIA; i++) {
      desde(`10.0.1.${i}`);
      await POST(pedir({ ...VALIDO, correo: 'ana@prueba.mx' }));
    }
    desde('10.0.2.1');
    await POST(pedir({ ...VALIDO, correo: '  ANA@Prueba.MX ' }));
    expect(porRevisar()).toEqual(['repetido']);
  });

  it('el teléfono también cuenta: sin correo no se esquiva el tope (formato aparte, mismos dígitos)', async () => {
    const formatos = ['5512345678', '55 1234 5678', '(55) 1234-5678', '55-1234-5678', '5512345678', '55 12 34 56 78', '5512345678'];
    for (let i = 0; i < formatos.length; i++) {
      desde(`10.0.3.${i}`);
      await POST(pedir({ ...VALIDO, correo: '', telefono: formatos[i] }));
    }
    expect(creados).toHaveLength(formatos.length);
    expect(porRevisar()).toEqual(['repetido', 'repetido']);
  });

  it('el cupo GLOBAL lleno no rechaza (F78): se guarda por revisar, sin conversión, con UN aviso del tope al operador', async () => {
    contadores.set(cupos.LLAVE_TOPE_ALTAS_CALCULADORA, cupos.TOPE_ALTAS_CALCULADORA_DIA);
    const res = await POST(pedir(VALIDO));
    expect(res.status).toBe(200);
    expect(porRevisar()).toEqual(['sobre_cupo']);
    expect(eventos).toHaveLength(0);
    expect(alertas).toEqual([['prospecto.landing.tope_global', { tope: cupos.TOPE_ALTAS_CALCULADORA_DIA, ventana_h: 24, codigo: 'prospecto_landing_tope_global' }]]);
  });

  it('con el cupo lleno, quien Turnstile comprobó entra como un alta normal', async () => {
    contadores.set(cupos.LLAVE_TOPE_ALTAS_CALCULADORA, cupos.TOPE_ALTAS_CALCULADORA_DIA);
    motivoTurnstile = 'verificado';
    expect((await POST(pedir(VALIDO))).status).toBe(200);
    motivoTurnstile = 'apagado';
    expect(creados).toHaveLength(1);
    expect(porRevisar()).toEqual([]);
    expect(eventos).toHaveLength(1);
  });

  it('ese cupo global es EL SUYO: el de /api/lead no lo gasta ni él gasta el de /api/lead', async () => {
    contadores.set('lead:altas-global', 200);
    expect((await POST(pedir(VALIDO))).status).toBe(200);
    expect(contadores.get('lead:altas-global')).toBe(200);
  });

  it('un ataque de una sola IP no deja sin cupo a un visitante legítimo de otra', async () => {
    for (let ventana = 0; ventana < 60; ventana++) { // 60 × 5 = 300 intentos: más que el cupo global entero
      contadores.delete(`marketing-prospecto:${ipActual}`);
      for (let i = 0; i < 5; i++) await POST(pedir(visitante(ventana * 5 + i)));
    }
    const antes = creados.length;
    desde('9.9.9.9');
    const res = await POST(pedir({ ...VALIDO, empresa: 'Transportes Reales', correo: 'real@transportes.mx' }));
    expect(res.status).toBe(200);
    expect(creados).toHaveLength(antes + 1);
  });

  it('una petición inválida no gasta ningún tope (ni el diario de la IP, ni el del contacto, ni el global)', async () => {
    await POST(pedir({ ...VALIDO, correo: 'no-es-correo' }));
    await POST(pedir({ ...VALIDO, empresa: '  ' }));
    await POST(pedir({ ...VALIDO, correo: '', telefono: '' }));
    const claves = [...contadores.keys()].filter((k) => k !== 'marketing-prospecto:1.2.3.4');
    expect(claves).toEqual([]);
  });

  it('un visitante normal pasa con todos los topes puestos: una fila, su conversión y su aviso', async () => {
    const res = await POST(pedir(VALIDO));
    expect(res.status).toBe(200);
    expect(creados).toHaveLength(1);
    expect(eventos).toHaveLength(1);
    expect(alertas).toHaveLength(1);
  });
});

describe('F29 — el correo de la calculadora tiene que tener forma de correo', () => {
  it.each([
    'a@b.com?bcc=atacante%40evil.example',
    'a@b.com&cc=x@evil.example&body=hola',
    'a@b.com,otro@evil.example',
    'a@b.com#frag',
  ])('rechaza %j con 400 y el mensaje de siempre: no se escribe nada', async (hostil) => {
    const res = await POST(pedir({ ...VALIDO, correo: hostil }));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toContain('correo');
    expect(creados).toHaveLength(0);
  });

  // (El apóstrofo ya lo rechaza la validación del pipeline —`CORREO_RE` excluye `'`—, por eso no está en esta lista.)
  it.each(['ana@prueba.mx', 'ana.perez+demo@transportes-gal.com.mx', 'josé@gal.mx'])(
    'un correo normal (%s) sigue pasando', async (bueno) => {
      expect((await POST(pedir({ ...VALIDO, correo: bueno }))).status).toBe(200);
      expect((creados[0].p as { correo: string }).correo).toBe(bueno);
    });

  it('solo con teléfono no hay correo que validar: pasa', async () => {
    expect((await POST(pedir({ ...VALIDO, correo: '', telefono: '5512345678' }))).status).toBe(200);
  });
});

describe('F55 — el aviso al operador se agrupa por ventana; ya no sale uno por POST', () => {
  const huellas = () => new Set(alertas.filter(([e]) => e === 'prospecto.landing').map(([e, d]) => `${e}|${real.huellaDeDetalle(d)}`));

  it('el detalle del aviso NO lleva identificadores del prospecto (ni prospectoId ni UUID): ya no hace único cada aviso', async () => {
    await POST(pedir(VALIDO));
    const detalle = alertas[0][1];
    expect(detalle).not.toHaveProperty('prospectoId');
    expect(JSON.stringify(detalle)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('60 prospectos en la ventana: las huellas del piso son pocas (escalones 1, 2, 4… 32), no 60', async () => {
    for (let i = 0; i < 60; i++) {
      desde(`10.1.${i}.1`);
      await POST(pedir(visitante(i)));
    }
    expect(creados).toHaveLength(60);
    expect(huellas().size).toBeLessThanOrEqual(6);
  });

  it('al ritmo normal el primero y el segundo prospecto de la hora tienen cada uno su aviso (la señal no se pierde)', async () => {
    desde('10.2.0.1'); await POST(pedir(visitante(1)));
    desde('10.2.0.2'); await POST(pedir(visitante(2)));
    expect(huellas().size).toBe(2);
  });

  it('el aviso lleva el conteo de la ventana', async () => {
    for (let i = 1; i <= 5; i++) { desde(`10.3.0.${i}`); await POST(pedir(visitante(i))); }
    expect(alertas.map(([, d]) => d.nuevosEnLaVentana)).toEqual([1, 2, 3, 4, 5]);
  });

  it('el aviso ya no se titula «Falló …»: es informativo y dice que se agrupa', async () => {
    await POST(pedir(VALIDO));
    const texto = textosDeAlerta[0];
    expect(texto?.asunto).toContain('calculadora');
    expect(texto?.asunto).not.toContain('Falló');
  });

  it('con el cupo global lleno hay UN solo aviso de tope por ventana aunque lleguen muchos (huella fija)', async () => {
    contadores.set(cupos.LLAVE_TOPE_ALTAS_CALCULADORA, cupos.TOPE_ALTAS_CALCULADORA_DIA);
    for (let i = 0; i < 20; i++) { desde(`10.4.0.${i}`); await POST(pedir(visitante(i))); }
    const huellasTope = new Set(alertas.filter(([e]) => e === 'prospecto.landing.tope_global').map(([e, d]) => `${e}|${real.huellaDeDetalle(d)}`));
    expect(huellasTope.size).toBe(1);
  });
});
