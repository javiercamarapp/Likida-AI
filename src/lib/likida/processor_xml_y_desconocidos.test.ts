import { describe, it, expect, vi, beforeEach } from 'vitest';

// Quién puede entregar un consolidado por WhatsApp, y a quién se le contesta (F39, F60, F88).

const addGasto = vi.fn();
const updateGastoCfdiXml = vi.fn();
const saveCfdiXmlRaw = vi.fn();
const parseCfdiXml = vi.fn();
const intakeDelta = vi.fn();
const resolveOperador = vi.fn(async (): Promise<{ tenantId: string; operadorId: string } | null> => ({ tenantId: 't1', operadorId: 'o1' }));
const getOpenViaje = vi.fn(async (): Promise<string | null> => 'v1');
const resolverCuentaOficina = vi.fn(async (): Promise<Record<string, unknown> | null> => null);
const guardarConsolidado = vi.fn(async () => ({ cfdiXmlId: 'xml', totalLineas: 3, conciliadas: 3, porConciliar: 0 }));
const getGastos = vi.fn(async (..._a: unknown[]) => [] as unknown[]);

// El SAT contesta lo que cada prueba necesite; por omisión, que el CFDI está vigente.
const comprobarCfdi = vi.fn(async (_c: unknown, origen: string) => ({ origen, confianza: 2, estadoSat: 'vigente', efos: false, efosRevisar: false }) as Record<string, unknown>);
vi.mock('@/lib/likida/intake/procedencia_cfdi', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  comprobarCfdi: (...a: unknown[]) => comprobarCfdi(...(a as [unknown, string])),
}));
const estaApagado = vi.fn(async (_n: string) => false);
vi.mock('@/lib/likida/interruptores', async (original) => ({ ...(await original<Record<string, unknown>>()), estaApagado: (n: string) => estaApagado(n) }));
const superficie = vi.fn(async () => ({ cfdiYTickets: true }));
vi.mock('@/lib/likida/peajes/superficie_perfil', async (original) => ({ ...(await original<Record<string, unknown>>()), superficiePeajesDeTenant: () => superficie() }));
const rateLimit = vi.fn(async (..._a: unknown[]) => true);
vi.mock('@/lib/ratelimit', async (original) => ({ ...(await original<Record<string, unknown>>()), rateLimit: (...a: unknown[]) => rateLimit(...a) }));
vi.mock('@/lib/agents/run', () => ({ runAgent: vi.fn() }));
vi.mock('@/lib/likida/intake/cfdi_xml', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  parseCfdiXml: (...a: unknown[]) => parseCfdiXml(...a),
}));
vi.mock('./contactos', async (original) => ({ ...(await original<Record<string, unknown>>()), resolverCuentaOficina: (...a: []) => resolverCuentaOficina(...a) }));
vi.mock('./intake/consolidado', async (original) => ({ ...(await original<Record<string, unknown>>()), guardarYConciliarConsolidado: (...a: []) => guardarConsolidado(...a) }));
vi.mock('@/lib/likida/conv', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  resolveOperador: (...a: []) => resolveOperador(...a),
  getOpenViaje: (...a: []) => getOpenViaje(...a),
  getTenantContext: vi.fn(async () => ({ nombre: 'Flota' })),
  loadConversation: vi.fn(async () => ({ id: 'c1', turns: [] })),
  saveConversation: vi.fn(),
  claimMessage: vi.fn(async () => 'nuevo' as const),
  acquireViajeLock: vi.fn(async () => true), intentarLockViaje: vi.fn(async () => 'obtenido' as const), releaseViajeLock: vi.fn(),
  releaseMessageClaim: vi.fn(), completarMessageClaim: vi.fn(),
  intakeDelta: (...a: unknown[]) => intakeDelta(...a), esperarIntake: vi.fn(async () => true),
}));
vi.mock('@/lib/likida/repo', () => ({
  ubicarGastoPorHash: vi.fn(async () => null),
  getHuerfanos: vi.fn(async () => []), guardarHuerfano: vi.fn(async () => true),
  resolverHuerfanos: vi.fn(), marcarHuerfanosOfrecidos: vi.fn(),
  addGasto: (...a: unknown[]) => addGasto(...a),
  getGastos: (...a: unknown[]) => getGastos(...a), updateGastoCfdiXml: (...a: unknown[]) => updateGastoCfdiXml(...a),
  leerXmlGuardado: vi.fn(async () => null),
  saveCfdiXmlRaw: (...a: unknown[]) => saveCfdiXmlRaw(...a),
  gastoExistePorHash: vi.fn(async () => false), gastoPorHash: vi.fn(async () => null),
  enriquecerGastoConCodigo: vi.fn(), guardarCodigoPendiente: vi.fn(),
  getCodigosPendientes: vi.fn(async () => []), reclamarCodigoPendiente: vi.fn(),
  getDatosResponsable: vi.fn(async () => ({
    razonSocial: 'FLOTA SA DE CV', domicilio: 'Calle 1, Mérida', urlAvisoIntegral: 'https://flota.mx/p',
  })),
  reclamarEnvioAviso: vi.fn(async () => false), liberarEnvioAviso: vi.fn(),
  getViaje: vi.fn(async () => ({ id: 'v1', anticipo: 0 })),
  getOperador: vi.fn(async () => ({ id: 'o1', nombre: 'Operador', telefono: '5219993700779' })),
  saveLiquidacion: vi.fn(async () => 'L1'),
  getAcumuladoCombustible: vi.fn(async () => { throw new Error('sin base en pruebas'); }),
}));
vi.mock('@/lib/likida/config', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getConfig: vi.fn(async () => ({
    hidrocarburos: { claves: ['15101514'] },
    estimulos: { clavesPeaje: ['78111808'], peajeFactor: 0.5 },
  })),
}));
vi.mock('@/lib/likida/costos', () => ({
  registrarCosto: vi.fn(), registrarCostoWhatsApp: vi.fn(),
  faseDeModelo: vi.fn(() => 'cuadre'), vincularCostosALiquidacion: vi.fn(),
}));
const downloadMediaAsText = vi.fn(async () => '<cfdi:Comprobante/>');
const metadatosMedia = vi.fn(async () => ({ mimeType: 'text/xml', fileSize: 2048 } as { mimeType: string; fileSize: number | null } | null));
vi.mock('@/lib/meta/client', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  downloadMediaAsText: (...a: unknown[]) => downloadMediaAsText(...(a as [])),
  metadatosMedia: (...a: unknown[]) => metadatosMedia(...(a as [])),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    storage: { from: () => ({ upload: async () => ({ error: null }) }) },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const { processInbound } = await import('./processor');

const salientes: string[] = [];
const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
  const body = JSON.parse(String(init?.body ?? '{}'));
  salientes.push(String((body.text as { body?: string } | undefined)?.body ?? ''));
  return new Response(JSON.stringify({ messages: [{ id: 'wamid.TEST' }] }),
    { status: 200, headers: { 'content-type': 'application/json' } });
});

