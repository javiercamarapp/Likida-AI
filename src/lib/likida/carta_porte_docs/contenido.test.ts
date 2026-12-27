import { describe, it, expect, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { deflateSync } from 'node:zlib';
import { detectarFormato, prepararContenido, MAX_BYTES_DOC, MAX_BYTES_LIBRO_INFLADO, MAX_COLUMNAS, MAX_FILAS_HOJA, MAX_HOJAS } from './contenido';
import { libroXlsxMinimoConHoja, celdaTexto } from '../importacion/zip_artesanal.test.util';
import { extraerCartaPorteXml } from './xml_ccp';
import {
  csvAtlas, correoTexto, defectuosos, emlConAsunto, excelAtlas, fotoRemision, pdfBoreal, pdfEscaneado, xmlCartaPorte, xmlPropio, RFC,
} from './documentos_sinteticos.fixture';

async function leer(bytes: Uint8Array) {
  const d = detectarFormato(bytes);
  if (!d.ok) throw new Error(`rechazado: ${d.motivo}`);
  return { d, c: await prepararContenido(bytes, d.clase) };
}

describe('detectarFormato: por los bytes, no por la extensión', () => {
  it('reconoce los siete formatos', async () => {
    expect(detectarFormato(await pdfBoreal())).toMatchObject({ ok: true, clase: 'pdf' });
    expect(detectarFormato(await fotoRemision())).toMatchObject({ ok: true, clase: 'imagen', mime: 'image/png' });
    expect(detectarFormato(excelAtlas())).toMatchObject({ ok: true, clase: 'excel' });
    expect(detectarFormato(csvAtlas())).toMatchObject({ ok: true, clase: 'csv' });
    expect(detectarFormato(Buffer.from(xmlCartaPorte()))).toMatchObject({ ok: true, clase: 'xml' });
    expect(detectarFormato(Buffer.from(emlConAsunto(correoTexto())))).toMatchObject({ ok: true, clase: 'correo' });
    expect(detectarFormato(Buffer.from(correoTexto()))).toMatchObject({ ok: true, clase: 'correo' });
  });

  it('el cuerpo HTML de un correo es correo, no XML', () => {
    expect(detectarFormato(Buffer.from('<html><body><p>Folio: 1</p><p>Peso: 1000 kg</p></body></html>'))).toMatchObject({ ok: true, clase: 'correo', mime: 'text/html' });
  });

  it.each([
    ['archivo vacío', defectuosos.vacio, /vacío/],
    ['ejecutable renombrado', defectuosos.ejecutable, /no es un documento de embarque/],
    ['binario desconocido', defectuosos.binarioRaro, /No reconocí el formato/],
  ])('rechaza: %s', (_n, bytes, re) => {
    const d = detectarFormato(bytes);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.motivo).toMatch(re);
  });

  it('un zip que NO es Excel (docx, zip genérico) se rechaza con un motivo claro', () => {
    const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml'), Buffer.alloc(100, 1)]);
    const d = detectarFormato(zip);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.motivo).toMatch(/no es Excel/);
  });

  it('HEIC se rechaza diciendo cómo mandarlo', () => {
    const heic = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypheic'), Buffer.alloc(40)]);
    const d = detectarFormato(heic);
    expect(d.ok).toBe(false);
    if (!d.ok) expect(d.motivo).toMatch(/HEIC/);
  });

  it('el tope de tamaño se aplica antes de leer nada', () => {
    const d = detectarFormato(new Uint8Array(MAX_BYTES_DOC + 1));
    expect(d.ok).toBe(false);
  });

  it('un PDF llamado .png sigue siendo PDF (se decide por los bytes)', async () => {
    expect(detectarFormato(await pdfBoreal())).toMatchObject({ clase: 'pdf' });
  });
});

