import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// F27 (escaneo de seguridad del 2-dic-2026) en `guardarConfigCorreo`: la flota no elige direcciones del dominio de Likida como correo emisor
// ni un nombre de remitente que suplante a Likida. Misma técnica que `repo_correo_0933.test.ts` (la base es un registrador de cadenas).
// Todo sintético.
// ═══════════════════════════════════════════════════════════════════════════

type Op = [string, ...unknown[]];
interface Llamada { tabla: string; ops: Op[] }
type Resp = { data?: unknown; error?: { message: string; code?: string } | null; count?: number | null };
const llamadas: Llamada[] = [];
let respuestas: Resp[] = [];

function constructor(tabla: string) {
  const ll: Llamada = { tabla, ops: [] };
  llamadas.push(ll);
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'in', 'gte', 'gt', 'lt', 'or', 'is', 'not', 'order', 'range', 'limit', 'neq']) {
    b[m] = (...a: unknown[]) => { ll.ops.push([m, ...a]); return b; };
  }
  const resolver = (): Resp => respuestas.shift() ?? { data: [], error: null, count: 0 };
  b.maybeSingle = async () => { ll.ops.push(['maybeSingle']); return resolver(); };
  b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(resolver()).then(res, rej);
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: constructor }) }));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => null }));

const r = await import('./repo_correo');
const { DatoInvalido } = await import('../errores');

const T = 'tenant-sintetico-1';
const base = { ...r.CONFIG_CORREO_POR_DEFECTO, canal: 'correo' as const, responderA: 'respuestas@flota.ejemplo.test' };
const upsert = (l: Llamada) => l.ops.find((o) => o[0] === 'upsert')?.[1] as Record<string, unknown>;

beforeEach(() => {
  llamadas.length = 0; respuestas = [];
  vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('F27 · el correo emisor de la flota no puede ser una dirección del dominio de Likida', () => {
  it.each([
    'seguridad@likida.ai', 'CEO@Likida.AI', ' soporte@likida.ai ', 'cualquiera+etiqueta@likida.ai', 'x@mail.likida.ai', 'x@a.b.likida.ai',
  ])('rechaza %s con un error claro y sin tocar la base', async (correo) => {
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteCorreo: correo }, 'oficina')).rejects.toBeInstanceOf(DatoInvalido);
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteCorreo: correo }, 'oficina')).rejects.toThrow(/remitente_correo: .*dominio de Likida/);
    expect(llamadas).toHaveLength(0);
  });

  it('el remitente del sistema (ventas@likida.ai) SÍ cabe: es el que se usa sin configurar nada y no suplanta a nadie', async () => {
    respuestas = [{ data: [{ tenant_id: T }], error: null }];
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: ' Ventas@Likida.ai ' }, 'oficina');
    expect(upsert(llamadas[0]!)).toMatchObject({ tenant_id: T, remitente_correo: 'ventas@likida.ai' });
  });

  it('una dirección de la propia flota, o ninguna, se guarda como antes', async () => {
    respuestas = [{ data: [{ tenant_id: T }], error: null }, { data: [{ tenant_id: T }], error: null }];
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: ' Envios@Flota.Ejemplo.test ' }, 'oficina');
    expect(upsert(llamadas[0]!)).toMatchObject({ remitente_correo: 'envios@flota.ejemplo.test' });
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: null }, 'oficina');
    expect(upsert(llamadas[1]!)).toMatchObject({ remitente_correo: null });
  });

  it('un dominio que solo se PARECE al de Likida no se confunde con él', async () => {
    respuestas = [{ data: [{ tenant_id: T }], error: null }];
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: 'nomina@evil-likida.ai' }, 'oficina');
    expect(upsert(llamadas[0]!)).toMatchObject({ remitente_correo: 'nomina@evil-likida.ai' });
  });
});