const xmlMsg = { from: '5219993700779', type: 'document' as const, mediaId: 'doc1', waMessageId: 'wa-xml-1' };

/** La nota de crédito del escenario del hallazgo: SubTotal $10,000, IVA
 *  $1,600, Total $11,600, TipoDeComprobante="E". */
function notaCredito() {
  return {
    uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
    fecha: '2026-08-01T10:00:00',
    total: 11600,
    subTotal: 10000,
    rfcEmisor: 'AAA010101AAA',
    rfcReceptor: 'BBB020202BB1',
    iepsTraslado: 0, ivaTraslado: 1600,
    conceptos: [], lineas: [],
    claveProdServ: '15101505', claveUnidad: 'LTR', cantidad: 100,
    tipoComprobante: 'E', formaPago: '03',
    complementoHidrocarburos: false, esquemaAlterno: false,
  };
}

beforeEach(() => {
  salientes.length = 0;
  estaApagado.mockReset(); estaApagado.mockResolvedValue(false);
  superficie.mockReset(); superficie.mockResolvedValue({ cfdiYTickets: true });
  rateLimit.mockReset(); rateLimit.mockResolvedValue(true);
  resolveOperador.mockResolvedValue({ tenantId: 't1', operadorId: 'o1' });
  getOpenViaje.mockResolvedValue('v1');
  resolverCuentaOficina.mockResolvedValue(null);
  guardarConsolidado.mockClear();
  addGasto.mockReset(); addGasto.mockResolvedValue(undefined);
  updateGastoCfdiXml.mockReset(); updateGastoCfdiXml.mockResolvedValue(undefined);
  saveCfdiXmlRaw.mockReset(); saveCfdiXmlRaw.mockResolvedValue(true);
  parseCfdiXml.mockReset();
  getGastos.mockReset(); getGastos.mockResolvedValue([]);
  intakeDelta.mockReset(); intakeDelta.mockResolvedValue(1);
  vi.stubGlobal('fetch', fetchSpy);
  fetchSpy.mockClear();
  process.env.WHATSAPP_ACCESS_TOKEN = 'tok-de-prueba';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456789';
});