describe('prepararContenido', () => {
  it('PDF con texto → pdf_texto, con el texto legible y sin el ruido de páginas', async () => {
    const { c } = await leer(await pdfBoreal());
    expect(c.formato).toBe('pdf_texto');
    expect(c.texto).toMatch(/RFC remitente: GBO/);
    expect(c.texto).not.toMatch(/-- 1 of 1 --/);
    expect(c.imagenes).toEqual([]);
  });

  it('PDF escaneado (sin capa de texto) → pdf_escaneado, rendido a imagen para visión', async () => {
    const { c } = await leer(await pdfEscaneado());
    expect(c.formato).toBe('pdf_escaneado');
    expect(c.texto).toBeNull();
    expect(c.imagenes.length).toBe(1);
    expect(c.imagenes[0]).toMatch(/^data:image\/png;base64,/);
  });

  it('foto → imagen JPEG orientada y acotada', async () => {
    const { c } = await leer(await fotoRemision());
    expect(c.formato).toBe('imagen');
    expect(c.imagenes[0]).toMatch(/^data:image\/jpeg;base64,/);
    expect(c.avisos.join(' ')).toMatch(/1800 px/);
  });

  it('Excel → tabla con todas las hojas leídas y texto para el modelo', async () => {
    const { c } = await leer(excelAtlas());
    expect(c.formato).toBe('excel');
    expect(c.tabla?.[0].nombre).toBe('Embarques');
    expect(c.texto).toMatch(/Folio Embarque \| Fecha Salida/);
    expect(c.texto).toMatch(/ATL-20481/);
  });

  it('Excel: las fórmulas NO se evalúan y llegan como texto/valor, nunca como acción', async () => {
    const ws = XLSX.utils.aoa_to_sheet([['Folio', 'Peso', 'Nota'], ['F1', 100, '=HYPERLINK("http://x.test","a")']]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'H');
    const { c } = await leer(Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })));
    expect(c.texto).toContain('HYPERLINK');
  });

  it('Excel: un libro que infla más de 32 MB se rechaza ANTES de interpretarlo (sin `sheetRows`, interpretar 96 MB costaba 23 s y 2 GB)', async () => {
    const hoja = `<sheetData><row r="1">${celdaTexto('A1', 'Folio')}</row></sheetData>${' '.repeat(MAX_BYTES_LIBRO_INFLADO + 1)}`;
    const espia = vi.spyOn(XLSX.utils, 'sheet_to_json');
    try {
      const r = await prepararContenido(libroXlsxMinimoConHoja(hoja), 'excel').then((c) => JSON.stringify(c), (e: unknown) => String(e));
      expect(r).toMatch(/más de 32 MB/);
      expect(espia).not.toHaveBeenCalled();
    } finally { espia.mockRestore(); }
  });

  it('Excel: topes de hojas y filas, y lo dice', async () => {
    const wb = XLSX.utils.book_new();
    for (let i = 0; i < MAX_HOJAS + 2; i++) {
      const filas = [['A', 'B', 'C']];
      for (let r = 0; r < (i === 0 ? MAX_FILAS_HOJA + 50 : 3); r++) filas.push([String(r), 'x', 'y']);
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), `H${i}`);
    }
    const { c } = await leer(Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })));
    expect(c.tabla!.length).toBe(MAX_HOJAS);
    expect(c.tabla![0].filas.length).toBeLessThanOrEqual(MAX_FILAS_HOJA);
    expect(c.avisos.join(' ')).toMatch(/hojas/);
  });

  it('Excel: una hoja dispersa (A1 y XFD2001) se lee con el rectángulo acotado y el aviso «se recortó» sigue saliendo (F8)', async () => {
    // Dos celdas reales declaran 2,001 × 16,384: sin acotar el rango, `sheet_to_json` tardaba ~7 s por hoja (5 hojas ≈ 35 s por carga de 16 KB).
    const hoja = `<sheetData><row r="1">${celdaTexto('A1', 'Folio')}${celdaTexto('B1', 'Peso')}</row><row r="2">${celdaTexto('A2', 'F1')}</row><row r="2001">${celdaTexto('XFD2001', 'zzz-lejos')}</row></sheetData>`;
    const espia = vi.spyOn(XLSX.utils, 'sheet_to_json');
    try {
      const t0 = Date.now();
      const { c } = await leer(libroXlsxMinimoConHoja(hoja));
      expect(Date.now() - t0).toBeLessThan(2000);
      // lo que se le pide a la librería: nunca más de MAX_COLUMNAS + 1 columnas (índice base 0 ≤ MAX_COLUMNAS), no el !ref crudo
      const lecturas = espia.mock.calls.filter(([, o]) => (o as { header?: number } | undefined)?.header === 1);
      expect(lecturas.length).toBeGreaterThan(0);
      for (const [, o] of lecturas) expect((o as { range?: { e: { c: number } } }).range?.e.c).toBeLessThanOrEqual(MAX_COLUMNAS);
      // y lo que sale: las dos filas con datos, a lo más MAX_COLUMNAS de ancho, sin la celda lejana, y avisando que se recortó
      expect(c.tabla![0].filas).toHaveLength(2);
      expect(c.tabla![0].filas[0].slice(0, 2)).toEqual(['Folio', 'Peso']);
      expect(Math.max(...c.tabla![0].filas.map((f) => f.length))).toBeLessThanOrEqual(MAX_COLUMNAS);
      expect(JSON.stringify(c.tabla)).not.toContain('zzz-lejos');
      expect(c.avisos.join(' ')).toMatch(/más de 60 columnas/);
    } finally { espia.mockRestore(); }
  });

  // T1: la dimensión se acota sobre NÚMEROS. Antes, una `!ref` con una columna de más de 3 letras o una fila de más de 7 dígitos NO se acotaba
  // (`acotarRangoHoja` devolvía null = sin límite): un .xlsx de 1.5 KB con `A1:ZZZZ20` costaba 2.3 s y +613 MB; un CSV de 12 MB de comas, 2 GB.
  // El convertidor se sustituye por uno que no materializa nada: lo que se vigila es el RANGO que se le pide (determinista, sin reloj).
  const rangoPedido = (espia: { mock: { calls: unknown[][] } }) => espia.mock.calls.map(([, o]) => (o as { range?: { e: { r: number; c: number } } }).range);

  it.each([
    ['A1:ZZZZ20', 'columnas de más de 3 letras'],
    ['A1:AAMWTE1', 'doce millones de columnas'],
    ['A1:B99999999', 'filas de más de 7 dígitos'],
  ])('Excel: una dimensión declarada %s (%s) se pide acotada, sin materializarla (T1)', async (dimension) => {
    const hoja = `<dimension ref="${dimension}"/><sheetData><row r="1">${celdaTexto('A1', 'Folio')}${celdaTexto('B1', 'Peso')}</row><row r="2">${celdaTexto('A2', 'F1')}</row></sheetData>`;
    const espia = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => [['Folio', 'Peso'], ['F1']]);
    try {
      await leer(libroXlsxMinimoConHoja(hoja));
      const rangos = rangoPedido(espia);
      expect(rangos).toHaveLength(1);
      expect(rangos[0]).toBeDefined();
      expect(rangos[0]!.e.c).toBeLessThanOrEqual(MAX_COLUMNAS);
      expect(rangos[0]!.e.r).toBeLessThanOrEqual(MAX_FILAS_HOJA);
    } finally { espia.mockRestore(); }
  });

  it('Excel: una hoja cuya dimensión no se puede interpretar se rechaza con una frase controlada: no se lee sin límite (T1)', async () => {
    const espia = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => [['x']]);
    try {
      const hoja = `<sheetData><row r="1">${celdaTexto('basura1', 'x')}</row></sheetData>`; // deja la `!ref` `1:A1`
      const bytes = libroXlsxMinimoConHoja(hoja);
      const d = detectarFormato(bytes);
      expect(d).toMatchObject({ ok: true, clase: 'excel' });
      await expect(prepararContenido(bytes, 'excel')).rejects.toThrow(/dañado|incompleto/);
      expect(espia).not.toHaveBeenCalled();
    } finally { espia.mockRestore(); }
  });

  it.each([
    ['un hipervínculo sobre toda la hoja', () => libroXlsxMinimoConHoja('<sheetData/><hyperlinks><hyperlink ref="A1:XFD1048576"/></hyperlinks>'), 'excel'],
    ['un .csv que en realidad es SYLK', () => Buffer.from('ID;PWXL;N;E\r\nC;Y1;X1;K"a"\r\nE\r\n'), 'csv'],
  ] as const)('%s se rechaza en seguida, con una frase', async (_, bytes, clase) => {
    const t0 = Date.now();
    await expect(prepararContenido(bytes(), clase)).rejects.toThrow(/^El (archivo|libro|CSV)/);
    expect(Date.now() - t0).toBeLessThan(5_000);
  });

  it('PDF: una página que se infla sin fin se rechaza antes de abrirla', async () => {
    const flujo = deflateSync(Buffer.alloc(200 * 1024 * 1024, 32));
    const pdf = Buffer.concat([
      Buffer.from('%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[3 0 R]/Count 1>>\nendobj\n3 0 obj\n<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R>>\nendobj\n'),
      Buffer.from(`4 0 obj\n<</Filter/FlateDecode/Length ${flujo.length}>>\nstream\n`), flujo, Buffer.from('\nendstream\nendobj\ntrailer\n<</Root 1 0 R>>\n%%EOF'),
    ]);
    const t0 = Date.now();
    await expect(prepararContenido(pdf, 'pdf')).rejects.toThrow(/^(El PDF|Una página)/);
    expect(Date.now() - t0).toBeLessThan(10_000);
  });

  it('Excel: una celda kilométrica se guarda cortada, igual que siempre', async () => {
    const largo = Array.from({ length: 30_000 }, (_, i) => String.fromCharCode(97 + ((i * i * 31 + (i % 97) * 17) % 26))).join('');
    const { c } = await leer(libroXlsxMinimoConHoja(`<sheetData>${Array.from({ length: 5 }, (_, i) => `<row r="${i + 1}">${celdaTexto(`A${i + 1}`, `F${i} ${largo}`)}</row>`).join('')}</sheetData>`));
    expect(c.tabla![0].filas[0][0]).toHaveLength(300);
    expect(c.texto!.length).toBeLessThanOrEqual(60_000);
  });

  it('correo: cientos de miles de espacios antes de un salto no detienen la lectura', async () => {
    const t0 = Date.now();
    const c = await prepararContenido(Buffer.from(`From: a@b.example\nTo: c@d.example\nSubject: x\n\nFolio 5${' '.repeat(300_000)}x${' \t'.repeat(150_000)}\nfin`), 'correo');
    expect(c.texto).toContain('Folio 5');
    expect(Date.now() - t0).toBeLessThan(4_000);
  });

  it('CSV: una línea de 1 MB de comas (un millón de columnas declaradas) se pide acotada (T1)', async () => {
    const espia = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => [['Folio'], ['F1']]);
    try {
      await prepararContenido(Buffer.from(`Folio${','.repeat(1_000_000)}\nF1\n`), 'csv');
      const rangos = rangoPedido(espia);
      expect(rangos).toHaveLength(1);
      expect(rangos[0]).toBeDefined();
      expect(rangos[0]!.e.c).toBeLessThanOrEqual(MAX_COLUMNAS);
    } finally { espia.mockRestore(); }
  });

  it('CSV: 1 MB de saltos de línea (un millón de filas declaradas) se lee con tope de filas y se pide acotado (T1)', async () => {
    const espia = vi.spyOn(XLSX.utils, 'sheet_to_json').mockImplementation(() => [['Folio', 'Peso'], ['F1', '10']]);
    try {
      await prepararContenido(Buffer.from(`Folio,Peso\nF1,10\n${'\n'.repeat(1_000_000)}`), 'csv');
      const [hojaLeida] = espia.mock.calls[0] as [XLSX.WorkSheet];
      // `sheetRows` corta la lectura del propio CSV: la hoja ya no declara el millón de filas
      expect(XLSX.utils.decode_range(hojaLeida['!ref']!).e.r).toBeLessThanOrEqual(MAX_FILAS_HOJA);
      const rangos = rangoPedido(espia);
      expect(rangos[0]).toBeDefined();
      expect(rangos[0]!.e.r).toBeLessThanOrEqual(MAX_FILAS_HOJA);
    } finally { espia.mockRestore(); }
  });

  it('CSV: más de MAX_FILAS_HOJA filas se leen hasta el tope y el aviso dice «más de», sin afirmar un conteo que la lectura topada no conoce (T1)', async () => {
    const filas = ['Folio,Peso', ...Array.from({ length: MAX_FILAS_HOJA + 500 }, (_, i) => `F${i},${i}`)];
    const c = await prepararContenido(Buffer.from(filas.join('\n')), 'csv');
    expect(c.tabla![0].filas).toHaveLength(MAX_FILAS_HOJA);
    const aviso = c.avisos.find((a) => /filas/.test(a))!;
    expect(aviso).toContain(`más de ${MAX_FILAS_HOJA} filas`);
    expect(aviso).not.toMatch(/tiene \d/);
    expect(c.perdidas?.some((p) => p.bloquea)).toBe(true);
  });

  // P1 (repaso del revisor): el aviso y el recorte van por filas CON CONTENIDO. Contar las físicas daba bloqueos falsos (líneas en blanco, de solo
  // comas, celdas de solo formato) y recortar por filas físicas perdía datos (1,500 filas con 700 blancas intercaladas leían 1,334).
  describe('el aviso «más de MAX_FILAS_HOJA filas» y el recorte van por filas con contenido (P1)', () => {
    const avisoDeFilas = (avisos: string[]) => avisos.find((a) => /filas/.test(a));
    /** `datos` filas «F{i},{i}» con una línea en blanco tras cada `cada` filas, hasta `blancos` líneas en blanco. */
    const csvConBlancos = (datos: number, blancos: number, cada: number): string => {
      const lineas: string[] = [];
      let puestos = 0;
      for (let i = 0; i < datos; i++) {
        lineas.push(`F${i},${i}`);
        if (puestos < blancos && (i + 1) % cada === 0) { lineas.push(''); puestos++; }
      }
      return lineas.join('\n');
    };
    const lineasCsv = (n: number, sep = '\n'): string => Array.from({ length: n }, (_, i) => `F${i},${i}`).join(sep);

    it('CSV con 150 líneas en blanco entre 2,100 filas de datos: se leen 2,000, avisa y bloquea', async () => {
      const c = await prepararContenido(Buffer.from(csvConBlancos(2100, 150, 12)), 'csv');
      expect(c.tabla![0].filas).toHaveLength(MAX_FILAS_HOJA);
      expect(c.tabla![0].filas[1999]).toEqual(['F1999', '1999']);
      expect(avisoDeFilas(c.avisos)).toContain(`más de ${MAX_FILAS_HOJA} filas con datos (2100 en total); se leyeron ${MAX_FILAS_HOJA}`);
      expect(c.perdidas?.some((p) => p.bloquea)).toBe(true);
    });

    it('2,000 filas exactas pasan sin aviso, con o sin salto final, con \\n, \\r\\n o \\r; y 1,999 de datos con una línea en blanco al final también', async () => {
      for (const texto of [lineasCsv(2000), `${lineasCsv(2000)}\n`, `${lineasCsv(2000, '\r\n')}\r\n`, lineasCsv(2000, '\r'), `${lineasCsv(1999)}\n\n`]) {
        const c = await prepararContenido(Buffer.from(texto), 'csv');
        expect(avisoDeFilas(c.avisos)).toBeUndefined();
        expect(c.perdidas ?? []).toHaveLength(0);
        expect(c.tabla![0].filas.length).toBeGreaterThanOrEqual(1999);
      }
    });

    it('2,001 filas ya avisan: una fila de más es una fila que no se lee', async () => {
      const c = await prepararContenido(Buffer.from(lineasCsv(MAX_FILAS_HOJA + 1)), 'csv');
      expect(c.tabla![0].filas).toHaveLength(MAX_FILAS_HOJA);
      expect(avisoDeFilas(c.avisos)).toContain(`más de ${MAX_FILAS_HOJA} filas`);
      expect(c.perdidas?.some((p) => p.bloquea)).toBe(true);
    });

    it('12 MB de saltos de línea: los datos del otro lado del hueco se leen, y SheetJS nunca recibe los millones de filas', async () => {
      const espia = vi.spyOn(XLSX.utils, 'sheet_to_json');
      try {
        const c = await prepararContenido(Buffer.from(`a,b\n${'\n'.repeat(12 * 1024 * 1024)}x,y`), 'csv');
        expect(c.tabla![0].filas).toEqual([['a', 'b'], ['x', 'y']]);
        expect(c.perdidas ?? []).toHaveLength(0);
        expect(XLSX.utils.decode_range((espia.mock.calls[0][0] as XLSX.WorkSheet)['!ref']!).e.r).toBeLessThanOrEqual(MAX_FILAS_HOJA);
      } finally { espia.mockRestore(); }
      const solo = await prepararContenido(Buffer.from(`${'\n'.repeat(12 * 1024 * 1024)}x,y`), 'csv');
      expect(solo.tabla![0].filas).toEqual([['x', 'y']]);
    });

    it('12 MB de saltos de línea con datos que sí se recortan (2,100 filas repartidas): avisa con la cifra y bloquea', async () => {
      const hueco = '\n'.repeat(12 * 1024 * 1024 - 100_000);
      const c = await prepararContenido(Buffer.from(`${lineasCsv(1000)}\n${hueco}${lineasCsv(1100)}`), 'csv');
      expect(c.tabla![0].filas).toHaveLength(MAX_FILAS_HOJA);
      expect(avisoDeFilas(c.avisos)).toContain('(2100 en total)');
      expect(c.perdidas?.some((p) => p.bloquea)).toBe(true);
    });

    it.each([
      ['2,000 de datos más una línea vacía final', `${lineasCsv(2000)}\n\n`, 2000],
      ['2,000 de datos y líneas de solo comas o espacios', `${lineasCsv(2000)}\n,\n   \n , \n,,,,\n""\n`, 2000],
      ['100 de datos y 2,500 líneas de comas', `${lineasCsv(100)}\n${',\n'.repeat(2500)}`, 100],
      ['1,990 de datos y 20 líneas blancas', `${lineasCsv(1990)}\n${'\n'.repeat(20)}`, 1990],
      ['1,500 de datos con 700 blancas intercaladas', csvConBlancos(1500, 700, 2), 1500],
      ['2,500 líneas de comas ANTES de los datos', `${',\r\n'.repeat(2500)}${lineasCsv(100, '\r\n')}`, 100],
    ])('CSV: %s: se leen todas las filas con contenido, sin aviso ni bloqueo', async (_n, texto, esperadas) => {
      const c = await prepararContenido(Buffer.from(texto), 'csv');
      const conDatos = c.tabla![0].filas.filter((f) => f.some((v) => v !== ''));
      expect(conDatos).toHaveLength(esperadas);
      expect(conDatos[esperadas - 1]).toEqual([`F${esperadas - 1}`, `${esperadas - 1}`]);
      expect(avisoDeFilas(c.avisos)).toBeUndefined();
      expect(c.perdidas ?? []).toHaveLength(0);
    });

    it('CSV largo con «;», campos entre comillas con saltos de línea y miles de blancas: no se parte ni se pierde nada', async () => {
      const datos = Array.from({ length: 300 }, (_, i) => `F${i};"nota\n\n;;;\n${i}";${i}`);
      const c = await prepararContenido(Buffer.from(`${datos.join(`\n${';;\n'.repeat(10)}`)}\n`), 'csv');
      expect(c.tabla![0].filas).toHaveLength(300);
      expect(c.tabla![0].filas[299]).toEqual(['F299', 'nota\n\n;;;\n299', '299']);
      expect(c.perdidas ?? []).toHaveLength(0);
    });

    /** Filas `desde..hasta` de un .xlsx, cada una con un texto en A. */
    const filasXlsx = (desde: number, hasta: number): string => Array.from({ length: hasta - desde + 1 }, (_, i) => `<row r="${desde + i}">${celdaTexto(`A${desde + i}`, `v${desde + i}`)}</row>`).join('');
    const rellenoXlsx = (desde: number, hasta: number): string => Array.from({ length: hasta - desde + 1 }, (_, i) => `<row r="${desde + i}"><c r="A${desde + i}" s="0"/>${celdaTexto(`B${desde + i}`, i % 2 ? '' : '  ')}</row>`).join('');

    it('Excel: pocas filas de datos y celdas de solo formato o de texto vacío más allá de la 2,001: sin aviso', async () => {
      const { c } = await leer(libroXlsxMinimoConHoja(`<dimension ref="A1:B6000"/><sheetData>${filasXlsx(1, 20)}${rellenoXlsx(2100, 6000)}</sheetData>`));
      expect(c.tabla![0].filas.map((f) => f[0])).toEqual(Array.from({ length: 20 }, (_, i) => `v${i + 1}`));
      expect(c.perdidas ?? []).toHaveLength(0);
    });

    it.each([['con dimensión', '<dimension ref="A1:B3000"/>'], ['sin dimensión', ''], ['con una dimensión que se queda corta', '<dimension ref="A1:B1000"/>']])(
      'Excel %s: 1,000 filas y otras 500 en 2501-3000 se leen las 1,500 (antes: 1,000 sin aviso)', async (_n, dimension) => {
        const { c } = await leer(libroXlsxMinimoConHoja(`${dimension}<sheetData>${filasXlsx(1, 1000)}${filasXlsx(2501, 3000)}</sheetData>`));
        expect(c.tabla![0].filas).toHaveLength(1500);
        expect(c.tabla![0].filas[1499][0]).toBe('v3000');
        expect(c.perdidas ?? []).toHaveLength(0);
      });

    it('Excel: 1,800 filas y otras 500 lejos (fila 90,001 en adelante): se leen 2,000, se avisa con la cifra y bloquea', async () => {
      const { c } = await leer(libroXlsxMinimoConHoja(`<sheetData>${filasXlsx(1, 1800)}${filasXlsx(90_001, 90_500)}</sheetData>`));
      expect(c.tabla![0].filas).toHaveLength(MAX_FILAS_HOJA);
      expect(c.tabla![0].filas[1999][0]).toBe('v90200');
      expect(avisoDeFilas(c.avisos)).toContain('(2300 en total); se leyeron 2000');
      expect(c.perdidas?.some((p) => p.bloquea)).toBe(true);
    });

    it('Excel con un hueco de filas (datos en 1-1000 y 1151-2250): se leen 2,000, avisa y bloquea', async () => {
      const fila = (r: number) => `<row r="${r}">${celdaTexto(`A${r}`, `v${r}`)}</row>`;
      const filas: string[] = [];
      for (let r = 1; r <= 1000; r++) filas.push(fila(r));
      for (let r = 1151; r <= 2250; r++) filas.push(fila(r));
      const { c } = await leer(libroXlsxMinimoConHoja(`<sheetData>${filas.join('')}</sheetData>`));
      expect(c.tabla![0].filas).toHaveLength(MAX_FILAS_HOJA);
      expect(avisoDeFilas(c.avisos)).toContain('(2100 en total)');
      expect(c.perdidas?.some((p) => p.bloquea)).toBe(true);
    });

    it('Excel con 2,000 filas exactas, y uno normal con huecos chicos, se leen igual y sin aviso', async () => {
      const fila = (r: number) => `<row r="${r}">${celdaTexto(`A${r}`, `v${r}`)}</row>`;
      const exactas = await leer(libroXlsxMinimoConHoja(`<sheetData>${Array.from({ length: 2000 }, (_, i) => fila(i + 1)).join('')}</sheetData>`));
      expect(exactas.c.tabla![0].filas).toHaveLength(2000);
      expect(avisoDeFilas(exactas.c.avisos)).toBeUndefined();
      expect(exactas.c.perdidas ?? []).toHaveLength(0);
      const huecos = await leer(libroXlsxMinimoConHoja(`<sheetData>${[1, 2, 5, 9, 40].map(fila).join('')}</sheetData>`));
      expect(huecos.c.tabla![0].filas).toEqual([['v1'], ['v2'], ['v5'], ['v9'], ['v40']]);
      expect(huecos.c.perdidas ?? []).toHaveLength(0);
    });

    it('un CSV normal con líneas en blanco intercaladas se lee igual que siempre: mismas filas con datos, sin aviso', async () => {
      const c = await prepararContenido(Buffer.from('Folio,Peso\nF1,100\n\nF2,200\n\n\nF3,300\n'), 'csv');
      expect(c.tabla![0].filas).toEqual([['Folio', 'Peso'], ['F1', '100'], ['F2', '200'], ['F3', '300']]);
      expect(avisoDeFilas(c.avisos)).toBeUndefined();
      expect(c.perdidas ?? []).toHaveLength(0);
    });
  });

  it('CSV y Excel normales se leen igual: mismas filas, mismas columnas, sin avisos de pérdida (T1)', async () => {
    const c = await prepararContenido(Buffer.from('Folio,Peso,Nota\nF1,100,a\nF2,200,b\n'), 'csv');
    expect(c.tabla![0].filas).toEqual([['Folio', 'Peso', 'Nota'], ['F1', '100', 'a'], ['F2', '200', 'b']]);
    expect(c.perdidas ?? []).toHaveLength(0);
    const ws = XLSX.utils.aoa_to_sheet([['Folio', 'Peso'], ['F1', 100]]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'H');
    const { c: x } = await leer(Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })));
    expect(x.tabla![0].filas).toEqual([['Folio', 'Peso'], ['F1', '100']]);
  });

  it('CSV: se lee como TEXTO (el cero inicial del CP no se pierde)', async () => {
    const { c } = await leer(csvAtlas([['F1', '15/10/2026', 'X', 'AAA010101AAA', '06600', 'CDMX', 'Y', 'BBB010101BBB', '64000', 'NL', 'P', '30111500', '1', 'Pza', '10', 'Op', 'AAA111', 'No']]));
    expect(c.formato).toBe('csv');
    const fila = c.tabla![0].filas[1];
    expect(fila).toContain('06600');
    expect(fila).toContain('15/10/2026');
  });

  it('CSV con coma dentro de comillas', async () => {
    const { c } = await leer(csvAtlas([['F1', '15/10/2026', 'Plásticos, S.A.', 'AAA010101AAA', '06600', 'CDMX', 'Y', 'BBB010101BBB', '64000', 'NL', 'P', '30111500', '1', 'Pza', '10', 'Op', 'AAA111', 'No']]));
    expect(c.tabla![0].filas[1][2]).toBe('Plásticos, S.A.');
  });

  it('XML CCP → árbol sin namespaces', async () => {
    const { c } = await leer(Buffer.from(xmlCartaPorte()));
    expect(c.formato).toBe('xml');
    expect(extraerCartaPorteXml(c.xml)).not.toBeNull();
  });

  it('XML con entidades (billion laughs / XXE) se rechaza SIN expandirlas', async () => {
    const bomba = '<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;">]><l>&b;&b;&b;&b;</l>';
    const t0 = Date.now();
    await expect(prepararContenido(Buffer.from(bomba), 'xml')).rejects.toThrow(/entidades/);
    expect(Date.now() - t0).toBeLessThan(2000);
    const xxe = '<?xml version="1.0"?><!DOCTYPE f [<!ENTITY x SYSTEM "file:///etc/passwd">]><f>&x;</f>';
    await expect(prepararContenido(Buffer.from(xxe), 'xml')).rejects.toThrow(/entidades/);
  });

  it('correo .eml → texto con De/Asunto, multipart y quoted-printable', async () => {
    const { c } = await leer(Buffer.from(emlConAsunto(correoTexto())));
    expect(c.formato).toBe('correo');
    expect(c.correo?.asunto).toBe('Embarque CG-5521');
    expect(c.texto).toMatch(/Folio: CG-5521/);
    const multi = [
      'From: a@b.test', 'To: c@d.test', 'Subject: Hola', 'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="XX"', '',
      '--XX', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', 'Mercanc=C3=ADa: Cemento 24 toneladas =', 'y m=C3=A1s', '--XX',
      'Content-Type: text/html', '', '<p>otro</p>', '--XX--', '',
    ].join('\r\n');
    const r = await leer(Buffer.from(multi));
    expect(r.c.texto).toMatch(/Mercancía: Cemento 24 toneladas y más/);
  });

  it('correo HTML → texto sin etiquetas ni scripts', async () => {
    const { c } = await leer(Buffer.from('<html><body><script>alert(1)</script><p>Folio: HX-1</p><table><tr><td>Peso</td><td>1000 kg</td></tr></table></body></html>'));
    expect(c.texto).toMatch(/Folio: HX-1/);
    expect(c.texto).not.toMatch(/alert|<p>/);
  });

  it('correo HTML: las entidades se decodifican UNA vez (&amp;lt; queda como &lt;, no como <)', async () => {
    const { c } = await leer(Buffer.from('<html><body><p>Folio: HX-2 &amp;lt;b&amp;gt; Tom &amp; Jerry &lt;x&gt;</p></body></html>'));
    expect(c.texto).toContain('&lt;b&gt;');
    expect(c.texto).toContain('Tom & Jerry <x>');
  });

  describe('documentos defectuosos: fallan con una frase, no con un stack', () => {
    it('PDF truncado', async () => {
      const pdf = await defectuosos.pdfTruncado();
      const d = detectarFormato(pdf);
      expect(d.ok).toBe(true);
      await expect(prepararContenido(pdf, 'pdf')).rejects.toThrow(/PDF está dañado/);
    });
    it('xlsx corrupto', async () => {
      const x = defectuosos.xlsxCorrupto();
      expect(detectarFormato(x)).toMatchObject({ ok: true, clase: 'excel' });
      await expect(prepararContenido(x, 'excel')).rejects.toThrow(/dañado|no trae filas/);
    });
    it('XML mal formado', async () => {
      await expect(prepararContenido(defectuosos.xmlMalFormado, 'xml')).rejects.toThrow(/mal formado/);
    });
    it('imagen corrupta', async () => {
      await expect(prepararContenido(defectuosos.imagenCorrupta, 'imagen')).rejects.toThrow(/imagen está dañada/);
    });
    it('hoja sin filas', async () => {
      const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[]]), 'Vacia');
      await expect(prepararContenido(Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })), 'excel')).rejects.toThrow(/no trae filas/);
    });
    it('correo sin texto', async () => {
      await expect(prepararContenido(Buffer.from('From: a@b.test\r\nSubject: x\r\n\r\n.'), 'correo')).rejects.toThrow(/no trae texto/);
    });
  });
});

