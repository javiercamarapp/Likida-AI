import { describe, it, expect } from 'vitest';
import { cierreMensual, cierreDosMeses, type ArchivoCierre, type LineaCierre } from './cierre_mensual';
import { mesesRecientes } from './periodo';
import { generarFilasIave } from './fixtures/generar_desglose_iave';

const SERIAL0 = Date.UTC(1899, 11, 30);
function lineasDeFixture(op: Parameters<typeof generarFilasIave>[0]): LineaCierre[] {
  const { filas } = generarFilasIave(op);
  return filas.slice(1).map((f) => {
    const seg = Math.round(Number(f[8]) * 86_400);
    const p = (n: number) => String(n).padStart(2, '0');
    return {
      fecha: new Date(SERIAL0 + Number(f[7]) * 86_400_000).toISOString().slice(0, 10),
      hora: `${p(Math.floor(seg / 3600) % 24)}:${p(Math.floor(seg / 60) % 60)}:${p(seg % 60)}`,
      caseta: String(f[10]).trim(), tag: String(f[5]), monto: Number(f[13]),
    };
  });
}
const archivo = (id: string, desde: string, hasta: string, lineas: LineaCierre[]): ArchivoCierre => ({ id, etiqueta: id, periodoDesde: desde, periodoHasta: hasta, lineas });
const lin = (p: Partial<LineaCierre>): LineaCierre => ({ fecha: '2026-03-05', hora: '10:00:00', caseta: 'Caseta Ejemplo Norte', tag: 'IMDM00000001', monto: 100, ...p });

describe('cierre mensual: 3 decenas de un mes', () => {
  const d1 = lineasDeFixture({ filas: 9000, inicio: '2026-03-01', extemporaneos: 40, semilla: 1 });
  const d2 = lineasDeFixture({ filas: 8000, inicio: '2026-03-11', extemporaneos: 30, semilla: 2 });
  const d3 = lineasDeFixture({ filas: 8500, inicio: '2026-03-21', extemporaneos: 20, semilla: 3 });
  const archivos = [archivo('d1', '2026-03-01', '2026-03-10', d1), archivo('d2', '2026-03-11', '2026-03-20', d2), archivo('d3', '2026-03-21', '2026-03-31', d3)];

  it('suma las tres decenas: cruces e importe del mes = suma de los archivos', () => {
    const c = cierreMensual('2026-03', archivos);
    if ('error' in c) throw new Error(c.error);
    expect(c.cruces).toBe(9000 + 8000 + 8500);
    expect(c.monto).toBe(Math.round([...d1, ...d2, ...d3].reduce((s, l) => s + l.monto, 0) * 100) / 100);
    expect(c.completo).toBe(true);
    expect(c.decenasFaltantes).toEqual([]);
    expect(c.decenas.map((d) => d.etiqueta)).toEqual(['1 a 10', '11 a 20', '21 a 31']);
    expect(c.decenas.every((d) => d.cubierta && d.cruces > 0)).toBe(true);
  });

  it('separa los tardíos: del mes anterior (feb) y de una decena anterior del mismo mes', () => {
    const c = cierreMensual('2026-03', archivos);
    if ('error' in c) throw new Error(c.error);
    // d1: sus extemporáneos caen 1–12 días antes del 1-mar (feb): mes anterior. d2/d3: unos en mar (decena anterior), otros en feb.
    const total = c.tardiosMesAnterior.n + c.tardiosDecenaAnterior.n;
    expect(total).toBe(40 + 30 + 20);
    expect(c.tardios.filter((t) => t.tipo === 'mes_anterior').every((t) => t.fecha < '2026-03-01')).toBe(true);
    expect(c.tardios.filter((t) => t.tipo === 'decena_anterior').every((t) => t.fecha >= '2026-03-01')).toBe(true);
    expect(c.tardiosMesAnterior.n).toBeGreaterThan(40);
    expect(c.tardiosDecenaAnterior.n).toBeGreaterThan(0);
    // sin los archivos de febrero, lo dice
    expect(c.mesAnteriorCargado).toBe(false);
    expect(c.avisos.join(' ')).toMatch(/no cargaste los archivos de 2026-02/);
  });

  it('con el archivo del mes anterior detecta el tardío YA cobrado allá (cobro repetido)', () => {
    const repetido = lin({ fecha: '2026-02-27', hora: '08:15:30', monto: 777 });
    const feb = archivo('feb3', '2026-02-21', '2026-02-28', [repetido, lin({ fecha: '2026-02-25' })]);
    const mar = archivo('mar1', '2026-03-01', '2026-03-10', [repetido, lin({ fecha: '2026-03-02', hora: '09:00:00' })]);
    const c = cierreMensual('2026-03', [feb, mar]);
    if ('error' in c) throw new Error(c.error);
    // Con solo la tercera decena de febrero no se puede afirmar que lo demás no esté repetido: se nombran las que faltan.
    expect(c.mesAnteriorCargado).toBe(false);
    expect(c.decenasFaltantesMesAnterior).toEqual(['1 a 10', '11 a 20']);
    expect(c.avisos.join(' ')).toMatch(/faltan las decenas 1 a 10 y 11 a 20 de 2026-02.*no es concluyente/);
    expect(c.tardios).toHaveLength(1);
    expect(c.tardios[0]).toMatchObject({ tipo: 'mes_anterior', monto: 777, yaCobradoEn: 'feb3' });
    expect(c.repetidosEntreArchivos).toHaveLength(1);
    expect(c.repetidosEntreArchivos[0].archivos.sort()).toEqual(['feb3', 'mar1']);
    // el cobro de febrero NO suma a los totales de marzo
    expect(c.cruces).toBe(2);
    expect(c.avisos.join(' ')).toMatch(/aparecen en más de un archivo/);
  });
});

