import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { detectarFormatoLibro, leerLibroSeguro, LibroRechazado, textoCsvSeguro, type MotivoLibroRechazado, type OpcionesLibroSeguro } from './libro_seguro';
import { bytesDe, celdaNumero, celdaTexto, ceros, libroXlsxMinimoConHoja, zipArtesanal } from '../likida/importacion/zip_artesanal.test.util';

const MATRIZ = [['Unidad', 'Operación', 'Monto'], ['ECO-1', 'Peñón', 1200.5], ['ECO-2', 'Mérida', 80]];
const escrito = (bookType: XLSX.BookType, matriz: unknown[][] = MATRIZ): Buffer => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(matriz), 'Datos');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType }) as Uint8Array);
};
const filas = (b: Uint8Array | ArrayBuffer, o?: OpcionesLibroSeguro): unknown[][] => {
  const { libro } = leerLibroSeguro(b, o);
  return XLSX.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { header: 1, raw: true });
};
const motivo = (b: Uint8Array, o?: OpcionesLibroSeguro): MotivoLibroRechazado => {
  const antes = performance.now();
  try { leerLibroSeguro(b, o); } catch (e) {
    expect(e).toBeInstanceOf(LibroRechazado);
    expect(performance.now() - antes).toBeLessThan(5_000);
    return (e as LibroRechazado).motivo;
  }
  throw new Error('se esperaba un rechazo');
};
const ods = (contenido: string): Uint8Array => zipArtesanal([
  { nombre: 'mimetype', datos: bytesDe('application/vnd.oasis.opendocument.spreadsheet'), metodo: 0 },
  { nombre: 'META-INF/manifest.xml', datos: bytesDe('<?xml version="1.0"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/></manifest:manifest>') },
  { nombre: 'styles.xml', datos: bytesDe('<?xml version="1.0"?><office:document-styles xmlns:office="o"/>') },
  { nombre: 'content.xml', datos: bytesDe(`<?xml version="1.0"?><office:document-content xmlns:office="o" xmlns:table="t" xmlns:text="x"><office:body><office:spreadsheet><table:table table:name="Hoja1">${contenido}</table:table></office:spreadsheet></office:body></office:document-content>`) },
]);
const celdaOds = (v: string, extra = ''): string => `<table:table-cell office:value-type="string"${extra}><text:p>${v}</text:p></table:table-cell>`;

describe('leerLibroSeguro: archivos legítimos', () => {
  it.each([['xlsx', 'xlsx'], ['biff8', 'xls'], ['ods', 'ods']] as const)('%s se lee con acentos y números', (tipo, formato) => {
    const b = escrito(tipo);
    expect(detectarFormatoLibro(b)).toBe(formato);
    expect(filas(b)).toEqual(MATRIZ);
  });

  it.each(['biff5', 'biff2'] as const)('un .xls viejo (%s) se lee', (tipo) => {
    const matriz = [['Unidad', 'Monto'], ['ECO-1', 1200.5]]; // sin acentos: el ESCRITOR de la librería no los guarda en estos formatos
    expect(detectarFormatoLibro(escrito(tipo, matriz))).toBe('xls');
    expect(filas(escrito(tipo, matriz))).toEqual(matriz);
  });

  it('acepta ArrayBuffer y vistas con desplazamiento', () => {
    const b = escrito('xlsx');
    const grande = new Uint8Array(b.length + 7); grande.set(b, 7);
    expect(filas(grande.subarray(7))).toEqual(MATRIZ);
    expect(filas(new Uint8Array(b).buffer)).toEqual(MATRIZ);
  });

  const csv = 'Unidad;Operación;Monto\r\nECO-1;"Peñón; norte";1200\r\n';
  const esperado = [['Unidad', 'Operación', 'Monto'], ['ECO-1', 'Peñón; norte', 1200]];
  it.each([
    ['UTF-8 sin BOM', Buffer.from(csv, 'utf8')],
    ['UTF-8 con BOM', Buffer.from(`\ufeff${csv}`, 'utf8')],
    ['Windows-1252', Buffer.from(csv, 'latin1')],
    ['UTF-16 con BOM', Buffer.from(`\ufeff${csv}`, 'utf16le')],
    ['sep=;', Buffer.from(`sep=;\r\n${csv}`, 'utf8')],
  ])('CSV %s con punto y coma', (_, b) => {
    expect(detectarFormatoLibro(b)).toBe('csv');
    expect(filas(b)).toEqual(esperado);
  });

  it('un CSV cuyo primer encabezado es ID o TABLA sigue siendo un CSV', () => {
    expect(filas(Buffer.from('ID;Placa\nC;ABC123\nB;XYZ\n'))).toEqual([['ID', 'Placa'], ['C', 'ABC123'], ['B', 'XYZ']]);
    expect(filas(Buffer.from('ID,Placa\n1,ABC\n'))).toEqual([['ID', 'Placa'], [1, 'ABC']]);
    expect(filas(Buffer.from('TABLA,Monto\nx,1\n'))).toEqual([['TABLA', 'Monto'], ['x', 1]]);
  });

  it('raw deja el CSV como texto y una comilla suelta no se traga el resto', () => {
    expect(filas(Buffer.from('cp,medida\n01000,tubo 5" x 2\n02000,b\n'), { raw: true })).toEqual([['cp', 'medida'], ['01000', 'tubo 5" x 2'], ['02000', 'b']]);
  });

  it('las opciones de lectura llegan a la librería: hojas, filas y fechas', () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['a'], ['b'], ['c']]), 'Uno');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[new Date(Date.UTC(2026, 0, 2))]], { cellDates: true }), 'Dos');
    const b = Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Uint8Array);
    const uno = leerLibroSeguro(b, { sheets: 0, sheetRows: 2 }).libro;
    expect(uno.SheetNames).toEqual(['Uno', 'Dos']);
    expect(uno.Sheets.Uno['!fullref']).toBe('A1:A3');
    expect(uno.Sheets.Dos).toBeUndefined();
    expect(leerLibroSeguro(b, { cellDates: true, cellStyles: true }).libro.Sheets.Dos.A1.v).toBeInstanceOf(Date);
  });

  it('un ODS de LibreOffice, con relleno vacío repetido hasta el final de la hoja, se lee', () => {
    const b = ods(`<table:table-column table:number-columns-repeated="16384"/><table:table-row>${celdaOds('a')}${celdaOds('b', ' table:number-columns-repeated="2"')}${celdaOds('c')}<table:table-cell table:number-columns-repeated="16380"/></table:table-row><table:table-row table:number-rows-repeated="1048575"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>`);
    expect(filas(b)).toEqual([['a', 'b', 'b', 'c']]);
  });

  it('una referencia declarada de más se recorta a lo presente', () => {
    const b = libroXlsxMinimoConHoja(`<dimension ref="A1:XFD1048576"/><sheetData><row r="1">${celdaTexto('A1', 'x')}${celdaNumero('B1', 2)}</row></sheetData>`);
    expect(leerLibroSeguro(b).libro.Sheets.Hoja1['!ref']).toBe('A1:B1');
    expect(leerLibroSeguro(b, { rango: 'sin_tocar' }).libro.Sheets.Hoja1['!ref']).toBe('A1:XFD1048576');
  });

  it('ligas normales y de columna entera siguen entrando', () => {
    const b = libroXlsxMinimoConHoja(`<sheetData><row r="1">${celdaTexto('A1', 'x')}</row></sheetData><hyperlinks><hyperlink ref="A1:A5000" location="Hoja1!A1"/></hyperlinks>`);
    expect(filas(b)[0]).toEqual(['x']);
  });
});

