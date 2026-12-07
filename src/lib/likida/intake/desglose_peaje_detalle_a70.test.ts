import { describe, it, expect, beforeEach, vi } from 'vitest';
import { crearBaseEnMemoria, type BaseEnMemoria } from '@/lib/pruebas/tablas_en_memoria.fixture';

// ═══════════════════════════════════════════════════════════════════════════
// A70-PRU-01 (CRÍTICO) — LAS LÍNEAS DEL DESGLOSE QUE EL CONTRALOR RECLAMA.
//
// `detalleDesglose` arma la tabla línea a línea con la que el contralor decide
// QUÉ PEAJES LE RECLAMA AL PROVEEDOR. Su único importador era una página
// (`dashboard/agentes/peajes/page.tsx:115`) y NINGUNA prueba de `src/` la
// nombraba: los cinco `*.test.tsx` de la carpeta de esa página ejercitan a los
// vecinos (`conciliarDesglose`, `importarDesglose`, `resumenConciliacion`,
// `listarDesgloses`). Es el molde exacto de A69-PRU-01 y A68-PRU-02, vivo en
// otro archivo.
//
// Dos mutaciones sobrevivían a 2,224 pruebas y a `tsc --noEmit`:
//   M-A  las cubetas `noCuadra` ↔ `sinContraparte` intercambiadas (:1628-1629)
//   M-B  el signo de `diferencia` invertido (:1623)
//
// Ninguna cambia un importe: cambian la ETIQUETA que lo encabeza y el SIGNO que
// dice si al proveedor se le pagó de más o de menos. Por eso esta prueba ata
// cubeta ↔ id ↔ importe ↔ signo ↔ folio, no sólo «vinieron tres líneas».
//
// No cambia una línea de producción: el defecto era la prueba ausente.
// ═══════════════════════════════════════════════════════════════════════════

const estado = vi.hoisted(() => ({ db: null as unknown as BaseEnMemoria }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => estado.db.cliente }));
vi.mock('../presupuesto', async (original) => ({
  ...(await original<typeof import('../presupuesto')>()),
  acotada: (q: unknown) => q,
}));

import { detalleDesglose } from './desglose_peaje';

const T = 'flota-sintetica';
const OTRA = 'flota-ajena';
const D = 'desglose-iave-nov';

// Un desglose IAVE de noviembre, tres líneas, una por cubeta:
//   L-101 cuadra            Palmillas     $186.00  diferencia 0      viaje V-1001
//   L-412 NO cuadra         Tepotzotlán   $234.00  diferencia 48.00  (cobro de MÁS)
//   L-500 sin contraparte   San Marcos     $97.50  diferencia null
const linea = (f: Partial<Record<string, unknown>>) => ({
  tenant_id: T, desglose_id: D, tag: null, fecha: '2026-11-03',
  viaje_id: null, detalle: null, ...f,
});

const FILAS = [
  linea({ id: 'L-101', indice: 101, estatus: 'cuadra', caseta: 'Palmillas', monto: 186, diferencia: 0, tag: 'TAG-A', viaje_id: 'v-1' }),
  linea({ id: 'L-412', indice: 412, estatus: 'no_cuadra', caseta: 'Tepotzotlán', monto: 234, diferencia: 48, detalle: { motivo: 'ambigua_monto_exacto' } }),
  linea({ id: 'L-500', indice: 500, estatus: 'sin_contraparte', caseta: 'San Marcos', monto: 97.5, diferencia: null, detalle: { motivo: 'sin_gasto' } }),
  // Ruido de OTRA flota en las tres cubetas: si el filtro de tenant se cae, aparece.
  linea({ tenant_id: OTRA, id: 'X-1', indice: 1, estatus: 'cuadra', caseta: 'Ajena', monto: 1, diferencia: 0 }),
  linea({ tenant_id: OTRA, id: 'X-2', indice: 2, estatus: 'no_cuadra', caseta: 'Ajena', monto: 2, diferencia: 2 }),
  linea({ tenant_id: OTRA, id: 'X-3', indice: 3, estatus: 'sin_contraparte', caseta: 'Ajena', monto: 3, diferencia: null }),
];