describe('B6: el mes anterior solo cuenta como cargado con sus tres decenas', () => {
  const tardio = lin({ fecha: '2026-02-27', hora: '08:15:30' });
  const mar = archivo('mar1', '2026-03-01', '2026-03-10', [tardio]);
  it('con las tres decenas no hay aviso; un archivo mensual también las cubre', () => {
    const tres = [archivo('f1', '2026-02-01', '2026-02-10', []), archivo('f2', '2026-02-11', '2026-02-20', []), archivo('f3', '2026-02-21', '2026-02-28', [])];
    for (const previos of [tres, [archivo('feb', '2026-02-01', '2026-02-28', [])]]) {
      const c = cierreMensual('2026-03', [...previos, mar]);
      if ('error' in c) throw new Error(c.error);
      expect(c.mesAnteriorCargado).toBe(true);
      expect(c.decenasFaltantesMesAnterior).toEqual([]);
      expect(c.avisos.join(' ')).not.toMatch(/2026-02/);
    }
  });
  it('sin cobros del mes anterior no se pide nada', () => {
    const c = cierreMensual('2026-03', [archivo('mar1', '2026-03-01', '2026-03-10', [lin({})])]);
    if ('error' in c) throw new Error(c.error);
    expect(c.avisos.join(' ')).not.toMatch(/2026-02/);
  });
});

describe('A37-A2-10: un mismo cobro en dos archivos del mes no se suma doble en silencio', () => {
  it('mensual solapado con decenal: el cobro repetido se cuenta DOS veces en el total, así que el cierre NO es completo y lo dice con su importe', () => {
    const repetido = lin({ fecha: '2026-03-05', hora: '08:15:30', monto: 777 });
    const dec1 = archivo('dec1', '2026-03-01', '2026-03-10', [repetido, lin({ fecha: '2026-03-06', hora: '09:00:00', monto: 50 })]);
    const dec2 = archivo('dec2', '2026-03-11', '2026-03-20', [lin({ fecha: '2026-03-12', hora: '10:00:00', monto: 60 })]);
    const dec3 = archivo('dec3', '2026-03-21', '2026-03-31', [lin({ fecha: '2026-03-22', hora: '11:00:00', monto: 70 })]);
    // Un mensual reemitido con otros bytes: trae el mismo cobro del 5 de marzo.
    const mensual = archivo('mensual', '2026-03-01', '2026-03-31', [repetido]);
    const c = cierreMensual('2026-03', [dec1, dec2, dec3, mensual]);
    if ('error' in c) throw new Error(c.error);
    expect(c.repetidosEntreArchivos).toHaveLength(1);
    expect(c.dobleConteo).toEqual({ n: 1, monto: 777 });
    expect(c.completo).toBe(false);
    expect(c.avisos.join(' ')).toMatch(/dos veces|más de una vez/);
  });

  it('sin repetidos en el mes, el cierre completo sigue completo', () => {
    const c = cierreMensual('2026-03', [
      archivo('a', '2026-03-01', '2026-03-10', [lin({})]), archivo('b', '2026-03-11', '2026-03-20', [lin({ fecha: '2026-03-12', hora: '10:00:00' })]),
      archivo('c', '2026-03-21', '2026-03-31', [lin({ fecha: '2026-03-22', hora: '11:00:00' })]),
    ]);
    if ('error' in c) throw new Error(c.error);
    expect(c.dobleConteo).toEqual({ n: 0, monto: 0 });
    expect(c.completo).toBe(true);
  });
});

