import { describe, it, expect, vi, beforeEach } from 'vitest';

// Sin perfil de tenant (0770): este archivo prueba la ruta de siempre. El perfil tiene sus pruebas
// (src/lib/auth/perfil_*.test.ts y src/app/api/perfil_superficies.test.ts).
vi.mock('@/lib/auth/perfil_tenant', () => ({
  MOTIVO_PERFIL_API: 'perfil',
  perfilDeTenant: async () => null,
  perfilRestringido: async () => false,
  apiDenegadaPorPerfil: async () => false,
  respuestaSiPerfilNiegaApi: async () => null,
}));
import { peticionStream } from '@/lib/pruebas/peticion_stream';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA PROD (22-ago-2026) · ESC-14 — 16 MB prometidos contra 4.5 reales.
//
// El lector de archivos del chat aceptaba ~12 MB (16 MB en base64). El cuerpo
// de una función serverless de Vercel se corta en 4.5 MB, en la plataforma:
// todo lo que pasara de ahí moría con un 413 ajeno, sin nuestro texto y sin
// log, mientras el número de este archivo prometía doce megas. Y el xlsx se
// arma ENTERO en memoria, así que el tope también protege la invocación.
//
// De paso, esta ruta no tenía NINGUNA prueba: la puerta (sesión + área
// dinero) es lo primero que se fija aquí — es alcanzable por POST directo
// porque el proxy no cubre /api.
// ═══════════════════════════════════════════════════════════════════════════

let sesion: { userId: string; factorInscrito?: boolean; tenantId: string | null; rol: string; nombre: string } | null = null;
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: async () => sesion }));
vi.mock('@/lib/auth/visibilidad', () => ({ puedeVerArea: (rol: string) => rol !== 'operador' }));

const leer = vi.fn(async () => ({ clase: 'excel', extracto: 'A1: 100', meta: [] as Array<[string, string]> }));
vi.mock('@/lib/likida/intake/archivo', async (orig) => {
  const actual = (await orig()) as Record<string, unknown>;
  return { ...actual, leerArchivoUniversal: (...a: unknown[]) => leer(...(a as [])) };
});
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { POST } = await import('./route');
  const { MAX_BASE64, LECTURAS_POR_MINUTO } = await import('./limites');

function postear(cuerpo: unknown, cabeceras: Record<string, string> = {}) {
  return POST(new Request('https://app.likida.ai/api/dashboard/archivo', {
    method: 'POST', headers: { 'content-type': 'application/json', ...cabeceras }, body: JSON.stringify(cuerpo),
  }) as never);
}

beforeEach(() => {
  sesion = { userId: 'u-1', factorInscrito: false, tenantId: 't-1', rol: 'contador', nombre: 'C' };
  leer.mockClear();
});

it('corta campos ignorados del JSON chunked antes de materializar el cuerpo', async () => {
  sesion = { userId: 'u-stream', factorInscrito: false, tenantId: 't-1', rol: 'contador', nombre: 'C' };
  const p = peticionStream('https://app.likida.ai/api/dashboard/archivo', JSON.stringify({
    nombre: 'a.csv', contenido: 'data:text/csv;base64,QUJD', ignorado: 'x'.repeat(MAX_BASE64 + 200_000),
  }));
  const res = await POST(p.req as never);
  expect(res.status).toBe(413);
  expect(leer).not.toHaveBeenCalled();
  expect(p.estado().cancelado).toBe(true);
  expect(p.estado().leidos).toBeLessThan(p.estado().total);
});

it('JSON null se rechaza con400 sin intentar leer un archivo', async () => {
  expect((await postear(null)).status).toBe(400);
  expect(leer).not.toHaveBeenCalled();
});