const consolidado = () => ({ ...notaCredito(), tipoComprobante: 'I', lineas: [1, 2, 3].map((indice) => ({ indice, monto: 8000, cantidad: 320, fuente: 'ecc12' })) });
const comoOficina = (rol: string) => {
  resolveOperador.mockResolvedValue(null);
  resolverCuentaOficina.mockResolvedValue({ tenantId: 't1', userId: 'of-1', rol, nombre: 'Oficina', email: 'sintetico@example.invalid' });
};

describe('F39 · el consolidado que manda un chofer', () => {
  it.each(['v1', null])('viaje %s: entra como de chofer y el acuse no trae cifras de la flota', async (viaje) => {
    getOpenViaje.mockResolvedValue(viaje);
    parseCfdiXml.mockReturnValue(consolidado());
    await processInbound(xmlMsg);
    expect(guardarConsolidado).toHaveBeenCalledExactlyOnceWith('t1', expect.anything(), '<cfdi:Comprobante/>', 'chofer');
    expect(salientes).toHaveLength(1);
    expect(salientes[0]).not.toMatch(/\d/);
    expect(salientes[0]).toMatch(/oficina/i);
  });
});

describe('F88 · la oficina por WhatsApp pasa por las mismas puertas que en pantalla', () => {
  it.each(['flota_admin', 'contador'])('%s sí puede', async (rol) => {
    comoOficina(rol);
    parseCfdiXml.mockReturnValue(consolidado());
    await processInbound(xmlMsg);
    expect(guardarConsolidado).toHaveBeenCalledExactlyOnceWith('t1', expect.anything(), '<cfdi:Comprobante/>', 'oficina');
  });

  it.each([
    ['un rol que no opera peajes', () => comoOficina('vendedor')],
    ['el agente en pausa', () => { comoOficina('flota_admin'); estaApagado.mockImplementation(async (n) => n === 'agente:peajes'); }],
    ['una flota sin ese plan', () => { comoOficina('flota_admin'); superficie.mockResolvedValue({ cfdiYTickets: false }); }],
  ])('%s: no se concilia nada y se le dice', async (_n, preparar) => {
    preparar();
    parseCfdiXml.mockReturnValue(consolidado());
    await processInbound(xmlMsg);
    expect(guardarConsolidado).not.toHaveBeenCalled();
    expect(saveCfdiXmlRaw).not.toHaveBeenCalled();
    expect(salientes).toHaveLength(1);
  });
});

describe('F60 · a un número sin registro', () => {
  const hola = { from: '5215500000001', type: 'text' as const, text: 'hola', waMessageId: 'wa-x' };
  beforeEach(() => { resolveOperador.mockResolvedValue(null); });

  it('se le contesta la primera vez', async () => {
    await processInbound(hola);
    expect(salientes).toHaveLength(1);
    expect(salientes[0]).toMatch(/no te tengo registrado/i);
  });

  it('ya no, si agotó su respuesta del día o la de todos los desconocidos', async () => {
    rateLimit.mockImplementation(async (k) => !String(k).startsWith('wa-desconocido:'));
    await processInbound(hola);
    rateLimit.mockImplementation(async (k) => k !== 'wa-desconocido-total');
    await processInbound({ ...hola, waMessageId: 'wa-y' });
    expect(salientes).toHaveLength(0);
  });
});
