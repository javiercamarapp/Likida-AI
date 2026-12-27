// ═══════════════════════════════════════════════════════════════════════════
// EL DESGLOSE DEL PROVEEDOR DE PEAJE — FASE 5, el PoC del Plaud #2.
//
// La recomendación literal de la sesión con el cliente de demo: "el
// agente toma el desglose del proveedor [...] y cruza [...] marcando
// discrepancias automáticamente". El desglose que IAVE/PASE/TeleVía mandan
// cada corte NO es un CFDI: es una tabla de cruces (fecha, caseta, importe,
// TAG) en Excel/CSV/PDF, sin UUID y sin XML — por eso no cabe en el camino
// del consolidado (`consolidado.ts`) y tiene tablas propias (0106).
//
// ── QUÉ CRUZA Y QUÉ NO (la nota de honestidad del PoC) ───────────────────
//
// v1 cruza contra lo que Likida YA SABE: los gastos de caseta de los viajes
// (fecha ±1 día, monto exacto primero, después tolerancia de rondeo). El
// cruce contra el GPS del TMS del cliente NO se puede afirmar sin acceso a su
// TMS: queda documentado como v2, nunca como tarjeta viva.
//
// HALLAZGO MEDIO (21-oct-2026): el cruce por fecha±1 día y monto±$1 trata
// CUALQUIER gasto de caseta como verdad de referencia, sin comprobar que ese
// gasto venga de un comprobante genuino — esas filas las escribe el intake de
// A1 por OCR, y el GPS (`cruce_gps.ts`) solo confirma que la UNIDAD estuvo
// cerca de la caseta, nunca el monto ni la existencia del ticket. Un ticket
// FALSIFICADO que caiga por casualidad en la ventana fecha/monto de un cobro
// real pasaba a `cuadra` sin ningún humano viéndolo. El fix NO exige QR/CFDI
// en todo cruce (la mayoría de los peajes NO lo traen: es el caso normal) —
// solo cuando el gasto que cuadró ADEMÁS no tiene verificación independiente
// del monto (`cfdiValido`) Y trae una señal real de sospecha (baja
// `ocrConfianza` o `textoSospechoso`, PR #578), el cruce se manda a revisión
// humana en vez de cerrarse en silencio (ver `cuadrar` más abajo y
// `verificacion.ts: cuadra_sin_verificacion_independiente`).
//
// ── LA REGLA DURA, LA MISMA DEL CONSOLIDADO ──────────────────────────────
//
// "Ante la duda no se adivina." Dos candidatos igual de buenos NO ligan la
// línea: queda `no_cuadra` con el porqué en `detalle`, para que un humano
// decida viendo lo mismo que vio el cruce. Y a diferencia del consolidado,
// AQUÍ NO SE ESCRIBE EN `gasto` NI EN NADA FISCAL: el resultado es una
// anotación sobre el archivo del proveedor, recalculable con re-correr el
// cruce — por eso re-conciliar es idempotente sin guardias de carrera.
//
// De lo conciliado sale la bitácora de la RMF 2026 regla 9.1.8, fr. II
// (ficha `normas/rmf-2026-9.1.8.yaml`): la bitácora de viaje que COINCIDE con
// el estado de cuenta del sistema electrónico de pago. La bitácora NUNCA
// afirma que el estímulo del 50% (LIF 2026 art. 20-A-V) proceda — solo que
// estas líneas están conciliadas; el resto corre por cuenta del contribuyente
// y la leyenda lo dice con todas sus letras.
// ═══════════════════════════════════════════════════════════════════════════

import { LibroRechazado, leerLibroSeguro, textoCsvSeguro as decodificarCsvSeguro } from '@/lib/archivos/libro_seguro';
import { acotarRangoHoja, ajustarRangoAPresentes, hayCeldasFueraDelRango, HojaDemasiadoDispersa } from '../importacion/lectura_acotada_libro';
import { COLUMNAS_MAX_LECTURA } from '../importacion/archivo';
import { textoEncabezadoCsv } from '../importacion/texto_encabezado_csv';
import * as XLSX from 'xlsx';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '../presupuesto';
import { traerTodo, traerPorIds, conteo } from '../pg';
import { logger } from '@/lib/logger';
import { enLotes } from '../lotes';
import { round2 } from '@/lib/formato';
import { avisoRmf918 } from '../normas/consulta';
import { toCsv } from '../export';
import { leerArchivoUniversal, ArchivoNoSoportado, ArchivoDemasiadoGrande } from './archivo';
import { MARCA_TEXTO_SOSPECHOSO } from './ocr';
import { VENTANA_DIAS_FECHA, TOLERANCIA_MONTO_MXN } from './consolidado';
import { registrarCorrida } from '../agentes/corridas';
import { contextoEvidenciaGps, llaveUnidadDia } from '../peajes/evidencia_gps';
import { resolverTagEnFecha } from '../peajes/tags';
import { cargarVigenciaTags, gastosRespaldadosPorOtrosDesgloses, cargarMapeo, listarCasetas, evaluarGpsDeLineas, anclaDePeriodo } from '../peajes/datos';
import { normalizarTag } from '../peajes/formatos';
import { resolverPeriodo, periodoDeNombreArchivo, esPeriodoInferido, rotuloOrigenPeriodo, type AnclaPeriodo } from '../peajes/periodo';
import { registrarNombresDeCasetas } from '../peajes/revision_cobros';
import { matrizDeCsvAcotada } from '../peajes/csv';
import { clasificarVerificacion } from '../peajes/verificacion';
import {
  fechaHoraDeCelda, horaDeCelda, aInstanteMx, montoDeCelda as montoDeCeldaBase,
} from '../peajes/formatos';
import {
  resolverMapeo, sugerirColumnas, listarEncabezados, letraDe, type ConfigMapeo, type CampoMapeo,
} from '../peajes/mapeo';

/**
 * La tolerancia del segundo pase: rondeos de centavos entre lo que el
 * proveedor declara en su desglose y lo que el ticket/CFDI del viaje capturó.
 * Es LA MISMA constante del consolidado ($1 MXN) y por la misma razón: $10 de
 * diferencia son otra transacción, no un rondeo. La diferencia admitida SE
 * ESCRIBE en `diferencia` — se admite, no se esconde.
 */
export const TOLERANCIA_CENTAVOS_MXN = TOLERANCIA_MONTO_MXN;

/** Tope de líneas por desglose. Un corte DECENAL real de una flota de ~200
 *  unidades trae 8 000–10 000 cruces; un MES son ~30 000 y DOS meses ~60 000
 *  (el cliente revisa hasta dos meses). Más que esto ya no es un corte: es un
 *  archivo equivocado, y se dice en vez de importar a medias.
 *
 *  LÍMITES DE ESCALA (por qué 60 000 cabe): las líneas se escriben en lotes de
 *  `LOTE_INSERCION_LINEAS` y el cruce las anota en lotes de
 *  `LOTE_ESCRITURA_LINEAS` (un upsert por lote, ver `conciliarDesglose`), así
 *  que ni la escritura ni el cruce son una consulta por línea. La LECTURA del Excel/ODS ya no es
 *  "entero en memoria": ver `TOPE_LECTURA_HOJA_DESGLOSE`. */
export const MAX_LINEAS_DESGLOSE = 60_000;
/** Margen sobre `MAX_LINEAS_DESGLOSE` para el `sheetRows` con el que se LEE la
 *  hoja (no para el tope de negocio, que sigue siendo el de arriba). Cubre:
 *  el encabezado puede estar hasta en el renglón `TOPE_BUSQUEDA_ENCABEZADO`
 *  (15, ver `parsearDesgloseHoja`) porque los desgloses reales traen título y
 *  datos del cliente arriba, y los renglones en blanco o de totales que se
 *  saltan sin contar como línea. No necesita cuadrar 1:1 con "líneas de
 *  datos": si el margen no bastó, el chequeo de `MAX_LINEAS_DESGLOSE` sobre el
 *  resultado YA acotado (en `importarDesglose`) sigue de red de sanidad. */
export const MARGEN_LECTURA_DESGLOSE = 1_000;
/** Tope de filas FÍSICAS que se leen de la hoja (XLSX `sheetRows`): por encima
 *  de esto, ni se materializa en memoria. ANTES no había tope aquí — a
 *  diferencia de los otros 3 lectores de Excel del repo (`importacion/archivo.ts`,
 *  `carta_porte_docs/contenido.ts`, `carta_porte_docs/lector_plantilla_tms.ts`),
 *  que sí acotan con `sheetRows` — así que un .xlsx de pocos KB podía
 *  descomprimirse a millones de filas (bomba de descompresión) ANTES de que el
 *  tope de `MAX_LINEAS_DESGLOSE` pudiera decir nada: se comprobaba recién sobre
 *  el resultado YA parseado entero. */
export const TOPE_LECTURA_HOJA_DESGLOSE = MAX_LINEAS_DESGLOSE + MARGEN_LECTURA_DESGLOSE;
/** Filas por INSERT al guardar las líneas del desglose. */
export const LOTE_INSERCION_LINEAS = 1000;
/** Líneas por UPSERT al anotar el cruce (REN-34-1): una sola ida a la base por lote, no una por línea. */
export const LOTE_ESCRITURA_LINEAS = 500;

// ═══════════════════════════════════════════════════════════════════════════
// 1. EL PARSEO — puro sobre filas/texto, para probarlo sin archivos reales.
// ═══════════════════════════════════════════════════════════════════════════

export interface LineaDesgloseParseada {
  /** Renglón dentro del archivo (0-based tras el encabezado) — orden estable. */
  indice: number;
  /** ISO YYYY-MM-DD, o null si la celda no se pudo leer como fecha. */
  fecha: string | null;
  caseta: string | null;
  monto: number;
  tag: string | null;
  /** HH:MM:SS hora local de México del cobro. AUSENTE (no null) cuando el archivo
   *  no la trae o no se pudo leer: nunca se inventa medianoche. */
  hora?: string;
  /** La unidad que el PROVEEDOR declara en el archivo («No. economico»): texto tal cual
   *  («101», «TC0001», «CAMIONETA»). AUSENTE si el archivo no trae esa columna; `null` si la
   *  columna existe y la celda viene vacía (se cuenta en el reporte de calidad). */
  unidad?: string | null;
  /** La clase de cobro (ejes) que declara el archivo. AUSENTE si no hay columna; `null` si
   *  la celda está vacía o no es un entero 0–99 (se cuenta en el reporte de calidad). */
  clase?: number | null;
  /** «Importe al 100%» cuando el archivo trae además un importe facturado distinto. AUSENTE si no aplica. */
  importe100?: number | null;
  /** El `Icident` (número de despacho del TMS) que trae el archivo. AUSENTE si no hay columna; `null` si la celda está vacía. */
  icident?: string | null;
}

/**
 * EL REPORTE DE CALIDAD DEL ARCHIVO — lo que el parser leyó, lo que reconoció y
 * lo que NO pudo reconocer. Existe para que nada quede en `null` en silencio:
 * cada TAG/unidad/clase vacío, cada columna que no se entendió y cada hoja que no
 * se leyó aparece aquí y en los avisos.
 */
export interface CalidadArchivo {
  /** Filas bajo el encabezado que no estaban en blanco. */
  filasLeidas: number;
  /** Líneas que entraron (tienen importe legible). */
  lineasImportadas: number;
  saltadasSinImporte: number;
  saltadasTotales: number;
  /** Cada columna del encabezado y el campo al que se asignó (null = no reconocida). */
  columnas: Array<{ letra: string; encabezado: string | null; campo: string | null; conDatos: boolean }>;
  /** Letras de las columnas SIN encabezado que traen datos: se ignoran, pero se dicen. */
  sinEncabezadoConDatos: string[];
  /** Encabezados con nombre que no se asignaron a ningún campo. */
  noReconocidas: string[];
  /** Campos esperados que el archivo no trae como columna: «tag», «unidad», «clase», «hora». */
  columnasFaltantes: string[];
  lineasSinTag: number;
  lineasSinUnidad: number;
  lineasSinClase: number;
  lineasSinFecha: number;
  lineasSinHora: number;
  /** Líneas cuyo «importe al 100%» difiere del facturado. */
  lineasImporteDistinto: number;
  /** El «No. de periodo» que el archivo declara (el más frecuente), si trae esa columna. */
  noPeriodo: string | null;
  /** Hoja leída y hojas ignoradas (solo se lee la principal: la secundaria repite filas). */
  hojaLeida: string | null;
  hojasIgnoradas: string[];
  /** La lectura de la hoja se detuvo en `TOPE_LECTURA_HOJA_DESGLOSE` (XLSX `sheetRows`):
   *  el archivo real puede traer MÁS filas de las que se alcanzaron a leer. AUSENTE
   *  (no `false`) cuando no aplica (PDF, o Excel/ODS que no tocó el tope). */
  lecturaAcotada?: true;
}

export type ResultadoParseo =
  | { ok: true; lineas: LineaDesgloseParseada[]; avisos: string[]; calidad: CalidadArchivo }
  /** `motivo` dice QUÉ faltó o QUÉ no se entendió — jamás se adivina. */
  | { ok: false; motivo: string };

type Celda = string | number | boolean | null | undefined;

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Lo que se mira de un encabezado y de una celda: se corta ANTES de normalizar o aplicar una expresión. Ningún desglose real se acerca. */
const LARGO_MAX_ENCABEZADO = 200;
const LARGO_MAX_CELDA_DESGLOSE = 1_000;
const normalizar = (c: Celda) => sinAcentos(String(c ?? '').slice(0, LARGO_MAX_CELDA_DESGLOSE).trim().slice(0, LARGO_MAX_ENCABEZADO)).toLowerCase();
/** La misma fila con sus textos cortados a `largo`: una cadena desmedida repetida en miles de celdas ya no se procesa completa cada vez. */
const filaAcotada = (fila: Celda[], largo: number): Celda[] =>
  (fila.some((c) => typeof c === 'string' && c.length > largo) ? fila.map((c) => (typeof c === 'string' && c.length > largo ? c.slice(0, largo) : c)) : fila);

// Los encabezados en español que los desgloses reales usan. Tolerantes a
// variantes ("Fecha de cruce", "Plaza de cobro", "No. de TAG"), pero cada
// patrón se queda corto A PROPÓSITO antes que matchear de más: una columna
// mal identificada cruza montos contra la columna equivocada sin avisar.
const PATRON_FECHA = /\bfecha\b|\bdia\b|fec\.\s*cruce/;
const PATRON_CASETA = /caseta|plaza|tramo|estacion|punto de cobro|autopista|caseta de cobro|nombre de la plaza/;
const PATRON_MONTO = /importe|monto|\btotal\b|cargo|costo|cuota|tarifa|peaje/;
// Columnas que PARECEN monto y no son la que se cruza: el cruce es contra
// `gasto.monto` (lo pagado), no contra IVA, subtotal ni saldo del TAG.
const PATRON_MONTO_EXCLUIR = /\biva\b|saldo|sub\s*-?\s*total|folio|km|litro|descuento/;
const PATRON_MONTO_TOTAL = /total/;
// «Tarjeta IDMX» es el identificador del TAG en el estado de cuenta de IAVE.
const PATRON_TAG = /\btag\b|etiqueta|dispositivo|telepeaje|medio de pago|\bidmx\b|\btarjeta\b/;
// La unidad que el PROVEEDOR declara en el archivo («No. economico»).
const PATRON_UNIDAD = /\beconomico\b|\bunidad\b|\bnumero eco/;
// La clase (ejes) del cobro. «Clave de…» no es clase.
const PATRON_CLASE = /^clase\b|\bclase de cobro\b|\bclase vehicular\b/;
// El importe que se PAGA gana sobre el «al 100%» (sin descuentos del convenio).
const PATRON_MONTO_FACTURADO = /facturad/;
const PATRON_MONTO_AL_100 = /al 100/;
// El número del periodo (decena) que declara el archivo.
// El número de despacho del TMS («Icident»): liga el cobro con su viaje.
const PATRON_ICIDENT = /\bicident\b|^despacho$|^(id|no\.?|numero) despacho$|^(id|no\.?|numero) de despacho$/;
const PATRON_NO_PERIODO = /^no\.?\s*de periodo|^numero de periodo|^periodo$/;
// Una columna de HORA propia (no «fecha y hora», que ya es la fecha).
const PATRON_HORA = /\bhora\b|\bhorario\b/;

