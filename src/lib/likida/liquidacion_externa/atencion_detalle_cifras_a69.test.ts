import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// A69-PRU-01 (heredado de A68-PRU-02) — LAS CIFRAS DEL DETALLE QUE REVISA EL
// CONTRALOR.
//
// `cargarDetalleLiquidacion` arma el panel con el que el contralor decide si
// libera un pago: neto, moneda, percepciones, deducciones y `liberable`. Hasta
// la ronda 68 NO lo ejecutaba ninguna prueba — sólo lo importaba `page.tsx` —
// así que un `throw` plantado en la función dejaba la suite entera en verde.
//
// Esta prueba ata etiqueta ↔ monto con cifras concretas. No cambia una línea de
// producción: el defecto era la prueba ausente.
// ═══════════════════════════════════════════════════════════════════════════

const m = vi.hoisted(() => ({
  leerPorId: vi.fn(), leerDesglose: vi.fn(), entregasDe: vi.fn(), listarExcepciones: vi.fn(),
  eventosDe: vi.fn(), historial: vi.fn(), rutaXlsx: vi.fn(), firmar: vi.fn(),
}));
vi.mock('./repo', () => ({ leerPorId: m.leerPorId }));
vi.mock('./repo_correo', () => ({
  leerDesglose: m.leerDesglose, entregasDe: m.entregasDe, listarExcepciones: m.listarExcepciones,
  leerEventosAtencionDe: m.eventosDe, leerHistorialOperadores: m.historial,
  rutaXlsxDesglose: m.rutaXlsx, firmarXlsx: m.firmar,
  esArchivoInexistente: () => false, leerConfigCorreo: async () => ({ ok: false }),
}));
vi.mock('./desglose_recibir', () => ({ presentar: vi.fn() })); // sin configuración leída no se renombra nada

import { cargarDetalleLiquidacion } from './atencion_lectura';

const T = 'flota-sintetica';
const OTRA = 'flota-ajena';

// Un papel de pago real: 8,400.00 + 600.50 de percepciones, 1,000.25 + 320.75 de
// deducciones ⇒ neto 7,679.50. En USD a propósito: una moneda fija en 'MXN' miente.
const PERCEPCIONES = [
  { tipo: 'percepcion', descripcion: 'Flete viaje MTY-QRO', monto: 8400 },
  { tipo: 'percepcion', descripcion: 'Bono de puntualidad', monto: 600.5 },
];
const DEDUCCIONES = [
  { tipo: 'deduccion', descripcion: 'Anticipo en efectivo', monto: 1000.25 },
  { tipo: 'deduccion', descripcion: 'Casetas a cargo del operador', monto: 320.75 },
];
const NETO = 7679.5;

const liq = {
  id: 'liq-4471', tenantId: T, claveExterna: 'TMS1|B-4471', huella: 'h-4471',
  operadorId: 'op-77', operadorNombre: 'Operador Sintético',
  periodoDesde: '2026-11-20', periodoHasta: '2026-11-26',
  conceptos: [...PERCEPCIONES, ...DEDUCCIONES], total: NETO, moneda: 'USD',
  foliosViaje: ['V-1001', 'V-1002'], creadaEn: '2026-11-30T10:00:00Z',
};

const desglose = {
  bitacora: 'B-4471', folioOrigen: null, terminal: 'Patio Monterrey', unidad: 'U-318',
  tipoOperador: 'foraneo', totalOrigen: 'tms', poliza: 'P-1',
  retenidaMotivo: 'El neto es negativo.', creadoEn: '2026-11-30T10:00:00Z',
};

const excepcion = (tipo: string) => ({
  id: 9, claveExterna: 'TMS1|B-4471', tipo, detalle: { bitacora: 'B-4471' },
  primeraVez: '2026-11-29T10:00:00Z', ultimaVez: '2026-11-29T10:00:00Z', resueltaEn: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  m.leerPorId.mockImplementation(async (t: string) => (t === T ? liq : null));
  m.leerDesglose.mockResolvedValue({ ok: true, valor: desglose });
  m.entregasDe.mockResolvedValue({ ok: true, valor: [] });
  m.listarExcepciones.mockResolvedValue({ ok: true, valor: [] });
  m.eventosDe.mockResolvedValue([]);
  m.historial.mockResolvedValue([]); // sin previas ⇒ `extraordinaria` no se dispara
  m.rutaXlsx.mockReturnValue('tenants/x/desglose.xlsx');
  m.firmar.mockResolvedValue('https://firmada/desglose.xlsx');
});

const ok = async () => {
  const r = await cargarDetalleLiquidacion(T, 'liq-4471');
  if (r.estado !== 'ok' || r.detalle.tipo !== 'liquidacion') throw new Error(`esperaba ok, llegó ${r.estado}`);
  return r.detalle;
};

