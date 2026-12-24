import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { abrirPdfSeguro, medirPdf, PdfRechazado, type LimitesPdf, type MotivoPdfRechazado } from './pdf_seguro';

const L = (s: string): Buffer => Buffer.from(s, 'latin1');
interface Pieza { dic: string; datos: Buffer }

/** Un PDF mínimo de una página con su tabla de referencias. */
function pdf(contenido: Pieza, o: { caja?: string; extra?: Pieza[]; sueltos?: Buffer[] } = {}): Buffer {
  const flujo = (p: Pieza): Buffer => Buffer.concat([L(`<<${p.dic}/Length ${p.datos.length}>>\nstream\n`), p.datos, L('\nendstream')]);
  const objetos: Buffer[] = [
    L('<</Type/Catalog/Pages 2 0 R>>'),
    L('<</Type/Pages/Kids[3 0 R]/Count 1>>'),
    L(`<</Type/Page/Parent 2 0 R/MediaBox[${o.caja ?? '0 0 612 792'}]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>`),
    flujo(contenido),
    L('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'),
    ...(o.extra ?? []).map(flujo),
    ...(o.sueltos ?? []),
  ];
  const partes = [L('%PDF-1.4\n')]; let pos = partes[0].length; const xref: number[] = [];
  objetos.forEach((ob, i) => { const b = Buffer.concat([L(`${i + 1} 0 obj\n`), ob, L('\nendobj\n')]); xref.push(pos); pos += b.length; partes.push(b); });
  partes.push(L(`xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${xref.map((x) => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${objetos.length + 1}/Root 1 0 R>>\nstartxref\n${pos}\n%%EOF`));
  return Buffer.concat(partes);
}
const TEXTO = L('BT /F1 12 Tf 72 720 Td (Caseta Silao 189.50) Tj ET');
const flate = (d: Buffer): Pieza => ({ dic: '/Filter/FlateDecode', datos: deflateSync(d) });
const BOMBA = deflateSync(Buffer.alloc(40 * 1024 * 1024, 32));
const a85 = (d: Buffer): Buffer => {
  let s = '';
  for (let i = 0; i < d.length; i += 4) {
    const t = d.subarray(i, i + 4); const lleno = Buffer.concat([t, Buffer.alloc(4 - t.length)]);
    let n = lleno.readUInt32BE(0); let g = '';
    for (let k = 0; k < 5; k += 1) { g = String.fromCharCode(33 + (n % 85)) + g; n = Math.floor(n / 85); }
    s += t.length === 4 && g === '!!!!!' ? 'z' : g.slice(0, t.length + 1);
  }
  return L(`${s}~>`);
};
const motivo = async (b: Uint8Array, l?: Partial<LimitesPdf>): Promise<MotivoPdfRechazado> => {
  const antes = performance.now();
  const e: unknown = await medirPdf(b, l).then(() => null, (x: unknown) => x);
  expect(performance.now() - antes).toBeLessThan(8_000);
  expect(e).toBeInstanceOf(PdfRechazado);
  return (e as PdfRechazado).motivo;
};

