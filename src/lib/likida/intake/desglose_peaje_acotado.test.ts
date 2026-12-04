import { describe, it, expect, vi, afterEach } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { libroXlsxMinimoConHoja, celdaTexto, celdaNumero, zipArtesanal, ceros } from '../importacion/zip_artesanal.test.util';
import { MAX_PARTE_BYTES } from '../importacion/zip_seguro';
import { COLUMNAS_MAX_LECTURA } from '../importacion/archivo';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('el lector no toca la base'); } }));

// El lector de PDF se sustituye: aquí solo importa cómo `parsearArchivoDesglose` traduce lo que el lector dice.
const lector = vi.hoisted(() => ({ leer: vi.fn() }));
vi.mock('./archivo', async (orig) => ({ ...((await orig()) as Record<string, unknown>), leerArchivoUniversal: (...a: unknown[]) => lector.leer(...a) }));

const { parsearArchivoDesglose, TOPE_LECTURA_HOJA_DESGLOSE } = await import('./desglose_peaje');
const { ArchivoDemasiadoGrande } = await import('./archivo');

afterEach(() => { vi.restoreAllMocks(); lector.leer.mockReset(); });

const hojaConEncabezado = (extra = ''): string => `<sheetData><row r="1">${celdaTexto('A1', 'Fecha')}${celdaTexto('B1', 'Caseta')}${celdaTexto('C1', 'Importe')}${celdaTexto('D1', 'TAG')}${extra}</row>`
  + `<row r="2">${celdaTexto('A2', '2026-08-05')}${celdaTexto('B2', 'Caseta Norte')}${celdaNumero('C2', 189.5)}${celdaTexto('D2', 'IMDM1')}</row>`
  + `<row r="3">${celdaTexto('A3', '2026-08-06')}${celdaTexto('B3', 'Caseta Sur')}${celdaNumero('C3', 250)}${celdaTexto('D3', 'IMDM2')}</row></sheetData>`;

// F46: el cron de peajes lee el desglose de CUALQUIER flota con este lector: una sola bomba agotaba a todas.
describe('parsearArchivoDesglose · F46 la bomba de descompresión se rechaza antes de que SheetJS la infle', () => {
  const bomba = deflateRawSync(ceros(MAX_PARTE_BYTES + 1024 * 1024));
  const miente = { nombre: 'xl/worksheets/sheet1.xml', crudo: bomba, tamanoCentral: 10, tamanoLocal: 10 };

  it('una parte que declara 10 bytes y se infla por encima del tope: motivo de descompresión y nada se lee', async () => {
    const r = await parsearArchivoDesglose('bomba.xlsx', Buffer.from(zipArtesanal([miente])));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/descomprimir/);
  });

  it('con la firma PK\\x01\\x02 (SheetJS la abre como zip; la guarda de antes no) también', async () => {
    const r = await parsearArchivoDesglose('bomba.xlsx', Buffer.from(zipArtesanal([miente], { prefijo: Uint8Array.of(0x50, 0x4b, 0x01, 0x02) })));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/descomprimir/);
  });

  it('un libro sano se lee igual que siempre', async () => {
    const r = await parsearArchivoDesglose('ok.xlsx', Buffer.from(libroXlsxMinimoConHoja(`<dimension ref="A1:D3"/>${hojaConEncabezado()}`)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.lineas.map((l) => l.monto)).toEqual([189.5, 250]);
  });
});