describe('la puerta de origen (auditoría 21, BAJO-MEDIO)', () => {
  it('desde otro sitio: 403 y no se lee nada', async () => {
    const r = await postear({ nombre: 'a.csv', contenido: 'x' }, { 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' });
    expect(r.status).toBe(403);
    expect(leer).not.toHaveBeenCalled();
  });
});

describe('la puerta', () => {
  it('sin sesión: 401 y no se lee nada', async () => {
    sesion = null;
    expect((await postear({ nombre: 'a.csv', contenido: 'x' })).status).toBe(401);
    expect(leer).not.toHaveBeenCalled();
  });

  it('sin área de dinero: 403 — el archivo del contralor trae montos', async () => {
    sesion = { userId: 'u-2', factorInscrito: false, tenantId: 't-1', rol: 'operador', nombre: 'O' };
    expect((await postear({ nombre: 'a.csv', contenido: 'x' })).status).toBe(403);
    expect(leer).not.toHaveBeenCalled();
  });
});

describe('el freno de FRECUENCIA (auditoría 21 — la ruta calcó la autorización de ingesta pero no su rateLimit)', () => {
  // Sin mock del ratelimit a propósito: en pruebas no hay credenciales de
  // Redis y el módulo cae a su Map local — la ráfaga de verdad se topa.
  it(`la petición ${LECTURAS_POR_MINUTO + 1} dentro del minuto: 429 y el archivo NO se parsea`, async () => {
    sesion = { userId: 'u-rafaga', factorInscrito: false, tenantId: 't-1', rol: 'contador', nombre: 'C' };
    for (let i = 0; i < LECTURAS_POR_MINUTO; i++) {
      expect((await postear({ nombre: 'a.csv', contenido: 'data:text/csv;base64,QUJD' })).status).toBe(200);
    }
    const extra = await postear({ nombre: 'a.csv', contenido: 'data:text/csv;base64,QUJD' });
    expect(extra.status).toBe(429);
    expect((await extra.json()).error).toMatch(/demasiadas lecturas/i);
    expect(leer).toHaveBeenCalledTimes(LECTURAS_POR_MINUTO); // la N+1 no llegó al lector
  });
});

describe('el tope cabe DENTRO del límite real de Vercel (ESC-14)', () => {
  const LIMITE_VERCEL = 4.5 * 1024 * 1024;

  it('lo que esta ruta acepta siempre llega a esta ruta', () => {
    expect(MAX_BASE64).toBeLessThan(LIMITE_VERCEL);
    expect(MAX_BASE64).toBeLessThanOrEqual(LIMITE_VERCEL - 400_000);
  });

  it('un archivo por encima del tope: 413, con nuestras palabras y sin armar el xlsx en memoria', async () => {
    const r = await postear({ nombre: 'gordo.xlsx', contenido: `data:application/vnd.ms-excel;base64,${'A'.repeat(MAX_BASE64 + 1)}` });
    expect(r.status).toBe(413);
    expect((await r.json()).error).toMatch(/parte que importa|hoja|rango/i);
    expect(leer).not.toHaveBeenCalled();
  });

  it('CONTROL — uno normal sí se lee', async () => {
    const r = await postear({ nombre: 'chico.csv', contenido: 'data:text/csv;base64,QUJD' });
    expect(r.status).toBe(200);
    expect(leer).toHaveBeenCalled();
  });
});

// F40: un PDF que el lector corta responde 413 sin hablar del «libro» (xlsx): por PESO, con el texto del peso del archivo; por PLAZO (T4),
// con el de «tardó demasiado en leerse» (un PDF de 300 KB lento no «pesa demasiado»).
describe('un archivo que el lector rechaza por demasiado grande (F40)', () => {
  it('un PDF cortado por PESO: 413 con el texto de «el archivo pesa demasiado», sin hablar de libros', async () => {
    const { ArchivoDemasiadoGrande } = await import('@/lib/likida/intake/archivo');
    leer.mockRejectedValueOnce(new ArchivoDemasiadoGrande('el PDF pesa más de 10 MB', 'pdf'));
    const r = await postear({ nombre: 'estado.pdf', contenido: 'data:application/pdf;base64,QUJD' });
    expect(r.status).toBe(413);
    const { error } = await r.json();
    expect(error).toMatch(/pesa demasiado|parte que importa/i);
    expect(error).not.toMatch(/libro|tardó/i);
  });

  it('un PDF cuya lectura venció por PLAZO: 413 con el texto de «tardó demasiado», no con el del peso (T4)', async () => {
    const { ArchivoDemasiadoGrande } = await import('@/lib/likida/intake/archivo');
    leer.mockRejectedValueOnce(new ArchivoDemasiadoGrande('el PDF tardó más de 20 s en leerse', 'pdf', 'plazo'));
    const r = await postear({ nombre: 'lento.pdf', contenido: 'data:application/pdf;base64,QUJD' });
    expect(r.status).toBe(413);
    const { error } = await r.json();
    expect(error).toMatch(/tardó demasiado en leerse/i);
    expect(error).toMatch(/menos páginas|más ligero/i);
    expect(error).not.toMatch(/pesa|3 MB|libro/i);
  });

  it('un libro de Excel que no se pudo medir con seguridad conserva su texto de siempre', async () => {
    const { ArchivoDemasiadoGrande } = await import('@/lib/likida/intake/archivo');
    leer.mockRejectedValueOnce(new ArchivoDemasiadoGrande('el libro se descomprime a un tamaño que no se puede leer con seguridad'));
    const r = await postear({ nombre: 'raro.xlsx', contenido: 'data:application/vnd.ms-excel;base64,QUJD' });
    expect(r.status).toBe(413);
    expect((await r.json()).error).toMatch(/libro/i);
  });
});

it('un archivo rechazado por su contenido dice qué hacer, no «no se pudo leer»', async () => {
  const { LibroRechazado } = await import('@/lib/archivos/libro_seguro');
  const { leerLibroSeguro } = await import('@/lib/archivos/libro_seguro');
  sesion = { userId: 'u-html', factorInscrito: false, tenantId: 't-1', rol: 'contador', nombre: 'C' };
  let rechazo: unknown;
  try { leerLibroSeguro(Buffer.from('<html><table><tr><td>1</td></tr></table></html>'), {} as never); } catch (e) { rechazo = e; }
  expect(rechazo).toBeInstanceOf(LibroRechazado);
  leer.mockRejectedValueOnce(rechazo);
  const res = await postear({ nombre: 'corte.xls', contenido: `data:application/vnd.ms-excel;base64,${Buffer.from('x').toString('base64')}` });
  expect(res.status).toBe(422);
  expect((await res.json()).error).toMatch(/\.xlsx/);
});
