// ═══════════════════════════════════════════════════════════════════════════
// LECTURA ACOTADA DE UN LIBRO (.xlsx/.ods = zip) ANTES DE ENTREGARLO A SHEETJS
// (escaneo de seguridad del 2-dic-2026: F2 + F57 + F64 + F46, F3, F13 y F8).
//
// EL PROBLEMA DE FONDO. SheetJS descomprime TODAS las entradas del zip, de golpe y sin tope de salida. Cada guarda del repo
// decidía mirando OTRA cosa que SheetJS:
//   · los tamaños DECLARADOS en el directorio central (los escribe quien arma el archivo y puede mentir: SheetJS toma el
//     método y los tamaños del encabezado LOCAL, no del central);
//   · la firma `PK\x03\x04` al inicio (SheetJS también trata como zip lo que empieza con `PK` + dos bytes < 9, y un
//     contenedor CFB con versión 0.0);
//   · el campo de entradas «totales» del fin del directorio (SheetJS itera las de «este disco», `EOCD+8`) y un fin de
//     directorio buscado en una ventana distinta (SheetJS toma la ÚLTIMA firma `PK\x05\x06` del archivo entero);
//   · solo algunas entradas (`.xml`/`.pdf`), cuando SheetJS infla todas.
//
// LA SOLUCIÓN. Este módulo lee el zip EXACTAMENTE como lo lee SheetJS (misma firma de fin, mismo conteo, mismo desplazamiento,
// método y tamaños del encabezado local) y, además de los tamaños declarados, INFLA DE VERDAD cada entrada con un tope duro
// (`maxOutputLength` de zlib: nunca se materializa más que el tope). Lo que no cuadra entre el directorio central, el
// encabezado local y lo realmente inflado se rechaza: un zip honesto nunca se ve así. Solo lo que sobrevive a esta medición
// llega a `XLSX.read`.
//
// EL INPUT TAMBIÉN SE ACOTA. Acotar la salida y el número de entradas no basta: varias entradas pueden EMPEZAR en una misma
// cadena de bloques deflate vacíos (`02 08 20 80 00` repetido; salida 0 B) y cada una la recorre otra vez, de modo que la propia
// guarda se vuelve el amplificador (un zip de 3 MB con 2,000 entradas costaba ~38 s de CPU síncrona). Los flujos de un zip honesto
// son DISJUNTOS: lo que se lee entre todos no puede pasar del tamaño del archivo.
//
// LA DIMENSIÓN DE LA HOJA (F8). `sheetRows` corta las FILAS, no las columnas ni el rectángulo `!ref`: dos celdas sueltas
// (`XFD1` y `A50000`) bastan para que `sheet_to_json({ defval: '' })` materialice miles de millones de entradas. Las
// funciones de abajo acotan el rectángulo ANTES de ese paso (el `!ref` solo existe una vez parseada la hoja; parsear no lo
// materializa). Una `!ref` que existe y no se puede interpretar se RECHAZA: jamás se lee como «sin límite».
// ═══════════════════════════════════════════════════════════════════════════
import { inflateRawSync } from 'node:zlib';
import { utils as utilidadesHoja } from 'xlsx';

export type MotivoZipRechazado =
  /** El zip no se puede leer o sus capas se contradicen (directorio, encabezado local, tamaños, lo realmente inflado). */
  | 'corrupto'
  /** Método de compresión o cifrado que SheetJS tampoco lee. */
  | 'no_admitido'
  /** Marcas o campos zip64: un libro dentro de los topes no los necesita y SheetJS los interpreta distinto. */
  | 'zip64'
  | 'demasiadas_entradas'
  /** Una entrada (declarada o realmente inflada) pasa del tope por entrada. */
  | 'entrada_grande'
  /** La suma (declarada o realmente inflada) pasa del tope total. */
  | 'demasiado_grande'
  /** Una entrada grande con una razón descomprimido/comprimido de bomba. */
  | 'razon_desmedida';

