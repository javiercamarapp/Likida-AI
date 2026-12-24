import { describe, it, expect, vi } from 'vitest';
import * as XLSX from 'xlsx';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('sin base'); } }));

const { parsearArchivoDesglose, parsearDesgloseHoja, parsearDesgloseTextoPdf, detectarColumnas, cruzarLineasDesglose, PlazoDeArchivoAgotado } = await import('../intake/desglose_peaje');
const { matrizDeArchivoCatalogo } = await import('./archivo');
const { normalizarEncabezado, normalizarNombre, normalizarTag, montoDeCelda, fechaHoraDeCelda } = await import('./formatos');
const { crearResolutorCasetas, parsearCasetasMatriz } = await import('./casetas');
const { calcularDatosFaltantes } = await import('./datos_faltantes');

// Los límites de tiempo son holgados a propósito: sin el arreglo cada caso tarda decenas de segundos o agota la memoria.
const LIMITE_MS = 5_000;
const enTiempo = <T>(f: () => T): T => { const t = Date.now(); const r = f(); expect(Date.now() - t).toBeLessThan(LIMITE_MS); return r; };
const ENC = ['Fecha', 'Caseta', 'Importe', 'TAG'];

describe('lectura acotada del desglose y de los catálogos', () => {
  const sylk = Buffer.from('ID;PWXL;N;E\nC;Y1;X1;K"Fecha"\nC;Y60000;X200;K"x"\nE\n');
  it('un SYLK con extensión de Excel se rechaza por su contenido, sin interpretarlo', async () => {
    const r = await parsearArchivoDesglose('corte.xls', sylk);
    expect(r).toMatchObject({ ok: false, motivo: expect.stringMatching(/no es un Excel/) });
    expect(matrizDeArchivoCatalogo('casetas.xls', sylk)).toMatchObject({ ok: false, motivo: expect.stringMatching(/no es un Excel/) });
  });

  it('un CSV de puros separadores se rechaza o se acota, nunca materializa millones de celdas', async () => {
    const con = (n: number) => Buffer.from(`${ENC.join(',')}\n01/08/2026,NORTE,100.00,IMDM1${','.repeat(n)}\n02/08/2026,SUR,50.00,IMDM2\n`);
    expect(await parsearArchivoDesglose('corte.csv', con(3_000_000))).toMatchObject({ ok: false, motivo: expect.stringMatching(/demasiadas columnas/) });
    // Unas columnas vacías de más, como las que deja un Excel guardado como CSV, no estorban.
    const r = await parsearArchivoDesglose('corte.csv', con(300));
    expect(r.ok && r.lineas.length).toBe(2);
  });

  it('un CSV con datos más allá de la columna 200 o con filas de más se dice, no se recorta en silencio', async () => {
    const ancho = Buffer.from(`${ENC.join(',')}${','.repeat(300)}dato\n`);
    expect(await parsearArchivoDesglose('a.csv', ancho)).toMatchObject({ ok: false, motivo: expect.stringMatching(/columna 200/) });
    expect(matrizDeArchivoCatalogo('a.csv', ancho)).toMatchObject({ ok: false, motivo: expect.stringMatching(/columna 200/) });
    const largo = Buffer.from(`${ENC.join(',')}\n${'01/08/2026,N,1.00,T\n'.repeat(61_500)}`);
    const r = await parsearArchivoDesglose('b.csv', largo);
    expect(r.ok && r.calidad.lecturaAcotada && r.lineas.length > 60_000).toBe(true);
    expect(matrizDeArchivoCatalogo('b.csv', largo)).toMatchObject({ ok: false, motivo: expect.stringMatching(/demasiadas filas/) });
  }, 30_000);

  it('una cadena enorme repetida en miles de celdas se corta antes de normalizarla', () => {
    const enorme = 'á b  '.repeat(6_000);
    const filas = [[...ENC, 'Unidad', 'No. de periodo'], ...Array.from({ length: 20_000 }, () => ['01/08/2026', enorme, '100.00', enorme, enorme, enorme])];
    const r = enTiempo(() => parsearDesgloseHoja(filas));
    expect(r.ok && r.lineas[0].caseta!.length).toBeLessThanOrEqual(120);
    expect(r.ok && r.calidad.noPeriodo!.length).toBeLessThanOrEqual(80);
  });

  it('un encabezado desmedido no llega al mensaje ni ocupa el proceso', () => {
    const raros = ['sub'.padEnd(100_000, ' '), 'sub '.repeat(50_000), 'fec.'.repeat(50_000), '('.repeat(100_000)];
    enTiempo(() => { for (const x of raros) { detectarColumnas(['fecha', 'caseta', x, 'importe']); normalizarEncabezado(x); normalizarNombre(x); } });
    const r = parsearDesgloseHoja([['x'.repeat(50_000), 'y'.repeat(50_000)]]);
    expect(!r.ok && r.motivo.length).toBeLessThan(3_000);
  });

  it('cada lector de celda termina pronto con texto adversario', () => {
    enTiempo(() => {
      for (const x of [' '.repeat(200_000), '1,'.repeat(100_000), `1${' '.repeat(200_000)}x`, '1 de '.repeat(16), `1 ${'- '.repeat(38)}`]) {
        for (let i = 0; i < 200; i++) { montoDeCelda(x); normalizarTag(x); fechaHoraDeCelda(x); }
      }
    });
  });

  it('los paréntesis se quitan igual que antes', () => {
    expect(normalizarEncabezado('Nombre de la caseta (confirmen o corrijan)')).toBe('nombre de la caseta');
    expect(normalizarEncabezado('cobra por pasada (si/no) (opcional)')).toBe('cobra por pasada');
    expect(normalizarEncabezado('unidad (sin cerrar')).toBe('unidad sin cerrar');
  });

  it('un renglón de PDF con corridas de blancos o desmedido no bloquea', () => {
    enTiempo(() => parsearDesgloseTextoPdf(`01/08/2026 10:00${' '.repeat(14_000)}x\n01/08/2026${' $'.repeat(900)}\n01/08/2026 ${'1 '.repeat(990)}`));
    const r = parsearDesgloseTextoPdf(`01/08/2026 10:00 CASETA NORTE   $ 100.00\n01/08/2026 ${'x'.repeat(5_000)} 5.00`);
    expect(r).toMatchObject({ ok: true, lineas: [{ caseta: 'CASETA NORTE', monto: 100, hora: '10:00:00' }] });
    expect(r.ok && r.avisos.join(' ')).toMatch(/1 renglones del PDF/);
  });

  it('un PDF de megas con blancos dentro del renglón se lee en tiempo lineal', () => {
    const tab = '\t';
    const renglones = [`01/08/2026${' '.repeat(990)}x${' '.repeat(900)}`, `01/08/2026 10:00${`${tab} `.repeat(900)}`, `01/08/2026 ${'a  '.repeat(600)}`, `01/08/2026 ${'$ '.repeat(900)}`];
    for (const x of renglones) enTiempo(() => parsearDesgloseTextoPdf(`${x}\n`.repeat(Math.floor(2_000_000 / x.length))));
  }, 30_000);

  it.each([
    ['01/08/2026 10:00:05 CASETA NORTE $1,234.50', { fecha: '01/08/2026', caseta: 'CASETA NORTE', monto: 1234.5, hora: '10:00:05' }],
    ['01/08/2026 PLAZA 2 SUR   89.00', { caseta: 'PLAZA 2 SUR', monto: 89 }],
  ])('el renglón legítimo «%s» conserva sus datos', (texto, esperado) => {
    const r = parsearDesgloseTextoPdf(texto);
    const { fecha: _f, ...resto } = esperado as { fecha?: string };
    expect(r.ok && r.lineas[0]).toMatchObject(resto);
  });

  it('un archivo cortado en el tope de lectura se rechaza aunque quepan sus líneas; si solo sobraban filas vacías, entra', async () => {
    const cab = `${ENC.join(',')}\n01/08/2026,N,1.00,T\n`;
    const sigue = await parsearArchivoDesglose('a.csv', Buffer.from(cab + 'nota,,,\n'.repeat(62_000) + '02/08/2026,SUR,5.00,T\n'));
    expect(sigue).toMatchObject({ ok: false, motivo: expect.stringMatching(/más de 61000 filas.*Pártelo/) });
    const vacias = await parsearArchivoDesglose('b.csv', Buffer.from(cab + ',,,\n'.repeat(62_000)));
    expect(vacias.ok && vacias.lineas).toHaveLength(1);
  }, 30_000);

  it('pasado su plazo, el archivo se interrumpe con un error propio (reintento), no como formato ilegible', async () => {
    const h = XLSX.utils.aoa_to_sheet([ENC, ...Array.from({ length: 1_500 }, () => ['01/08/2026', 'N', 1, 'T'])]);
    const l = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(l, h, 'A');
    await expect(parsearArchivoDesglose('a.xlsx', XLSX.write(l, { type: 'buffer' }), { venceEn: Date.now() - 1 })).rejects.toBeInstanceOf(PlazoDeArchivoAgotado);
  });
});