// F8: `sheetRows` corta las FILAS, no el ancho: dos celdas sueltas (XFD1 y una lejana) declaran un rectángulo de miles de millones
// de celdas y `sheet_to_json({ defval: '' })` lo materializaba entero.
describe('parsearArchivoDesglose · F8 el rectángulo de la hoja se acota antes de materializarlo', () => {
  it('datos reales más allá de la columna tope: se rechaza con un motivo claro, sin materializar la hoja', async () => {
    // El convertidor se sustituye por uno que no materializa nada: si el lector se regresara y lo llamara con el rectángulo completo
    // (miles de millones de celdas), esta prueba fallaría en vez de tumbar el proceso.
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const hoja = `<dimension ref="A1:XFD40000"/>${hojaConEncabezado(celdaTexto('XFD1', 'lejos'))}`;
    const r = await parsearArchivoDesglose('disperso.xlsx', Buffer.from(libroXlsxMinimoConHoja(hoja)));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.motivo).toMatch(/columna/i);
      expect(r.motivo).toContain(String(COLUMNAS_MAX_LECTURA));
    }
    expect(convertir).not.toHaveBeenCalled();
  });

  it('un rectángulo declarado gigante pero con datos solo en las primeras columnas se pide recortado a las celdas presentes, sin perder nada', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    // 59 999 filas declaradas: por debajo de `sheetRows` (TOPE_LECTURA_HOJA_DESGLOSE), así que la librería NO recorta el rectángulo.
    const hoja = `<dimension ref="A1:XFD${TOPE_LECTURA_HOJA_DESGLOSE - 1}"/>${hojaConEncabezado()}`;
    await parsearArchivoDesglose('declarado.xlsx', Buffer.from(libroXlsxMinimoConHoja(hoja)));
    expect(convertir).toHaveBeenCalledTimes(1);
    const { range } = convertir.mock.calls[0][1] as { range?: { s: { r: number; c: number }; e: { r: number; c: number } } };
    expect(range?.s).toEqual({ r: 0, c: 0 });
    // El ancho se topa en COLUMNAS_MAX_LECTURA (200) y el área que queda (59,999 × 200 = 12 M de celdas) pasa del presupuesto (T3): se pide
    // solo hasta la última fila y columna con celda (A1:D3). Antes de T3 esto era `{ r: TOPE_LECTURA_HOJA_DESGLOSE - 2, c: COLUMNAS_MAX_LECTURA - 1 }`.
    expect(range?.e).toEqual({ r: 2, c: 3 });
    expect(range?.e.c).toBeLessThan(COLUMNAS_MAX_LECTURA);
  });

  // T1: `acotarRangoHoja` solo entendía columnas de 1-3 letras: una `!ref` como `A1:ZZZZ20` daba null y se leía SIN rectángulo
  // (20 × 475,254 celdas: 2.3 s y +613 MB para un archivo de 1.5 KB).
  it('una dimensión con columnas de más de 3 letras (A1:ZZZZ20) también se pide con el ancho de un desglose (T1)', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    await parsearArchivoDesglose('ancho.xlsx', Buffer.from(libroXlsxMinimoConHoja(`<dimension ref="A1:ZZZZ20"/>${hojaConEncabezado()}`)));
    expect(convertir).toHaveBeenCalledTimes(1);
    const { range } = convertir.mock.calls[0][1] as { range?: { s: { r: number; c: number }; e: { r: number; c: number } } };
    expect(range?.e.c).toBe(COLUMNAS_MAX_LECTURA - 1);
  });

  it('datos reales en una columna de 4 letras (ZZZZ1) se rechazan igual que los de XFD1 (T1: antes pasaban sin acotar)', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const hoja = `<dimension ref="A1:ZZZZ20"/>${hojaConEncabezado(celdaTexto('ZZZZ1', 'lejos'))}`;
    const r = await parsearArchivoDesglose('lejos.xlsx', Buffer.from(libroXlsxMinimoConHoja(hoja)));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/columna/i);
    expect(convertir).not.toHaveBeenCalled();
  });

  // T1: una `!ref` que EXISTE y no se puede interpretar jamás es «sin límite». Una celda sin letras («basura1») deja la `!ref` `1:A1`.
  it('una hoja cuya dimensión no se puede interpretar se rechaza con un mensaje controlado: no se lee sin límite (T1)', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const hoja = `<sheetData><row r="1">${celdaTexto('basura1', 'x')}</row></sheetData>`;
    const r = await parsearArchivoDesglose('ilegible.xlsx', Buffer.from(libroXlsxMinimoConHoja(hoja)));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/No pude abrir el archivo/);
    expect(convertir).not.toHaveBeenCalled();
  });

  it('una hoja sin dimensión ni celdas se rechaza con un motivo controlado y no lanza (T1)', async () => {
    const r = await parsearArchivoDesglose('vacia.xlsx', Buffer.from(libroXlsxMinimoConHoja('<sheetData/>')));
    expect(r.ok).toBe(false);
  });

  // T3: con el ancho topado queda el ÁREA. `A1:GR59999` cabe en el ancho (200 columnas) pero declara 12 M de celdas para una hoja de 3 filas.
  it('una dimensión enorme con datos solo en A1:D3 se materializa del tamaño de esas celdas y se lee igual (T3)', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json'); // pasa a la librería real: se mira la matriz que devolvió
    const hoja = `<dimension ref="A1:GR${TOPE_LECTURA_HOJA_DESGLOSE - 1}"/>${hojaConEncabezado()}`;
    const r = await parsearArchivoDesglose('gigante.xlsx', Buffer.from(libroXlsxMinimoConHoja(hoja)));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.lineas.map((l) => l.monto)).toEqual([189.5, 250]);
    expect(convertir).toHaveBeenCalledTimes(1);
    const filas = convertir.mock.results[0].value as unknown[][];
    expect(filas).toHaveLength(3);
    expect(Math.max(...filas.map((f) => f.length))).toBe(4);
  });

  // T3 (resto): la envolvente no ayuda cuando las dos celdas están lejos. `A1` y `GR60000` (1.5 KB) declaran 12 M de celdas y costaban 2.9 s y
  // +600 MB como antes del recorte: una envolvente de más de 4 M de celdas se rechaza y se dice qué corregir (P3: no es un archivo dañado).
  it('dos celdas lejanas (A1 y GR60000) se rechazan diciendo qué corregir, sin materializar la hoja (T3, P3)', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const hoja = `<sheetData><row r="1">${celdaTexto('A1', 'Fecha')}</row><row r="60000">${celdaTexto('GR60000', 'lejos')}</row></sheetData>`;
    const r = await parsearArchivoDesglose('dos-celdas.xlsx', Buffer.from(libroXlsxMinimoConHoja(hoja)));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.motivo).toMatch(/filas y columnas sobrantes/);
      expect(r.motivo).toMatch(/CSV/);
      expect(r.motivo).not.toMatch(/dañado|contraseña/);
    }
    expect(convertir).not.toHaveBeenCalled();
  });

  it('con más del 1 % de celdas también: dos columnas llenas y una celda suelta en GR no se materializan (P3)', async () => {
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => []);
    const filas = Array.from({ length: 20_500 }, (_, i) => `<row r="${i + 1}">${celdaNumero(`A${i + 1}`, Math.sin(i + 1))}${celdaNumero(`B${i + 1}`, Math.cos(i + 1))}${i === 0 ? celdaTexto('GR1', 'suelta') : ''}</row>`);
    const r = await parsearArchivoDesglose('suelta.xlsx', Buffer.from(libroXlsxMinimoConHoja(`<sheetData>${filas.join('')}</sheetData>`)));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/filas y columnas sobrantes/);
    expect(convertir).not.toHaveBeenCalled();
  });

  it('un desglose normal de 20,000 líneas se lee completo y con los mismos montos: su rectángulo cabe en el presupuesto y no se toca (T3)', async () => {
    const aoa: Array<Array<string | number>> = [['Fecha', 'Caseta', 'Importe', 'TAG']];
    for (let i = 0; i < 20_000; i++) aoa.push(['2026-08-05', `Caseta ${i % 7}`, 100 + (i % 50), `IMDM${i % 30}`]);
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(aoa), 'Hoja1');
    const convertir = vi.spyOn(XLSX.utils, 'sheet_to_json');
    const r = await parsearArchivoDesglose('grande.xlsx', Buffer.from(XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' })));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lineas).toHaveLength(20_000);
    expect(r.lineas[0]).toMatchObject({ caseta: 'Caseta 0', monto: 100, tag: 'IMDM0' });
    expect(r.lineas[19_999]).toMatchObject({ caseta: 'Caseta 0', monto: 149, tag: 'IMDM19' }); // i = 19,999: 19,999 % 7 = 0, % 50 = 49, % 30 = 19
    const { range } = convertir.mock.calls[0][1] as { range?: { e: { r: number; c: number } } };
    expect(range?.e).toEqual({ r: 20_000, c: 3 }); // el rectángulo del libro, sin recortar
  });

  it('un rectángulo chico se lee EXACTAMENTE igual: mismas líneas, mismos montos', async () => {
    const r = await parsearArchivoDesglose('chico.xlsx', Buffer.from(libroXlsxMinimoConHoja(`<dimension ref="A1:D3"/>${hojaConEncabezado()}`)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.lineas).toHaveLength(2);
    expect(r.lineas[0]).toMatchObject({ fecha: '2026-08-05', caseta: 'Caseta Norte', monto: 189.5, tag: 'IMDM1' });
    expect(r.lineas[1]).toMatchObject({ fecha: '2026-08-06', caseta: 'Caseta Sur', monto: 250, tag: 'IMDM2' });
  });
});

// F40: lo que el lector de PDF corta (peso o tiempo) se le explica a quien subió el desglose, en vez del «no pude leer el PDF» de un daño.
describe('parsearArchivoDesglose · F40 un PDF que el lector corta se explica', () => {
  it('un PDF demasiado pesado o que tarda de más: dice que es muy pesado y pide el Excel o el CSV', async () => {
    lector.leer.mockRejectedValueOnce(new ArchivoDemasiadoGrande('el PDF tardó demasiado en leerse', 'pdf'));
    const r = await parsearArchivoDesglose('estado.pdf', Buffer.from('%PDF-1.4 relleno'));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toMatch(/PDF/);
    expect(r.motivo).toMatch(/demasiado (pesado|grande)/i);
    expect(r.motivo).toMatch(/Excel o CSV/);
    expect(r.motivo).not.toMatch(/dañado/i);
  });

  it('un fallo cualquiera del analizador sigue diciendo que no se pudo leer (sin cambios)', async () => {
    lector.leer.mockRejectedValueOnce(new Error('Invalid PDF structure.'));
    const r = await parsearArchivoDesglose('roto.pdf', Buffer.from('%PDF-1.4 relleno'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/No pude leer el PDF/);
  });
});
