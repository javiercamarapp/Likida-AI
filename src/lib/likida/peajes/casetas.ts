import { normalizarNombre, normalizarEncabezado, esFilaDeEjemplo, FILA_DE_EJEMPLO, type Celda } from './formatos';

// ═══════════════════════════════════════════════════════════════════════════
// EL CATÁLOGO DE CASETAS — importador por CSV y resolución de nombres.
//
// NO se siembra con coordenadas: no hay catálogo oficial verificado en el repo
// y una coordenada inventada acusaría a un chofer con un dato de mentira. La
// flota (o Likida, con el shapefile del IMT cuando se cargue) sube su CSV:
//
//   nombre;carretera;por_pasada;lat;lng;radio_m;alias;fuente   (solo `nombre` es obligatorio; los encabezados toleran la
//   explicación entre paréntesis de la plantilla: «nombre de la caseta (…)», «cobra por pasada (si/no)»)
//   Caseta Ejemplo Norte;19.4326;-99.1332;300;Ejemplo N|Ej. Norte;captura propia;no
//
// LAS COORDENADAS SON OPCIONALES (T-A2-05). Una caseta vive por NOMBRE (+ alias):
// sin coordenadas se resuelve igual contra el desglose del proveedor y solo la
// evidencia GPS queda en «sin datos» para ella. Una fila trae las dos coordenadas
// o ninguna; con una sola se rechaza.
//
// Este módulo es PURO: valida el CSV fila por fila y resuelve el nombre que
// trae el proveedor contra el catálogo. El I/O vive en `datos.ts`.
// ═══════════════════════════════════════════════════════════════════════════

/** Caja de México (con margen): fuera de ella una coordenada es casi seguro un error de captura. */
export const CAJA_MEXICO = { latMin: 14, latMax: 33.5, lngMin: -119, lngMax: -86 } as const;
export const RADIO_DEFAULT_M = 300;
export const TOPE_CASETAS_IMPORTACION = 5_000;
/** Casetas que puede acumular UNA flota entre todos sus archivos (la red nacional de cuota es mucho menor). */
export const TOPE_CASETAS_FLOTA = 10_000;
/** Un alias es otro NOMBRE de la caseta: el mismo largo máximo que el nombre. */
const LARGO_MAX_ALIAS = 120;

export interface CasetaImportada {
  fila: number;
  nombre: string;
  nombreNorm: string;
  alias: string[];
  /** null = la fila no trae coordenadas (caseta conocida solo por nombre). Siempre las dos o ninguna. */
  lat: number | null;
  lng: number | null;
  radioM: number;
  fuente: string | null;
  /** true/false si el archivo trae la columna; undefined = no la trae (no se pisa lo ya guardado). */
  porPasada?: boolean;
  /** Carretera o tramo (texto libre). undefined = el archivo no trae la columna (no se pisa lo ya guardado); null = celda vacía. */
  carretera?: string | null;
}

export interface LecturaCasetas {
  casetas: CasetaImportada[];
  rechazadas: Array<{ fila: number; motivo: string }>;
  error?: string;
}

const COLS: Record<'nombre' | 'lat' | 'lng' | 'radio' | 'alias' | 'fuente' | 'porPasada' | 'carretera', string[]> = {
  nombre: ['nombre', 'caseta', 'plaza', 'nombre de la caseta', 'nombre de la plaza'],
  lat: ['lat', 'latitud', 'latitude', 'y'],
  lng: ['lng', 'lon', 'long', 'longitud', 'longitude', 'x'],
  radio: ['radio', 'radio m', 'radio_m', 'radio metros', 'radio en metros'],
  alias: ['alias', 'otros nombres', 'sinonimos'],
  fuente: ['fuente', 'origen', 'referencia'],
  porPasada: ['por pasada', 'por_pasada', 'tarifa por pasada', 'tarifa_por_pasada', 'cobra por pasada', 'cobra tarifa por pasada'],
  carretera: ['carretera', 'carretera o tramo', 'tramo', 'autopista', 'carretera tramo'],
};

/** «si», «sí», «true», «1», «x» → true; «no», «false», «0» → false; vacío o raro → null. */
function booleanoDeCelda(v: Celda): boolean | null {
  const s = normalizarNombre(String(v ?? ''));
  if (['si', 'true', '1', 'x', 'verdadero'].includes(s)) return true;
  if (['no', 'false', '0', 'falso'].includes(s)) return false;
  return null;
}