describe('cruce y catálogos: el costo no crece con el producto', () => {
  it('miles de líneas ambiguas iguales guardan pocos candidatos y el total', () => {
    const gastos = Array.from({ length: 3_000 }, (_, i) => ({ id: `g${i}`, viajeId: `v${i}`, monto: 100, fecha: '2026-08-01' }));
    const lineas = Array.from({ length: 20_000 }, () => ({ fecha: '2026-08-01', monto: 100 }));
    const r = enTiempo(() => cruzarLineasDesglose(lineas, gastos));
    expect(r).toHaveLength(20_000);
    expect(r[19_999].detalle).toMatchObject({ motivo: 'ambigua_monto_exacto', candidatos_total: 3_000 });
    expect((r[0].detalle as { candidatos: unknown[] }).candidatos).toHaveLength(10);
  });

  it('miles de líneas contra miles de gastos del mismo día con importes distintos', () => {
    const gastos = Array.from({ length: 10_000 }, (_, i) => ({ id: `g${i}`, viajeId: `v${i}`, monto: 100 + i * 3, fecha: '2026-08-01' }));
    const lineas = Array.from({ length: 60_000 }, (_, i) => ({ fecha: '2026-08-01', monto: 101.5 + (i % 10_000) * 3 }));
    const r = enTiempo(() => cruzarLineasDesglose(lineas, gastos));
    expect(r.every((x) => x.estatus !== 'cuadra')).toBe(true);
    const cuadran = enTiempo(() => cruzarLineasDesglose(gastos.map((g) => ({ fecha: g.fecha, monto: g.monto })), gastos));
    expect(cuadran.map((x) => x.gastoId)).toEqual(gastos.map((g) => g.id));
  });
  it('el cruce respeta el plazo del archivo', () => {
    const lineas = Array.from({ length: 1_000 }, () => ({ fecha: '2026-08-01', monto: 1 }));
    expect(() => cruzarLineasDesglose(lineas, [], new Set(), () => { throw new PlazoDeArchivoAgotado(); })).toThrow(PlazoDeArchivoAgotado);
  });
  it('un nombre que contiene cientos de casetas queda ambiguo con pocas candidatas', () => {
    const comunes = Array.from({ length: 5_000 }, (_, i) => ({ id: `k${i}`, nombre: `K${i}`, nombreNorm: `k ${i}`, alias: ['plaza comun'], lat: null, lng: null, radioM: 300 }));
    const resolver = crearResolutorCasetas(comunes);
    const r = enTiempo(() => { let u; for (let i = 0; i < 20_000; i++) u = resolver(`plaza comun ${i}x`); return u; });
    expect(r).toMatchObject({ tipo: 'ambigua' });
    expect((r as unknown as { candidatas: unknown[] }).candidatas.length).toBeLessThanOrEqual(20);
  });

  const catalogo = Array.from({ length: 5_000 }, (_, i) => ({
    id: `c${i}`, nombre: `Caseta ${i}`, nombreNorm: `caseta numero ${i}`, alias: Array.from({ length: 10 }, (_v, k) => `Álias común ${i} ${k}`), lat: null, lng: null, radioM: 300,
  }));
  it('resolver 60,000 nombres contra 5,000 casetas con alias', () => {
    const resolver = crearResolutorCasetas(catalogo);
    enTiempo(() => { for (let i = 0; i < 60_000; i++) resolver(`plaza caseta numero ${i % 7_000} sentido ${i}`); });
    expect(resolver('plaza caseta numero 12 sentido norte')).toMatchObject({ tipo: 'unica', por: 'contiene', caseta: { id: 'c12' } });
    expect(resolver('alias comun 7 3')).toMatchObject({ tipo: 'unica', por: 'alias', caseta: { id: 'c7' } });
  });
  it('los datos faltantes indexan el tarifario', () => {
    const tarifas = catalogo.flatMap((c) => [1, 2].map((clase) => ({ casetaNorm: c.nombreNorm, clase, vigenteDesde: '2026-01-01', vigenteHasta: null })));
    const datos = Array.from({ length: 60_000 }, (_, i) => ({ indice: i, fecha: '2026-08-01', caseta: `caseta numero ${i % 6_000}`, tag: null, clase: 1, unidadArchivo: null, unidadId: null }));
    const r = enTiempo(() => calcularDatosFaltantes({ tags: { ok: true, datos: [] }, casetas: { ok: true, datos: catalogo.map((c) => ({ ...c, activa: true })) }, tarifas: { ok: true, datos: tarifas }, lineas: { ok: true, datos } } as never, 1));
    expect(r.filas.find((f) => f.id === 'cruce_sin_tarifa')).toMatchObject({ casos: 10_000 });
  });
  it('un alias más largo que un nombre no se guarda', () => {
    const r = parsearCasetasMatriz([['nombre', 'alias'], ['Norte', `Norte vieja|${'x'.repeat(500)}`]]);
    expect(r.casetas[0].alias).toEqual(['Norte vieja']);
  });
});