export interface ColumnasDetectadas {
  fecha: number; caseta: number; monto: number; tag: number | null;
  /** Columna de hora SEPARADA de la fecha. Ausente si no hay (o si la fecha ya trae la hora). */
  hora?: number;
  /** La unidad que declara el proveedor («No. economico»). Ausente si no hay columna. */
  unidad?: number;
  /** La clase (ejes) del cobro. Ausente si no hay columna. */
  clase?: number;
  /** «Importe al 100%» cuando `monto` apunta a otra columna (la facturada). */
  importe100?: number;
  /** El `Icident` (número de despacho del TMS). Ausente si no hay columna. */
  icident?: number;
  /** «No. de periodo». */
  periodo?: number;
}

/**
 * Las columnas OPCIONALES (unidad, clase, importe al 100%, periodo) por nombre,
 * sin repetir una columna ya usada por un campo obligatorio. Se comparte entre la
 * detección por nombre y el mapeo declarado (que solo nombra lo básico).
 */
function detectarOpcionales(encabezados: Celda[], usadas: ReadonlySet<number>): Pick<ColumnasDetectadas, 'unidad' | 'clase' | 'importe100' | 'periodo' | 'icident'> {
  const n = encabezados.map(normalizar);
  const primero = (patron: RegExp, excluir?: RegExp) =>
    n.findIndex((h, i) => h && !usadas.has(i) && patron.test(h) && !(excluir && excluir.test(h)));
  const unidad = primero(PATRON_UNIDAD, /clave|tipo de/);
  const clase = primero(PATRON_CLASE);
  const importe100 = primero(PATRON_MONTO_AL_100, PATRON_MONTO_EXCLUIR);
  const periodo = primero(PATRON_NO_PERIODO);
  const icident = primero(PATRON_ICIDENT);
  return {
    ...(unidad >= 0 ? { unidad } : {}),
    ...(clase >= 0 ? { clase } : {}),
    ...(importe100 >= 0 ? { importe100 } : {}),
    ...(periodo >= 0 ? { periodo } : {}),
    ...(icident >= 0 ? { icident } : {}),
  };
}

/**
 * Identifica qué columna es qué en una fila de encabezados. Devuelve la
 * detección o la lista de lo que FALTÓ — el mensaje de error del importador
 * nombra la columna exacta, nunca "formato inválido".
 *
 * Si hay más de una candidata a monto, gana la que diga "total" (el pagado
 * con IVA — que es lo que `gasto.monto` guarda); si ninguna lo dice, la
 * «facturada» (lo que realmente se paga, no el «al 100%» sin descuento del
 * convenio); si ninguna, la primera. Se documenta porque un desglose con
 * "Importe" y "Total" a la vez cruzaría ~16% abajo si tomara el importe sin IVA.
 */
export function detectarColumnas(encabezados: Celda[]): { ok: true; columnas: ColumnasDetectadas } | { ok: false; faltantes: string[] } {
  const n = encabezados.map(normalizar);
  const idxDe = (patron: RegExp, excluir?: RegExp) =>
    n.map((h, i) => ({ h, i })).filter(({ h }) => h && patron.test(h) && !(excluir && excluir.test(h)));

  const fechas = idxDe(PATRON_FECHA);
  const casetas = idxDe(PATRON_CASETA);
  const montos = idxDe(PATRON_MONTO, PATRON_MONTO_EXCLUIR);
  const tags = idxDe(PATRON_TAG);
  const horas = idxDe(PATRON_HORA).filter(({ h }) => !PATRON_FECHA.test(h));

  const faltantes: string[] = [];
  if (fechas.length === 0) faltantes.push('fecha');
  if (casetas.length === 0) faltantes.push('caseta');
  if (montos.length === 0) faltantes.push('importe');
  if (faltantes.length > 0) return { ok: false, faltantes };

  const monto = montos.find(({ h }) => PATRON_MONTO_TOTAL.test(h))
    ?? montos.find(({ h }) => PATRON_MONTO_FACTURADO.test(h))
    ?? montos[0];
  // Una columna no puede ser dos cosas: si "caseta" y "tag" cayeron en el
  // mismo índice ("TAG de la caseta"), el tag se descarta antes que duplicar.
  const tag = tags.find(({ i }) => i !== casetas[0].i && i !== monto.i && i !== fechas[0].i) ?? null;
  const hora = horas.find(({ i }) => i !== casetas[0].i && i !== monto.i && i !== fechas[0].i && i !== tag?.i);
  const usadas = new Set<number>([fechas[0].i, casetas[0].i, monto.i, ...(tag ? [tag.i] : []), ...(hora ? [hora.i] : [])]);
  return {
    ok: true,
    columnas: {
      fecha: fechas[0].i, caseta: casetas[0].i, monto: monto.i, tag: tag ? tag.i : null,
      ...(hora ? { hora: hora.i } : {}),
      ...detectarOpcionales(encabezados, usadas),
    },
  };
}

/**
 * La fecha de una celda, o `null` — nunca una adivinada. Acepta ISO
 * (YYYY-MM-DD), el formato mexicano dd/mm/aaaa (con o sin hora), meses en
 * español y el serial de Excel. Un dd/mm con "mes" > 12 es ilegible, NO se
 * voltea a mm/dd: los desgloses de este dominio son mexicanos y voltear en
 * silencio movería el cruce de día sin que nadie lo vea. La hora que venga en
 * la misma celda la lee `fechaHoraDeCelda` (peajes/formatos.ts).
 */
export function fechaDeCelda(v: Celda): string | null {
  return fechaHoraDeCelda(v).fecha;
}

/** El monto de una celda ("$1,234.56", "MXN 189.00", "189,50", 189), o `null`. */
export const montoDeCelda = montoDeCeldaBase;

/** ¿Fila de totales/pie? Sin fecha legible y con un rótulo de suma: se salta
 *  y se cuenta en los avisos — un "TOTAL $4,580" importado como cruce
 *  duplicaría el periodo entero. */
function esFilaDeTotal(fila: Celda[]): boolean {
  return fila.some((c) => /^\s*(sub)?total(es)?\b/i.test(String(c ?? '')));
}

export interface OpcionesParseo {
  /** El mapeo declarado para el proveedor (peaje_mapeo_columnas). Si no
   *  resuelve contra el archivo, se intenta la detección por nombre y se AVISA. */
  mapeo?: ConfigMapeo | null;
  /** Para los mensajes: «PASE», «IAVE»… */
  proveedor?: string | null;
  /** Hasta cuándo se puede trabajar este archivo (epoch ms). Pasado, lanza `PlazoDeArchivoAgotado`. */
  venceEn?: number;
}

/** El archivo no terminó en su plazo: se reintenta después (la importación es idempotente); nunca se afirma a medias. */
export class PlazoDeArchivoAgotado extends Error {
  constructor() { super('el archivo no terminó de procesarse en el tiempo de una corrida'); this.name = 'PlazoDeArchivoAgotado'; }
}
const exigirPlazo = (venceEn: number | undefined): void => { if (venceEn !== undefined && Date.now() > venceEn) throw new PlazoDeArchivoAgotado(); };

const NOMBRE_CAMPO: Record<CampoMapeo, string> = {
  fecha: 'fecha', hora: 'hora', caseta: 'caseta', monto: 'importe', tag: 'TAG', unidad: 'unidad', clase: 'clase',
};

/**
 * El parseo de una hoja (Excel/CSV ya convertidos a matriz de celdas). Busca
 * el renglón de encabezados en los primeros 15 (los desgloses reales traen
 * título y datos del cliente arriba) y de ahí para abajo lee líneas.
 *
 * Con `opciones.mapeo` (el declarado para el proveedor) primero intenta
 * resolver cada columna por el encabezado o la letra declarados; si en ningún
 * renglón de arriba resuelve, cae a la detección por nombre y lo AVISA — pero
 * jamás mezcla las dos dentro de un mismo archivo.
 *
 * Qué entra y qué se avisa:
 *  - fila con monto y sin fecha legible → ENTRA con fecha null (será
 *    `sin_contraparte` con su motivo — visible, no tragada);
 *  - fila con fecha pero sin hora legible → ENTRA sin hora y se cuenta;
 *  - fila sin monto legible → se salta y SE CUENTA en avisos;
 *  - fila de totales → se salta y se cuenta.
 */