/** «19.43», «19,43» (coma decimal), « -99.13 » → número, o null. */
export function coordenadaDeCelda(v: Celda): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim().replace(',', '.');
  if (s.length > 30) return null;
  // eslint-disable-next-line security/detect-unsafe-regex -- entrada acotada a una celda; un solo cuantificador opcional
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function validarCoordenadasMexico(lat: number, lng: number): string | null {
  const { latMin, latMax, lngMin, lngMax } = CAJA_MEXICO;
  const dentro = (la: number, ln: number) => la >= latMin && la <= latMax && ln >= lngMin && ln <= lngMax;
  if (dentro(lat, lng)) return null;
  if (dentro(lng, lat)) return 'latitud y longitud parecen invertidas';
  return 'las coordenadas caen fuera de México — revisa que sean grados decimales (ej. 19.4326 y -99.1332)';
}

export function parsearCasetasMatriz(matriz: Celda[][]): LecturaCasetas {
  const vacio: LecturaCasetas = { casetas: [], rechazadas: [] };
  if (matriz.length === 0) return { ...vacio, error: 'El archivo está vacío.' };

  // Encabezados tolerantes: la plantilla que se le manda al cliente trae la explicación entre paréntesis en el propio encabezado.
  const enc = matriz[0].map(normalizarEncabezado);
  const idx: Partial<Record<keyof typeof COLS, number>> = {};
  for (const k of Object.keys(COLS) as Array<keyof typeof COLS>) {
    const i = enc.findIndex((e) => COLS[k].includes(e));
    if (i >= 0) idx[k] = i;
  }
  // Solo el nombre es obligatorio. Las coordenadas son opcionales, pero un archivo con UNA sola de las
  // dos columnas es un error de captura (se pediría una mitad de la coordenada): se avisa cuál falta.
  const faltan = (['nombre'] as const).filter((k) => idx[k] === undefined);
  if ((idx.lat === undefined) !== (idx.lng === undefined)) faltan.push(...((idx.lat === undefined ? ['lat'] : ['lng']) as never[]));
  if (faltan.length > 0) {
    return {
      ...vacio,
      error: `Faltan columnas: ${faltan.join(', ')}. Encabezados leídos: ${matriz[0].map((c) => `«${String(c ?? '').trim()}»`).join(', ')}. `
        + 'El CSV necesita: nombre (y opcionales carretera, por pasada, lat y lng —las dos juntas—, radio_m, alias, fuente).',
    };
  }
  if (matriz.length - 1 > TOPE_CASETAS_IMPORTACION) {
    return { ...vacio, error: `El archivo trae más de ${TOPE_CASETAS_IMPORTACION} casetas. Pártelo y súbelo en partes.` };
  }

  const casetas: CasetaImportada[] = [];
  const rechazadas: Array<{ fila: number; motivo: string }> = [];
  const vistos = new Map<string, number>();
  for (let f = 1; f < matriz.length; f++) {
    const fila = matriz[f];
    if (!fila || fila.every((c) => String(c ?? '').trim() === '')) continue;
    const n = f + 1; // fila 1-based como la ve el usuario en su Excel
    const celda = (k: keyof typeof COLS) => (idx[k] === undefined ? undefined : fila[idx[k] as number]);

    const nombre = String(celda('nombre') ?? '').slice(0, 2_000).trim().replace(/\s+/g, ' ');
    if (!nombre) { rechazadas.push({ fila: n, motivo: 'sin nombre' }); continue; }
    if (esFilaDeEjemplo(nombre)) { rechazadas.push({ fila: n, motivo: FILA_DE_EJEMPLO }); continue; }
    if (nombre.length > 120) { rechazadas.push({ fila: n, motivo: 'nombre de más de 120 caracteres' }); continue; }
    const nombreNorm = normalizarNombre(nombre);
    if (!nombreNorm) { rechazadas.push({ fila: n, motivo: 'el nombre no tiene letras ni dígitos' }); continue; }

    const vacia = (k: 'lat' | 'lng') => String(celda(k) ?? '').trim() === '';
    let lat: number | null = null;
    let lng: number | null = null;
    if (idx.lat !== undefined && !(vacia('lat') && vacia('lng'))) {
      if (vacia('lat') !== vacia('lng')) {
        rechazadas.push({ fila: n, motivo: `trae solo ${vacia('lat') ? 'la longitud' : 'la latitud'}: captura las dos coordenadas o deja ambas vacías` });
        continue;
      }
      lat = coordenadaDeCelda(celda('lat'));
      lng = coordenadaDeCelda(celda('lng'));
      if (lat === null || lng === null) { rechazadas.push({ fila: n, motivo: 'latitud o longitud ilegible' }); continue; }
      const fuera = validarCoordenadasMexico(lat, lng);
      if (fuera) { rechazadas.push({ fila: n, motivo: fuera }); continue; }
    }

    let radioM = RADIO_DEFAULT_M;
    const radioCrudo = celda('radio');
    if (radioCrudo !== undefined && String(radioCrudo).trim() !== '') {
      const r = coordenadaDeCelda(radioCrudo);
      if (r === null || !Number.isInteger(Math.round(r)) || r < 50 || r > 5000) {
        rechazadas.push({ fila: n, motivo: 'radio fuera de rango (50 a 5,000 metros)' });
        continue;
      }
      radioM = Math.round(r);
    }

    const previa = vistos.get(nombreNorm);
    if (previa !== undefined) {
      rechazadas.push({ fila: n, motivo: `nombre repetido en el archivo (ya estaba en la fila ${previa})` });
      continue;
    }
    vistos.set(nombreNorm, n);

    const alias = String(celda('alias') ?? '')
      .slice(0, 4_000)
      .split(/[|;]/)
      .map((a) => a.trim())
      .filter((a) => a !== '' && a.length <= LARGO_MAX_ALIAS && normalizarNombre(a) !== nombreNorm)
      .slice(0, 10);
    const fuente = String(celda('fuente') ?? '').trim().slice(0, 200) || null;
    const porPasada = idx.porPasada === undefined ? undefined : (booleanoDeCelda(celda('porPasada')) ?? false);
    const carretera = idx.carretera === undefined ? undefined : (String(celda('carretera') ?? '').trim().replace(/\s+/g, ' ').slice(0, 120) || null);
    casetas.push({ fila: n, nombre, nombreNorm, alias, lat, lng, radioM, fuente, ...(porPasada === undefined ? {} : { porPasada }), ...(carretera === undefined ? {} : { carretera }) });
  }
  return { casetas, rechazadas };
}