const MENSAJES: Record<MotivoZipRechazado, string> = {
  corrupto: 'El archivo comprimido está dañado o incompleto.',
  no_admitido: 'El archivo comprimido usa un método de compresión o un cifrado no admitido.',
  zip64: 'El archivo comprimido es demasiado grande para leerse.',
  demasiadas_entradas: 'El archivo comprimido trae demasiados elementos para ser un libro de Excel.',
  entrada_grande: 'Una parte del archivo comprimido se descomprimiría a un tamaño desmedido.',
  demasiado_grande: 'El archivo comprimido se descomprimiría a un tamaño desmedido.',
  razon_desmedida: 'El archivo comprimido se descomprimiría a un tamaño desmedido para lo que pesa.',
};

/** Lo que lanza `medirZipInflado`. El llamador traduce `motivo` a su propio mensaje/estatus. */
export class ZipInfladoRechazado extends Error {
  constructor(readonly motivo: MotivoZipRechazado) {
    super(MENSAJES[motivo]);
    this.name = 'ZipInfladoRechazado';
  }
}

function rechazar(motivo: MotivoZipRechazado): never { throw new ZipInfladoRechazado(motivo); }

export interface LimitesZipInflado {
  /** Entradas que puede traer el zip (las que SheetJS iteraría). */
  maxEntradas: number;
  /** Bytes descomprimidos de UNA entrada. */
  maxBytesEntrada: number;
  /** Bytes descomprimidos entre TODAS las entradas. */
  maxBytesTotal: number;
  /** Descomprimido/comprimido máximo por entrada. Sin valor, no hay regla de razón. */
  razonMax?: number;
  /** Debajo de este tamaño no se juzga la razón (un XML chico comprime mucho sin ser bomba). */
  parteChicaBytes?: number;
}

export interface MedicionZipInflado {
  entradas: number;
  /** Bytes que de verdad se inflan entre todas las entradas. */
  bytesInflados: number;
}

const MAGIA_CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/**
 * ¿SheetJS tratará estos bytes como un zip? Replica su despacho (`readSync`): `PK` seguido de dos bytes < 9 (no solo
 * `PK\x03\x04`: también `PK\x01\x02`, `PK\x05\x06`, `PK\x07\x08`…) y un contenedor CFB con versión 0.0, que reenvía a su
 * lector de zip. Un CSV que empieza con «PK,…» no lo es (el tercer byte es una coma).
 */
export function esZipParaSheetJS(bytes: Uint8Array): boolean {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] < 0x09 && bytes[3] < 0x09) return true;
  return bytes.length >= 512 && MAGIA_CFB.every((b, i) => bytes[i] === b) && bytes[24] === 0 && bytes[25] === 0 && bytes[26] === 0 && bytes[27] === 0;
}

/**
 * Suma a lo ya consumido los bytes de ENTRADA que zlib dice haber leído de un flujo (`engine.bytesWritten`). Falla CERRADO: si el dato
 * no es un número finito y no negativo (`undefined` si otra versión de Node cambia la forma de `info`, `NaN`, `Infinity`, un negativo)
 * se rechaza como corrupto. Con un `NaN` la cuenta quedaría en `NaN`, `NaN > n` es falso y la guarda de «los flujos no se solapan» se
 * apagaría en silencio, sin error ni aviso. Pura y exportada para probarla directo (zlib no se deja simular entero).
 */
export function sumarConsumido(acumulado: number, leido: unknown): number {
  if (typeof leido !== 'number' || !Number.isFinite(leido) || leido < 0) return rechazar('corrupto');
  return acumulado + leido;
}

const FIRMA_CENTRAL = 0x02014b50;
const FIRMA_LOCAL = 0x04034b50;
/** Bits de cifrado/enmascarado del encabezado: SheetJS lanza «Unsupported ZIP encryption». */
const BANDERAS_CIFRADO = 0x2041;
const BANDERA_DESCRIPTOR = 0x0008;
const CAMPO_ZIP64 = 0x0001;

interface RegistroCentral {
  desplazamiento: number;
  banderas: number;
  metodo: number;
  comprimido: number;
  tamano: number;
}

/**
 * Mide un zip como lo leería SheetJS e INFLA cada entrada con tope. Lanza `ZipInfladoRechazado` si algo no cuadra o pasa de
 * los topes; si regresa, lo que SheetJS inflará es, como máximo, lo medido aquí. No valida que sea un libro de Excel.
 */