describe('abrirPdfSeguro: PDF legítimos', () => {
  it.each([
    ['sin comprimir', { dic: '', datos: TEXTO }],
    ['Flate', flate(TEXTO)],
    ['ASCII85 + Flate', { dic: '/Filter[/ASCII85Decode/FlateDecode]', datos: a85(deflateSync(TEXTO)) }],
    ['Flate con la llave repetida (macOS)', { dic: '/Filter/FlateDecode/X 1/Filter /FlateDecode', datos: deflateSync(TEXTO) }],
    ['ASCIIHex', { dic: '/Filter/ASCIIHexDecode', datos: L(`${TEXTO.toString('hex')}>`) }],
    ['RunLength', { dic: '/Filter/RunLengthDecode', datos: Buffer.concat([Buffer.from([TEXTO.length - 1]), TEXTO, Buffer.from([128])]) }],
  ] as Array<[string, Pieza]>)('%s: texto e imagen', async (_, p) => {
    const b = pdf(p);
    const lector = await abrirPdfSeguro(b);
    try {
      const r = await lector.texto({ first: 5 });
      expect(r.texto).toContain('Caseta Silao 189.50');
      expect(r).toMatchObject({ paginasLeidas: 1, total: 1, recortado: false });
      const [url] = await lector.imagenes({ paginas: 2, ancho: 700 });
      const png = Buffer.from(url.split(',')[1], 'base64');
      expect(png.readUInt32BE(16)).toBe(700);
    } finally { await lector.cerrar(); }
    expect(b.subarray(0, 5).toString()).toBe('%PDF-'); // el búfer del llamador queda intacto
  });

  it.each([
    ['el filtro está en otro objeto', '/Filter 6 0 R', TEXTO, [L('/FlateDecode')]],
    ['el filtro está en otro objeto, como lista', '/Filter 6 0 R', TEXTO, [L('[ /FlateDecode ]')]],
    ['una fuente se llama «F»', '/Resources<</Font<</F 5 0 R>>>>/Filter/FlateDecode', TEXTO, []],
  ] as Array<[string, string, Buffer, Buffer[]]>)('se lee cuando %s', async (_, dic, texto, sueltos) => {
    const lector = await abrirPdfSeguro(pdf({ dic, datos: deflateSync(texto) }, { sueltos }));
    try { expect((await lector.texto()).texto).toContain('Caseta Silao 189.50'); } finally { await lector.cerrar(); }
  });

  it('se lee cuando el texto sin comprimir dice «stream» y usa una fuente «F»', async () => {
    const lector = await abrirPdfSeguro(pdf({ dic: '', datos: L('BT /F1 12 Tf 72 720 Td (stream uno) Tj /F 12 Tf /F1 12 Tf (stream dos) Tj ET') }));
    try { expect((await lector.texto()).texto).toContain('stream dos'); } finally { await lector.cerrar(); }
  });

  it('los PDF de muestra del repositorio', async () => {
    for (const b of [
      readFileSync('scripts/demo/cinco-agentes/archivos-muestra/carta_porte/orden_c05_1.pdf'),
      readFileSync('scripts/demo/cinco-agentes/archivos-muestra/carta_porte/orden_c05_2.pdf'),
    ]) {
      const lector = await abrirPdfSeguro(b);
      try { expect((await lector.texto({ last: 25 })).texto.length).toBeGreaterThan(40); } finally { await lector.cerrar(); }
    }
  });

  it('una página muy larga se dibuja más chica, sin pasar del área', async () => {
    const lector = await abrirPdfSeguro(pdf(flate(TEXTO), { caja: '0 0 200 14000' }));
    try {
      const [url] = await lector.imagenes({ paginas: 1, ancho: 1_400 });
      const png = Buffer.from(url.split(',')[1], 'base64');
      expect(png.readUInt32BE(20)).toBeLessThanOrEqual(16_001);
      expect(png.readUInt32BE(16)).toBeGreaterThan(200);
    } finally { await lector.cerrar(); }
  });

  it('el error de un PDF dañado o ajeno sale tal cual, no como tope', async () => {
    const lector = await abrirPdfSeguro(L('esto no es un pdf'));
    try { await expect(lector.texto()).rejects.not.toBeInstanceOf(PdfRechazado); } finally { await lector.cerrar(); }
  });
});