const VIAJES = [
  { id: 'v-1', tenant_id: T, folio: 'V-1001' },
  { id: 'v-9', tenant_id: T, folio: 'V-9009' },
];

beforeEach(() => {
  estado.db = crearBaseEnMemoria({ desglose_peaje_linea: FILAS, viaje: VIAJES });
});

describe('A70-PRU-01 · detalleDesglose — cubeta ↔ importe ↔ signo ↔ folio', () => {
  it('cada línea cae en SU cubeta, con su id y su importe (mata M-A)', async () => {
    const d = await detalleDesglose(T, D);

    expect(d.cuadra.map((l) => l.id)).toEqual(['L-101']);
    expect(d.noCuadra.map((l) => l.id)).toEqual(['L-412']);
    expect(d.sinContraparte.map((l) => l.id)).toEqual(['L-500']);

    // La caseta y el importe viajan pegados a su cubeta: intercambiarlas deja
    // «Tepotzotlán $234.00» bajo «Sin contraparte».
    expect(d.noCuadra[0]).toMatchObject({ caseta: 'Tepotzotlán', monto: 234 });
    expect(d.sinContraparte[0]).toMatchObject({ caseta: 'San Marcos', monto: 97.5 });
    expect(d.cuadra[0]).toMatchObject({ caseta: 'Palmillas', monto: 186, tag: 'TAG-A' });
  });

  it('la diferencia conserva su SIGNO: +48.00 es cobro de más (mata M-B)', async () => {
    const d = await detalleDesglose(T, D);

    // El proveedor cobró $234.00 donde la tarifa de la flota es $186.00.
    // La diferencia es +48.00. Con el signo invertido la pantalla dice −48.00,
    // que se lee como cobro de MENOS, y el contralor no reclama los $48.00.
    expect(d.noCuadra[0].diferencia).toBe(48);
    expect(d.noCuadra[0].monto - 186).toBeCloseTo(d.noCuadra[0].diferencia!, 2);

    // Un cero no puede salir como «-0»: `Object.is` distingue 0 de -0 y `toBe` no.
    expect(Object.is(d.cuadra[0].diferencia, 0)).toBe(true);

    // `null` (sin contraparte con qué comparar) NO es 0: son estados distintos.
    expect(d.sinContraparte[0].diferencia).toBeNull();
  });

  it('el folio del viaje se resuelve sólo donde cuadra, y el motivo donde no', async () => {
    const d = await detalleDesglose(T, D);

    expect(d.cuadra[0].viajeFolio).toBe('V-1001');
    expect(d.noCuadra[0].viajeFolio).toBeNull();
    expect(d.sinContraparte[0].viajeFolio).toBeNull();

    expect(d.noCuadra[0].motivo).toBe('ambigua_monto_exacto');
    expect(d.sinContraparte[0].motivo).toBe('sin_gasto');
    expect(d.cuadra[0].motivo).toBeNull();
  });

  it('no se cruza de flota: las líneas de otro tenant no entran a ninguna cubeta', async () => {
    const d = await detalleDesglose(T, D);
    const todos = [...d.cuadra, ...d.noCuadra, ...d.sinContraparte].map((l) => l.id);
    expect(todos).not.toContain('X-1');
    expect(todos).not.toContain('X-2');
    expect(todos).not.toContain('X-3');
    expect(todos).toHaveLength(3);
  });

  it('una base caída NO se lee como «no hay líneas»: falla cerrado', async () => {
    estado.db.fallarProxima('desglose_peaje_linea', 'select', { message: 'timeout' });
    await expect(detalleDesglose(T, D)).rejects.toThrow(/detalleDesglose/);
  });

  it('un error leyendo los folios tampoco se traga: falla cerrado', async () => {
    estado.db.fallarProxima('viaje', 'select', { message: 'timeout' });
    await expect(detalleDesglose(T, D)).rejects.toThrow(/detalleDesglose/);
  });
});