// ── Resolución del nombre del proveedor contra el catálogo ──────────────────

export interface CasetaCatalogo {
  id: string;
  nombre: string;
  nombreNorm: string;
  alias: string[];
  /** null = caseta conocida solo por nombre (sin coordenadas): no entra al cruce GPS. */
  lat: number | null;
  lng: number | null;
  radioM: number;
}

export type ResolucionCaseta =
  | { tipo: 'unica'; caseta: CasetaCatalogo; por: 'nombre' | 'alias' | 'contiene' }
  | { tipo: 'ambigua'; candidatas: string[] }
  | { tipo: 'ninguna' };

/** Lo que se mira del nombre que trae la línea (la importación ya lo guarda con 120): una celda desmedida no se normaliza completa. */
const LARGO_MAX_NOMBRE_LINEA = 300;
/** Con más casetas contenidas que estas la línea es ambigua sin mirar más: un alias que comparten miles de casetas no distingue ninguna. */
const MAX_CONTENIDAS = 200;
/** Nombres que se devuelven de una respuesta ambigua (se guarda una por texto distinto). */
const MAX_CANDIDATAS = 20;

function resolverContenidas(contiene: readonly CasetaCatalogo[]): ResolucionCaseta {
  if (contiene.length === 0) return { tipo: 'ninguna' };
  if (contiene.length === 1) return { tipo: 'unica', caseta: contiene[0], por: 'contiene' };
  // Si una contiene a las otras («tlalpan» ⊂ «tlalpan norte») gana la más específica
  // SOLO si el nombre de la línea la contiene completa; si no, es ambigua.
  const maxLargo = contiene.reduce((m, c) => Math.max(m, c.nombreNorm.length), 0);
  const largas = contiene.filter((c) => c.nombreNorm.length === maxLargo);
  if (largas.length === 1 && contiene.every((c) => largas[0].nombreNorm.includes(c.nombreNorm))) {
    return { tipo: 'unica', caseta: largas[0], por: 'contiene' };
  }
  return { tipo: 'ambigua', candidatas: contiene.slice(0, MAX_CANDIDATAS).map((c) => c.nombre) };
}

function agregar(m: Map<string, number[]>, llave: string, i: number): void {
  const previos = m.get(llave);
  if (!previos) m.set(llave, [i]);
  else if (previos[previos.length - 1] !== i) previos.push(i);
}