describe('medirPdf: archivos chicos que se descomprimen de más', () => {
  it.each([
    ['Flate', { dic: '/Filter/FlateDecode', datos: BOMBA }],
    ['Flate con el nombre escapado', { dic: '/Filter/Fl#61teDecode', datos: BOMBA }],
    ['Flate sin decirlo', { dic: '/Filter 9 0 R', datos: BOMBA }],
    ['Flate dentro de ASCII85', { dic: '/Filter[/A85/Fl]', datos: a85(BOMBA) }],
    ['Flate dos veces', { dic: '/Filter[/FlateDecode/FlateDecode]', datos: deflateSync(BOMBA) }],
    ['Flate dos veces, con un comentario en medio', { dic: '/Filter[/FlateDecode %]\n/FlateDecode]', datos: deflateSync(BOMBA) }],
    ['RunLength sobre Flate', { dic: '/Filter[/FlateDecode/RunLengthDecode]', datos: deflateSync(TEXTO) }],
    ['fila de predictor desmedida', { dic: '/Filter/FlateDecode/DecodeParms<</Predictor 12/Columns 2000000000>>', datos: deflateSync(TEXTO) }],
    ['una palabra «stream» falsa en el diccionario', { dic: '/X(stream\n)/Filter/FlateDecode', datos: BOMBA }],
  ] as Array<[string, Pieza]>)('%s', async (_, p) => { expect(await motivo(pdf(p))).toBe('inflado'); });

  const DOBLE = deflateSync(BOMBA);
  it.each([
    ['el diccionario es muy largo', `/Filter[/FlateDecode/FlateDecode]/Z(${'z'.repeat(70_000)})`, null],
    ['hay una palabra «stream» falsa y luego relleno', `/Filter[/FlateDecode/FlateDecode]/X(stream\n)/Z(${'z'.repeat(70_000)})`, null],
    ['la lista viene separada con un comentario largo', `/Filter[/FlateDecode %${'z'.repeat(3_000)}\n/FlateDecode]`, null],
    ['la lista está en otro objeto', '/Filter 6 0 R', '[/FlateDecode/FlateDecode]'],
    ['un elemento de la lista está en otro objeto', '/Filter[/FlateDecode 6 0 R]', '/FlateDecode'],
    ['la referencia está escrita de otra forma', '/Filter 6.0 0 R', '[/FlateDecode/FlateDecode]'],
  ])('dos filtros encadenados aunque %s', async (_, dic, objeto) => {
    const m = await motivo(pdf({ dic, datos: DOBLE }, { sueltos: objeto === null ? [] : [L(objeto)] }));
    expect(['inflado', 'sin_medir']).toContain(m);
  });

  it('un archivo hecho de llaves de filtro no gasta tiempo de más', async () => {
    expect(await motivo(L(`${'/F '.repeat(1_000_000)}stream\n`))).toBe('inflado');
  });

  it('RunLength y LZW se miden sin materializarlos', async () => {
    expect(await motivo(pdf({ dic: '/Filter/RunLengthDecode', datos: Buffer.alloc(20_000, 129) }), { maxBytesFlujo: 1024 * 1024 })).toBe('inflado');
    expect(await motivo(pdf({ dic: '/Filter/LZWDecode', datos: Buffer.alloc(20_000, 0) }), { maxBytesFlujo: 10_000 })).toBe('inflado');
  });

  it('la suma de los flujos también tiene tope', async () => {
    const extra = Array.from({ length: 6 }, () => ({ dic: '/Filter/FlateDecode', datos: deflateSync(Buffer.alloc(1024 * 1024)) }));
    await expect(medirPdf(pdf(flate(TEXTO), { extra }))).resolves.toMatchObject({ flujos: 7 });
    expect(await motivo(pdf(flate(TEXTO), { extra }), { maxBytesTotal: 4 * 1024 * 1024 })).toBe('inflado');
  });

  it('contenido cifrado: chico se acepta suponiendo lo peor, grande no', async () => {
    const cifrado = (n: number): Pieza => ({ dic: '/Filter/FlateDecode', datos: Buffer.alloc(n, 0x41) });
    await expect(medirPdf(pdf(cifrado(20_000)))).resolves.toMatchObject({ bytesInflados: 0 });
    expect(await motivo(pdf(cifrado(400_000)))).toBe('sin_medir');
  });

  it('un archivo hecho de la palabra «stream» no gasta tiempo cuadrático', async () => {
    const antes = performance.now();
    await medirPdf(L('stream'.repeat(300_000))).catch(() => {});
    await medirPdf(L('stream\n'.repeat(300_000))).catch(() => {});
    expect(performance.now() - antes).toBeLessThan(8_000);
  });

  it('peso, páginas declaradas y tamaño de página', async () => {
    expect(await motivo(Buffer.alloc(2_000), { maxBytes: 1_000 })).toBe('peso');
    const muchas = await abrirPdfSeguro(pdf(flate(TEXTO)), { maxPaginas: 0 });
    try { await expect(muchas.texto({ last: 25 })).rejects.toMatchObject({ motivo: 'paginas' }); } finally { await muchas.cerrar(); }
    const plana = await abrirPdfSeguro(pdf(flate(TEXTO), { caja: '0 0 0.001 100000' }));
    try { await expect(plana.imagenes({ paginas: 1, ancho: 1_400 })).rejects.toMatchObject({ motivo: 'lienzo' }); } finally { await plana.cerrar(); }
  });
});