export function parsearDesgloseHoja(filas: Celda[][], opciones: OpcionesParseo = {}): ResultadoParseo {
  const TOPE_BUSQUEDA_ENCABEZADO = 15;
  const primeras = filas.slice(0, TOPE_BUSQUEDA_ENCABEZADO).map((f) => filaAcotada(f, LARGO_MAX_ENCABEZADO));
  let columnas: ColumnasDetectadas | null = null;
  let filaEncabezado = -1;
  let mejorIntento: { faltantes: string[]; encabezados: Celda[] } | null = null;
  const avisos: string[] = [];

  // 1) El mapeo declarado, si lo hay.
  let mapeoNoCoincidio: { vistos: Celda[]; noEncontradas: Array<{ campo: CampoMapeo; declarada: string }> } | null = null;
  if (opciones.mapeo) {
    for (let i = 0; i < primeras.length; i++) {
      const conTexto = primeras[i].filter((c) => String(c ?? '').trim() !== '');
      if (conTexto.length < 2) continue;
      const r = resolverMapeo(primeras[i], opciones.mapeo);
      if (r.ok) {
        const base: ColumnasDetectadas = {
          fecha: r.columnas.fecha, caseta: r.columnas.caseta, monto: r.columnas.monto,
          tag: r.columnas.tag ?? null,
          ...(r.columnas.hora !== undefined ? { hora: r.columnas.hora } : {}),
          ...(r.columnas.unidad !== undefined ? { unidad: r.columnas.unidad } : {}),
          ...(r.columnas.clase !== undefined ? { clase: r.columnas.clase } : {}),
        };
        // Lo que el mapeo no nombra (unidad, clase, periodo, importe al 100%) se
        // detecta por nombre en ese mismo renglón de encabezados.
        const usadas = new Set<number>(Object.values(base).filter((v): v is number => typeof v === 'number'));
        const extra = detectarOpcionales(primeras[i], usadas);
        columnas = { ...extra, ...base };
        filaEncabezado = i;
        break;
      }
      if (!mapeoNoCoincidio || r.noEncontradas.length < mapeoNoCoincidio.noEncontradas.length) {
        mapeoNoCoincidio = { vistos: primeras[i], noEncontradas: r.noEncontradas };
      }
    }
  }

  // 2) La detección por nombre.
  if (!columnas) {
    for (let i = 0; i < primeras.length; i++) {
      const det = detectarColumnas(primeras[i]);
      if (det.ok) {
        columnas = det.columnas;
        filaEncabezado = i;
        break;
      }
      const conTexto = primeras[i].filter((c) => String(c ?? '').trim() !== '');
      // Un renglón de DATOS (trae una fecha o una cifra) no es un encabezado
      // candidato: su «Caseta Ejemplo Norte» casaba con «caseta» y el error
      // enseñaba la fila 2 como si fueran los encabezados leídos.
      const pareceDato = conTexto.some((c) => fechaHoraDeCelda(c).fecha !== null || /^\$?\s*-?[\d.,]+\s*$/.test(String(c).trim()));
      if (!pareceDato && conTexto.length >= 2 && (!mejorIntento || det.faltantes.length < mejorIntento.faltantes.length)) {
        mejorIntento = { faltantes: det.faltantes, encabezados: conTexto };
      }
    }
    if (columnas && mapeoNoCoincidio) {
      avisos.push(
        `El mapeo configurado${opciones.proveedor ? ` para ${opciones.proveedor}` : ''} no coincidió con este archivo `
        + `(no encontré ${mapeoNoCoincidio.noEncontradas.map((n) => `«${n.declarada}»`).join(', ')}); se usó la detección automática por nombre. `
        + 'Revisa que las columnas leídas sean las correctas o actualiza el mapeo.',
      );
    }
  }

  if (!columnas) {
    const faltantes = mejorIntento?.faltantes ?? ['fecha', 'caseta', 'importe'];
    const encabezadosVistos = mejorIntento?.encabezados ?? mapeoNoCoincidio?.vistos ?? [];
    const vistos = encabezadosVistos.length > 0
      ? ` Encabezados leídos: ${listarEncabezados(encabezadosVistos, 8)}.`
      : '';
    // Sugerencias: encabezados parecidos a lo que faltó. Solo se ofrecen.
    const sugerencias: string[] = [];
    for (const f of faltantes) {
      const campo: CampoMapeo = f === 'importe' ? 'monto' : (f as CampoMapeo);
      const sug = sugerirColumnas(campo, encabezadosVistos);
      if (sug.length > 0) sugerencias.push(`para ${NOMBRE_CAMPO[campo]}, ¿${sug.map((x) => `«${x}»`).join(' o ')}?`);
    }
    const hint = sugerencias.length > 0 ? ` Quizá: ${sugerencias.join('; ')}.` : '';
    const mapeoTxt = mapeoNoCoincidio
      ? ` El mapeo configurado buscaba ${mapeoNoCoincidio.noEncontradas.map((n) => `«${n.declarada}»`).join(', ')} y no está en el archivo.`
      : '';
    return {
      ok: false,
      motivo: `No encontré la columna de ${faltantes.join(' ni de ')} en el archivo.${vistos}${hint}${mapeoTxt} `
        + 'El desglose necesita columnas de fecha, caseta e importe (la hora y el TAG son opcionales) — no voy a adivinar cuál es cuál. '
        + 'Si es un formato nuevo del proveedor, declara su mapeo de columnas en Configuración de peajes.',
    };
  }

  const lineas: LineaDesgloseParseada[] = [];
  let saltadasSinMonto = 0;
  let saltadasTotales = 0;
  let horasIlegibles = 0;
  let filasLeidas = 0;
  let lineasSinTag = 0;
  let lineasSinUnidad = 0;
  let lineasSinClase = 0;
  let lineasImporteDistinto = 0;
  const encabezadoFila = primeras[filaEncabezado];
  const ancho = Math.max(encabezadoFila.length, ...filas.slice(filaEncabezado + 1, filaEncabezado + 50).map((f) => f.length));
  const columnaConDatos = new Array<boolean>(ancho).fill(false);
  const periodos = new Map<string, number>();
  for (let i = filaEncabezado + 1; i < filas.length; i++) {
    // El plazo se mira cada tanto: pasado, el archivo vuelve a la cola en vez de ocupar toda la corrida.
    if (i % 1_000 === 0) exigirPlazo(opciones.venceEn);
    const fila = filaAcotada(filas[i], LARGO_MAX_CELDA_DESGLOSE);
    if (fila.every((c) => String(c ?? '').trim() === '')) continue; // renglón en blanco
    filasLeidas++;
    for (let c = 0; c < fila.length && c < ancho; c++) {
      if (!columnaConDatos[c] && String(fila[c] ?? '').trim() !== '') columnaConDatos[c] = true;
    }
    const fh = fechaHoraDeCelda(fila[columnas.fecha]);
    const fecha = fh.fecha;
    if (fecha === null && esFilaDeTotal(fila)) { saltadasTotales++; continue; }
    const monto = montoDeCelda(fila[columnas.monto]);
    if (monto === null) { saltadasSinMonto++; continue; }
    // Acotados: una celda de megabytes en «caseta» o «tag» no debe viajar a la base ni al CSV de salida.
    // «Nombre de caseta» del proveedor viene relleno con espacios a ancho fijo: se recorta.
    const caseta = String(fila[columnas.caseta] ?? '').trim().replace(/[ \t]{2,}/g, ' ').slice(0, 120) || null;
    const tag = columnas.tag === null ? null : String(fila[columnas.tag] ?? '').trim().slice(0, 60) || null;

    // La hora: la que traiga la celda de fecha, o la columna propia. Una hora
    // ilegible NO descarta la línea: entra sin hora y se cuenta.
    let hora: string | null = fh.hora;
    if (fecha !== null && hora === null) {
      if (columnas.hora !== undefined) {
        const crudo = fila[columnas.hora];
        hora = horaDeCelda(crudo);
        if (hora === null && String(crudo ?? '').trim() !== '') horasIlegibles++;
      } else if (/[:]/.test(String(fila[columnas.fecha] ?? ''))) {
        horasIlegibles++; // la celda traía algo con forma de hora y no se pudo leer
      }
    }

    const linea: LineaDesgloseParseada = { indice: lineas.length, fecha, caseta, monto, tag, ...(hora ? { hora } : {}) };
    if (tag === null) lineasSinTag++;
    if (columnas.unidad !== undefined) {
      const u = String(fila[columnas.unidad] ?? '').trim().slice(0, 40) || null;
      linea.unidad = u;
      if (u === null) lineasSinUnidad++;
    }
    if (columnas.clase !== undefined) {
      const crudo = fila[columnas.clase];
      const c = typeof crudo === 'number' ? crudo : Number(String(crudo ?? '').trim());
      const valida = String(crudo ?? '').trim() !== '' && Number.isInteger(c) && c >= 0 && c <= 99;
      linea.clase = valida ? c : null;
      if (!valida) lineasSinClase++;
    }
    if (columnas.importe100 !== undefined) {
      const m100 = montoDeCelda(fila[columnas.importe100]);
      if (m100 !== null && Math.abs(m100 - monto) > 0.004) { linea.importe100 = m100; lineasImporteDistinto++; }
    }
    if (columnas.icident !== undefined) {
      linea.icident = String(fila[columnas.icident] ?? '').trim().slice(0, 80) || null;
    }
    if (columnas.periodo !== undefined) {
      const p = String(fila[columnas.periodo] ?? '').trim().slice(0, 80);
      if (p) periodos.set(p, (periodos.get(p) ?? 0) + 1);
    }
    lineas.push(linea);
  }

  // ── El reporte de calidad: qué se reconoció y qué NO ──────────────────────
  const camposPorColumna = new Map<number, string>([
    [columnas.fecha, 'fecha'], [columnas.caseta, 'caseta'], [columnas.monto, 'importe'],
  ]);
  if (columnas.tag !== null) camposPorColumna.set(columnas.tag, 'tag');
  if (columnas.hora !== undefined) camposPorColumna.set(columnas.hora, 'hora');
  if (columnas.unidad !== undefined) camposPorColumna.set(columnas.unidad, 'unidad');
  if (columnas.clase !== undefined) camposPorColumna.set(columnas.clase, 'clase');
  if (columnas.importe100 !== undefined) camposPorColumna.set(columnas.importe100, 'importe_al_100');
  if (columnas.periodo !== undefined) camposPorColumna.set(columnas.periodo, 'no_periodo');
  if (columnas.icident !== undefined) camposPorColumna.set(columnas.icident, 'icident');
  const columnasInfo: CalidadArchivo['columnas'] = [];
  for (let c = 0; c < ancho; c++) {
    const enc = String(encabezadoFila[c] ?? '').trim();
    columnasInfo.push({ letra: letraDe(c), encabezado: enc || null, campo: camposPorColumna.get(c) ?? null, conDatos: columnaConDatos[c] });
  }
  const sinEncabezadoConDatos = columnasInfo.filter((c) => c.encabezado === null && c.conDatos).map((c) => c.letra);
  const noReconocidas = columnasInfo.filter((c) => c.encabezado !== null && c.campo === null).map((c) => c.encabezado as string);
  const columnasFaltantes: string[] = [];
  if (columnas.tag === null) columnasFaltantes.push('tag');
  if (columnas.unidad === undefined) columnasFaltantes.push('unidad');
  if (columnas.clase === undefined) columnasFaltantes.push('clase');
  if (columnas.hora === undefined && !lineas.some((l) => l.hora)) columnasFaltantes.push('hora');
  const noPeriodo = [...periodos.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const lineasSinFecha = lineas.filter((l) => l.fecha === null).length;
  const lineasSinHora = lineas.filter((l) => l.fecha !== null && !l.hora).length;

  const calidad: CalidadArchivo = {
    filasLeidas, lineasImportadas: lineas.length, saltadasSinImporte: saltadasSinMonto, saltadasTotales,
    columnas: columnasInfo, sinEncabezadoConDatos, noReconocidas, columnasFaltantes,
    lineasSinTag, lineasSinUnidad, lineasSinClase, lineasSinFecha, lineasSinHora, lineasImporteDistinto,
    noPeriodo, hojaLeida: null, hojasIgnoradas: [],
  };

  if (saltadasSinMonto > 0) avisos.push(`Se saltaron ${saltadasSinMonto} filas sin importe legible.`);
  if (saltadasTotales > 0) avisos.push(`Se saltaron ${saltadasTotales} filas de totales.`);
  if (lineasSinFecha > 0) avisos.push(`${lineasSinFecha} líneas no traen fecha legible: entran, pero el cruce no puede ligarlas solo.`);
  if (horasIlegibles > 0) avisos.push(`${horasIlegibles} líneas traen una hora que no pude leer: entran sin hora (el cruce con el GPS no las valida por minuto).`);
  const conFecha = lineas.length - lineasSinFecha;
  if (conFecha > 0 && horasIlegibles === 0 && !lineas.some((l) => l.hora)) {
    avisos.push('El archivo no trae hora del cobro: el cruce con el GPS será por día, no por minuto.');
  }
  // TAG / unidad / clase: nunca nulos sin avisar.
  if (columnas.tag === null) avisos.push('El archivo no trae una columna de TAG reconocible: ninguna línea tiene TAG, así que no se puede ligar a una unidad por TAG ni detectar tags dados de baja. Declara la columna en el mapeo del proveedor si existe con otro nombre.');
  else if (lineasSinTag > 0) avisos.push(`${lineasSinTag} líneas vienen sin TAG.`);
  if (columnas.unidad === undefined) avisos.push('El archivo no trae una columna de unidad («No. economico»): la unidad solo se podrá deducir de la tabla de TAGs.');
  else if (lineasSinUnidad > 0) avisos.push(`${lineasSinUnidad} líneas vienen sin unidad.`);
  if (columnas.clase === undefined) avisos.push('El archivo no trae una columna de clase: no se puede validar la clase/ejes del cobro.');
  else if (lineasSinClase > 0) avisos.push(`${lineasSinClase} líneas vienen sin clase legible (vacía o no es un número entero): no se les puede validar la clase.`);
  if (sinEncabezadoConDatos.length > 0) {
    avisos.push(`El archivo trae ${sinEncabezadoConDatos.length} columnas sin encabezado con datos (${sinEncabezadoConDatos.join(', ')}); no se importan, pero no se perdieron del archivo original.`);
  }
  if (noReconocidas.length > 0) {
    avisos.push(`Columnas con encabezado que no se usan: ${noReconocidas.map((e) => `«${e}»`).join(', ')}.`);
  }
  if (lineasImporteDistinto > 0) {
    avisos.push(`${lineasImporteDistinto} líneas traen un «importe al 100%» distinto del facturado; se usa el facturado y el otro queda guardado.`);
  }
  return { ok: true, lineas, avisos, calidad };
}

const LARGO_MAX_RENGLON_PDF = 2_000;
const FECHA_AL_INICIO = /^\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}(?=\s)/;
// eslint-disable-next-line security/detect-unsafe-regex -- anclada y sin partes que compitan por los mismos caracteres
const HORA_AL_INICIO = /^\s+(\d{1,2}:\d{2}(?::\d{2})?)(?=\s)/;
const IMPORTE_PDF = /^-?[\d,]+\.\d{2}$/;

/** Lo que queda entre la fecha (u hora) y el importe. `null` = no hay lugar para una caseta; '' = la columna viene en blanco. */
function casetaDelRenglon(medio: string, importeConSigno: boolean): string | null {
  const t = medio.trim();
  if (t === '') return medio.length >= 3 ? '' : null;
  // «$ 189.00»: el signo suelto es del importe, no de la caseta.
  if (!importeConSigno && t.length > 1 && t.endsWith('$') && /\s/.test(t[t.length - 2])) return t.slice(0, -1).trim();
  return t;
}

/**
 * «fecha [hora] caseta [$] importe» de un renglón ya recortado. Se parte por las orillas en vez de con una sola expresión: ahí varias
 * piezas aceptaban espacios y un renglón lleno de blancos costaba el cubo de su largo (F49).
 */
export function partirRenglonPdf(s: string): { fecha: string; hora: string | null; caseta: string; importe: string } | null {
  const fecha = FECHA_AL_INICIO.exec(s)?.[0];
  if (!fecha) return null;
  let corte = s.length - 1;
  while (corte > 0 && !/\s/.test(s[corte])) corte--;
  const ultimo = s.slice(corte + 1);
  const conSigno = ultimo.startsWith('$');
  const importe = conSigno ? ultimo.slice(1) : ultimo;
  if (!IMPORTE_PDF.test(importe)) return null;
  const medio = s.slice(fecha.length, corte + 1);
  const h = HORA_AL_INICIO.exec(medio);
  if (h) {
    const caseta = casetaDelRenglon(medio.slice(h[0].length), conSigno);
    if (caseta !== null) return { fecha, hora: h[1], caseta, importe };
  }
  const caseta = casetaDelRenglon(medio, conSigno);
  return caseta === null ? null : { fecha, hora: null, caseta, importe };
}

/**
 * El parseo del TEXTO de un PDF (la capa de texto que `leerArchivoUniversal`
 * extrae). Best-effort declarado: reconoce renglones «fecha … caseta … monto»
 * (con hora y $ opcionales) y saca el TAG si un token con su forma viene en
 * medio. Un PDF cuyo texto no siga ese patrón se rechaza DICIENDO que se
 * prefiere el Excel/CSV — nunca se importa la mitad de un desglose.
 */
export function parsearDesgloseTextoPdf(texto: string): ResultadoParseo {
  const TAG_TOKEN = /\b([A-Z]{2,6}\s?\d{6,11})\b/;

  const lineas: LineaDesgloseParseada[] = [];
  let demasiadoLargos = 0;
  for (const cruda of texto.split('\n')) {
    // Un renglón de cruce real mide decenas de letras.
    const recortado = cruda.trim();
    if (recortado.length > LARGO_MAX_RENGLON_PDF) { demasiadoLargos++; continue; }
    const m = partirRenglonPdf(recortado);
    if (!m) continue;
    const fecha = fechaDeCelda(m.fecha);
    const monto = montoDeCelda(m.importe);
    if (monto === null) continue;
    const hora = m.hora ? horaDeCelda(m.hora) : null;
    let caseta = m.caseta;
    let tag: string | null = null;
    const t = TAG_TOKEN.exec(caseta);
    if (t) {
      tag = t[1].replace(/\s/g, '');
      caseta = caseta.replace(t[0], '').replace(/\s{2,}/g, ' ').trim();
    }
    lineas.push({ indice: lineas.length, fecha, caseta: caseta.slice(0, 120) || null, monto, tag, ...(hora ? { hora } : {}) });
  }

  if (lineas.length === 0) {
    return {
      ok: false,
      motivo: 'El PDF trae texto pero no reconocí renglones de cruce (fecha, caseta, importe). ' +
        'Mándame el desglose en Excel o CSV — importar un PDF a medias produciría una conciliación que miente.',
    };
  }
  const calidadPdf: CalidadArchivo = {
    filasLeidas: lineas.length, lineasImportadas: lineas.length, saltadasSinImporte: 0, saltadasTotales: 0,
    columnas: [], sinEncabezadoConDatos: [], noReconocidas: [], columnasFaltantes: ['unidad', 'clase'],
    lineasSinTag: lineas.filter((l) => l.tag === null).length, lineasSinUnidad: 0, lineasSinClase: 0,
    lineasSinFecha: lineas.filter((l) => l.fecha === null).length, lineasSinHora: lineas.filter((l) => !l.hora).length,
    lineasImporteDistinto: 0, noPeriodo: null, hojaLeida: null, hojasIgnoradas: [],
  };
  return {
    ok: true, lineas, calidad: calidadPdf,
    avisos: [
      'Un PDF no trae unidad ni clase: no se puede validar la clase/ejes del cobro. Prefiere el Excel del proveedor.',
      ...(demasiadoLargos > 0 ? [`${demasiadoLargos} renglones del PDF son demasiado largos para ser un cruce y no se leyeron: revisa que no falte ninguno.`] : []),
    ],
  };
}

/** Red de seguridad: los canales ya cortan en 4 MB. Un .xlsx sin comprimir de 60,000 líneas ronda los 30 MB; lo que infla se mide aparte. */
const MAX_BYTES_LIBRO_DESGLOSE = 64 * 1024 * 1024;
const DATOS_FUERA_DE_COLUMNAS = `La hoja trae datos más allá de la columna ${COLUMNAS_MAX_LECTURA}: no parece un desglose de peajes. Revisa que sea el archivo correcto o quita las columnas de más.`;

const EXT_HOJA = new Set(['xlsx', 'xls', 'csv', 'tsv', 'ods']);

/**
 * La lectura se cortó en el tope de filas. Si lo último que se leyó trae datos, el archivo sigue y lo que falta no se vio: se rechaza aunque
 * las líneas con importe quepan (muchas filas sin importe lo harían pasar incompleto). Si terminaba en filas vacías, está completo.
 */
function sinImportarAMedias(r: ResultadoParseo, filas: Celda[][]): ResultadoParseo {
  if (!r.ok || r.lineas.length > MAX_LINEAS_DESGLOSE) return r; // lo que pasa del tope de líneas ya lo rechaza `importarDesglose`, con su cuenta
  const sigue = filas.slice(-100).some((f) => f.some((c) => c !== null && c !== undefined && String(c).trim() !== ''));
  return sigue ? { ok: false, motivo: `El archivo trae más de ${TOPE_LECTURA_HOJA_DESGLOSE} filas y no se puede leer completo. Pártelo por periodo y súbelo en partes.` } : r;
}

/**
 * El despachador por tipo de archivo.
 *
 * - Excel/CSV: se leen TODAS las filas con XLSX directo (la misma librería de
 *   `leerArchivoUniversal`). No se usa su extracto aquí a propósito: ese
 *   extracto viaja al chat y por diseño se corta a 60 filas por hoja — un
 *   desglose de 10 días las rebasa, e importar 60 de 800 líneas sería una
 *   conciliación que miente.
 * - PDF: SÍ pasa por `leerArchivoUniversal` (su parser de PDF ya distingue
 *   texto de escaneo). Si el extracto viene recortado, se rechaza entero y
 *   se dice por qué — nunca medio desglose.
 * - XML: se redirige al camino del CFDI consolidado, que ya existe.
 */