describe('un mes a medias NO se presenta como completo', () => {
  it('falta una decena: lo dice', () => {
    const c = cierreMensual('2026-03', [
      archivo('d1', '2026-03-01', '2026-03-10', [lin({})]), archivo('d3', '2026-03-21', '2026-03-31', [lin({ fecha: '2026-03-22' })]),
    ]);
    if ('error' in c) throw new Error(c.error);
    expect(c.completo).toBe(false);
    expect(c.decenasFaltantes).toEqual(['11 a 20']);
    expect(c.avisos.join(' ')).toMatch(/Faltan las decenas 11 a 20/);
  });
  it('un archivo sin periodo no entra al cierre y se nombra', () => {
    const c = cierreMensual('2026-03', [
      { id: 'raro', etiqueta: 'raro.xlsx', periodoDesde: null, periodoHasta: null, lineas: [lin({})] }, archivo('d1', '2026-03-01', '2026-03-10', [lin({})]),
    ]);
    if ('error' in c) throw new Error(c.error);
    expect(c.cruces).toBe(1);
    expect(c.archivosSinPeriodo).toEqual(['raro.xlsx']);
    expect(c.completo).toBe(false);
  });
  it('mes inválido', () => {
    expect(cierreMensual('2026-13', [])).toHaveProperty('error');
  });
});

describe('A2 ola 1 · dos meses juntos', () => {
  const tres = (mes: string, extra: LineaCierre[] = []) => [
    archivo(`${mes}-a`, `${mes}-01`, `${mes}-10`, [lin({ fecha: `${mes}-02`, tag: 'IMDM00000001' }), lin({ fecha: `${mes}-05`, tag: 'IMDM00000002' })]),
    archivo(`${mes}-b`, `${mes}-11`, `${mes}-20`, [lin({ fecha: `${mes}-12`, tag: 'IMDM00000003' })]),
    archivo(`${mes}-c`, `${mes}-21`, `${mes}-28`, [lin({ fecha: `${mes}-22`, tag: 'IMDM00000004' }), ...extra]),
  ];

  it('suma los dos meses, junta las seis decenas y los dos completos dan «completo»', () => {
    const c = cierreDosMeses('2026-03', [...tres('2026-02'), ...tres('2026-03')]);
    if ('error' in c) throw new Error(c.error);
    expect(c.meses).toEqual(['2026-02', '2026-03']);
    expect(c.cruces).toBe(8);
    expect(c.monto).toBe(800);
    expect(c.decenas).toHaveLength(6);
    expect(c.decenas[0].etiqueta).toBe('2026-02 · 1 a 10');
    expect(c.decenas[5].etiqueta).toBe('2026-03 · 21 a 31');
    expect(c.completo).toBe(true);
    expect(c.decenasFaltantes).toEqual([]);
  });
  it('un cobro de febrero que llega en el archivo de marzo SE ACOMODA en la ventana; uno de enero queda fuera y sigue como candidato', () => {
    const tardios = [lin({ fecha: '2026-02-25', tag: 'IMDM00000009', monto: 70 }), lin({ fecha: '2026-01-30', tag: 'IMDM00000008', monto: 30 })];
    const c = cierreDosMeses('2026-03', [...tres('2026-02'), ...tres('2026-03', tardios)]);
    if ('error' in c) throw new Error(c.error);
    expect(c.acomodados).toEqual({ n: 1, monto: 70 });
    expect(c.tardiosFueraDeVentana).toEqual({ n: 1, monto: 30 });
    expect(c.avisos.join(' ')).toMatch(/anteriores a 2026-02/);
  });
  it('si falta una decena de cualquiera de los dos meses, la ventana se dice incompleta y nombra cuál', () => {
    const marzo = tres('2026-03').filter((a) => a.id !== '2026-03-b');
    const c = cierreDosMeses('2026-03', [...tres('2026-02'), ...marzo]);
    if ('error' in c) throw new Error(c.error);
    expect(c.completo).toBe(false);
    expect(c.decenasFaltantes).toEqual(['2026-03 · 11 a 20']);
  });
  it('un cobro repetido entre archivos se cuenta una sola vez en la lista y el doble conteo se suma', () => {
    const rep = lin({ fecha: '2026-03-25', tag: 'IMDM00000007', hora: '11:11:11' });
    const c = cierreDosMeses('2026-03', [...tres('2026-02'), ...tres('2026-03', [rep]), archivo('dup', '2026-03-21', '2026-03-28', [rep])]);
    if ('error' in c) throw new Error(c.error);
    expect(c.repetidosEntreArchivos).toHaveLength(1);
    expect(c.dobleConteo.n).toBe(1);
    expect(c.completo).toBe(false);
  });
  it('un mes inválido es un error, no un cierre vacío', () => {
    expect(cierreDosMeses('2026-13', [])).toHaveProperty('error');
  });
});

describe('mesesRecientes', () => {
  it('del mes de hoy hacia atrás, cruzando el año', () => {
    expect(mesesRecientes('2026-02-15', 4)).toEqual(['2026-02', '2026-01', '2025-12', '2025-11']);
  });
  it('doce por defecto', () => {
    const m = mesesRecientes('2026-10-28');
    expect(m).toHaveLength(12);
    expect(m[0]).toBe('2026-10');
    expect(m[11]).toBe('2025-11');
  });
});
