import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { leerArchivoUniversal, ArchivoDemasiadoGrande, MAX_EXTRACTO } from './archivo';
import { bytesDe, zipArtesanal } from '../importacion/zip_artesanal.test.util';

// Archivos de pocos bytes que piden mucho trabajo o memoria: se rechazan por lo que SON, no por su extensión, y sin materializarlos.
const PLAZO = 5_000;

describe('leerArchivoUniversal: hojas', () => {
  it('un formato que no es hoja de cálculo admitida no se interpreta aunque se llame .csv o .xls', async () => {
    const libro = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]), 'H');
    for (const bookType of ['sylk', 'dif', 'html'] as const) {
      const b = Buffer.from(XLSX.write(libro, { type: 'buffer', bookType }) as Uint8Array);
      for (const nombre of ['datos.csv', 'datos.xls']) await expect(leerArchivoUniversal(nombre, b), `${bookType} ${nombre}`).rejects.toThrow(/no es un Excel/);
    }
  });

  it('un .ods con repeticiones desmedidas se rechaza como demasiado grande, en poco tiempo', async () => {
    const b = Buffer.from(zipArtesanal([
      { nombre: 'META-INF/manifest.xml', datos: bytesDe('<manifest/>') },
      { nombre: 'styles.xml', datos: bytesDe('<s/>') },
      { nombre: 'content.xml', datos: bytesDe('<office:document-content><table:table table:name="H"><table:table-row table:number-rows-repeated="1000000"><table:table-cell table:number-columns-repeated="1000"><text:p>x</text:p></table:table-cell></table:table-row></table:table></office:document-content>') },
    ]));
    const antes = performance.now();
    await expect(leerArchivoUniversal('chico.ods', b)).rejects.toBeInstanceOf(ArchivoDemasiadoGrande);
    expect(performance.now() - antes).toBeLessThan(PLAZO);
  });

  it('un CSV en Windows-1252 conserva los acentos y un libro de más de 5 hojas dice cuántas leyó', async () => {
    expect((await leerArchivoUniversal('d.csv', Buffer.from('Operación;Monto\nPeñón;12\n', 'latin1'))).extracto).toContain('Operación | Monto\nPeñón | 12');
    const libro = XLSX.utils.book_new();
    for (let i = 1; i <= 7; i += 1) XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet([[`h${i}`]]), `H${i}`);
    const r = await leerArchivoUniversal('d.xlsx', Buffer.from(XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' }) as Uint8Array));
    expect(r.meta).toContainEqual(['Hojas', '5 de 7 leídas']);
    expect(r.extracto).toContain('h5');
  });
});

describe('leerArchivoUniversal: PDF y texto', () => {
  const pdfCon = (dic: string, datos: Buffer): Buffer => Buffer.concat([Buffer.from(`%PDF-1.4\n4 0 obj\n<<${dic}/Length ${datos.length}>>\nstream\n`, 'latin1'), datos, Buffer.from('\nendstream\nendobj\n')]);

  it('un PDF chico cuyo contenido se infla de más se rechaza como demasiado grande', async () => {
    const b = pdfCon('/Filter/FlateDecode', deflateSync(Buffer.alloc(40 * 1024 * 1024, 32)));
    expect(b.length).toBeLessThan(100_000);
    const e = await leerArchivoUniversal('chico.pdf', b).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ArchivoDemasiadoGrande);
    expect(e).toMatchObject({ tipo: 'pdf', causa: 'peso' });
  });

  it('un PDF protegido que no se puede comprobar se DICE: no se afirma haberlo leído', async () => {
    const r = await leerArchivoUniversal('estado.pdf', pdfCon('/Filter/FlateDecode', Buffer.alloc(400_000, 0x41)));
    expect(r.extracto).toMatch(/protegido y no se leyó/);
    expect(r.meta).toContainEqual(['Texto legible', 'no — PDF protegido']);
  });

  it('una corrida larga de espacios sin salto de línea no detiene la lectura', async () => {
    const antes = performance.now();
    const r = await leerArchivoUniversal('notas.txt', Buffer.from(`inicio${' '.repeat(2_000_000)}x`));
    expect(performance.now() - antes).toBeLessThan(PLAZO);
    expect(r.extracto.length).toBeLessThan(MAX_EXTRACTO + 100);
    expect((await leerArchivoUniversal('n.txt', Buffer.from('a \t \nb\n\n\n\n c  \n'))).extracto).toBe('a\nb\n\n c');
  });
});
