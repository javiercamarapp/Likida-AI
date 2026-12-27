// ═══════════════════════════════════════════════════════════════════════════
// LECTOR SEGURO DE PDF: la puerta a `pdf-parse` (pdfjs) para un archivo que llega de fuera.
//
// POR QUÉ. El tope de bytes acota el archivo, no lo que se descomprime: un flujo de pocos KB puede inflarse a GB, y pdfjs no tiene tope.
// Tampoco lo tiene el lienzo: una página declara el tamaño que quiera. Aquí se mide ANTES de abrir y se acota lo que se dibuja. Y como medir
// bytes no dice cuánto trabajo pide un documento, pdfjs corre en OTRO PROCESO (`pdf_proceso.ts`) con tope de memoria y de tiempo.
//
// API (firmas exactas)
//   abrirPdfSeguro(bytes: Uint8Array, limites?: Partial<LimitesPdf>): Promise<PdfSeguro>
//     .texto(paginas?: { first?: number } | { last?: number }): Promise<TextoPdf>    → { texto, paginasLeidas, total, recortado }
//     .imagenes(o: { paginas: number; ancho: number }): Promise<string[]>            → data URL PNG de las primeras `paginas`
//     .cerrar(): Promise<void>                                                       → SIEMPRE en `finally`
//   medirPdf(bytes: Uint8Array, limites?: Partial<LimitesPdf>): Promise<MedicionPdf> → { flujos, bytesInflados, bytesSinMedir }
//   class PdfRechazado extends Error { motivo: 'peso' | 'inflado' | 'sin_medir' | 'paginas' | 'lienzo' | 'tiempo' | 'memoria' | 'no_disponible' }
//   LIMITES_PDF: Readonly<LimitesPdf>
//
// USO
//   const pdf = await abrirPdfSeguro(bytes);
//   try { const { texto, total } = await pdf.texto({ first: 5 }); … await pdf.imagenes({ paginas: 2, ancho: 1400 }); } finally { await pdf.cerrar(); }
//   · Un PDF dañado o con contraseña lanza el error de pdf-parse TAL CUAL (el de contraseña trae «password» en `name`/`message`).
//   · `sin_medir`: el contenido viene cifrado (abre sin contraseña, pero sus flujos no se pueden medir) y es demasiado grande para
//     aceptarlo a ciegas. No es un archivo dañado: mándalo a revisión humana o pide una versión sin protección.
//   · `no_disponible`: el lector no arrancó en este entorno. No dice nada del archivo: queda registrado y se puede reintentar.
//
// QUÉ GARANTIZA: bytes del archivo; bytes inflados por flujo y en total; filtros de expansión encadenados fuera; número de páginas; ancho,
// alto y área del lienzo (la página se dibuja más chica si hace falta); píxeles por imagen incrustada; texto devuelto; sin `eval` de pdfjs.
// Que un PDF no agota la memoria ni ocupa el hilo principal: lo que pase adentro termina con el proceso lector (`tiempo` o `memoria`).
// QUÉ NO: que un documento legítimo pero enorme se lea; si pasa de los topes se rechaza y lo mira una persona.
// ═══════════════════════════════════════════════════════════════════════════
import { createInflate } from 'node:zlib';
import { setImmediate as cederTurno } from 'node:timers/promises';
import { abrirProcesoPdf, ErrorDelLector, LectorPdfCaido, type RecursosPdf } from './pdf_proceso';

export type MotivoPdfRechazado = 'peso' | 'inflado' | 'sin_medir' | 'paginas' | 'lienzo' | 'tiempo' | 'memoria' | 'no_disponible';

const MENSAJES: Record<MotivoPdfRechazado, string> = {
  peso: 'El PDF pesa demasiado para leerse.',
  inflado: 'El PDF se descomprime a un tamaño que no se puede leer con seguridad.',
  sin_medir: 'El PDF viene protegido y no se pudo comprobar su contenido. Guarda una copia sin protección (Imprimir, Guardar como PDF) y súbela.',
  paginas: 'El PDF declara demasiadas páginas para leerse.',
  lienzo: 'Una página del PDF tiene un tamaño que no se puede dibujar.',
  tiempo: 'El PDF tardó demasiado en leerse. Súbelo con menos páginas o en una versión más ligera.',
  memoria: 'El PDF es demasiado complejo para leerse con seguridad.',
  no_disponible: 'El lector de PDF no está disponible en este momento. Inténtalo de nuevo más tarde.',
};

