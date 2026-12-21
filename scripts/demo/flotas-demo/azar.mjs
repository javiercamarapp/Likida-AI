// ═══════════════════════════════════════════════════════════════════════════
// Azar DETERMINISTA y literales SQL para la siembra de las flotas demo.
//
// Todo sale de un «lote» fijo por flota: mismo lote => mismas filas, mismos
// ids, mismos montos. Las horas NO se fijan aquí: se guardan como segundos
// relativos a «ahora» y el SQL las resuelve con pg_temp.t(...) en el momento
// de aplicar. Por eso volver a correr la siembra deja el mismo estado, pero
// siempre con los últimos 90 días y hoy vivos.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';

/** Hash estable de 32 bits (FNV-1a) de un texto. */
export function hash32(texto) {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Generador pseudoaleatorio (mulberry32) sembrado por texto. */
export function crearAzar(semilla) {
  let a = hash32(String(semilla));
  const sig = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    /** [0,1) */
    u: sig,
    /** entero en [min, max] */
    entero(min, max) { return min + Math.floor(sig() * (max - min + 1)); },
    /** flotante en [min, max) */
    rango(min, max) { return min + sig() * (max - min); },
    /** un elemento */
    uno(lista) { return lista[Math.floor(sig() * lista.length)]; },
    /** verdadero con probabilidad p */
    si(p) { return sig() < p; },
  };
}

/** UUID v4 válido (versión y variante correctas) derivado de (lote, llave). */
export function uuidDe(lote, llave) {
  const h = createHash('md5').update(`${lote}:${llave}`).digest('hex').split('');
  h[12] = '4';
  h[16] = '89ab'[parseInt(h[16], 16) & 3];
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/** SHA-256 hexadecimal de un texto (huellas, sha de archivos simulados). */
export function sha256(texto) {
  return createHash('sha256').update(String(texto)).digest('hex');
}

// ── Valores relativos a «ahora» ─────────────────────────────────────────────
// Se guardan como objetos y el serializador SQL los convierte. Así el plan es
// puro (probable en pruebas) y el SQL resuelve la hora real al aplicarse.

/** Instante = ahora + segundos (negativo = pasado). */
export const T = (segundos) => ({ $t: Math.round(segundos) });
/** Fecha local de México = hoy + días (negativo = pasado). */
export const D = (dias) => ({ $d: Math.round(dias) });
/** Fecha local de México del instante ahora + segundos. */
export const DT = (segundos) => ({ $dt: Math.round(segundos) });
/** JSON literal (jsonb). */
export const J = (valor) => ({ $j: valor });
/** Arreglo de texto o uuid (text[] / uuid[]). */
export const A = (valor, tipo = 'text') => ({ $a: valor, tipo });
/** Expresión SQL cruda (solo para constantes conocidas del generador). */
export const SQL = (expr) => ({ $sql: expr });

const HORA = 3600;
const DIA = 86400;
export { HORA, DIA };

/** Literal SQL de un valor del plan. */
export function literal(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`número no finito: ${v}`);
    return String(v);
  }
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`;
  if (typeof v === 'object') {
    if ('$t' in v) return `pg_temp.t(${v.$t})`;
    if ('$d' in v) return `pg_temp.d(${v.$d})`;
    if ('$dt' in v) return `pg_temp.dt(${v.$dt})`;
    if ('$j' in v) return `${literal(JSON.stringify(v.$j))}::jsonb`;
    if ('$sql' in v) return v.$sql;
    if ('$a' in v) {
      if (v.$a.length === 0) return `'{}'::${v.tipo}[]`;
      return `array[${v.$a.map(literal).join(',')}]::${v.tipo}[]`;
    }
  }
  throw new Error(`valor no serializable: ${JSON.stringify(v)}`);
}

/** Redondeo a centavos. */
export const centavos = (n) => Math.round(n * 100) / 100;

// ── RFC con dígito verificador válido (mismo algoritmo que rfcChecksumOk en intake/cfdi.ts) ──
const ALFABETO_RFC = '0123456789ABCDEFGHIJKLMN&OPQRSTUVWXYZ';
const valorRfc = (c) => (c === ' ' ? 37 : c === 'Ñ' ? 38 : ALFABETO_RFC.indexOf(c));

/** Completa un RFC (sin su último carácter) con el dígito verificador correcto. */
export function rfcConDv(sinDv) {
  const base = sinDv.length === 11 ? ` ${sinDv}` : sinDv; // persona moral: se alinea a 13 con un espacio
  if (base.length !== 12) throw new Error(`RFC sin dígito de largo inválido: ${sinDv}`);
  let suma = 0;
  for (let i = 0; i < 12; i++) suma += valorRfc(base[i]) * (13 - i);
  const resto = suma % 11;
  return sinDv + (resto === 0 ? '0' : resto === 1 ? 'A' : String(11 - resto));
}