/**
 * Prepara el catálogo UNA vez y devuelve quien resuelve los nombres. Un archivo trae decenas de miles de líneas con pocas casetas
 * distintas: recorrer el catálogo completo (y normalizar cada alias) por línea ocupaba el proceso minutos. Aquí cada nombre distinto
 * se resuelve una vez, y buscar «contiene» cuesta según las palabras de la línea, no según el tamaño del catálogo.
 *
 * Orden: nombre exacto → alias exacto → el texto de la línea CONTIENE el nombre (o un alias) como palabras completas. Dos casetas
 * distintas en el mismo nivel = ambigua: no se adivina (la línea queda sin evidencia espacial).
 */
export function crearResolutorCasetas(catalogo: readonly CasetaCatalogo[]): (nombreLinea: string | null) => ResolucionCaseta {
  const porNombre = new Map<string, number[]>();
  const porAlias = new Map<string, number[]>();
  /** Nombres y alias de 4 letras o más: lo que se busca DENTRO del texto de la línea. */
  const frases = new Map<string, number[]>();
  let maxPalabras = 0;
  const frase = (f: string, i: number): void => {
    if (f.length < 4) return;
    agregar(frases, f, i);
    maxPalabras = Math.max(maxPalabras, f.split(' ').length);
  };
  catalogo.forEach((c, i) => {
    agregar(porNombre, c.nombreNorm, i);
    frase(c.nombreNorm, i);
    for (const a of c.alias) {
      const alias = normalizarNombre(a);
      agregar(porAlias, alias, i);
      frase(alias, i);
    }
  });

  const exacta = (indices: number[] | undefined, por: 'nombre' | 'alias'): ResolucionCaseta | null => {
    if (!indices) return null;
    return indices.length === 1
      ? { tipo: 'unica', caseta: catalogo[indices[0]], por }
      : { tipo: 'ambigua', candidatas: indices.slice(0, MAX_CANDIDATAS).map((i) => catalogo[i].nombre) };
  };

  // Líneas distintas que contienen las MISMAS frases del catálogo tienen la misma respuesta.
  const porFrases = new Map<string, ResolucionCaseta>();
  const buscarContenidas = (norm: string): ResolucionCaseta => {
    const palabras = norm.split(' ');
    const halladas = new Set<string>();
    for (let i = 0; i < palabras.length; i++) {
      let texto = '';
      for (let j = i; j < palabras.length && j - i < maxPalabras; j++) {
        texto = j === i ? palabras[j] : `${texto} ${palabras[j]}`;
        if (frases.has(texto)) halladas.add(texto);
      }
    }
    if (halladas.size === 0) return { tipo: 'ninguna' };
    const llave = [...halladas].sort().join('|');
    const previa = porFrases.get(llave);
    if (previa) return previa;
    const indices = new Set<number>();
    let demasiadas = false;
    for (const f of halladas) {
      for (const i of frases.get(f) ?? []) if (indices.add(i).size > MAX_CONTENIDAS) { demasiadas = true; break; }
      if (demasiadas) break;
    }
    const contiene = [...indices].sort((a, b) => a - b).map((i) => catalogo[i]);
    const r: ResolucionCaseta = demasiadas ? { tipo: 'ambigua', candidatas: contiene.slice(0, MAX_CANDIDATAS).map((c) => c.nombre) } : resolverContenidas(contiene);
    porFrases.set(llave, r);
    return r;
  };

  const vistos = new Map<string, ResolucionCaseta>();
  return (nombreLinea) => {
    const norm = normalizarNombre(nombreLinea === null ? null : nombreLinea.slice(0, LARGO_MAX_NOMBRE_LINEA));
    if (!norm) return { tipo: 'ninguna' };
    let r = vistos.get(norm);
    if (!r) {
      r = exacta(porNombre.get(norm), 'nombre') ?? exacta(porAlias.get(norm), 'alias') ?? buscarContenidas(norm);
      vistos.set(norm, r);
    }
    return r;
  };
}

/** Casa UN nombre contra el catálogo. Para varias líneas se usa `crearResolutorCasetas` una vez: esta prepara el catálogo en cada llamada. */
export function resolverCaseta(nombreLinea: string | null, catalogo: readonly CasetaCatalogo[]): ResolucionCaseta {
  return crearResolutorCasetas(catalogo)(nombreLinea);
}