describe('cargarDetalleLiquidacion — las cifras del papel de pago', () => {
  it('el neto y la moneda son los de la liquidación, no los del desglose ni un MXN fijo', async () => {
    const d = await ok();
    expect(d.neto).toBe(NETO);
    expect(d.moneda).toBe('USD');
    // El neto es exactamente percepciones − deducciones: si alguien lo recalcula mal, se ve aquí.
    const suma = (xs: Array<{ monto: number }>) => xs.reduce((s, x) => s + x.monto, 0);
    expect(suma(d.percepciones) - suma(d.deducciones)).toBeCloseTo(d.neto, 2);
  });

  it('percepciones y deducciones van cada una en su columna, con su monto', async () => {
    const d = await ok();
    expect(d.percepciones).toEqual([
      { descripcion: 'Flete viaje MTY-QRO', monto: 8400 },
      { descripcion: 'Bono de puntualidad', monto: 600.5 },
    ]);
    expect(d.deducciones).toEqual([
      { descripcion: 'Anticipo en efectivo', monto: 1000.25 },
      { descripcion: 'Casetas a cargo del operador', monto: 320.75 },
    ]);
    // Ni una deducción disfrazada de percepción: el anticipo de $1,000.25 leído como
    // percepción es justo el error que el contralor cruza contra su PDF.
    const descP = d.percepciones.map((c) => c.descripcion);
    for (const dd of DEDUCCIONES) expect(descP).not.toContain(dd.descripcion);
  });

  it('los movimientos y la identificación del papel son los de la liquidación', async () => {
    const d = await ok();
    expect(d.viajes).toEqual(['V-1001', 'V-1002']);
    expect(d).toMatchObject({
      liquidacionId: 'liq-4471', claveExterna: 'TMS1|B-4471', bitacora: 'B-4471',
      operadorNombre: 'Operador Sintético', terminal: 'Patio Monterrey', unidad: 'U-318',
      moneda: 'USD', totalOrigen: 'tms', neto: NETO,
    });
    expect(d.descargaNombre).toBe('desglose-B-4471.xlsx');
  });

  it('el motivo de retención llega con el neto real, no con un cero', async () => {
    const d = await ok();
    expect(d.retenidaMotivo).toBe('El neto es negativo.');
    expect(d.motivos).toEqual([{ tipo: 'neto_negativo', neto: NETO }]);
  });
});

describe('cargarDetalleLiquidacion — liberable', () => {
  it('retenida y sin concepto prohibido abierto ⇒ liberable', async () => {
    m.listarExcepciones.mockResolvedValue({ ok: true, valor: [excepcion('operador_no_encontrado')] });
    expect((await ok()).liberable).toBe(true);
  });

  it('un concepto prohibido ABIERTO lo bloquea', async () => {
    m.listarExcepciones.mockResolvedValue({ ok: true, valor: [excepcion('concepto_prohibido')] });
    expect((await ok()).liberable).toBe(false);
  });

  it('un concepto prohibido YA RESUELTO no lo bloquea', async () => {
    m.listarExcepciones.mockResolvedValue({ ok: true, valor: [{ ...excepcion('concepto_prohibido'), resueltaEn: '2026-11-30T09:00:00Z' }] });
    const d = await ok();
    expect(d.excepciones).toHaveLength(0);
    expect(d.liberable).toBe(true);
  });

  it('lo que no está retenido no se libera', async () => {
    m.leerDesglose.mockResolvedValue({ ok: true, valor: { ...desglose, retenidaMotivo: null } });
    const d = await ok();
    expect(d.motivos).toEqual([]);
    expect(d.liberable).toBe(false);
  });
});

describe('cargarDetalleLiquidacion — falla cerrado y lo dice', () => {
  it('una lectura caída es `error`, jamás un detalle con ceros', async () => {
    m.leerDesglose.mockResolvedValue({ ok: false, motivo: 'no_disponible' });
    expect(await cargarDetalleLiquidacion(T, 'liq-4471')).toEqual({ estado: 'error' });
  });

  it('las excepciones caídas también fallan cerrado', async () => {
    m.listarExcepciones.mockResolvedValue({ ok: false, motivo: 'no_disponible' });
    expect(await cargarDetalleLiquidacion(T, 'liq-4471')).toEqual({ estado: 'error' });
  });

  it('un id de otra flota cae en `no_encontrado`, no en el detalle ajeno', async () => {
    expect(await cargarDetalleLiquidacion(OTRA, 'liq-4471')).toEqual({ estado: 'no_encontrado' });
    expect(m.leerPorId).toHaveBeenCalledWith(OTRA, 'liq-4471');
  });

  it('todas las lecturas van ancladas al tenant de la sesión', async () => {
    await ok();
    for (const f of [m.leerPorId, m.leerDesglose, m.entregasDe, m.listarExcepciones, m.eventosDe, m.historial]) {
      expect(f.mock.calls.every((c: unknown[]) => c[0] === T)).toBe(true);
    }
  });

  it('una firma de descarga caída deja el detalle en pie, con la liga en null', async () => {
    m.firmar.mockRejectedValue(new Error('storage caído'));
    const d = await ok();
    expect(d.descargaUrl).toBeNull();
    expect(d.neto).toBe(NETO); // las cifras siguen ahí
  });
});
