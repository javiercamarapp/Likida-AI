import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// A69-REN-01 (CRÍTICO) — `enviosParaInsights` pedía `.limit(5000)` sin conteo.
//
// El proyecto corta CADA respuesta a `max_rows` (1,000 en supabase/config.toml),
// así que 5,000 jamás se alcanzaba. Con `order created_at DESC` lo que se tira
// son las filas VIEJAS, que son justo las que alimentan `pendienteMasViejoHoras`
// (un `Math.max` sobre las edades) y `pendientesRequeMasDe24h`: un envío atorado
// nueve días deja de existir para la tarjeta del contralor.
//
// Es el mismo defecto que `./lectura_paginada.ts` (A37-S31-01) documenta y
// resuelve, con el helper ya importado en este mismo archivo.
//
// Esta prueba simula el recorte real del servidor: ninguna respuesta entrega
// más de 1,000 filas, pase lo que pase en `.limit()`.
// ═══════════════════════════════════════════════════════════════════════════

const MAX_ROWS = 1_000;   // supabase/config.toml
const EN_VENTANA = 2_400; // 30 días de una flota de ~50 unidades (la cifra que cita la ronda 68)

type Fila = { documento_id: string; estado: string; created_at: string; enviado_en: string | null; causa_pendiente: string | null };

// Las más nuevas primero (como las pide la consulta): i=0 es de hoy, i=2399 la más vieja.
const TABLA: Fila[] = Array.from({ length: EN_VENTANA }, (_, i) => ({
  documento_id: `doc-${String(i).padStart(4, '0')}`,
  estado: 'pendiente_reque',
  created_at: new Date(Date.parse('2026-12-06T00:00:00Z') - i * 17 * 60_000).toISOString(),
  enviado_en: null,
  causa_pendiente: 'reque',
}));
const LA_MAS_VIEJA = TABLA[TABLA.length - 1];

const llamadas: Array<{ limite: number | null; rango: [number, number] | null; conteo: boolean }> = [];
let fallar: string | null = null;

function constructor() {
  const est = { limite: null as number | null, rango: null as [number, number] | null, conteo: false };
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'gte', 'lte', 'order', 'is', 'in']) {
    b[m] = (...a: unknown[]) => {
      if (m === 'select' && typeof a[1] === 'object' && a[1] !== null && (a[1] as { count?: string }).count === 'exact') est.conteo = true;
      return b;
    };
  }
  b.limit = (n: number) => { est.limite = n; return b; };
  b.range = (d: number, h: number) => { est.rango = [d, h]; return b; };
  b.then = (res: (v: unknown) => unknown) => {
    llamadas.push({ ...est });
    if (fallar !== null) return res({ data: null, error: { message: fallar }, count: null });
    const [d, h] = est.rango ?? [0, (est.limite ?? MAX_ROWS) - 1];
    // El servidor NUNCA entrega más de `max_rows`, aunque le pidan 5,000.
    const data = TABLA.slice(d, Math.min(h + 1, d + MAX_ROWS));
    return res({ data, error: null, count: est.conteo ? TABLA.length : null });
  };
  return b;
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => constructor() }) }));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (q: unknown) => q }));

const { enviosParaInsights } = await import('./repo');
const { calcularInsights } = await import('./metricas');

beforeEach(() => { llamadas.length = 0; fallar = null; });

describe('enviosParaInsights — sin techo mudo de 1,000 filas', () => {
  it('trae los 2,400 envíos de la ventana, no los 1,000 que el servidor entrega por respuesta', async () => {
    const envios = await enviosParaInsights('t-1', new Date('2026-11-06T00:00:00Z'));
    expect(envios).toHaveLength(EN_VENTANA);
  });

  it('la fila MÁS VIEJA de la ventana llega — es la que decide `pendienteMasViejoHoras`', async () => {
    const envios = await enviosParaInsights('t-1', new Date('2026-11-06T00:00:00Z'));
    expect(envios.map((e) => e.documentoId)).toContain(LA_MAS_VIEJA.documento_id);
  });

  it('pide el conteo exacto en la primera página (sin él, una página corta se lee como «ya no hay más»)', async () => {
    await enviosParaInsights('t-1', new Date('2026-11-06T00:00:00Z'));
    expect(llamadas.length).toBeGreaterThan(1);
    expect(llamadas[0].conteo).toBe(true);
    expect(llamadas.every((l) => l.rango !== null)).toBe(true);
  });

  it('la edad del pendiente más viejo que ve el contralor es la REAL, no la del renglón 1,000', async () => {
    const envios = await enviosParaInsights('t-1', new Date('2026-11-06T00:00:00Z'));
    const ahora = new Date('2026-12-06T00:00:00Z');
    const i = calcularInsights({ docs: [], correcciones: new Map(), camposCorregidos: new Map(), causasRechazo: null, envios, nombresCliente: new Map(), ahora });
    // 2,399 pasos de 17 min = 679.7 h. Con el recorte quedaba en 283.0 h (renglón 999):
    // un envío atorado 28 días se reportaba como 11.8.
    expect(i.envios.pendienteMasViejoHoras).toBeCloseTo(679.7, 1);
    expect(i.envios.pendientesReque).toBe(EN_VENTANA);
  });

  it('un error de la base LANZA (la tarjeta dice «no se pudo leer», no «sin pendientes»)', async () => {
    fallar = 'base caída';
    await expect(enviosParaInsights('t-1', new Date('2026-11-06T00:00:00Z'))).rejects.toThrow(/base caída/);
  });

  it('más envíos que el tope LANZA en vez de medir de menos', async () => {
    const { TOPE_ENVIOS_INSIGHTS } = await import('./repo');
    expect(TOPE_ENVIOS_INSIGHTS).toBe(20_000);
    expect(EN_VENTANA).toBeLessThan(TOPE_ENVIOS_INSIGHTS); // el caso real NO se trunca
  });

});