export class PdfRechazado extends Error {
  constructor(readonly motivo: MotivoPdfRechazado) {
    super(MENSAJES[motivo]);
    this.name = 'PdfRechazado';
  }
}

export interface LimitesPdf {
  maxBytes: number;
  /** Bytes inflados de un flujo que no es imagen (texto de página, fuente, índice). */
  maxBytesFlujo: number;
  /** Bytes inflados de un flujo declarado como imagen: un escaneo a color sin JPEG llega a decenas de MB. */
  maxBytesImagen: number;
  maxBytesTotal: number;
  /** Tope supuesto para lo que no se puede medir, tomando la peor razón posible de cada filtro. */
  maxBytesSinMedir: number;
  maxPaginas: number;
  /** Páginas que se procesan en una lectura, aunque el documento tenga más o no se pida un rango. */
  maxPaginasLectura: number;
  /** Lado y área del lienzo, en píxeles. */
  maxLadoLienzo: number;
  maxAreaLienzo: number;
  maxPixelesImagen: number;
  maxCaracteresTexto: number;
  /** Códigos que puede cubrir por rangos un mapa de caracteres. Unicode entero son 1.1 millones. */
  maxCodigosMapa: number;
  msMedicion: number;
}

const MB = 1024 * 1024;
export const LIMITES_PDF: Readonly<LimitesPdf> = {
  maxBytes: 10 * MB,
  maxBytesFlujo: 32 * MB,
  maxBytesImagen: 96 * MB,
  maxBytesTotal: 384 * MB,
  maxBytesSinMedir: 256 * MB,
  maxPaginas: 5_000,
  maxPaginasLectura: 200,
  maxLadoLienzo: 16_000,
  maxAreaLienzo: 24_000_000,
  maxPixelesImagen: 60_000_000,
  maxCaracteresTexto: 5_000_000,
  maxCodigosMapa: 2_000_000,
  msMedicion: 15_000,
};

export interface MedicionPdf { flujos: number; bytesInflados: number; bytesSinMedir: number }
export interface TextoPdf { texto: string; paginasLeidas: number; total: number; recortado: boolean }

// ── Medición de los flujos ──────────────────────────────────────────────────

/** Razón máxima salida/entrada de cada filtro que expande: para suponer lo peor de lo que no se puede medir. */
const PEOR_RAZON = { flate: 1_032, lzw: 2_730, rl: 64 } as const;
type Filtro = keyof typeof PEOR_RAZON | 'a85' | 'ahx';
const FILTROS: Record<string, Filtro> = {
  FlateDecode: 'flate', Fl: 'flate', LZWDecode: 'lzw', LZW: 'lzw', RunLengthDecode: 'rl', RL: 'rl',
  ASCII85Decode: 'a85', A85: 'a85', ASCIIHexDecode: 'ahx', AHx: 'ahx',
};
const expande = (f: Filtro): f is keyof typeof PEOR_RAZON => f !== 'a85' && f !== 'ahx';

/** Un mapa de caracteres más largo no se revisa aquí: de lo que pida se encarga el tope de memoria del proceso lector. */
const MAX_BYTES_MAPA = 2 * MB;