export function medirZipInflado(bytes: Uint8Array, limites: LimitesZipInflado): MedicionZipInflado {
  const n = bytes.length;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number): number => (p < 0 || p + 2 > n ? rechazar('corrupto') : v.getUint16(p, true));
  const u32 = (p: number): number => (p < 0 || p + 4 > n ? rechazar('corrupto') : v.getUint32(p, true));
  /** ¿El campo extra [ini, ini+largo) trae el de zip64 (0x0001)? Mismo recorrido por registros que el de SheetJS. */
  const traeZip64 = (ini: number, largo: number): boolean => {
    const fin = ini + largo;
    for (let p = ini; p + 4 <= fin; p += 4 + u16(p + 2)) if (u16(p) === CAMPO_ZIP64) return true;
    return false;
  };

  // ── 1. Fin del directorio central: la ÚLTIMA firma PK\x05\x06 del archivo (SheetJS busca desde el final hasta el inicio). ──
  let fin = -1;
  for (let i = n - 4; i >= 0; i--) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) { fin = i; break; }
  }
  // SheetJS lee el conteo en +8 y el inicio del directorio en +16 sin comprobar nada más: un fin de 20 bytes basta.
  if (fin < 0 || fin + 20 > n) rechazar('corrupto');
  const entradas = u16(fin + 8); // «en este disco»: LO QUE ITERA SheetJS
  const totales = u16(fin + 10); // lo que leían otras guardas (F13)
  const inicioDirectorio = u32(fin + 16);
  if (entradas === 0xffff || totales === 0xffff || inicioDirectorio === 0xffffffff) rechazar('zip64');
  // Se miden las entradas de AMBAS cuentas: una bomba escondida en las que solo una de las dos cuenta se ve igual.
  const aMedir = Math.max(entradas, totales);
  if (aMedir > limites.maxEntradas) rechazar('demasiadas_entradas');

  // ── 2. Lo DECLARADO por el directorio central (barato: no infla nada). Una bomba honesta cae aquí. ──
  const registros: RegistroCentral[] = [];
  let pos = inicioDirectorio;
  let declaradoTotal = 0;
  for (let k = 0; k < aMedir; k++) {
    if (pos + 46 > n || u32(pos) !== FIRMA_CENTRAL) rechazar('corrupto');
    const comprimido = u32(pos + 20);
    const tamano = u32(pos + 24);
    const largoNombre = u16(pos + 28);
    const largoExtra = u16(pos + 30);
    const largoComentario = u16(pos + 32);
    const desplazamiento = u32(pos + 42);
    if (pos + 46 + largoNombre + largoExtra + largoComentario > n) rechazar('corrupto');
    // 0xFFFFFFFF = zip64: el tamaño verdadero no está aquí. Un libro dentro de los topes no lo necesita.
    if (comprimido === 0xffffffff || tamano === 0xffffffff || desplazamiento === 0xffffffff || traeZip64(pos + 46 + largoNombre, largoExtra)) rechazar('zip64');
    if (tamano > limites.maxBytesEntrada) rechazar('entrada_grande');
    if (limites.razonMax !== undefined && limites.parteChicaBytes !== undefined && tamano > limites.parteChicaBytes && tamano / Math.max(1, comprimido) > limites.razonMax) rechazar('razon_desmedida');
    declaradoTotal += tamano;
    if (declaradoTotal > limites.maxBytesTotal) rechazar('demasiado_grande');
    registros.push({ desplazamiento, banderas: u16(pos + 8), metodo: u16(pos + 10), comprimido, tamano });
    pos += 46 + largoNombre + largoExtra + largoComentario;
  }
  // SheetJS itera las de «este disco» y otras guardas contaban las «totales»: un archivo honesto no tiene dos cuentas.
  if (entradas !== totales) rechazar('corrupto');

  // ── 3. Lo REAL: el encabezado local (de donde SheetJS toma método y tamaños) y el inflado con tope. ──
  let total = 0;
  /** Bytes de ENTRADA que de verdad se leyeron entre todas las entradas: los guardados y lo que cada flujo deflate consumió. */
  let consumido = 0;
  for (const r of registros) {
    const lh = r.desplazamiento;
    if (lh + 30 > n || u32(lh) !== FIRMA_LOCAL) rechazar('corrupto');
    const banderas = u16(lh + 6);
    const metodo = u16(lh + 8);
    const comprimidoLocal = u32(lh + 18);
    const tamanoLocal = u32(lh + 22);
    const largoNombre = u16(lh + 26);
    const largoExtra = u16(lh + 28);
    const inicioDatos = lh + 30 + largoNombre + largoExtra;
    if (inicioDatos > n) rechazar('corrupto');
    if ((banderas | r.banderas) & BANDERAS_CIFRADO) rechazar('no_admitido');
    if (metodo !== r.metodo) rechazar('corrupto'); // el local manda en SheetJS, el central en otras guardas
    if (metodo !== 0 && metodo !== 8) rechazar('no_admitido');
    if (comprimidoLocal === 0xffffffff || tamanoLocal === 0xffffffff || traeZip64(lh + 30 + largoNombre, largoExtra)) rechazar('zip64');
    const conDescriptor = (banderas & BANDERA_DESCRIPTOR) !== 0;
    // Sin descriptor de datos el local repite al central; con él, el local declara 0 y los tamaños van tras los datos.
    if (!conDescriptor && (comprimidoLocal !== r.comprimido || tamanoLocal !== r.tamano)) rechazar('corrupto');

    let real: number;
    if (metodo === 0) {
      real = comprimidoLocal; // guardado: SheetJS toma `comprimidoLocal` bytes tal cual
      if (inicioDatos + real > n) rechazar('corrupto');
      if (real > limites.maxBytesEntrada) rechazar('entrada_grande');
      consumido += real;
    } else {
      const restante = limites.maxBytesTotal - total;
      // `maxOutputLength` ≥ 1 (zlib no admite 0): si ya no queda cupo, una entrada vacía sigue cabiendo y una con datos no.
      const tope = Math.max(1, Math.min(limites.maxBytesEntrada, restante));
      try {
        // Desde el inicio de los datos HASTA EL FINAL del archivo, como SheetJS: el flujo deflate se delimita solo y zlib
        // ignora lo que sobre. Así no depende del tamaño comprimido declarado (otro campo que puede mentir).
        // `info: true` devuelve además el motor: `engine.bytesWritten` son los bytes de ENTRADA que el flujo consumió de verdad.
        // No se da por bueno: `sumarConsumido` rechaza como corrupto lo que no sea un número finito y no negativo.
        const { buffer, engine } = inflateRawSync(bytes.subarray(inicioDatos), { maxOutputLength: tope, info: true }) as unknown as { buffer: Uint8Array; engine: { bytesWritten: unknown } };
        real = buffer.length;
        consumido = sumarConsumido(consumido, engine.bytesWritten);
      } catch (e) {
        if ((e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') rechazar(restante < limites.maxBytesEntrada ? 'demasiado_grande' : 'entrada_grande');
        return rechazar('corrupto');
      }
    }
    // Lo que de verdad se infla debe ser lo que el directorio dice; y el tamaño que SheetJS reservaría (el local) debe ser 0
    // (tamaño desconocido: crece según lo inflado) o lo mismo. Un `03 00` con un tamaño local de GB reservaría GB de ceros.
    if (real !== r.tamano) rechazar('corrupto');
    if (conDescriptor && tamanoLocal !== 0 && tamanoLocal !== real) rechazar('corrupto');
    total += real;
    if (total > limites.maxBytesTotal) rechazar('demasiado_grande');
    // Los flujos de un zip honesto no se solapan: entre todos no pueden ocupar más bytes que el archivo. Si varias entradas
    // empiezan en la misma cadena, cada una la recorre otra vez y esta suma se pasa en cuanto la repiten; se rechaza AQUÍ, tras
    // la entrada que la rebasa, sin esperar a recorrerlas todas (el trabajo queda acotado a ~2× el tamaño del archivo).
    if (consumido > n) rechazar('corrupto');
  }
  return { entradas, bytesInflados: total };
}

// ═══════════════════════════════════════════════════════════════════════════
// DIMENSIÓN DE LA HOJA (F8)
// ═══════════════════════════════════════════════════════════════════════════

export interface RangoHoja { s: { r: number; c: number }; e: { r: number; c: number } }

const COD_DOLAR = 36;

/**
 * «XFD50000» → { r: 49999, c: 16383 } (base 0), o null si no es una dirección de celda. SIN tope de letras ni de dígitos: la
 * hoja manda lo que trae (una `!ref` de un CSV de 12 MB de comas llega a `AAMWTD`, 6 letras, y la de uno de saltos de línea a 8 dígitos de filas). Un valor
 * que no cabe en un número finito sale como `Infinity` y por tanto «más allá de cualquier tope»; nunca se descarta como no-celda.
 * Sin expresiones regulares: `hayCeldasFueraDelRango` y `ajustarRangoAPresentes` la llaman por cada celda de la hoja.
 */
export function celdaDeDireccion(direccion: string): { r: number; c: number } | null {
  const n = direccion.length;
  let i = 0;
  if (direccion.charCodeAt(i) === COD_DOLAR) i++; // «$B$3»
  const iniLetras = i;
  let c = 0;
  for (; i < n; i++) {
    let k = direccion.charCodeAt(i);
    if (k >= 97 && k <= 122) k -= 32; // minúscula → mayúscula
    if (k < 65 || k > 90) break;
    c = c * 26 + (k - 64);
  }
  if (i === iniLetras) return null; // sin letras: «1A», «!ref»
  if (direccion.charCodeAt(i) === COD_DOLAR) i++;
  const iniDigitos = i;
  let r = 0;
  for (; i < n; i++) {
    const k = direccion.charCodeAt(i);
    if (k < 48 || k > 57) return null; // algo que no es dígito tras las letras: no es una dirección
    r = r * 10 + (k - 48);
  }
  if (i === iniDigitos) return null; // sin dígitos
  return { r: r - 1, c: c - 1 };
}

/**
 * El rectángulo de una referencia `A1:XFD50000` (o de una celda sola). `null` SOLO cuando la hoja no trae referencia (vacía).
 * Una referencia que existe y no se puede interpretar (sin número finito, negativa o con el inicio después del fin) NO es «sin
 * límite»: se rechaza con el error controlado del módulo para un archivo ilegible. Usa la misma lectura de la librería de hojas
 * (`decode_range`), sin los topes de letras y dígitos que dejaban pasar sin rectángulo a cualquier `!ref` más ancha que `ZZZ`.
 */
export function rangoDeReferencia(referencia: string | null | undefined): RangoHoja | null {
  if (!referencia) return null;
  const { s, e } = utilidadesHoja.decode_range(referencia);
  const legible = [s.r, s.c, e.r, e.c].every((v) => Number.isFinite(v) && v >= 0) && s.r <= e.r && s.c <= e.c;
  if (!legible) return rechazar('corrupto');
  return { s: { r: s.r, c: s.c }, e: { r: e.r, c: e.c } };
}

export interface LimitesRangoHoja {
  maxColumnas: number;
  maxFilas?: number;
}

export interface RangoAcotado extends RangoHoja {
  columnasDeclaradas: number;
  filasDeclaradas: number;
  /** El rectángulo declarado pasa de los topes y se recortó. */
  recortado: boolean;
}

/**
 * El rectángulo `!ref` recortado a `maxColumnas` (y `maxFilas`) desde su esquina superior izquierda. Úsalo como `range` de
 * `sheet_to_json` en vez del `!ref` crudo: así lo que se materializa nunca pasa de filas × columnas topadas. `null` si la hoja
 * no declara rectángulo (vacía); lanza `ZipInfladoRechazado('corrupto')` si lo declara y no se puede interpretar (ver
 * `rangoDeReferencia`). Los topes se aplican sobre NÚMEROS: el ancho o el alto declarados no importan, ni cuántas letras o
 * dígitos usen para decirlo.
 */
export function acotarRangoHoja(referencia: string | null | undefined, limites: LimitesRangoHoja): RangoAcotado | null {
  const r = rangoDeReferencia(referencia);
  if (!r) return null;
  const e = {
    r: limites.maxFilas !== undefined ? Math.min(r.e.r, r.s.r + limites.maxFilas - 1) : r.e.r,
    c: Math.min(r.e.c, r.s.c + limites.maxColumnas - 1),
  };
  return {
    s: r.s, e, columnasDeclaradas: r.e.c - r.s.c + 1, filasDeclaradas: r.e.r - r.s.r + 1, recortado: e.c < r.e.c || e.r < r.e.r,
  };
}

/**
 * Celdas que `sheet_to_json({ defval: '' })` puede materializar por hoja (T3, P3): por debajo el rectángulo no se recorta. Es lo que cuesta el
 * catálogo más grande que se acepta (50,000 filas × 64 columnas = 3.2 M celdas ≈ 0.7 s y ~220 MB): lo declarado por encima de eso,
 * con pocas celdas, es relleno que se paga por nada (`A1:GR60000` con UNA celda declara 12 M: 2.7 s y +480 MB por un archivo de
 * 2 KB). Por debajo del presupuesto el rectángulo no se toca: el resultado de un libro normal no cambia ni en filas ni en columnas
 * de relleno (los reportes de calidad y los conteos de filas de los consumidores ven lo mismo que siempre).
 */
export const CELDAS_MAX_SIN_RECORTE = 4_000_000;

/** La hoja pide construir más celdas de las que se leen, aun recortada a las presentes. No es un archivo dañado: tiene celdas o formato muy lejos. */
export class HojaDemasiadoDispersa extends Error {
  constructor() {
    super('La hoja abarca demasiadas filas por columnas para leerse.');
    this.name = 'HojaDemasiadoDispersa';
  }
}

/**
 * El rectángulo que de verdad conviene pedir a `sheet_to_json` (T3): el acotado, y, si su área pasa de `CELDAS_MAX_SIN_RECORTE`,
 * recortado a la envolvente de las celdas PRESENTES de la hoja (el fin nunca crece: es el menor entre el acotado y la última fila
 * y columna con celda). La envolvente se toma de TODAS las celdas, también de las que caen fuera del acotado, para que una hoja
 * más ancha que el tope siga viéndose más ancha (el aviso «se recortó» de quien lo use). Recorre las llaves de la hoja: O(celdas),
 * y solo cuando el área lo exige. NO usa `nodim`: eso cambia `!ref` y la matriz de libros normales.
 *
 * TOPE DURO (P3): si la envolvente aún pasa del presupuesto, se rechaza (`HojaDemasiadoDispersa`) en vez de construir la matriz. Lo que cuesta es
 * el ÁREA, no las celdas que traiga: juzgar por densidad se evadía (122,001 celdas en 61,000 × 200; 8 columnas × 60,000 más una celda en GR: 11 s
 * y 1.7 GB). El libro real más grande medido pide 183 mil celdas, veinte veces menos. `presupuesto` solo existe para probar la regla a escala
 * chica; quien llama no lo pasa.
 */
export function ajustarRangoAPresentes(hoja: object, rango: RangoHoja, presupuesto: number = CELDAS_MAX_SIN_RECORTE): RangoHoja {
  const sinCambio: RangoHoja = { s: rango.s, e: rango.e };
  if ((rango.e.r - rango.s.r + 1) * (rango.e.c - rango.s.c + 1) <= presupuesto) return sinCambio;
  // En modo denso (`!data`) las celdas no son llaves de la hoja: aquí no hay envolvente que calcular, se deja el rectángulo.
  if ('!data' in hoja) return sinCambio;
  let r = rango.s.r;
  let c = rango.s.c;
  for (const direccion in hoja) {
    if (direccion.charCodeAt(0) === 33) continue; // «!ref», «!merges», «!cols»…
    const celda = celdaDeDireccion(direccion);
    if (!celda) continue;
    if (celda.r > r) r = celda.r;
    if (celda.c > c) c = celda.c;
  }
  const e = { r: Math.min(rango.e.r, r), c: Math.min(rango.e.c, c) };
  if ((e.r - rango.s.r + 1) * (e.c - rango.s.c + 1) > presupuesto) throw new HojaDemasiadoDispersa();
  return { s: rango.s, e };
}

/**
 * ¿Alguna celda de la hoja cae FUERA del rango? Distingue un rectángulo declarado de más (sin datos fuera: se puede recortar
 * sin perder nada) de datos reales más allá del tope (se debe rechazar, no truncar en silencio). Recorre las celdas, así que
 * llámalo solo cuando `acotarRangoHoja` dijo `recortado`.
 */
export function hayCeldasFueraDelRango(hoja: object, rango: RangoHoja): boolean {
  for (const direccion in hoja) {
    if (direccion.charCodeAt(0) === 33) continue; // «!ref», «!merges», «!cols»…
    const c = celdaDeDireccion(direccion);
    if (c && (c.c > rango.e.c || c.r > rango.e.r || c.c < rango.s.c || c.r < rango.s.r)) return true;
  }
  return false;
}