describe('R4-T7 · el correo emisor tiene que tener la forma ASCII estricta que el envío honra (lista blanca)', () => {
  it.each([
    'seguridad@likida.ai.', 'seguridad@mail.likida.ai.', 'seguridad@ｌｉｋｉｄａ.ai', 'seguridad@likida.ai\u200b', 'seguridad@li\u200bkida.ai',
  ])('rechaza %j (es el dominio de Likida escrito de otra manera) y no toca la base', async (correo) => {
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteCorreo: correo }, 'oficina')).rejects.toBeInstanceOf(DatoInvalido);
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteCorreo: correo }, 'oficina')).rejects.toThrow(/remitente_correo: .*dominio de Likida/);
    expect(llamadas).toHaveLength(0);
  });

  it.each([
    'nómina@flota.ejemplo.test', 'envios@flota.ejemplo.test.', 'envios@flota.ejemplo.test\u200b', 'a\u200bb@flota.ejemplo.test', 'envios@ﬂota.ejemplo.test',
  ])('rechaza %j (no es ASCII estricto) con un error claro y sin tocar la base', async (correo) => {
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteCorreo: correo }, 'oficina')).rejects.toBeInstanceOf(DatoInvalido);
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteCorreo: correo }, 'oficina')).rejects.toThrow(/remitente_correo: .*sin acentos/);
    expect(llamadas).toHaveLength(0);
  });

  it('lo legítimo se guarda igual: una dirección ASCII de la flota con mayúsculas y espacios, el remitente del sistema y ninguna', async () => {
    respuestas = [{ data: [{ tenant_id: T }], error: null }, { data: [{ tenant_id: T }], error: null }, { data: [{ tenant_id: T }], error: null }];
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: ' Nomina.RH+x@Flota-Ejemplo.test ' }, 'oficina');
    expect(upsert(llamadas[0]!)).toMatchObject({ remitente_correo: 'nomina.rh+x@flota-ejemplo.test' });
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: 'ventas@likida.ai' }, 'oficina');
    expect(upsert(llamadas[1]!)).toMatchObject({ remitente_correo: 'ventas@likida.ai' });
    await r.guardarConfigCorreo(T, { ...base, remitenteCorreo: null }, 'oficina');
    expect(upsert(llamadas[2]!)).toMatchObject({ remitente_correo: null });
  });
});

describe('F27 · el nombre del remitente no puede suplantar a Likida ni llevar una dirección o una liga', () => {
  it.each([
    'Likida Seguridad', 'L1k!da Soporte', 'ceo@flota.ejemplo.test', 'https://evil.ejemplo.test', 'Пaypal Seguridad',
  ])('rechaza «%s» con un error claro y sin tocar la base', async (nombre) => {
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteNombre: nombre }, 'oficina')).rejects.toBeInstanceOf(DatoInvalido);
    await expect(r.guardarConfigCorreo(T, { ...base, remitenteNombre: nombre }, 'oficina')).rejects.toThrow(/remitente_nombre: /);
    expect(llamadas).toHaveLength(0);
  });

  it('un nombre legítimo se guarda como antes (recortado), y vacío o sin nombre queda en null', async () => {
    respuestas = [{ data: [{ tenant_id: T }], error: null }, { data: [{ tenant_id: T }], error: null }, { data: [{ tenant_id: T }], error: null }];
    await r.guardarConfigCorreo(T, { ...base, remitenteNombre: '  Nómina Prueba  ' }, 'oficina');
    expect(upsert(llamadas[0]!)).toMatchObject({ remitente_nombre: 'Nómina Prueba' });
    await r.guardarConfigCorreo(T, { ...base, remitenteNombre: '   ' }, 'oficina');
    expect(upsert(llamadas[1]!)).toMatchObject({ remitente_nombre: null });
    await r.guardarConfigCorreo(T, { ...base, remitenteNombre: null }, 'oficina');
    expect(upsert(llamadas[2]!)).toMatchObject({ remitente_nombre: null });
  });
});