describe('leerLibroSeguro: formatos que no se aceptan, aunque vengan como .csv o .xls', () => {
  it.each(['sylk', 'dif', 'html', 'xlml', 'rtf', 'dbf', 'wk1', 'wk3', 'eth', 'xlsb', 'fods'] as const)('%s', (tipo) => {
    expect(motivo(escrito(tipo as XLSX.BookType))).toBe('formato_no_admitido');
  });

  it.each([
    ['SYLK con BOM', Buffer.from('\ufeffID;PWXL;N;E\r\nC;Y1;X1;K"a"\r\nE\r\n')],
    ['HTML en UTF-16', Buffer.from('\ufeff  <table><tr><td>1</td></tr></table>', 'utf16le')],
    ['un binario cualquiera', Buffer.from([1, 2, 3, 0, 5, 6, 7, 0, 9, 1, 2, 3])],
    ['un PDF', Buffer.from('%PDF-1.4\n1 0 obj')],
  ])('%s', (_, b) => { expect(motivo(b)).toBe('formato_no_admitido'); });

  it('un zip con otro libro dentro, o sin libro', () => {
    expect(motivo(zipArtesanal([{ nombre: 'x/Index.zip', datos: escrito('xlsx') }]))).toBe('formato_no_admitido');
    expect(motivo(zipArtesanal([{ nombre: 'word/document.xml', datos: bytesDe('<w/>') }]))).toBe('formato_no_admitido');
  });

  it('el llamador puede aceptar menos formatos', () => {
    expect(motivo(escrito('ods'), { formatos: ['xlsx', 'csv'] })).toBe('formato_no_admitido');
  });
});