/** ¿Los rangos de este mapa de caracteres (si lo es) cubren más códigos de los que existen? Pocos bytes piden una tabla de ese tamaño. */
function mapaExcesivo(d: Buffer, maxCodigos: number): boolean {
  if (!d.includes('begincidrange') && !d.includes('beginbfrange')) return false;
  let codigos = 0;
  for (const bloque of d.toString('latin1').split(/begin(?:cid|bf)range/).slice(1)) {
    for (const r of bloque.split('end', 1)[0].matchAll(/<([0-9a-f]{1,8})>\s{0,8}<([0-9a-f]{1,8})>\s{0,8}(?=[<[\d])/gi)) {
      codigos += Math.max(0, parseInt(r[2], 16) - parseInt(r[1], 16) + 1);
      if (codigos > maxCodigos) return true;
    }
  }
  return false;
}

/**
 * Cuenta lo que infla un flujo zlib sin guardarlo. Un flujo cortado o dañado cuenta lo que alcanzó a salir (pdfjs también lo usa). Si lo que
 * sale empieza como OTRO flujo zlib se guarda (`interior`) para medirlo también: el segundo filtro puede estar escrito donde aquí no se ve.
 */
function contarFlate(datos: Buffer, tope: number, maxCodigos: number): Promise<{ salida: number; leidos: number; interior: Buffer | null }> {
  return new Promise((resolver, fallar) => {
    let salida = 0;
    let trozos: Buffer[] | null = [];
    let mapa: Buffer[] | null = []; // lo que sale, mientras quepa en lo que ocupa un mapa de caracteres
    const z = createInflate();
    const listo = (): void => {
      if (mapa !== null && mapaExcesivo(Buffer.concat(mapa), maxCodigos)) { fallar(new PdfRechazado('inflado')); return; }
      const dentro = trozos === null ? null : Buffer.concat(trozos);
      resolver({ salida, leidos: z.bytesWritten, interior: dentro !== null && cabeceraZlib(dentro) ? dentro : null });
    };
    z.on('data', (trozo: Buffer) => {
      salida += trozo.length;
      if (salida > tope) { z.destroy(); fallar(new PdfRechazado('inflado')); return; }
      if (mapa !== null) { if (salida > MAX_BYTES_MAPA) mapa = null; else mapa.push(trozo); }
      if (trozos !== null) { trozos.push(trozo); if (salida >= 2 && trozos.length === 1 && !cabeceraZlib(trozo)) trozos = null; }
    });
    z.on('end', listo);
    z.on('error', listo);
    z.end(datos);
  });
}

function contarRunLength(datos: Buffer): number {
  let salida = 0;
  for (let i = 0; i < datos.length && datos[i] !== 128;) {
    if (datos[i] < 128) { salida += datos[i] + 1; i += datos[i] + 2; } else { salida += 257 - datos[i]; i += 2; }
  }
  return salida;
}

/** Solo las longitudes del LZW de PDF: nunca arma las cadenas. */
function contarLzw(datos: Buffer, anticipo: 0 | 1, tope: number): number {
  const largo = new Uint32Array(4_097).fill(1);
  let siguiente = 258; let bits = 9; let acumulado = 0; let tengo = 0; let previo = 0; let salida = 0;
  for (const byte of datos) {
    acumulado = ((acumulado << 8) | byte) & 0xffffff; tengo += 8;
    if (tengo < bits) continue;
    tengo -= bits;
    const codigo = (acumulado >>> tengo) & ((1 << bits) - 1);
    if (codigo === 257) break;
    if (codigo === 256) { siguiente = 258; bits = 9; previo = 0; continue; }
    const actual = codigo < 256 ? 1 : codigo < siguiente ? largo[codigo] : previo + 1;
    salida += actual;
    if (salida > tope) throw new PdfRechazado('inflado');
    if (previo > 0 && siguiente < 4_096) { largo[siguiente] = previo + 1; siguiente += 1; }
    const n = siguiente + anticipo;
    bits = n >= 2_048 ? 12 : n >= 1_024 ? 11 : n >= 512 ? 10 : 9;
    previo = actual;
  }
  return salida;
}

function deAscii85(d: Buffer): Buffer {
  const salida: number[] = [];
  let grupo = 0; let n = 0;
  for (const c of d) {
    if (c === 0x7e) break; // «~>»
    if (c <= 0x20) continue;
    if (c === 0x7a && n === 0) { salida.push(0, 0, 0, 0); continue; } // «z»
    grupo = grupo * 85 + (c - 33); n += 1;
    if (n === 5) { salida.push((grupo / 16_777_216) & 255, (grupo >>> 16) & 255, (grupo >>> 8) & 255, grupo & 255); grupo = 0; n = 0; }
  }
  if (n > 1) {
    for (let i = n; i < 5; i += 1) grupo = grupo * 85 + 84;
    salida.push(...[(grupo / 16_777_216) & 255, (grupo >>> 16) & 255, (grupo >>> 8) & 255].slice(0, n - 1));
  }
  return Buffer.from(salida);
}

function deAsciiHex(d: Buffer): Buffer {
  const fin = d.indexOf(0x3e);
  return Buffer.from((fin < 0 ? d : d.subarray(0, fin)).toString('latin1').replace(/[^0-9a-f]/gi, ''), 'hex');
}

const cabeceraZlib = (d: Buffer): boolean => d.length >= 2 && (d[0] & 0x0f) === 8 && ((d[0] << 8) + d[1]) % 31 === 0;

interface DiccionarioFlujo {
  listas: Filtro[][];
  /** Objetos donde está escrito el filtro («/Filter 6 0 R»). */
  objetos: number[];
  /** El filtro está escrito de una forma que no se puede saber cuál es. */
  ilegible: boolean;
  imagen: boolean; anticipo: 0 | 1; columnas: number;
}

/** Lo más que ocupa el valor de un filtro. Quien lo rellene más allá de esto lo está escondiendo. */
const MAX_VALOR_FILTRO = 1_024;
/** Llaves de filtro entre un flujo y el siguiente: cada una cuesta leer su valor. */
const MAX_LLAVES_FILTRO = 50_000;
const NOMBRE_FILTRO = /\/(FlateDecode|Fl|LZWDecode|LZW|RunLengthDecode|RL|ASCII85Decode|A85|ASCIIHexDecode|AHx)(?=[\s/[\]<>()%]|$)/g;
const filtrosDe = (t: string): Filtro[] => [...t.matchAll(NOMBRE_FILTRO)].map((m) => FILTROS[m[1]]);

/** El valor de un filtro: nombres, o la referencia a otro objeto. Otra cosa no es un filtro (vacío). `null` = no se puede saber qué dice. */
function leerValorFiltro(crudo: string): { filtros: Filtro[] } | { objeto: number } | null {
  const valor = crudo.replace(/%[^\r\n]*/g, ' ').replace(/\s+/g, ' ').trimStart();
  const cortado = crudo.length >= MAX_VALOR_FILTRO;
  if (valor.startsWith('/')) return { filtros: filtrosDe(/^\/[^\s/[\]<>()]*/.exec(valor)![0]) };
  if (valor.startsWith('[')) {
    const fin = valor.indexOf(']');
    if (fin < 0) return cortado ? null : { filtros: [] };
    const lista = valor.slice(1, fin);
    return lista.replace(/\/[^\s/[\]<>()]*/g, '').trim() === '' ? { filtros: filtrosDe(lista) } : null;
  }
  const referencia = /^([^\s/[\]<>()]{1,40}) ([^\s/[\]<>()]{1,40}) R(?![^\s/[\]<>()])/.exec(valor);
  if (referencia) return /^\d{1,10}$/.test(referencia[1]) ? { objeto: Number(referencia[1]) } : null;
  return cortado && valor.length < 100 ? null : { filtros: [] };
}

/** Los nombres pueden venir con escapes («/Fl#61teDecode»), y el NUL también separa. */
const textoDePdf = (t: string): string => t.replace(/\0/g, ' ').replace(/#([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

/**
 * Lo que dice el diccionario que antecede a un flujo. La llave puede venir repetida (los PDF de macOS escriben `/Filter` dos veces): cada
 * aparición es una lista de filtros aparte, no una cadena de filtros.
 */
function leerDiccionario(ventana: string): DiccionarioFlujo {
  const t = textoDePdf(ventana);
  const listas = new Map<string, Filtro[]>();
  const objetos: number[] = [];
  let ilegible = false;
  // La ventana trae también los objetos sin flujo que hubo antes; ahí «/F» es otra cosa (las banderas de una nota, un archivo anexo).
  const propio = t.lastIndexOf('obj');
  let vistas = 0;
  for (const llave of t.matchAll(/\/(Filter|F)(?=[\s/[%])/g)) {
    if ((vistas += 1) > MAX_LLAVES_FILTRO) throw new PdfRechazado('inflado');
    const v = leerValorFiltro(t.slice(llave.index + llave[0].length, llave.index + llave[0].length + MAX_VALOR_FILTRO));
    const cuenta = llave[1] === 'Filter' || llave.index > propio;
    if (v === null) ilegible ||= cuenta;
    else if ('objeto' in v) { if (cuenta) objetos.push(v.objeto); }
    else if (v.filtros.length > 0) listas.set(v.filtros.join(), v.filtros);
  }
  let columnas = 0;
  for (const c of t.matchAll(/\/Columns\s{0,20}(\d{1,15})/g)) columnas = Math.max(columnas, Number(c[1]));
  return {
    listas: [...listas.values()], objetos, ilegible,
    imagen: /\/Subtype\s{0,20}\/Image\b/.test(t),
    anticipo: /\/EarlyChange\s{0,20}0\b/.test(t) ? 0 : 1,
    columnas,
  };
}

/** Dónde empieza cada objeto del archivo. Se arma UNA vez por documento: recorrerlo por cada flujo costaría el cuadrado. */
type IndiceObjetos = { texto: string; donde: Map<number, number[]> };
const MAX_OBJETOS = 300_000;

/**
 * Solo hay índice si no hay forma de que el lector encuentre OTRA definición de un objeto: sin objetos guardados dentro de un flujo («/W» es la
 * llave de su índice) y con todos los encabezados «6 0 obj» a la vista. Si no, `null`.
 */
function indiceDeObjetos(texto: string): IndiceObjetos | null {
  if (/\/W(?=[\s/[%])/.test(texto)) return null;
  const donde = new Map<number, number[]>();
  let encabezados = 0; let palabras = 0;
  for (const e of texto.matchAll(/(?<![\w.+-])(\d{1,10})\s+\d{1,5}\s+obj/g)) {
    if ((encabezados += 1) > MAX_OBJETOS) return null;
    const n = Number(e[1]);
    const lugares = donde.get(n);
    if (lugares) lugares.push(e.index + e[0].length); else donde.set(n, [e.index + e[0].length]);
  }
  for (const _ of texto.matchAll(/(?<!end)obj/g)) if ((palabras += 1) > encabezados) return null;
  return palabras === encabezados ? { texto, donde } : null;
}

/** Definiciones que se revisan por flujo; un PDF guardado muchas veces trae algunas por objeto, no miles. */
const MAX_DEFINICIONES = 1_000;

/** Los filtros escritos en otro objeto. `null` = no se puede saber cuáles son. */
function filtrosDeObjetos(indice: IndiceObjetos | null, objetos: readonly number[]): Filtro[][] | null {
  if (indice === null) return null;
  const listas = new Map<string, Filtro[]>();
  let revisadas = 0;
  for (const n of objetos) {
    const lugares = indice.donde.get(n) ?? [];
    if (lugares.length === 0 || (revisadas += lugares.length) > MAX_DEFINICIONES) return null;
    for (const lugar of lugares) {
      const d = leerValorFiltro(indice.texto.slice(lugar, lugar + MAX_VALOR_FILTRO));
      if (d === null || 'objeto' in d) return null;
      listas.set(d.filtros.join(), d.filtros);
    }
  }
  return [...listas.values()];
}

const unirDiccionarios = (a: DiccionarioFlujo, b: DiccionarioFlujo): DiccionarioFlujo => ({
  listas: [...a.listas, ...b.listas.filter((x) => !a.listas.some((y) => y.join() === x.join()))],
  objetos: [...new Set([...a.objetos, ...b.objetos])], ilegible: a.ilegible || b.ilegible,
  imagen: a.imagen || b.imagen, anticipo: a.anticipo === 0 ? 0 : b.anticipo, columnas: Math.max(a.columnas, b.columnas),
});

/** Infla (sin guardar) todos los flujos del PDF y lanza `PdfRechazado` si alguno o la suma pasa de los topes. No valida el PDF. */
export async function medirPdf(bytes: Uint8Array, limites: Partial<LimitesPdf> = {}): Promise<MedicionPdf> {
  const l: LimitesPdf = { ...LIMITES_PDF, ...limites };
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > l.maxBytes) throw new PdfRechazado('peso');
  const m: MedicionPdf = { flujos: 0, bytesInflados: 0, bytesSinMedir: 0 };
  let inicioDic = 0; let finVentana = 0; let dic: DiccionarioFlujo = leerDiccionario('');
  let indice: IndiceObjetos | null | undefined; // solo se arma si un filtro está escrito en otro objeto
  let finPrevio = -1; // primer `endstream` después del flujo anterior
  // Presupuestos de TRABAJO: la palabra «stream» repetida, o varios flujos que terminan en los mismos bytes, harían recorrer el archivo
  // una vez por cada uno. Un PDF honesto recorre cada tramo una sola vez.
  let leido = 0; let vistos = 0; let finDeLinea = -1; let inicioPrevio = -1;
  const presupuesto = 4 * b.length + 32 * MB;
  const empezo = performance.now(); let cedido = empezo;
  for (let p = b.indexOf('stream'); p >= 0; p = b.indexOf('stream', p + 6)) {
    if (p >= 3 && b.toString('latin1', p - 3, p) === 'end') continue;
    // Se mide en el hilo principal: se le devuelve el turno seguido, y hay un plazo para todo el archivo.
    const ahora = performance.now();
    if (ahora - empezo > l.msMedicion) throw new PdfRechazado('tiempo');
    if (ahora - cedido > 20) { await cederTurno(); cedido = performance.now(); }
    // El diccionario va entre el fin del flujo anterior y este. Si no hubo fin de por medio, la palabra anterior pudo no abrir un flujo: lo que
    // ya se leyó sigue contando y solo se lee lo nuevo (con un traslape, por si la palabra cayó en medio de un valor).
    const sigue = finPrevio >= p;
    const inicioVentana = sigue ? Math.max(finVentana - MAX_VALOR_FILTRO - 16, inicioDic) : Math.max(0, finPrevio);
    if (!sigue) inicioDic = inicioVentana;
    finVentana = p;
    vistos += p - inicioVentana;
    if (vistos > presupuesto) throw new PdfRechazado('inflado');
    const nuevo = leerDiccionario(b.toString('latin1', inicioVentana, p));
    dic = sigue ? unirDiccionarios(dic, nuevo) : nuevo;
    if (dic.objetos.length > 0) {
      if (indice === undefined) indice = indiceDeObjetos(textoDePdf(b.toString('latin1')));
      const listas = filtrosDeObjetos(indice, dic.objetos);
      dic = unirDiccionarios({ ...dic, objetos: [], ilegible: dic.ilegible || listas === null }, { ...dic, objetos: [], listas: (listas ?? []).filter((x) => x.length > 0) });
    }
    // Los datos empiezan tras el salto de línea que sigue a la palabra, como los toma pdfjs.
    if (finDeLinea < p + 6) {
      finDeLinea = p + 6;
      while (finDeLinea < b.length && b[finDeLinea] !== 10 && b[finDeLinea] !== 13) finDeLinea += 1;
    }
    const inicio = finDeLinea + (b[finDeLinea] === 13 && b[finDeLinea + 1] === 10 ? 2 : 1);
    if (inicio === inicioPrevio) continue; // los mismos datos, ya medidos
    inicioPrevio = inicio;
    if (finPrevio < inicio) { const fin = b.indexOf('endstream', inicio); finPrevio = fin < 0 ? b.length : fin; }
    m.flujos += 1;
    if (dic.columnas > 1_000_000) throw new PdfRechazado('inflado'); // el predictor reserva una fila de ese ancho
    for (const filtros of dic.listas.length > 0 ? dic.listas : [[]]) {
      leido += await medirFlujo(b.subarray(inicio), Math.max(0, finPrevio - inicio), filtros, dic, l, m);
      if (leido > presupuesto) throw new PdfRechazado('inflado');
    }
    if (m.bytesInflados > l.maxBytesTotal) throw new PdfRechazado('inflado');
    if (dic.ilegible || m.bytesSinMedir > l.maxBytesSinMedir) throw new PdfRechazado('sin_medir');
  }
  return m;
}

/** Suma a `m` lo que infla UN flujo y regresa cuántos bytes de entrada hubo que leer. */
async function medirFlujo(desde: Buffer, largo: number, lista: readonly Filtro[], dic: DiccionarioFlujo, l: LimitesPdf, m: MedicionPdf): Promise<number> {
  const filtros = [...lista];
  let datos = desde;
  while (filtros[0] === 'a85' || filtros[0] === 'ahx') {
    const crudo = datos === desde ? datos.subarray(0, largo) : datos;
    datos = filtros.shift() === 'a85' ? deAscii85(crudo) : deAsciiHex(crudo);
  }
  // Un filtro que expande seguido de otro multiplica las razones; ningún generador honesto los encadena.
  if (filtros.filter(expande).length > 1 || filtros.slice(1).some((f) => !expande(f))) throw new PdfRechazado('inflado');
  const tope = Math.min(dic.imagen ? l.maxBytesImagen : l.maxBytesFlujo, l.maxBytesTotal - m.bytesInflados);
  const filtro = filtros[0];
  if (filtro === 'rl' || filtro === 'lzw') {
    const finito = datos === desde ? datos.subarray(0, largo) : datos;
    const n = filtro === 'rl' ? contarRunLength(finito) : contarLzw(finito, dic.anticipo, tope);
    if (n > tope) throw new PdfRechazado('inflado');
    m.bytesInflados += n;
    return finito.length;
  }
  if (cabeceraZlib(datos)) {
    let tramo = await contarFlate(datos, tope, l.maxCodigosMapa); // se delimita solo: no depende del `/Length` declarado
    let trabajo = tramo.leidos;
    m.bytesInflados += tramo.salida;
    while (tramo.interior !== null) {
      trabajo += tramo.interior.length;
      tramo = await contarFlate(tramo.interior, tope, l.maxCodigosMapa);
      m.bytesInflados += tramo.salida;
    }
    return trabajo;
  }
  if (filtro === undefined && mapaExcesivo((datos === desde ? datos.subarray(0, largo) : datos).subarray(0, MAX_BYTES_MAPA), l.maxCodigosMapa)) {
    throw new PdfRechazado('inflado');
  }
  if (filtro === 'flate') {
    // Contenido cifrado: no se puede medir, se supone la peor razón.
    m.bytesSinMedir += (datos === desde ? largo : datos.length) * PEOR_RAZON.flate;
  }
  return datos === desde ? 0 : largo;
}

// ── Lectura ─────────────────────────────────────────────────────────────────

export interface PdfSeguro {
  texto(paginas?: { first?: number; last?: number }): Promise<TextoPdf>;
  imagenes(o: { paginas: number; ancho: number }): Promise<string[]>;
  cerrar(): Promise<void>;
}

/** Lo que un proceso lector caído o un tope suyo significa para quien llama. El error propio de pdfjs sale tal cual. */
function traducir(e: unknown): unknown {
  if (e instanceof LectorPdfCaido) return new PdfRechazado(e.motivo);
  if (e instanceof ErrorDelLector && e.motivo !== null && e.motivo in MENSAJES) return new PdfRechazado(e.motivo as MotivoPdfRechazado);
  return e;
}

/** Mide el PDF y prepara su lectura. Lanza `PdfRechazado` antes de que pdfjs vea un solo byte; el proceso lector arranca en la primera lectura. */
export async function abrirPdfSeguro(bytes: Uint8Array, limites: Partial<LimitesPdf> = {}, recursos: Partial<RecursosPdf> = {}): Promise<PdfSeguro> {
  const l: LimitesPdf = { ...LIMITES_PDF, ...limites };
  await medirPdf(bytes, l);
  const lector = abrirProcesoPdf(bytes, l, recursos);
  const traducido = async <T>(lectura: Promise<T>): Promise<T> => { try { return await lectura; } catch (e) { throw traducir(e); } };
  return {
    texto: (paginas) => traducido(lector.texto(paginas)),
    imagenes: (o) => traducido(lector.imagenes(o)),
    cerrar: () => lector.cerrar(),
  };
}