describe('extraerCartaPorteXml (sin modelo)', () => {
  it('lee origen, destino, mercancía, operador, placas y distancia del CCP 3.1', async () => {
    const { c } = await leer(Buffer.from(xmlCartaPorte()));
    const e = extraerCartaPorteXml(c.xml)!;
    expect(e.campos.origen_rfc.valor).toBe(RFC.golfo);
    expect(e.campos.origen_cp.valor).toBe('91700');
    expect(e.campos.origen_estado.valor).toBe('VER');
    expect(e.campos.destino_cp.valor).toBe('64000');
    expect(e.campos.folio_cliente.valor).toBe('T9001');
    expect(e.campos.fecha_salida.valor).toBe('2026-10-17T06:00:00');
    expect(e.campos.distancia_km.valor).toBe('920');
    expect(e.campos.unidad_placas.valor).toBe('GHI4567');
    expect(e.campos.operador_licencia.valor).toBe('LIC123456');
    expect(e.campos.origen_rfc.origen).toBe('xml');
    expect(e.campos.origen_rfc.confianza).toBeGreaterThanOrEqual(0.98);
    expect(e.mercancias).toHaveLength(1);
    expect(e.mercancias[0].bienes_transp.valor).toBe('30111500');
    expect(e.mercancias[0].peso_kg.valor).toBe('24000');
    expect(e.mercancias[0].material_peligroso.valor).toBe('false');
  });

  it('un XML que no es Carta Porte devuelve null (sigue por perfil/modelo)', async () => {
    const { c } = await leer(Buffer.from(xmlPropio()));
    expect(extraerCartaPorteXml(c.xml)).toBeNull();
  });
});