describe('leerLibroSeguro: archivos chicos que piden demasiado', () => {
  it.each([
    ['filas y columnas repetidas', `<table:table-row table:number-rows-repeated="1000000">${celdaOds('x', ' table:number-columns-repeated="16000"')}</table:table-row>`],
    ['columnas repetidas', `<table:table-row>${celdaOds('x', ' table:number-columns-repeated="1000000000"')}</table:table-row>`],
    ['el atributo con otro prefijo y notación', `<table:table-row z:number-rows-repeated="1e9">${celdaOds('x')}</table:table-row>`],
    ['la etiqueta partida por un comentario', `<table:table-row table:number-<!-- -->rows-repeated="900000000">${celdaOds('x')}</table:table-row>`],
    ['espacios repetidos', `<table:table-row>${celdaOds('<text:s text:c="900000000"/>')}</table:table-row>`],
  ])('ODS: %s', (_, xml) => {
    expect(motivo(ods(xml))).toBe('rango_desmedido');
    expect(motivo(ods(xml), { sheetRows: 5 })).toBe('rango_desmedido');
  });

  it('xlsx: una liga sobre la hoja entera', () => {
    expect(motivo(libroXlsxMinimoConHoja('<sheetData/><hyperlinks><hyperlink ref="A1:XFD1048576"/></hyperlinks>'))).toBe('rango_desmedido');
  });

  it('xlsx: columnas con formato sin fin (solo si se piden estilos)', () => {
    const b = libroXlsxMinimoConHoja('<cols><col min="1" max="4000000000" width="9"/></cols><sheetData/>');
    expect(motivo(b, { cellStyles: true })).toBe('rango_desmedido');
  });

  it('xlsx: demasiadas celdas, combinaciones o texto', () => {
    const muchas = libroXlsxMinimoConHoja(`<sheetData><row r="1">${'<c/>'.repeat(300)}</row></sheetData>`);
    expect(motivo(muchas, { limites: { maxCeldas: 200 } })).toBe('demasiadas_celdas');
    const unidas = libroXlsxMinimoConHoja(`<sheetData/><mergeCells>${'<mergeCell ref="A1:B2"/>'.repeat(20)}</mergeCells>`);
    expect(motivo(unidas, { limites: { maxCombinaciones: 10 } })).toBe('rango_desmedido');
    const larga = libroXlsxMinimoConHoja(`<sheetData><row r="1">${celdaTexto('A1', 'x'.repeat(5_000))}</row></sheetData>`);
    expect(motivo(larga, { limites: { maxCaracteresCelda: 1_000 } })).toBe('texto_desmedido');
    const repetida = escrito('xlsx', Array.from({ length: 50 }, () => ['x'.repeat(100)]));
    expect(motivo(repetida, { limites: { maxCaracteresTotal: 1_000 } })).toBe('texto_desmedido');
  });

  it('xlsx: varias hojas sobre la misma parte', () => {
    const parte = (nombre: string, xml: string) => ({ nombre, datos: bytesDe(xml) });
    const ns = 'http://schemas.openxmlformats.org/';
    const b = zipArtesanal([
      parte('[Content_Types].xml', `<Types xmlns="${ns}package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`),
      parte('xl/workbook.xml', `<workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="r"><sheets><sheet name="A" sheetId="1" r:id="rId1"/><sheet name="B" sheetId="2" r:id="rId2"/></sheets></workbook>`),
      parte('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${ns}officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/./sheet1.xml"/></Relationships>`),
      parte('xl/worksheets/sheet1.xml', `<worksheet xmlns="${ns}spreadsheetml/2006/main"><sheetData/></worksheet>`),
    ]);
    expect(motivo(b)).toBe('rango_desmedido');
  });

  it('xls: rangos de liga y combinaciones que no caben en su registro', () => {
    const registro = (tipo: number, datos: number[]): number[] => [tipo & 255, tipo >> 8, datos.length & 255, datos.length >> 8, ...datos];
    const bof = registro(0x0809, [0, 6, 0x10, 0, 0, 0, 0, 0]);
    const liga = registro(0x01b8, [0, 0, 255, 255, 0, 0, 255, 255, ...Array<number>(24).fill(0)]);
    expect(motivo(Uint8Array.from([...bof, ...liga]))).toBe('rango_desmedido');
    expect(motivo(Uint8Array.from([...bof, ...registro(0x00e5, [255, 255])]))).toBe('corrupto');
  });

  it('zip que se infla de más, archivo pesado y archivo vacío', () => {
    expect(motivo(zipArtesanal([{ nombre: 'xl/workbook.xml', datos: ceros(3 * 1024 * 1024) }]))).toBe('comprimido_grande');
    expect(motivo(Buffer.alloc(2_000, 65), { limites: { maxBytes: 1_000 } })).toBe('archivo_grande');
    expect(motivo(Buffer.alloc(0))).toBe('corrupto');
  });

  it('CSV: columnas, filas y celdas; con sheetRows las filas se cortan sin rechazar', () => {
    expect(motivo(Buffer.from(','.repeat(20_000)))).toBe('demasiadas_columnas');
    const b = Buffer.from('a,b\n'.repeat(1_000));
    expect(motivo(b, { limites: { maxFilas: 100 } })).toBe('demasiadas_filas');
    expect(motivo(b, { limites: { maxCeldas: 100 } })).toBe('demasiadas_celdas');
    expect(filas(b, { sheetRows: 10, limites: { maxFilas: 100 } })).toHaveLength(10);
  });
});

describe('textoCsvSeguro', () => {
  it('entrega el texto sin BOM y rechaza un Excel o un exceso', () => {
    expect(textoCsvSeguro(Buffer.from('caseta;monto\nPeñón;189,50', 'latin1'))).toBe('caseta;monto\nPeñón;189,50');
    expect(() => textoCsvSeguro(escrito('xlsx'))).toThrow(LibroRechazado);
    expect(() => textoCsvSeguro(Buffer.from('a\n'.repeat(50)), { maxFilas: 10 })).toThrow(/demasiadas filas/);
  });
});
