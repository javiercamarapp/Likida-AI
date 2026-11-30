import { createHash } from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BITACORA_MUESTRA, PADRON_MUESTRA } from '@/lib/likida/liquidacion_externa/desglose_muestra_tms.fixture';

// C11 (auditoría 30-nov-2026). Dos cosas del webhook del TMS:
//   1. El cuerpo ORIGINAL (los bytes que mandó el TMS) se guarda en Storage privado, direccionado por su sha256 y por flota, ANTES de
//      validar: así un rechazo por cambio de formato también deja constancia y se puede reprocesar. Mejor esfuerzo: si Storage falla,
//      la recepción sigue. La simulación no escribe nada, tampoco esto. La huella viaja a `recibirDesglose` para el evento «recibida».
//   2. Las altas automáticas de operador ocurren DESPUÉS de validar el sobre `muestra-tms`: un 400 no deja operadores creados.
// Datos sintéticos.

const abrir = vi.fn(async (): Promise<Record<string, unknown>> => ({ ok: true, tenantId: 't-1', rol: 'llave:administracion' }));
vi.mock('@/app/api/v1/_comun', async (orig) => ({ ...((await orig()) as Record<string, unknown>), abrir: () => abrir() }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => { throw new Error('sin base en pruebas'); } }) }));

const recibir = vi.fn(async (_t: string, d: { bitacora: string }, ..._r: unknown[]) => ({ estado: 'sin_poliza', claveExterna: `BIT-${d.bitacora}` }));
vi.mock('@/lib/likida/liquidacion_externa/desglose_recibir', () => ({ recibirDesglose: (...a: [string, { bitacora: string }, ...unknown[]]) => recibir(...a) }));
const padron = vi.fn(async (_t: string) => PADRON_MUESTRA as unknown as Array<{ numeroEmpleado: string; nombre: string }>);
const insertar = vi.fn(async (..._a: unknown[]): Promise<unknown> => ({ id: 'op-nuevo' }));
const subir = vi.fn(async (_ruta: string, _bytes: Uint8Array, _tipo: string): Promise<void> => undefined);
vi.mock('@/lib/likida/liquidacion_externa/repo', async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  leerPadronOperadores: (t: string) => padron(t),
  insertarOperadorDesdeBitacora: (...a: unknown[]) => insertar(...a),
  subirArchivoExterno: (r: string, b: Uint8Array, t: string) => subir(r, b, t),
}));
vi.mock('@/lib/likida/operador_sin_telefono_canal', () => ({ permiteAltaSinTelefono: async () => true }));
const excepcion = vi.fn(async (..._a: unknown[]) => ({ id: 1, nueva: true }));
vi.mock('@/lib/likida/liquidacion_externa/repo_correo', async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  abrirExcepcion: (...a: unknown[]) => excepcion(...a),
  listarExcepciones: async () => ({ ok: true, valor: [] }),
  resolverExcepcion: async () => true,
}));
vi.mock('@/lib/likida/liquidacion_externa/desglose_muestra_recepcion', async (orig) => ({ ...((await orig()) as Record<string, unknown>), muestraTmsHabilitada: async () => ({ ok: true }) }));

const { POST } = await import('./route');
const postear = (texto: string, cabeceras: Record<string, string> = {}) => POST(new Request('https://app.likida.ai/api/v1/liquidaciones-externas/desgloses',
  { method: 'POST', headers: { 'content-type': 'application/json', ...cabeceras }, body: texto }));
const sobre = (b: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ formato: 'muestra-tms', version: 1, bitacoras: b, ...extra });
const NUEVO = { ...BITACORA_MUESTRA, NumeroEmpleado: '7777', Operador: 'Operador Ficticio Nuevo' };

beforeEach(() => {
  for (const f of [recibir, padron, insertar, subir, excepcion]) f.mockClear();
  subir.mockResolvedValue(undefined);
});

describe('C11 · altas DESPUÉS de validar el sobre', () => {
  it('versión no soportada con un número sin alta ⇒ 400 y NO se da de alta a nadie', async () => {
    const r = await postear(sobre([NUEVO], { version: 2 }));
    expect(r.status).toBe(400);
    expect(insertar).not.toHaveBeenCalled();
    expect(recibir).not.toHaveBeenCalled();
  });

  it('campo extra en el sobre o más de 100 bitácoras ⇒ 400 y sin altas', async () => {
    expect((await postear(sobre([NUEVO], { otro: 1 }))).status).toBe(400);
    const muchas = Array.from({ length: 101 }, (_, i) => ({ ...NUEVO, BitacoraID: 950_000 + i, NumeroEmpleado: String(8000 + i) }));
    expect((await postear(sobre(muchas))).status).toBe(400);
    expect(insertar).not.toHaveBeenCalled();
  });

  it('sobre válido: el número sin alta SÍ se da de alta y la bitácora llega a recibirDesglose', async () => {
    const r = await postear(sobre([NUEVO]));
    expect(r.status).toBe(200);
    expect(insertar).toHaveBeenCalledTimes(1);
    expect(recibir).toHaveBeenCalledTimes(1);
  });
});

describe('C11 · el cuerpo original queda en Storage privado', () => {
  it('guarda los bytes EXACTOS por flota y sha256, y la huella viaja a recibirDesglose', async () => {
    const texto = `{ "formato": "muestra-tms",  "version": 1, "bitacoras": ${JSON.stringify([BITACORA_MUESTRA])} }`;
    const sha = createHash('sha256').update(texto, 'utf8').digest('hex');
    const r = await postear(texto);
    expect(r.status).toBe(200);
    expect(subir).toHaveBeenCalledTimes(1);
    const [ruta, bytes, tipo] = subir.mock.calls[0];
    expect(ruta).toMatch(new RegExp(`^t-1/webhook-tms/\\d{4}-\\d{2}-\\d{2}/${sha}\\.json$`));
    expect(Buffer.from(bytes).toString('utf8')).toBe(texto);
    expect(tipo).toBe('application/json');
    expect(recibir.mock.calls[0][3]).toMatchObject({ cuerpoSha256: sha });
  });

  it('también se guarda un cuerpo que se RECHAZA por formato (para ver qué cambió)', async () => {
    const r = await postear(sobre([BITACORA_MUESTRA], { version: 2 }));
    expect(r.status).toBe(400);
    expect(subir).toHaveBeenCalledTimes(1);
  });

  it('simulación: no se guarda nada', async () => {
    const r = await postear(sobre([BITACORA_MUESTRA]), { 'likida-simular': 'si' });
    expect(r.status).toBe(200);
    expect(subir).not.toHaveBeenCalled();
  });

  it('si Storage falla, la recepción sigue (mejor esfuerzo) y no se manda huella', async () => {
    subir.mockRejectedValueOnce(new Error('storage caído'));
    const r = await postear(sobre([BITACORA_MUESTRA]));
    expect(r.status).toBe(200);
    expect(recibir).toHaveBeenCalledTimes(1);
    expect(recibir.mock.calls[0][3]).not.toHaveProperty('cuerpoSha256');
  });
});