describe('JSON estructurado (T-A3-12)', () => {
  const enc = (t: string): Uint8Array => new TextEncoder().encode(t);
  const anidado = (n: number): string => '{"a":'.repeat(n) + '1' + '}'.repeat(n);

  it('{"a":1} es JSON, y también un arreglo de objetos', () => {
    expect(detectarFormato(enc('{"a":1}'))).toEqual({ ok: true, clase: 'json', mime: 'application/json' });
    expect(detectarFormato(enc('  \n[{"a":1},{"a":2}]'))).toMatchObject({ ok: true, clase: 'json' });
    expect(detectarFormato(Buffer.from('\ufeff{"a":1}', 'utf8'))).toMatchObject({ ok: true, clase: 'json' });
  });

  it('JSON inválido con llaves, texto libre y objetos vacíos siguen el camino de siempre', () => {
    expect(detectarFormato(enc('{"folio": 12, "peso": }'))).toMatchObject({ ok: true, clase: 'correo', mime: 'text/plain' });
    expect(detectarFormato(enc('[pendiente] Folio: 123\nPeso: 400 kg'))).toMatchObject({ ok: true, clase: 'correo', mime: 'text/plain' });
    expect(detectarFormato(enc('Folio: 123\nPeso: 400 kg'))).toMatchObject({ ok: true, clase: 'correo' });
    expect(detectarFormato(enc('{}'))).toMatchObject({ ok: false });
    expect(detectarFormato(enc('"un texto entre comillas"'))).toMatchObject({ ok: true, clase: 'correo' });
  });

  it('el cuerpo de un correo declarado como correo no se vuelve JSON', async () => {
    // formatoForzado ni siquiera pasa por detectarFormato; aquí se comprueba que un .eml con JSON en el cuerpo sigue siendo correo.
    expect(detectarFormato(Buffer.from(emlConAsunto('{"a":1}')))).toMatchObject({ ok: true, clase: 'correo' });
  });

  it('3 000 niveles se rechaza con un motivo llano; 20 pasa y 21 no', () => {
    expect(detectarFormato(enc(anidado(3000)))).toMatchObject({ ok: false, motivo: expect.stringMatching(/anidado a más de 20 niveles/) });
    expect(detectarFormato(enc(anidado(20)))).toMatchObject({ ok: true, clase: 'json' });
    expect(detectarFormato(enc(anidado(21)))).toMatchObject({ ok: false });
  });

  it('un anidamiento que revienta el parser también se rechaza (no queda como texto)', () => {
    expect(detectarFormato(enc('['.repeat(2_000_000) + ']'.repeat(2_000_000)))).toMatchObject({ ok: false });
  });

  it('2 MB de JSON se rechaza por tamaño; justo debajo del tope pasa', () => {
    const grande = `{"a":"${'x'.repeat(2 * 1024 * 1024)}"}`;
    expect(detectarFormato(enc(grande))).toMatchObject({ ok: false, motivo: expect.stringMatching(/más de 1 MB/) });
    const cabe = `{"a":"${'x'.repeat(1024 * 1024 - 20)}"}`;
    expect(detectarFormato(enc(cabe))).toMatchObject({ ok: true, clase: 'json' });
  });

  it('prepararContenido: árbol limpio, texto re-serializado y formato json', async () => {
    const { d, c } = await leer(enc('{"Embarque":{"Folio":"A-1","Peso":120.5},"Mercancias":[{"d":"x"},{"d":"y"}]}'));
    expect(d).toMatchObject({ clase: 'json' });
    expect(c.formato).toBe('json');
    expect(c.tabla).toBeNull();
    expect(c.imagenes).toEqual([]);
    expect(c.xml).toEqual({ Embarque: { Folio: 'A-1', Peso: 120.5 }, Mercancias: [{ d: 'x' }, { d: 'y' }] });
    expect(JSON.parse(c.texto as string)).toEqual(c.xml);
    expect(c.texto).toContain('"Folio": "A-1"');
  });

  it('las claves __proto__, constructor y prototype se descartan y no contaminan', async () => {
    const { c } = await leer(enc('{"a":1,"__proto__":{"polluted":"si"},"x":{"constructor":{"prototype":{"polluted2":1}},"b":2},"l":[{"__proto__":5,"k":1}]}'));
    expect(c.xml).toEqual({ a: 1, x: { b: 2 }, l: [{ k: 1 }] });
    expect(c.texto).not.toMatch(/polluted|__proto__|constructor/);
    expect(c.avisos.join(' ')).toMatch(/Se ignoraron 3 clave/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(c.xml, '__proto__')).toBe(false);
  });

  it('prepararContenido también se defiende solo (sin pasar por detectarFormato)', async () => {
    await expect(prepararContenido(enc(anidado(25)), 'json')).rejects.toThrow(/anidado a más de 20 niveles/);
    await expect(prepararContenido(enc('{"a":'), 'json')).rejects.toThrow(/mal formado/);
    await expect(prepararContenido(enc(`{"a":"${'x'.repeat(2 * 1024 * 1024)}"}`), 'json')).rejects.toThrow(/más de 1 MB/);
  });

  it('un JSON largo recorta el texto pero conserva el árbol completo', async () => {
    const filas = Array.from({ length: 4000 }, (_, i) => ({ renglon: i, descripcion: `Mercancía sintética número ${i}` }));
    const { c } = await leer(enc(JSON.stringify({ Mercancias: filas })));
    expect((c.texto as string).length).toBeLessThanOrEqual(60_000);
    expect((c.xml as { Mercancias: unknown[] }).Mercancias).toHaveLength(4000);
    expect(c.avisos.join(' ')).toMatch(/JSON es largo/);
  });
});