export async function parsearArchivoDesglose(nombre: string, buffer: Buffer, opciones: OpcionesParseo = {}): Promise<ResultadoParseo> {
  const ext = (/\.([a-z0-9]+)$/i.exec(nombre.trim())?.[1] ?? '').toLowerCase();

  if (EXT_HOJA.has(ext)) {
    let filas: Celda[][];
    try {
      // CSV/TSV con el lector propio: la librería de hojas toma «189,50» de un
      // CSV con «;» como 18950 (ver peajes/csv.ts). Aquí toda celda llega como
      // texto y `montoDeCelda` decide.
      if (ext === 'csv' || ext === 'tsv') {
        // F38: los mismos topes que el Excel. Las celdas las acota el lector (`maxCeldas` no puede pasar de los bytes del archivo).
        const m = matrizDeCsvAcotada(decodificarCsvSeguro(buffer, { maxCeldas: buffer.length + 1 }), { maxFilas: TOPE_LECTURA_HOJA_DESGLOSE, maxColumnas: COLUMNAS_MAX_LECTURA });
        if (m.datosFueraDeColumnas) return { ok: false, motivo: DATOS_FUERA_DE_COLUMNAS };
        const r = parsearDesgloseHoja(m.filas, opciones);
        if (r.ok && m.truncada) r.calidad.lecturaAcotada = true;
        return m.truncada ? sinImportarAMedias(r, m.filas) : r;
      }
      // SOLO LA HOJA PRINCIPAL (la primera). En los archivos reales del proveedor la
      // segunda hoja («Hoja1», «CAMIONETA») trae filas que YA están en la principal:
      // leerla duplicaría cruces. `sheets: 0` ni siquiera la parsea (menos memoria).
      // `sheetRows`: nunca se descomprime más de `TOPE_LECTURA_HOJA_DESGLOSE` filas de la
      // hoja — sin esto, un .xlsx/.xls/.ods de pocos KB puede expandirse a millones de
      // filas en memoria ANTES de que `MAX_LINEAS_DESGLOSE` (abajo, en `importarDesglose`)
      // pudiera decir nada (auditoría ALTO: los otros 3 lectores de Excel del repo ya
      // acotan así; este era el único que leía la hoja entera).
      // F13: el lector común identifica el formato por su contenido y mide descompresión, repeticiones y textos ANTES de interpretar.
      const { libro } = leerLibroSeguro(buffer, { sheets: 0, sheetRows: TOPE_LECTURA_HOJA_DESGLOSE, rango: 'sin_tocar', limites: { maxBytes: MAX_BYTES_LIBRO_DESGLOSE } });
      const hoja = libro.Sheets[libro.SheetNames[0]];
      if (!hoja) return { ok: false, motivo: 'El archivo no trae ninguna hoja con datos.' };
      // `!fullref` lo pone la librería SOLO cuando `sheetRows` de verdad truncó la hoja
      // (hay más filas en el archivo de las que se leyeron): no es un cálculo nuestro.
      const lecturaAcotada = '!fullref' in hoja;
      // F8: `sheetRows` corta las FILAS, no el ancho ni el rectángulo `!ref`: dos celdas sueltas (XFD1 y una lejana) declaran miles
      // de millones de celdas y `defval: ''` las materializaba todas. Se pide solo el ancho de un desglose real; si hay DATOS
      // más allá, se rechaza diciéndolo (un desglose a medias es peor que ninguno) en vez de recortarlos en silencio.
      const rango = acotarRangoHoja(hoja['!ref'], { maxColumnas: COLUMNAS_MAX_LECTURA });
      if (rango?.recortado && hayCeldasFueraDelRango(hoja, rango)) {
        return { ok: false, motivo: DATOS_FUERA_DE_COLUMNAS };
      }
      // T3: con el ancho ya topado queda el ÁREA (60,000 filas × 200 columnas = 12 M de celdas de relleno `''` para un archivo de 2 KB con
      // una celda): si pasa del presupuesto, se pide solo hasta la última fila y columna con celda. Debajo del presupuesto no cambia nada.
      // Si aun así esa envolvente pasa del presupuesto (A1 y GR60000; o la tabla más una celda suelta muy a la derecha), lanza `HojaDemasiadoDispersa`
      // y el `catch` de abajo dice qué corregir.
      const rangoLectura = rango ? ajustarRangoAPresentes(hoja, rango) : null;
      filas = XLSX.utils.sheet_to_json<Celda[]>(hoja, { header: 1, raw: true, defval: '', ...(rangoLectura ? { range: rangoLectura } : {}) });
      const r = parsearDesgloseHoja(filas, opciones);
      if (r.ok) {
        r.calidad.hojaLeida = libro.SheetNames[0];
        r.calidad.hojasIgnoradas = libro.SheetNames.slice(1);
        if (lecturaAcotada) r.calidad.lecturaAcotada = true;
        if (libro.SheetNames.length > 1) {
          r.avisos.push(
            `El archivo trae ${libro.SheetNames.length} hojas; se leyó solo la primera («${libro.SheetNames[0]}»). `
            + 'Las demás (p. ej. «Hoja1» o «CAMIONETA») repiten filas de la principal y leerlas duplicaría cruces.',
          );
        }
      }
      return lecturaAcotada ? sinImportarAMedias(r, filas) : r;
    } catch (e) {
      if (e instanceof PlazoDeArchivoAgotado) throw e;
      if (e instanceof LibroRechazado) {
        logger.warn('desglose_peaje.archivo_rechazado', { archivo: ext, motivo: e.motivo });
        return { ok: false, motivo: e.message };
      }
      if (e instanceof HojaDemasiadoDispersa) {
        logger.warn('desglose_peaje.hoja_dispersa', { archivo: ext });
        return {
          ok: false,
          motivo: 'La hoja abarca demasiadas filas y columnas para leerla: suele ser una celda suelta o formato muy lejos de la tabla. '
            + 'Borra las filas y columnas sobrantes (a la derecha y debajo del desglose), guarda y vuelve a subirlo, o mándalo en CSV.',
        };
      }
      logger.error('desglose_peaje.parseo_hoja', { err: e instanceof Error ? e.message : String(e) });
      return { ok: false, motivo: 'No pude abrir el archivo como Excel/CSV. Revisa que no esté dañado o protegido con contraseña.' };
    }
  }

  if (ext === 'xml') {
    return {
      ok: false,
      motivo: 'Un XML es un CFDI: el consolidado del TAG entra por la otra forma de esta pantalla (o por WhatsApp). Aquí va el DESGLOSE del proveedor en Excel, CSV o PDF.',
    };
  }

  try {
    const leido = await leerArchivoUniversal(nombre, buffer);
    if (leido.clase !== 'pdf') {
      return { ok: false, motivo: `No sé leer un desglose desde un archivo .${ext}. Mándalo en Excel, CSV o PDF.` };
    }
    if (leido.extracto.includes('no trae texto seleccionable')) {
      return { ok: false, motivo: 'Este PDF parece un escaneo (sin texto seleccionable). Pídele al proveedor el desglose en Excel/CSV, o un PDF con texto.' };
    }
    if (leido.extracto.includes('[recortado')) {
      // El extracto de `leerArchivoUniversal` se corta a 15k chars por diseño
      // (viaja al chat). Un desglose que no cabe completo NO se importa a
      // medias: la mitad de un periodo conciliado es peor que nada.
      return { ok: false, motivo: 'El PDF es más largo de lo que puedo leer completo. Mándame el desglose en Excel o CSV — no voy a importar la mitad de un periodo.' };
    }
    return parsearDesgloseTextoPdf(leido.extracto);
  } catch (e) {
    if (e instanceof ArchivoNoSoportado) {
      return { ok: false, motivo: `No sé leer archivos ${e.extension}. El desglose entra en Excel, CSV o PDF.` };
    }
    if (e instanceof ArchivoDemasiadoGrande) {
      // F40: el lector acota bytes y tiempo de un PDF; si lo cortó, no está dañado: es demasiado para leerlo con seguridad.
      logger.warn('desglose_peaje.pdf_demasiado_grande', { motivo: e.motivo });
      return { ok: false, motivo: 'Este PDF es demasiado pesado o complejo para leerlo con seguridad. Mándame el desglose en Excel o CSV, o pártelo en menos páginas.' };
    }
    logger.error('desglose_peaje.parseo_pdf', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, motivo: 'No pude leer el PDF. Revisa que no esté dañado, o mándalo en Excel/CSV.' };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. EL CRUCE — puro: líneas + gastos de caseta → tres cubetas. Sin base.
// ═══════════════════════════════════════════════════════════════════════════

export type EstatusLineaDesglose = 'cuadra' | 'no_cuadra' | 'sin_contraparte';

export interface GastoCaseta {
  id: string;
  viajeId: string;
  /** Unidad del viaje del gasto (para casarla con la del TAG). Ausente/null = el viaje no tiene unidad. */
  unidadId?: string | null;
  monto: number;
  /** ISO YYYY-MM-DD. El fondo del cruce ya viene filtrado a con-fecha. */
  fecha: string;
  /** true solo cuando el QR del CFDI se decodificó y validó (`ocr.ts: cfdiValido`): el
   *  monto está VERIFICADO por un código, no solo leído por visión. Ausente/false es el
   *  caso normal — la mayoría de los tickets de caseta no traen CFDI — y por sí solo NO
   *  es señal de nada. */
  cfdiValido?: boolean | null;
  /** 0–1, confianza del modelo de visión al leer el ticket (`ocr.ts: ocrConfianza`). Ausente = no se midió. */
  ocrConfianza?: number | null;
  /** El extractor marcó el ticket con texto dirigido a un modelo, por autorreporte o por el
   *  chequeo determinista de `detectarInyeccion` (PR #578, `ocr.ts: MARCA_TEXTO_SOSPECHOSO`). */
  textoSospechoso?: boolean;
}

/** Confianza de OCR por debajo de la cual una lectura se considera dudosa — el mismo
 *  umbral que usa el motor de cuadre por omisión para `ocr_baja_confianza`
 *  (`cuadre/engine.ts: umbralConfianza`). Mantenerlos iguales evita dos nociones
 *  distintas de "baja confianza" en el mismo repo. */
const UMBRAL_CONFIANZA_BAJA = 0.85;

export interface CruceLinea {
  estatus: EstatusLineaDesglose;
  /** Solo en `cuadra`. */
  viajeId: string | null;
  gastoId: string | null;
  /** Pesos MEDIDOS: en cuadra los centavos admitidos (0 = exacto medido); en
   *  no_cuadra por monto, contra el candidato más cercano. `null` cuando no
   *  hay contraparte única contra quién medir — NULL ≠ 0. */
  diferencia: number | null;
  /** El porqué, para un humano. Sin datos personales. */
  detalle: Record<string, unknown> | null;
}

interface Renglon { gasto: GastoCaseta; orden: number }
/** Los gastos SIN usar de un día con el mismo importe, en el orden original. */
interface Importe { monto: number; libres: Renglon[]; porUnidad: Map<string, number>; huboUsados: boolean }
/** Un día del fondo: sus importes de menor a mayor. `izq`/`der`: hacia dónde seguir cuando a un importe ya no le quedan gastos libres. */
interface DiaDelFondo { importes: Importe[]; izq: number[]; der: number[]; libres: number }
interface Opcion { importe: Importe; dia: DiaDelFondo; pos: number; dias: number; diff: number }

/** El primer importe con gastos libres desde `i` en una dirección, acortando el camino para la siguiente búsqueda. */
function siguienteLibre(saltos: number[], i: number): number {
  let x = i;
  while (x >= 0 && x < saltos.length && saltos[x] !== x) {
    const y = saltos[x];
    if (y >= 0 && y < saltos.length) saltos[x] = saltos[y];
    x = y;
  }
  return x;
}

function primerImporteDesde(importes: readonly Importe[], minimo: number): number {
  let a = 0;
  let b = importes.length;
  while (a < b) { const m = (a + b) >> 1; if (importes[m].monto < minimo) a = m + 1; else b = m; }
  return a;
}

/** Candidatos que se guardan en una línea ambigua; si hubo más, `candidatos_total` dice cuántos. */
const MAX_CANDIDATOS_DETALLE = 10;
const resumenCandidato = (c: Renglon) =>
  ({ gastoId: c.gasto.id, monto: c.gasto.monto, fecha: c.gasto.fecha });

/**
 * EL CRUCE. Reglas, en orden, todas documentadas porque cada una mueve pesos:
 *
 * 1. Línea sin fecha → `sin_contraparte` (motivo `sin_fecha`). Cruzar por
 *    monto solo, contra el historial entero, es justo lo que no se hace —
 *    misma doctrina que `conciliarLineas`.
 * 2. Ventana: gastos de caseta a ±`VENTANA_DIAS_FECHA` (1) días.
 * 3. Monto EXACTO primero. Si hay varios exactos, gana el de fecha más
 *    cercana; empate de fecha = ambigua → `no_cuadra` con los candidatos en
 *    `detalle` (no se adivina).
 * 4. Sin exacto: tolerancia de `TOLERANCIA_CENTAVOS_MXN` ($1, rondeos). Gana
 *    el de menor |diferencia| y, a igual diferencia, el de fecha más cercana;
 *    empate en ambas = ambigua. La diferencia admitida SE ESCRIBE.
 * 5. Ventana con gastos pero ninguno dentro de tolerancia → `no_cuadra` con
 *    la diferencia contra el más cercano en monto (la discrepancia marcada).
 * 6. Ventana vacía → `sin_contraparte`; si su contraparte existía pero otra
 *    línea (idéntica) ya la reclamó, el motivo lo dice
 *    (`contraparte_ya_reclamada`) — la primera línea del archivo gana.
 *
 * Un gasto que cuadra SALE del fondo: dos líneas del desglose no pueden
 * reclamar el mismo comprobante. Las líneas se procesan en el orden del
 * archivo (`indice`).
 */
export function cruzarLineasDesglose(
  /** `unidadId`: la unidad que `peaje_tag` casa con el TAG de la línea (null/ausente si el TAG no está dado de alta). */
  lineas: ReadonlyArray<{ fecha: string | null; monto: number; unidadId?: string | null }>,
  gastos: readonly GastoCaseta[],
  /** A37-A2-10: ids de gasto que ya respaldan líneas de OTROS desgloses vigentes: no pueden respaldar otra. */
  yaRespaldados: ReadonlySet<string> = new Set(),
  /** Se llama cada tantas líneas: el cruce de un archivo grande no cede el proceso, y así respeta el plazo (lanza para cortarlo). */
  revisarPlazo?: () => void,
): CruceLinea[] {
  // ESCALA (T-A2-32, F65): los gastos se indexan por día y, dentro del día, por importe. Cada línea mira los días de su ventana y solo los
  // importes en tolerancia (o el más cercano a cada lado): con 60 000 líneas y miles de gastos del mismo día, recorrerlos todos por línea
  // ocupaba el proceso más de un minuto. El resultado es el del barrido completo: `orden` (la posición original) sigue siendo el desempate.
  const MS_DIA = 86_400_000;
  const diaDe = (fecha: string): number | null => {
    const t = Date.parse(`${fecha}T00:00:00Z`);
    return Number.isNaN(t) ? null : Math.round(t / MS_DIA);
  };
  const porMonto = new Map<number, Map<number, Importe>>();
  gastos.forEach((g, orden) => {
    const d = diaDe(g.fecha.slice(0, 10));
    if (d === null) return; // fecha ilegible: la diferencia era Infinity, nunca entraba a una ventana
    const delDia = porMonto.get(d) ?? new Map<number, Importe>();
    porMonto.set(d, delDia);
    const imp = delDia.get(g.monto) ?? { monto: g.monto, libres: [], porUnidad: new Map<string, number>(), huboUsados: false };
    delDia.set(g.monto, imp);
    if (yaRespaldados.has(g.id)) { imp.huboUsados = true; return; }
    imp.libres.push({ gasto: g, orden });
    if (g.unidadId) imp.porUnidad.set(g.unidadId, (imp.porUnidad.get(g.unidadId) ?? 0) + 1);
  });
  const porDia = new Map<number, DiaDelFondo>();
  for (const [d, delDia] of porMonto) {
    const importes = [...delDia.values()].sort((x, y) => x.monto - y.monto);
    porDia.set(d, {
      importes, libres: importes.reduce((n, i) => n + i.libres.length, 0),
      izq: importes.map((x, i) => (x.libres.length > 0 ? i : i - 1)), der: importes.map((x, i) => (x.libres.length > 0 ? i : i + 1)),
    });
  }
  let usados = 0;
  const usar = (o: Opcion, r: Renglon): void => {
    usados++;
    o.importe.libres.splice(o.importe.libres.indexOf(r), 1);
    o.importe.huboUsados = true;
    if (r.gasto.unidadId) o.importe.porUnidad.set(r.gasto.unidadId, (o.importe.porUnidad.get(r.gasto.unidadId) ?? 1) - 1);
    o.dia.libres--;
    if (o.importe.libres.length === 0) { o.dia.izq[o.pos] = o.pos - 1; o.dia.der[o.pos] = o.pos + 1; }
  };
  const evaluar = (linea: (typeof lineas)[number]): CruceLinea => {
    if (!linea.fecha) {
      return {
        estatus: 'sin_contraparte', viajeId: null, gastoId: null, diferencia: null,
        detalle: { motivo: 'sin_fecha' },
      };
    }
    const diaN = diaDe(linea.fecha.slice(0, 10));

    const exactos: Opcion[] = [];
    const tolerables: Opcion[] = [];
    const cercanos: Opcion[] = [];
    let enVentana = 0;
    let habiaEnFondoCompleto = false;
    if (diaN !== null) {
      for (let k = -VENTANA_DIAS_FECHA; k <= VENTANA_DIAS_FECHA; k++) {
        const dia = porDia.get(diaN + k);
        if (!dia) continue;
        enVentana += dia.libres;
        const opcion = (pos: number): Opcion => ({ importe: dia.importes[pos], dia, pos, dias: Math.abs(k), diff: round2(Math.abs(dia.importes[pos].monto - linea.monto)) });
        // Un centavo de holgura: quien decide es `diff` ya redondeado, igual que siempre.
        const desde = primerImporteDesde(dia.importes, linea.monto - TOLERANCIA_CENTAVOS_MXN - 0.01);
        let i = desde;
        for (; i < dia.importes.length && dia.importes[i].monto <= linea.monto + TOLERANCIA_CENTAVOS_MXN + 0.01; i++) {
          const o = opcion(i);
          if (o.diff > TOLERANCIA_CENTAVOS_MXN) { if (o.importe.libres.length > 0) cercanos.push(o); continue; }
          // Fondo completo (incluye lo ya usado): solo importa si HABRÍA cuadrado.
          if (o.importe.huboUsados) habiaEnFondoCompleto = true;
          if (o.importe.libres.length === 0) continue;
          if (o.diff < 0.005) exactos.push(o);
          tolerables.push(o);
        }
        const antes = siguienteLibre(dia.izq, desde - 1);
        if (antes >= 0) cercanos.push(opcion(antes));
        const despues = siguienteLibre(dia.der, i);
        if (despues < dia.importes.length) cercanos.push(opcion(despues));
      }
    }

    if (enVentana === 0) {
      // «Ya reclamada» solo si lo reclamado HABRÍA cuadrado (monto exacto o en
      // tolerancia). Un gasto de OTRO monto en la ventana, ya usado por otra
      // línea, no es la contraparte de esta: decir «su gasto ya lo usó otra
      // línea» sería afirmar una contraparte que no existe.
      return {
        estatus: 'sin_contraparte', viajeId: null, gastoId: null, diferencia: null,
        // `fondo_gastos`: cuántos gastos de caseta había en TODO el rango del
        // desglose. Es lo que distingue «no hay ticket de esto» de «ni siquiera
        // se han cargado tickets»: lo segundo no dice nada de la línea.
        detalle: { motivo: habiaEnFondoCompleto ? 'contraparte_ya_reclamada' : 'sin_gastos_en_ventana', fondo_gastos: gastos.length },
      };
    }

    /** Los de menor diferencia de monto y, a igual diferencia, los de fecha más cercana. */
    const mejores = (opciones: Opcion[]): Opcion[] => {
      const m = opciones.reduce((x, o) => (((o.diff - x.diff) || (o.dias - x.dias)) < 0 ? o : x));
      return opciones.filter((o) => o.diff === m.diff && o.dias === m.dias);
    };
    const cuadrar = (candidatos: Opcion[], motivoAmbigua: string): CruceLinea => {
      const empate = mejores(candidatos);
      const total = empate.reduce((n, o) => n + o.importe.libres.length, 0);
      let elegida = empate[0];
      let mejor = elegida.importe.libres[0];
      let desempate: 'tag_unidad' | null = null;
      if (total > 1) {
        // El TAG dado de alta rompe el empate: de los candidatos igual de
        // buenos, el único cuyo viaje es de la unidad del TAG. Si tampoco así
        // queda UNO, sigue ambigua — no se adivina.
        const unidad = linea.unidadId;
        const mismos = unidad ? empate.filter((o) => (o.importe.porUnidad.get(unidad) ?? 0) > 0) : [];
        if (unidad && mismos.length === 1 && mismos[0].importe.porUnidad.get(unidad) === 1) {
          elegida = mismos[0];
          mejor = elegida.importe.libres.find((r) => r.gasto.unidadId === unidad) as Renglon;
          desempate = 'tag_unidad';
        } else {
          const primeros = empate.flatMap((o) => o.importe.libres.slice(0, MAX_CANDIDATOS_DETALLE)).sort((x, y) => x.orden - y.orden).slice(0, MAX_CANDIDATOS_DETALLE);
          return {
            estatus: 'no_cuadra', viajeId: null, gastoId: null, diferencia: null,
            // Se guardan unos cuantos y el total: con miles de líneas y miles de gastos iguales, la lista completa por línea agotaba la memoria.
            detalle: { motivo: motivoAmbigua, candidatos: primeros.map(resumenCandidato), ...(total > MAX_CANDIDATOS_DETALLE ? { candidatos_total: total } : {}) },
          };
        }
      }
      usar(elegida, mejor);
      // El TAG dice una unidad y el viaje del gasto es de OTRA: el monto y el día
      // cuadran, pero quizá el TAG se prestó o el gasto es de otro camión. Se
      // marca para revisión humana; no se desfaza el cruce.
      const unidadDistinta = !!linea.unidadId && !!mejor.gasto.unidadId && linea.unidadId !== mejor.gasto.unidadId;
      // HALLAZGO MEDIO (21-oct-2026, ver cabecera del archivo): el gasto que cuadró es la
      // única "verdad de referencia" de este cruce, y nada aquí comprueba que venga de un
      // comprobante genuino. `cfdiValido` es la única verificación INDEPENDIENTE del monto
      // (un código QR/CFDI decodificado, no leído por visión) — su ausencia es el caso
      // normal (la mayoría de los peajes no traen CFDI) y NO es, por sí sola, señal de
      // nada. Pero cuando ADEMÁS el ticket se leyó con baja confianza o el extractor lo
      // marcó sospechoso (autorreporte + `detectarInyeccion`, PR #578), un ticket
      // FALSIFICADO que cayera por casualidad en la ventana fecha/monto de un cobro real
      // quedaría conciliado en silencio. Se marca para revisión — el cruce NO se desfaza
      // (el gasto sigue respaldando el viaje): misma doctrina que `unidad_distinta`.
      const confianzaBaja = mejor.gasto.ocrConfianza != null && mejor.gasto.ocrConfianza < UMBRAL_CONFIANZA_BAJA;
      const sinVerificacionIndependiente = !mejor.gasto.cfdiValido && (confianzaBaja || !!mejor.gasto.textoSospechoso);
      return {
        estatus: 'cuadra',
        viajeId: mejor.gasto.viajeId,
        gastoId: mejor.gasto.id,
        // Con signo: positivo = el desglose cobra más que lo comprobado.
        diferencia: round2(linea.monto - mejor.gasto.monto),
        detalle: {
          gastoId: mejor.gasto.id, montoGasto: mejor.gasto.monto, fechaGasto: mejor.gasto.fecha,
          ...(desempate ? { desempate } : {}),
          ...(unidadDistinta ? { alerta: 'unidad_distinta', unidad_tag: linea.unidadId, unidad_gasto: mejor.gasto.unidadId } : {}),
          ...(sinVerificacionIndependiente ? {
            bajaConfianzaSinVerificacion: true,
            gastoOcrConfianza: mejor.gasto.ocrConfianza ?? null,
            gastoTextoSospechoso: !!mejor.gasto.textoSospechoso,
          } : {}),
        },
      };
    };

    if (exactos.length > 0) {
      return cuadrar(exactos, 'ambigua_monto_exacto');
    }

    if (tolerables.length > 0) {
      return cuadrar(tolerables, 'ambigua_en_tolerancia');
    }

    // Hay contraparte en la ventana, pero el monto no aguanta ni el rondeo:
    // es LA discrepancia que este agente existe para marcar.
    const cercano = mejores(cercanos).map((o) => o.importe.libres[0]).reduce((x, r) => (r.orden < x.orden ? r : x)); // enVentana > 0 ⇒ hay uno
    return {
      estatus: 'no_cuadra', viajeId: null, gastoId: null,
      diferencia: round2(linea.monto - cercano.gasto.monto),
      detalle: { motivo: 'monto_distinto', candidato: resumenCandidato(cercano) },
    };
  };

  // F65: miles de líneas iguales (mismo día, importe y unidad) que no reclaman ningún gasto dan la misma respuesta: se evalúa una vez y se
  // reutiliza mientras no cambie el conjunto de gastos usados.
  const resultados: CruceLinea[] = [];
  const repetidas = new Map<string, CruceLinea>();
  let usadosAlGuardar = usados;
  let vistas = 0;
  for (const linea of lineas) {
    if (vistas++ % 200 === 0) revisarPlazo?.();
    if (usados !== usadosAlGuardar) { repetidas.clear(); usadosAlGuardar = usados; }
    const llave = `${linea.fecha ?? ''}|${linea.monto}|${linea.unidadId ?? ''}`;
    const previa = repetidas.get(llave);
    if (previa) { resultados.push({ ...previa }); continue; }
    const r = evaluar(linea);
    if (r.estatus !== 'cuadra') repetidas.set(llave, r);
    resultados.push(r);
  }
  return resultados;
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. EL IO — importar, conciliar, resumir. Errores supabase POR VALOR.
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoImportar =
  | { ok: true; desgloseId: string; totalLineas: number; avisos: string[]; calidad?: CalidadArchivo }
  /** `causa`: `formato` (el archivo no se entiende o no cabe — reintentar no lo arregla; es el default) o
   *  `infraestructura` (la base no dejó guardar — reintentar sí puede). La cola de ingesta decide con esto. */
  | { ok: false; motivo: string; causa?: 'formato' | 'infraestructura' };

/**
 * Importa el archivo del proveedor: parsea, mide el periodo (min/max real de
 * las fechas — nunca inventado) y guarda desglose + líneas. TODA línea nace
 * `sin_contraparte` (default de la 0106): sin cruce no se afirma nada.
 *
 * Si las líneas no se pueden guardar completas, el desglose se borra (cascade)
 * en vez de quedar a medias: medio desglose en pantalla es un % conciliado
 * que miente.
 */
export async function importarDesglose(
  tenantId: string,
  archivo: {
    nombre: string; buffer: Buffer; proveedor?: string;
    /** El archivo de la cola de ingesta del que nace (peaje_ingesta_archivo). Hace idempotente el reproceso. */
    ingestaArchivoId?: string;
    /** Mapeo ya resuelto; `undefined` = se busca el del proveedor en la base. */
    mapeo?: ConfigMapeo | null;
    /** El periodo que DECLARA la persona al subir el archivo (inicio y fin, ISO). Manda sobre el nombre del archivo. */
    periodo?: { desde: string; hasta: string } | null;
    /** Plazo de este archivo (epoch ms). Pasado, lanza `PlazoDeArchivoAgotado` o contesta `infraestructura`: se reintenta. */
    venceEn?: number;
  },
): Promise<ResultadoImportar> {
  // El mapeo declarado del proveedor (si lo hay). Lanza ante error de base: caer
  // a la detección automática sin saberlo leería el archivo con otras reglas.
  let mapeo: ConfigMapeo | null = null;
  if (archivo.mapeo !== undefined) mapeo = archivo.mapeo;
  else if (archivo.proveedor?.trim()) mapeo = await cargarMapeo(tenantId, archivo.proveedor);

  // REPROCESO IDEMPOTENTE: si este archivo de la cola ya generó su desglose, no
  // se crea otro. Con líneas = ya estaba importado; sin líneas = el worker murió
  // a medias, se borra la cáscara y se rehace (el unique parcial de la 0376
  // garantiza que nunca hay dos).
  if (archivo.ingestaArchivoId) {
    const { data: previo, error: errPrevio } = await acotada(supabaseAdmin()
      .from('desglose_peaje').select('id')
      .eq('tenant_id', tenantId).eq('ingesta_archivo_id', archivo.ingestaArchivoId).maybeSingle(), 'desglose_peaje.previo_ingesta');
    if (errPrevio) throw new Error(`importarDesglose: ${errPrevio.message}`);
    if (previo) {
      const { count, error: errCuenta } = await acotada(supabaseAdmin()
        .from('desglose_peaje_linea').select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId).eq('desglose_id', previo.id as string), 'desglose_peaje.previo_lineas');
      if (errCuenta) throw new Error(`importarDesglose: ${errCuenta.message}`);
      if ((count ?? 0) > 0) {
        return { ok: true, desgloseId: String(previo.id), totalLineas: count ?? 0, avisos: ['Este archivo ya estaba importado; no se duplicó.'] };
      }
      const { error: errBorrar } = await acotada(supabaseAdmin()
        .from('desglose_peaje').delete().eq('tenant_id', tenantId).eq('id', previo.id as string), 'desglose_peaje.limpiar_cascara');
      if (errBorrar) throw new Error(`importarDesglose: ${errBorrar.message}`);
    }
  }

  const parseo = await parsearArchivoDesglose(archivo.nombre, archivo.buffer, { mapeo, proveedor: archivo.proveedor ?? null, venceEn: archivo.venceEn });
  if (!parseo.ok) return parseo;
  if (parseo.lineas.length === 0) {
    return { ok: false, motivo: 'El archivo se leyó pero no traía ninguna línea con importe.' };
  }
  if (parseo.lineas.length > MAX_LINEAS_DESGLOSE) {
    // Red de sanidad tras el `sheetRows` de `parsearArchivoDesglose`: si el margen de
    // lectura no alcanzó, se sigue rechazando aquí — nunca se importa a medias. Cuando la
    // LECTURA se acotó (`lecturaAcotada`), el conteo es un PISO: el archivo real puede
    // traer más líneas de las que se alcanzaron a leer, y no se afirma una cifra exacta
    // que podría ser falsa.
    const piso = parseo.calidad.lecturaAcotada ? ' o más' : '';
    return {
      ok: false,
      motivo: `El archivo trae ${parseo.lineas.length}${piso} líneas y el tope por desglose es ${MAX_LINEAS_DESGLOSE}. Pártelo por periodo y súbelo en partes.`,
    };
  }

  const fechas = parseo.lineas.map((l) => l.fecha).filter((f): f is string => f !== null).sort();
  // El periodo OFICIAL (el que decide qué es «extemporáneo»): el declarado, o el del nombre
  // del archivo, o ninguno. El periodo MEDIDO (min/max de fechas) se guarda aparte y se ensancha
  // con los extemporáneos, por eso no sirve para esto.
  // A2 ola 1: si ni lo declararon ni el nombre lo dice (un archivo que llega por correo, API o SFTP con otro nombre), se INFIERE del «No. de periodo»
  // (contando decenas desde otro archivo de la flota cuyo periodo sí se conoce) o de la decena donde cae casi todo el archivo, y queda marcado como inferido.
  let ancla: AnclaPeriodo | null = null;
  if (!archivo.periodo && !periodoDeNombreArchivo(archivo.nombre, fechas) && parseo.calidad.noPeriodo) {
    try { ancla = await anclaDePeriodo(tenantId, parseo.calidad.noPeriodo); } catch (e) {
      logger.warn('desglose_peaje.ancla_periodo', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
  let periodoOficial = resolverPeriodo({ declarado: archivo.periodo ?? null, nombreArchivo: archivo.nombre, fechas, noPeriodo: parseo.calidad.noPeriodo, ancla });
  const avisos = [...parseo.avisos];
  if (!periodoOficial) {
    avisos.push('No pude saber el periodo del archivo (ni lo declaraste, ni el nombre lo dice, p. ej. «01 A 10 DE SEPT», ni su «No. de periodo» ni sus fechas apuntan a una sola decena): la revisión de cobros extemporáneos no se aplica hasta que lo declares.');
  } else if (esPeriodoInferido(periodoOficial.origen)) {
    avisos.push(`El nombre del archivo no dice su periodo; lo inferí: ${periodoOficial.desde} a ${periodoOficial.hasta} (${rotuloOrigenPeriodo(periodoOficial.origen)}). Si no es ese, decláralo y los extemporáneos se recalculan.`);
  }
  const insertarDesglose = (periodo: typeof periodoOficial) => acotada(supabaseAdmin()
    .from('desglose_peaje')
    .insert({
      tenant_id: tenantId,
      proveedor: archivo.proveedor?.trim() || null,
      periodo_desde: fechas[0] ?? null,
      periodo_hasta: fechas[fechas.length - 1] ?? null,
      archivo_nombre: archivo.nombre,
      ingesta_archivo_id: archivo.ingestaArchivoId ?? null,
      periodo_oficial_desde: periodo?.desde ?? null,
      periodo_oficial_hasta: periodo?.hasta ?? null,
      periodo_origen: periodo?.origen ?? null,
      no_periodo: parseo.calidad.noPeriodo,
      calidad: parseo.calidad,
    })
    .select('id')
    .single(), 'desglose_peaje.insertar');
  let { data: fila, error: errDesglose } = await insertarDesglose(periodoOficial);
  // La migración 0935 amplía el dominio de `periodo_origen`. Si aún no está aplicada, el periodo INFERIDO se descarta (no se disfraza de
  // «nombre del archivo»): el archivo entra sin periodo oficial, se avisa, y declararlo después lo recalcula todo.
  if (errDesglose && esPeriodoInferido(periodoOficial?.origen) && /periodo_origen_dominio/.test(errDesglose.message)) {
    logger.warn('desglose_peaje.periodo_inferido_sin_migracion', { tenant: tenantId });
    periodoOficial = null;
    avisos.push('No pude guardar el periodo inferido del archivo: declara su periodo para que se apliquen los extemporáneos.');
    ({ data: fila, error: errDesglose } = await insertarDesglose(null));
  }
  if (errDesglose || !fila) {
    logger.error('desglose_peaje.insertar_error', { tenant: tenantId, err: errDesglose?.message ?? 'sin id' });
    return { ok: false, motivo: 'No se pudo guardar el desglose. Inténtalo de nuevo.', causa: 'infraestructura' };
  }
  const desgloseId = fila.id as string;

  const filasLinea = parseo.lineas.map((l) => ({
    tenant_id: tenantId,
    desglose_id: desgloseId,
    indice: l.indice,
    fecha: l.fecha,
    caseta: l.caseta,
    monto: l.monto,
    tag: l.tag,
    // La hora del cobro (0375): nunca inventada — sin hora legible, NULL.
    hora: l.hora ?? null,
    cruce_en: aInstanteMx(l.fecha, l.hora ?? null),
    // Lo que declara el archivo (0775): clase, unidad del proveedor, importe al 100% si difiere. null = no vino (y el reporte de calidad lo cuenta).
    clase: l.clase ?? null,
    unidad_archivo: l.unidad ?? null,
    importe_100: l.importe100 ?? null,
    // El Icident del TMS (0935). La clave solo viaja si el archivo trae la columna: un archivo sin ella (el Excel decenal de hoy) no la toca.
    ...(l.icident !== undefined ? { icident: l.icident } : {}),
  }));
  const lotes: typeof filasLinea[] = [];
  for (let i = 0; i < filasLinea.length; i += LOTE_INSERCION_LINEAS) lotes.push(filasLinea.slice(i, i + LOTE_INSERCION_LINEAS));
  const escritos = await enLotes(lotes, 2, async (lote) => {
    exigirPlazo(archivo.venceEn);
    const { error } = await acotada(supabaseAdmin().from('desglose_peaje_linea').insert(lote), 'desglose_peaje.insertar_lineas');
    if (error) {
      // La migración 0935 aún no está aplicada: la columna no existe. El archivo no se pierde: entra sin Icident y se avisa en el log.
      if (/icident/i.test(error.message) && lote.some((f) => 'icident' in f)) {
        logger.warn('desglose_peaje.icident_sin_migracion', { tenant: tenantId, desglose: desgloseId });
        const sinIcident = lote.map((f) => { const resto: Record<string, unknown> = { ...f }; delete resto.icident; return resto; });
        const { error: error2 } = await acotada(supabaseAdmin().from('desglose_peaje_linea').insert(sinIcident), 'desglose_peaje.insertar_lineas');
        if (error2) throw new Error(error2.message);
        return;
      }
      throw new Error(error.message);
    }
  });
  const fallo = escritos.find((r) => 'error' in r);
  if (fallo) {
    logger.error('desglose_peaje.lineas_error', {
      tenant: tenantId, desglose: desgloseId,
      err: 'error' in fallo && fallo.error instanceof Error ? fallo.error.message : 'fallo de lote',
    });
    // Limpieza best-effort: el cascade borra las líneas que sí entraron.
    const { error: errBorrar } = await supabaseAdmin().from('desglose_peaje').delete().eq('id', desgloseId).eq('tenant_id', tenantId);
    if (errBorrar) logger.error('desglose_peaje.limpieza_error', { tenant: tenantId, desglose: desgloseId, err: errBorrar.message });
    return { ok: false, motivo: 'No se pudieron guardar las líneas del desglose. No quedó a medias: inténtalo de nuevo.', causa: 'infraestructura' };
  }

  // Los nombres de casetas del archivo alimentan el catálogo por nombre (donde la flota declara sus reglas). Best-effort.
  await registrarNombresDeCasetas(tenantId, parseo.lineas);

  return { ok: true, desgloseId, totalLineas: parseo.lineas.length, avisos, calidad: parseo.calidad };
}

export interface ResumenCruceDesglose {
  desgloseId: string;
  total: number;
  cuadra: number;
  noCuadra: number;
  sinContraparte: number;
  /** Líneas cuyo resultado no se pudo escribir (siguen con su estatus previo). */
  noEscritas: number;
  /** El cruce por caseta con el GPS (0375): cuántas líneas confirma / no coincide / sin datos. */
  gpsConfirma?: number;
  gpsNoCoincide?: number;
  gpsSinDatos?: number;
}

/**
 * Corre el cruce de un desglose contra los gastos de caseta del tenant y
 * escribe estatus/diferencia/viaje_id/detalle por línea. Re-correrlo es
 * idempotente: TODO se recalcula contra los gastos de hoy (es anotación,
 * no sello fiscal — ver cabecera).
 *
 * Registra la corrida en la bitácora del agente `peajes` (0102; el dominio ya
 * incluye 'peajes', no hubo que ampliarlo). `registrarCorrida` nunca lanza.
 */
export async function conciliarDesglose(
  tenantId: string,
  desgloseId: string,
  disparo: 'cron' | 'manual' = 'manual',
  venceEn?: number,
): Promise<ResumenCruceDesglose> {
  // La existencia se comprueba ANTES de anotar nada: un id viejo o ajeno no
  // debe dejar una corrida fantasma en la bitácora del agente.
  const { data: existe, error: errExiste } = await acotada(supabaseAdmin()
    .from('desglose_peaje')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('id', desgloseId)
    .is('anulado_en', null)
    .maybeSingle(), 'desglose_peaje.existe');
  if (errExiste) throw new Error(`conciliarDesglose: ${errExiste.message}`);
  // Un desglose ANULADO (0563) se trata como inexistente: no se concilia ni se anota.
  if (!existe) throw new Error('conciliarDesglose: ese desglose no existe en esta flota (o fue anulado)');

  const inicio = new Date();
  try {
    const resumen = await conciliarDesgloseInterno(tenantId, desgloseId, venceEn);
    await registrarCorrida(tenantId, 'peajes', {
      inicio,
      fin: new Date(),
      estado: resumen.noEscritas > 0 ? 'parcial' : 'ok',
      disparo,
      tareasHechas: resumen.cuadra,
      tareasTotal: resumen.total,
      resumen: { ...resumen },
      error: resumen.noEscritas > 0
        ? `${resumen.noEscritas} líneas no se pudieron escribir; el siguiente cruce las recalcula.`
        : undefined,
    });
    return resumen;
  } catch (e) {
    await registrarCorrida(tenantId, 'peajes', {
      inicio,
      fin: new Date(),
      estado: 'fallo',
      disparo,
      error: 'El cruce del desglose no se pudo completar. El detalle quedó en los registros del sistema.',
    });
    throw e;
  }
}

async function conciliarDesgloseInterno(tenantId: string, desgloseId: string, venceEn?: number): Promise<ResumenCruceDesglose> {
  // 1) Las líneas del desglose, en el orden del archivo. Error de lectura
  //    LANZA: "no hay líneas" y "no pude leer" llevan a acuses opuestos.
  // `traerTodo` y no `.limit(MAX_LINEAS_DESGLOSE)` (auditoría de escala 15k):
  // PostgREST aplica min(limit, max_rows), así que un `.limit(5000)` entrega
  // 1,000 filas y NADA avisa — el cruce corría sobre la quinta parte del
  // archivo. El tope de importación sigue viviendo en la ingesta; aquí se
  // pagina lo que haya.
  const filas = await traerTodo<{ id: unknown; indice: unknown; fecha: unknown; monto: unknown; caseta: unknown; tag: unknown; cruce_en: unknown }>(
    (d, h) => acotada(supabaseAdmin()
      .from('desglose_peaje_linea')
      .select('id, indice, fecha, monto, caseta, tag, cruce_en', conteo(d))
      .eq('tenant_id', tenantId)
      .eq('desglose_id', desgloseId)
      .order('indice').order('id')
      .range(d, h), 'desglose_peaje.leer_lineas'),
    'desglose_peaje.leer_lineas',
  );

  // El TAG dado de alta → su unidad (0375). Lanza ante error de base: un mapa a
  // medias dejaría líneas «sin unidad» que sí la tienen.
  // A37-A2-11: con la VIGENCIA del TAG (alta + baja), no solo los activos de hoy: una baja con fecha pasada no le quita
  // la unidad a las líneas ANTERIORES a ella al re-conciliar; solo las posteriores quedan sin unidad.
  const vigenciaTags = await cargarVigenciaTags(tenantId);
  const lineas = filas.map((f) => {
    const tagNorm = normalizarTag(f.tag as string | null);
    const res = resolverTagEnFecha(tagNorm, (f.fecha as string | null) ?? null, vigenciaTags);
    return {
      id: String(f.id),
      indice: Number(f.indice),
      fecha: (f.fecha as string | null) ?? null,
      monto: Number(f.monto),
      caseta: (f.caseta as string | null) ?? null,
      cruceEn: (f.cruce_en as string | null) ?? null,
      unidadId: res.estado === 'vigente' ? res.unidadId : null,
    };
  });
  const resumen: ResumenCruceDesglose = {
    desgloseId, total: lineas.length, cuadra: 0, noCuadra: 0, sinContraparte: 0, noEscritas: 0,
  };
  if (lineas.length === 0) return resumen;

  // 2) El fondo: gastos de CASETA del tenant en el rango de fechas de las
  //    líneas ± la ventana. Solo concepto 'caseta' a propósito: cruzar contra
  //    diésel o viáticos "por si el monto coincide" es adivinar con esteroides.
  const fechas = lineas.map((l) => l.fecha).filter((f): f is string => f !== null).sort();
  let gastos: GastoCaseta[] = [];
  if (fechas.length > 0) {
    const desde = sumarDias(fechas[0], -VENTANA_DIAS_FECHA);
    const hasta = sumarDias(fechas[fechas.length - 1], VENTANA_DIAS_FECHA);
    // Misma razón que arriba: con ~45,000 gastos/mes, las casetas del rango
    // pasan de 1,000 y el `.limit(5000)` recortado marcaba `sin_contraparte`
    // líneas que SÍ tenían contraparte.
    const data = await traerTodo<{
      id: unknown; viaje_id: unknown; monto: unknown; fecha: unknown;
      cfdi_valido: unknown; ocr_confianza: unknown; ocr_extra: unknown;
    }>(
      (d, h) => acotada(supabaseAdmin()
        .from('gasto')
        // `cfdi_valido`, `ocr_confianza` y `ocr_extra` (por `MARCA_TEXTO_SOSPECHOSO`): la
        // señal de integridad del gasto para el hallazgo medio del 21-oct-2026 (ver cabecera).
        .select('id, viaje_id, monto, fecha, cfdi_valido, ocr_confianza, ocr_extra', conteo(d))
        .eq('tenant_id', tenantId)
        .eq('concepto', 'caseta')
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('id').range(d, h), 'desglose_peaje.gastos_caseta'),
      'desglose_peaje.gastos_caseta',
    );
    gastos = data
      .filter((g) => g.fecha !== null && g.viaje_id !== null)
      .map((g) => ({
        id: String(g.id),
        viajeId: String(g.viaje_id),
        monto: Number(g.monto),
        fecha: String(g.fecha).slice(0, 10),
        cfdiValido: (g.cfdi_valido as boolean | null) ?? null,
        ocrConfianza: g.ocr_confianza != null ? Number(g.ocr_confianza) : null,
        textoSospechoso: Boolean((g.ocr_extra as Record<string, unknown> | null)?.[MARCA_TEXTO_SOSPECHOSO]),
      }));
  }

  // La unidad de cada viaje de esos gastos (para casarla con la del TAG) — la
  // misma lectura `traerPorIds` que usa la evidencia: un `.in()` crudo se recorta
  // a 1,000 en silencio y marcaría «viaje sin unidad» falsos.
  const unidadPorViajeGasto = new Map<string, string | null>();
  const viajeIdsGasto = [...new Set(gastos.map((g) => g.viajeId))];
  if (viajeIdsGasto.length > 0) {
    const vs = await traerPorIds<{ id: unknown; unidad_id: unknown }>(
      viajeIdsGasto,
      (tanda) => acotada(supabaseAdmin().from('viaje').select('id, unidad_id').eq('tenant_id', tenantId).in('id', tanda), 'desglose_peaje.unidad_viajes'),
      'desglose_peaje.unidad_viajes',
    );
    for (const v of vs) unidadPorViajeGasto.set(String(v.id), (v.unidad_id as string | null) ?? null);
    gastos = gastos.map((g) => ({ ...g, unidadId: unidadPorViajeGasto.get(g.viajeId) ?? null }));
  }

  // 2b) A37-A2-10: un gasto ya respaldado por una línea de OTRO desglose vigente (un corte reemitido con otros bytes, un
  //     mensual solapado con decenales) no respalda también esta. Gana el desglose más antiguo: así re-conciliar uno no
  //     cambia lo que el otro ya tiene, y el orden es determinista.
  const yaRespaldados = await gastosRespaldadosPorOtrosDesgloses(tenantId, desgloseId, gastos.map((g) => g.id), fechas);

  // 3) El cruce puro.
  exigirPlazo(venceEn);
  const cruces = cruzarLineasDesglose(lineas, gastos, yaRespaldados, () => exigirPlazo(venceEn));

  // 4) El cruce por CASETA con el GPS (0375/0376): la unidad a evaluar es la del
  //    TAG y, si el TAG no está dado de alta, la del viaje que cuadró. Sin
  //    catálogo de casetas el motor dice `sin_caseta` por línea: no se acusa.
  exigirPlazo(venceEn);
  const catalogo = await listarCasetas(tenantId, true);
  const paraGps = lineas.map((l, i) => ({
    id: l.id,
    fecha: l.fecha,
    cruceEn: l.cruceEn,
    caseta: l.caseta,
    unidadId: l.unidadId ?? (cruces[i].viajeId ? (unidadPorViajeGasto.get(cruces[i].viajeId as string) ?? null) : null),
  }));
  const gps = await evaluarGpsDeLineas(tenantId, paraGps, catalogo);
  const gpsPorLinea = new Map(gps.map((g) => [g.lineaId, g]));

  // 5) La escritura por línea, POR LOTES (escala 60 000; REN-34-1). Un UPDATE por línea serían decenas de
  //    miles de idas a la red, y agrupar «las que reciben la misma anotación» solo ayudaba al caso barato
  //    (sin contraparte): las que CUADRAN llevan cada una su viaje, su diferencia y su gasto en `detalle`,
  //    así que cada una era un UPDATE propio. Ahora TODAS se escriben con un UPSERT por `id` en lotes de
  //    `LOTE_ESCRITURA_LINEAS` (misma técnica que `consolidado.guardar_lineas`). Como el upsert es
  //    INSERT ... ON CONFLICT (id) DO UPDATE, el payload lleva las columnas NOT NULL de la fila
  //    (`tenant_id`, `desglose_id`, `indice`, `monto`) con el MISMO valor que ya tiene: en conflicto solo
  //    cambian las columnas de la anotación; fecha/caseta/tag/hora del archivo no se envían, no se tocan.
  //    El `tenant_id` va en cada fila y el `id` sale de las líneas leídas con `.eq('tenant_id')`: no se
  //    puede escribir en otra flota. Best-effort por lote: el lote que falle conserva su estatus previo y
  //    sus líneas se cuentan en `noEscritas` — el resumen dice lo que quedó EN LA BASE, no lo que se calculó.
  const anotaciones = cruces.map((c, i) => {
    const g = gpsPorLinea.get(lineas[i].id);
    const v = g?.veredicto;
    return {
      estatus: c.estatus,
      viaje_id: c.viajeId,
      diferencia: c.diferencia,
      detalle: c.detalle,
      // La unidad que el TAG casa (peaje_tag). La que se usó para el GPS —que
      // puede venir del viaje del gasto— va en gps_detalle.unidad_origen.
      unidad_id: lineas[i].unidadId,
      caseta_id: g?.casetaId ?? null,
      gps_veredicto: v?.veredicto ?? null,
      gps_distancia_m: v && v.veredicto !== 'sin_datos' ? v.distanciaM : (v?.distanciaM ?? null),
      gps_detalle: v ? {
        ...(v.veredicto === 'sin_datos' ? { motivo: v.motivo } : (v.veredicto === 'confirma' ? { via: v.via } : {})),
        muestras: v.muestras,
        // De dónde salió la unidad evaluada: del TAG o del viaje del gasto que cuadró.
        unidad_origen: lineas[i].unidadId ? 'tag' : (paraGps[i].unidadId ? 'viaje' : null),
      } : null,
    };
  });
  const filasEscritura = anotaciones.map((anotacion, i) => ({
    id: lineas[i].id,
    tenant_id: tenantId,
    desglose_id: desgloseId,
    indice: lineas[i].indice,
    monto: lineas[i].monto,
    ...anotacion,
  }));
  const tandas: Array<{ desde: number; filas: typeof filasEscritura }> = [];
  for (let i = 0; i < filasEscritura.length; i += LOTE_ESCRITURA_LINEAS) {
    tandas.push({ desde: i, filas: filasEscritura.slice(i, i + LOTE_ESCRITURA_LINEAS) });
  }
  const resultadosTanda = await enLotes(tandas, 10, async ({ filas }) => {
    exigirPlazo(venceEn);
    const { error } = await acotada(supabaseAdmin()
      .from('desglose_peaje_linea')
      .upsert(filas, { onConflict: 'id' }), 'desglose_peaje.escribir_linea');
    if (error) throw new Error(error.message);
  });
  const escrituras: Array<{ ok: { estatus: string; gps: string | null } } | { error: unknown }> = new Array(lineas.length);
  tandas.forEach((t, ti) => {
    const r = resultadosTanda[ti];
    for (let p = t.desde; p < t.desde + t.filas.length; p++) {
      escrituras[p] = 'error' in r ? { error: r.error } : { ok: { estatus: cruces[p].estatus, gps: gpsPorLinea.get(lineas[p].id)?.veredicto?.veredicto ?? null } };
    }
  });

  let gpsConfirma = 0;
  let gpsNoCoincide = 0;
  let gpsSinDatos = 0;
  for (let i = 0; i < escrituras.length; i++) {
    const r = escrituras[i];
    if ('error' in r) {
      resumen.noEscritas++;
      if (resumen.noEscritas > 20) continue; // un grupo caído son cientos de líneas: se cuentan todas, se registran las primeras
      logger.error('desglose_peaje.linea_no_escrita', {
        tenant: tenantId, desglose: desgloseId, linea: lineas[i].id,
        err: r.error instanceof Error ? r.error.message : String(r.error),
      });
      continue;
    }
    if (r.ok.estatus === 'cuadra') resumen.cuadra++;
    else if (r.ok.estatus === 'no_cuadra') resumen.noCuadra++;
    else resumen.sinContraparte++;
    if (r.ok.gps === 'confirma') gpsConfirma++;
    else if (r.ok.gps === 'no_coincide') gpsNoCoincide++;
    else gpsSinDatos++;
  }

  resumen.gpsConfirma = gpsConfirma;
  resumen.gpsNoCoincide = gpsNoCoincide;
  resumen.gpsSinDatos = gpsSinDatos;
  logger.info('desglose_peaje.cruce', { tenant: tenantId, ...resumen });
  return resumen;
}

function sumarDias(fechaIso: string, delta: number): string {
  const d = new Date(`${fechaIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. RESÚMENES PARA LA PANTALLA — el % conciliado es MEDIDO o es null.
// ═══════════════════════════════════════════════════════════════════════════

export interface ResumenDesglose {
  desgloseId: string;
  proveedor: string | null;
  archivoNombre: string | null;
  periodoDesde: string | null;
  periodoHasta: string | null;
  creadoEn: string;
  total: number;
  cuadra: number;
  noCuadra: number;
  sinContraparte: number;
  /** % de líneas que cuadran, redondeado. `null` con cero líneas — no hay
   *  medición que dar. */
  pctCuadra: number | null;
}

async function agregarEstatus(tenantId: string, desgloseId: string): Promise<Pick<ResumenDesglose, 'total' | 'cuadra' | 'noCuadra' | 'sinContraparte' | 'pctCuadra'>> {
  // AUDITORÍA DE ESCALA 15k: aquí decía «el tope de importación garantiza que
  // cabe completo» sobre un `.limit(MAX_LINEAS_DESGLOSE)` — y la premisa era
  // FALSA: PostgREST aplica min(limit, max_rows), así que un `.limit(5000)`
  // entrega 1,000 filas sin error. `total` y `pctCuadra` se congelaban en
  // 1,000 — en el detalle Y EN EL ACUSE que se le manda al cliente.
  //
  // RONDA 16 (carga de 250 camiones): la solución de entonces (`traerTodo`)
  // traía TODAS las líneas del desglose —con 5,000 viajes al mes y 3 pases por
  // viaje, un estado de cuenta mensual son decenas de miles de filas— solo para
  // contar tres estatus. Ahora son CUATRO CONTEOS EN SQL (`head: true`: no viaja
  // ninguna fila): el total y uno por estatus. Un conteo exacto es exacto sea
  // cual sea `max_rows`, y un error de lectura sigue LANZANDO (nunca un 0%).
  const contar = async (estatus?: EstatusLineaDesglose): Promise<number> => {
    let q = supabaseAdmin()
      .from('desglose_peaje_linea')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('desglose_id', desgloseId);
    if (estatus) q = q.eq('estatus', estatus);
    const { count, error } = await acotada(q, 'desglose_peaje.agregar_estatus');
    if (error) throw new Error(`desglose_peaje.agregar_estatus: ${error.message}`);
    if (typeof count !== 'number') throw new Error('desglose_peaje.agregar_estatus: la base no devolvió el conteo');
    return count;
  };
  const [total, cuadra, noCuadra, sinContraparte] = await Promise.all([
    contar(), contar('cuadra'), contar('no_cuadra'), contar('sin_contraparte'),
  ]);
  return {
    total,
    cuadra,
    noCuadra,
    sinContraparte,
    pctCuadra: total > 0 ? Math.round((cuadra / total) * 100) : null,
  };
}

/** El resumen de UN desglose (para el detalle y para el acuse). LANZA ante un
 *  error de lectura: un "0% conciliado" sobre una base caída es la mentira
 *  exacta que la regla del repo prohíbe. */
export async function resumenConciliacion(tenantId: string, desgloseId: string): Promise<ResumenDesglose | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('desglose_peaje')
    .select('id, proveedor, archivo_nombre, periodo_desde, periodo_hasta, creado_en')
    .eq('tenant_id', tenantId)
    .eq('id', desgloseId)
    .is('anulado_en', null)
    .maybeSingle(), 'desglose_peaje.leer_desglose');
  if (error) throw new Error(`resumenConciliacion: ${error.message}`);
  if (!data) return null;
  return {
    desgloseId: String(data.id),
    proveedor: (data.proveedor as string | null) ?? null,
    archivoNombre: (data.archivo_nombre as string | null) ?? null,
    periodoDesde: (data.periodo_desde as string | null) ?? null,
    periodoHasta: (data.periodo_hasta as string | null) ?? null,
    creadoEn: String(data.creado_en),
    ...(await agregarEstatus(tenantId, desgloseId)),
  };
}

/** Los últimos desgloses de la flota, cada uno con su % conciliado MEDIDO. */
export async function listarDesgloses(tenantId: string, limite = 8): Promise<ResumenDesglose[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('desglose_peaje')
    .select('id, proveedor, archivo_nombre, periodo_desde, periodo_hasta, creado_en')
    .eq('tenant_id', tenantId)
    .is('anulado_en', null)
    .order('creado_en', { ascending: false })
    .limit(limite), 'desglose_peaje.listar');
  if (error) throw new Error(`listarDesgloses: ${error.message}`);
  // A37-S11-06: antes los conteos de cada desglose iban EN SERIE (4 por desglose, uno tras otro): con 200 desgloses eran
  // ~800 consultas secuenciales contra un `maxDuration` de 30 s. Ahora de a CONCURRENCIA_RESUMEN desglose a la vez (cada
  // uno con sus 4 conteos en paralelo) y se conserva el orden de la lista.
  const filas = data ?? [];
  const out: ResumenDesglose[] = new Array(filas.length);
  for (let i = 0; i < filas.length; i += CONCURRENCIA_RESUMEN) {
    await Promise.all(filas.slice(i, i + CONCURRENCIA_RESUMEN).map(async (d, j) => {
      out[i + j] = {
        desgloseId: String(d.id),
        proveedor: (d.proveedor as string | null) ?? null,
        archivoNombre: (d.archivo_nombre as string | null) ?? null,
        periodoDesde: (d.periodo_desde as string | null) ?? null,
        periodoHasta: (d.periodo_hasta as string | null) ?? null,
        creadoEn: String(d.creado_en),
        ...(await agregarEstatus(tenantId, String(d.id))),
      };
    }));
  }
  return out;
}

/** Un archivo del proveedor, solo su identidad: lo que hace falta para elegirlo. */
export interface ArchivoDesglose {
  desgloseId: string;
  proveedor: string | null;
  archivoNombre: string | null;
  /** El periodo oficial si se conoce; si no, el medido (primer y último cobro). */
  periodoDesde: string | null;
  periodoHasta: string | null;
}

/**
 * TODOS los archivos vigentes de la flota, del periodo más reciente al más antiguo (sin periodo, al final). Sin conteos: el resumen se
 * mide solo del que se abre (`resumenConciliacion`), así que la lista no tiene que recortarse. Antes la pantalla usaba
 * `listarDesgloses`, que trae 8: al subir el noveno, el primero ya no se podía abrir, anular ni descargar.
 */
export async function listarArchivosDesglose(tenantId: string): Promise<ArchivoDesglose[]> {
  const filas = await traerTodo<Record<string, unknown>>(
    (d, h) => acotada(supabaseAdmin().from('desglose_peaje')
      .select('id, proveedor, archivo_nombre, periodo_desde, periodo_hasta, periodo_oficial_desde, periodo_oficial_hasta, creado_en', conteo(d))
      .eq('tenant_id', tenantId).is('anulado_en', null).order('creado_en', { ascending: false }).order('id').range(d, h), 'desglose_peaje.listar_archivos'),
    'desglose_peaje.listar_archivos',
  );
  const texto = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
  const archivos = filas.map((f): ArchivoDesglose => {
    const oficial = texto(f.periodo_oficial_desde) !== null && texto(f.periodo_oficial_hasta) !== null;
    return {
      desgloseId: String(f.id), proveedor: texto(f.proveedor), archivoNombre: texto(f.archivo_nombre),
      periodoDesde: texto(oficial ? f.periodo_oficial_desde : f.periodo_desde), periodoHasta: texto(oficial ? f.periodo_oficial_hasta : f.periodo_hasta),
    };
  });
  // `sort` es estable: con el mismo periodo queda primero el que se cargó después.
  const desc = (a: string | null, b: string | null): number => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? 1 : -1);
  return archivos.sort((a, b) => desc(a.periodoHasta, b.periodoHasta) || desc(a.periodoDesde, b.periodoDesde));
}

/** Desgloses cuyo resumen se mide a la vez en `listarDesgloses` (cada uno lanza 4 conteos en paralelo). */
const CONCURRENCIA_RESUMEN = 5;

export interface LineaDesgloseVista {
  id: string;
  indice: number;
  fecha: string | null;
  caseta: string | null;
  monto: number;
  tag: string | null;
  diferencia: number | null;
  /** Folio del viaje cuando la línea cuadra; null si el viaje no tiene folio. */
  viajeFolio: string | null;
  /** El motivo de `detalle` cuando no cuadra o no tiene contraparte. */
  motivo: string | null;
}

export interface DetalleDesglose {
  cuadra: LineaDesgloseVista[];
  noCuadra: LineaDesgloseVista[];
  sinContraparte: LineaDesgloseVista[];
}

/** Las líneas de un desglose por cubeta (hasta `limitePorCubeta` cada una),
 *  con el folio del viaje resuelto para las que cuadran. */
export async function detalleDesglose(tenantId: string, desgloseId: string, limitePorCubeta = 12): Promise<DetalleDesglose> {
  const traer = async (estatus: EstatusLineaDesglose) => {
    const { data, error } = await acotada(supabaseAdmin()
      .from('desglose_peaje_linea')
      .select('id, indice, fecha, caseta, monto, tag, diferencia, viaje_id, detalle')
      .eq('tenant_id', tenantId)
      .eq('desglose_id', desgloseId)
      .eq('estatus', estatus)
      .order('indice')
      .limit(limitePorCubeta), 'desglose_peaje.detalle');
    if (error) throw new Error(`detalleDesglose: ${error.message}`);
    return data ?? [];
  };
  const [cuadraCrudo, noCuadraCrudo, sinContraparteCrudo] = await Promise.all([
    traer('cuadra'), traer('no_cuadra'), traer('sin_contraparte'),
  ]);

  const viajeIds = [...new Set(cuadraCrudo.map((f) => f.viaje_id as string | null).filter((v): v is string => !!v))];
  let folioPorViaje = new Map<string, string | null>();
  if (viajeIds.length > 0) {
    const { data, error } = await acotada(supabaseAdmin()
      .from('viaje').select('id, folio').eq('tenant_id', tenantId).in('id', viajeIds), 'desglose_peaje.folios');
    if (error) throw new Error(`detalleDesglose: ${error.message}`);
    folioPorViaje = new Map((data ?? []).map((v) => [String(v.id), (v.folio as string | null) ?? null]));
  }

  const aVista = (f: Record<string, unknown>): LineaDesgloseVista => ({
    id: String(f.id),
    indice: Number(f.indice),
    fecha: (f.fecha as string | null) ?? null,
    caseta: (f.caseta as string | null) ?? null,
    monto: Number(f.monto),
    tag: (f.tag as string | null) ?? null,
    diferencia: f.diferencia === null || f.diferencia === undefined ? null : Number(f.diferencia),
    viajeFolio: f.viaje_id ? (folioPorViaje.get(String(f.viaje_id)) ?? null) : null,
    motivo: ((f.detalle as Record<string, unknown> | null)?.motivo as string | undefined) ?? null,
  });
  return {
    cuadra: cuadraCrudo.map(aVista),
    noCuadra: noCuadraCrudo.map(aVista),
    sinContraparte: sinContraparteCrudo.map(aVista),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. LA BITÁCORA RMF 9.1.8 — el documento de la fr. II, sin afirmar de más.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * La leyenda que viaja CON la bitácora (pantalla y CSV). Cada renglón sale de
 * la ficha verificada `normas/rmf-2026-9.1.8.yaml`. La bitácora NUNCA afirma
 * que el estímulo proceda: dice qué produce este documento y qué corre por
 * cuenta del contribuyente.
 *
 * La RMF es ANUAL: los renglones que se apoyan en ella llevan el aviso de vencida cuando el ejercicio del desglose ya no lo rige
 * (`avisoRmf918`, el mismo del PDF). Un desglose a caballo entre dos años usa el más nuevo: ahí hay cruces que la regla no cubre.
 */
export function leyendasBitacora918(ejercicio: number | null): readonly string[] {
  const aviso = avisoRmf918(ejercicio);
  return [
    'Bitácora de cruces conciliados contra el desglose del proveedor de peaje — el documento de la fracción II de la regla 9.1.8 de la RMF 2026: viaje (origen y destino), caseta y monto que coinciden con el desglose del sistema electrónico de pago.' + aviso,
    'Solo entran las líneas que cuadraron; las discrepancias, las líneas sin contraparte y las que quedan «por verificar» (GPS que no coincide, TAG de otra unidad, comprobante de baja confianza sin verificación independiente) NO forman parte de esta bitácora.',
    'Este documento NO afirma que el estímulo del 50% de peaje (LIF del ejercicio, art. 20, ap. A, fr. V) proceda. Corren por cuenta del contribuyente: el aviso de marzo con inventario vehicular por buzón tributario (fr. I), pagar con TAG o sistema electrónico y conservar los estados de cuenta (fr. III), la dedicación exclusiva al autotransporte, el uso de la Red Nacional de Autopistas de Cuota, ingresos anuales menores a 300 millones de pesos en 2026 o a 250 millones en 2027 y no ser parte relacionada (LISR 179).',
    'La base del acreditamiento es el importe pagado SIN IVA con factor 0.5 (fr. IV). Esta bitácora lista el monto conciliado del desglose; NO calcula el estímulo — eso decídelo con tu contador.' + aviso,
    'La columna posiciones_gps_dia es evidencia OPERATIVA adicional (cuántas posiciones GPS registró la unidad del viaje el día del cruce), no un requisito de la regla. «sin datos» significa GPS sin conectar o dato faltante — no invalida el cruce conciliado.',
  ];
}

/** El ejercicio que cubre la bitácora: el año más nuevo entre el cierre del periodo y sus cruces; `null` si nada trae fecha legible. */
export function ejercicioDeBitacora(periodoHasta: string | null, lineas: ReadonlyArray<{ fecha: string | null }>): number | null {
  const anios = [periodoHasta, ...lineas.map((l) => l.fecha)]
    .map((f) => Number(/^(\d{4})-\d{2}/.exec(f ?? '')?.[1] ?? NaN)).filter(Number.isFinite);
  return anios.length > 0 ? anios.reduce((a, b) => Math.max(a, b)) : null;
}

export interface FilaBitacora {
  viajeFolio: string;
  origen: string;
  destino: string;
  fechaCruce: string;
  caseta: string;
  tag: string;
  montoConciliado: number;
  /** Posiciones GPS de la unidad del viaje el día del cruce (evidencia
   *  operativa, ver leyenda). Solo AFIRMA: n > 0. null = sin datos — GPS sin
   *  conectar, cero posiciones ese día (indistinguible del anterior sin más
   *  contexto), viaje sin unidad o fecha ilegible. Jamás un 0 que se leería
   *  como "la unidad no se movió". */
  posicionesGpsDia: number | null;
  /** A37-S47-01: la diferencia con signo (cobro del desglose − gasto comprobado) que el cruce ADMITIÓ por la tolerancia de
   *  $0.01 a $1. Se escribe, no se esconde: 0 = exacto; null = el cruce no la registró. */
  diferenciaAdmitida: number | null;
}

export interface BitacoraRmf918 {
  desgloseId: string;
  proveedor: string | null;
  periodoDesde: string | null;
  periodoHasta: string | null;
  filas: FilaBitacora[];
  leyendas: readonly string[];
}

/**
 * Puro: arma las filas de la bitácora desde líneas que CUADRAN y sus viajes.
 * Lo que el viaje no tiene se deja VACÍO (origen/destino/folio sin capturar):
 * una celda vacía es honesta; una inventada invalida el documento completo.
 */
export function filasBitacora(
  lineasCuadra: ReadonlyArray<{ fecha: string | null; caseta: string | null; monto: number; tag: string | null; viajeId: string | null; diferencia?: number | null }>,
  viajePorId: ReadonlyMap<string, { folio: string | null; origen: string | null; destino: string | null; unidadId?: string | null }>,
  /** `llaveUnidadDia(unidad, fecha)` → conteo (contextoEvidenciaGps). Sin el
   *  mapa, toda la columna sale `null` — "sin datos", no un cero. */
  posicionesPorUnidadDia?: ReadonlyMap<string, number>,
): FilaBitacora[] {
  return lineasCuadra
    .filter((l) => l.viajeId !== null)
    .map((l) => {
      const v = viajePorId.get(l.viajeId as string);
      const unidadId = v?.unidadId ?? null;
      const n = unidadId && l.fecha ? posicionesPorUnidadDia?.get(llaveUnidadDia(unidadId, l.fecha)) ?? 0 : 0;
      return {
        viajeFolio: v?.folio ?? '',
        origen: v?.origen ?? '',
        destino: v?.destino ?? '',
        fechaCruce: l.fecha ?? '',
        caseta: l.caseta ?? '',
        tag: l.tag ?? '',
        montoConciliado: l.monto,
        posicionesGpsDia: n > 0 ? n : null,
        diferenciaAdmitida: l.diferencia ?? null,
      };
    });
}

/** La bitácora de un desglose: solo sus líneas `cuadra`, con su viaje. */
export async function bitacoraRmf918(tenantId: string, desgloseId: string): Promise<BitacoraRmf918 | null> {
  const { data: desglose, error: errDesglose } = await acotada(supabaseAdmin()
    .from('desglose_peaje')
    .select('id, proveedor, periodo_desde, periodo_hasta')
    .eq('tenant_id', tenantId)
    .eq('id', desgloseId)
    .is('anulado_en', null)
    .maybeSingle(), 'bitacora.desglose');
  if (errDesglose) throw new Error(`bitacoraRmf918: ${errDesglose.message}`);
  if (!desglose) return null;

  // `traerTodo` por lo mismo que `agregarEstatus`: la bitácora RMF 9.18 con
  // el `.limit(5000)` recortado a 1,000 salía INCOMPLETA — y es un documento
  // fiscal descargable, no una vista.
  const filasCuadra = await traerTodo<{ fecha: unknown; caseta: unknown; monto: unknown; tag: unknown; viaje_id: unknown; detalle: unknown; gps_veredicto: unknown; gps_detalle: unknown; diferencia: unknown }>(
    (d, h) => acotada(supabaseAdmin()
      .from('desglose_peaje_linea')
      .select('fecha, caseta, monto, tag, viaje_id, detalle, gps_veredicto, gps_detalle, diferencia', conteo(d))
      .eq('tenant_id', tenantId)
      .eq('desglose_id', desgloseId)
      .eq('estatus', 'cuadra')
      .order('indice').order('id')
      .range(d, h), 'bitacora.lineas'),
    'bitacora.lineas',
  );
  // A37-A2-02: el cruce deja `cuadra` en líneas que la pantalla degrada a «por verificar» (GPS que no coincide, TAG de otra
  // unidad, ticket de baja confianza sin verificación independiente). El documento fiscal usa la MISMA regla que la pantalla
  // (`clasificarVerificacion`): nada se lista como conciliado si un humano aún debe verlo.
  const filas = filasCuadra.filter((f) => {
    const gps = f.gps_detalle as Record<string, unknown> | null;
    const v = clasificarVerificacion({
      estatus: 'cuadra',
      detalle: (f.detalle as Record<string, unknown> | null) ?? null,
      gpsVeredicto: (f.gps_veredicto as 'confirma' | 'no_coincide' | 'sin_datos' | null) ?? null,
      gpsMotivo: typeof gps?.motivo === 'string' ? gps.motivo : null,
    });
    return v.estado === 'cuadra';
  });
  const lineas = filas.map((f) => ({
    fecha: (f.fecha as string | null) ?? null,
    caseta: (f.caseta as string | null) ?? null,
    monto: Number(f.monto),
    tag: (f.tag as string | null) ?? null,
    viajeId: (f.viaje_id as string | null) ?? null,
    diferencia: f.diferencia === null || f.diferencia === undefined ? null : Number(f.diferencia),
  }));

  const viajeIds = [...new Set(lineas.map((l) => l.viajeId).filter((v): v is string => !!v))];
  const viajePorId = new Map<string, { folio: string | null; origen: string | null; destino: string | null; unidadId: string | null }>();
  if (viajeIds.length > 0) {
    // `traerPorIds`: un `.in()` con miles de viajes se recorta a 1,000 en
    // silencio y además viaja en la URL (ver pg.ts).
    const data = await traerPorIds<{ id: unknown; folio: unknown; origen: unknown; destino: unknown; unidad_id: unknown }>(
      viajeIds,
      (tanda) => acotada(supabaseAdmin()
        .from('viaje').select('id, folio, origen, destino, unidad_id').eq('tenant_id', tenantId).in('id', tanda), 'bitacora.viajes'),
      'bitacora.viajes',
    );
    for (const v of data) {
      viajePorId.set(String(v.id), {
        folio: (v.folio as string | null) ?? null,
        origen: (v.origen as string | null) ?? null,
        destino: (v.destino as string | null) ?? null,
        unidadId: (v.unidad_id as string | null) ?? null,
      });
    }
  }

  // La columna `posiciones_gps_dia` sale de la MISMA resolución que usa el
  // panel (contextoEvidenciaGps): si el panel y la bitácora contaran distinto,
  // el contralor vería dos verdades. El costo es una consulta viaje→unidad
  // repetida — barato para un documento que se descarga a mano.
  const { posicionesPorUnidadDia } = await contextoEvidenciaGps(tenantId, lineas);

  return {
    desgloseId,
    proveedor: (desglose.proveedor as string | null) ?? null,
    periodoDesde: (desglose.periodo_desde as string | null) ?? null,
    periodoHasta: (desglose.periodo_hasta as string | null) ?? null,
    filas: filasBitacora(lineas, viajePorId, posicionesPorUnidadDia),
    leyendas: leyendasBitacora918(ejercicioDeBitacora(desglose.periodo_hasta as string | null, lineas)),
  };
}

/**
 * El CSV descargable. La leyenda va PRIMERO como renglones «#» (Excel los
 * enseña como celdas de texto): un CSV que viaja sin su leyenda es una
 * bitácora que afirma de más en cuanto alguien la reenvía.
 */
/** Antepone «'» a un texto que Excel leería como fórmula. Vacío y números pasan igual. */
const textoCsvSeguro = (t: string): string => (/^[=+\-@\t\r]/.test(t) ? `'${t}` : t);

export function bitacoraACsv(b: BitacoraRmf918): string {
  // F31: el texto libre del renglón «# Desglose» (proveedor, id) no puede traer comas, punto y coma ni saltos de línea: partirían
  // el renglón en celdas o en renglones y una de ellas podría empezar con «=», «+», «-» o «@» (fórmula en Excel).
  const proveedor = textoEncabezadoCsv(b.proveedor ?? '');
  const periodo = b.periodoDesde && b.periodoHasta ? ` · Periodo medido: ${textoEncabezadoCsv(b.periodoDesde)} a ${textoEncabezadoCsv(b.periodoHasta)}` : '';
  const encabezado = [
    ...b.leyendas.map((l) => `# ${l}`),
    `# Desglose: ${textoEncabezadoCsv(b.desgloseId)}${proveedor ? ` · Proveedor: ${proveedor}` : ''}${periodo}`,
    '#',
  ].join('\n');
  const tabla = b.filas.length === 0
    ? '# (Sin líneas conciliadas todavía: la bitácora se llena con los cruces que cuadran.)\n'
    : toCsv(b.filas.map((f) => ({
      // Texto del proveedor/del viaje: neutraliza «=…», «+…», «@…» (CSV injection).
      viaje: textoCsvSeguro(f.viajeFolio),
      origen: textoCsvSeguro(f.origen),
      destino: textoCsvSeguro(f.destino),
      fecha_cruce: f.fechaCruce,
      caseta: textoCsvSeguro(f.caseta),
      tag: textoCsvSeguro(f.tag),
      monto_conciliado: f.montoConciliado,
      // «sin datos», no 0: un cero se leería como "la unidad no se movió",
      // que es más de lo que sabemos (ver leyenda).
      posiciones_gps_dia: f.posicionesGpsDia ?? 'sin datos',
      // A37-S47-01: la tolerancia admitida (hasta $1 por línea) se rotula; vacío = el cruce no la registró.
      diferencia_admitida: f.diferenciaAdmitida ?? '',
    })));
  return `${encabezado}\n${tabla}`;
}
