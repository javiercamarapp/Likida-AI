// ═══════════════════════════════════════════════════════════════════════════
// LO QUE `cfdi_xml.ts` NO EXTRAE del CFDI y la bandeja de proveedores sí necesita: nombre del emisor, descripción del primer concepto,
// si el IVA viene declarado y los impuestos locales. Y el cuadre de los importes del comprobante.
//
// Se lee con un barrido que avanza una sola vez por el texto: el XML llega por correo sin autenticar, y una expresión regular con
// repeticiones sobre 4 MB puede tardar minutos. Lo que está dentro de un comentario o de un CDATA no es un elemento y no se lee.
// ═══════════════════════════════════════════════════════════════════════════
import type { CfdiXmlData } from './cfdi_xml';

type Atributos = Record<string, string>;

const esEspacio = (c: string): boolean => c === ' ' || c === '\n' || c === '\r' || c === '\t';

/** Los atributos de una etiqueta ya recortada (sin `<`, nombre ni `>`). Gana la primera aparición de cada nombre. */
function atributosDe(t: string): Atributos {
  const a: Atributos = {};
  let i = 0;
  while (i < t.length) {
    while (i < t.length && (esEspacio(t[i]) || t[i] === '/')) i++;
    const desde = i;
    while (i < t.length && t[i] !== '=' && !esEspacio(t[i])) i++;
    const nombre = t.slice(desde, i);
    while (i < t.length && esEspacio(t[i])) i++;
    if (t[i] !== '=') continue;
    i++;
    while (i < t.length && esEspacio(t[i])) i++;
    const comilla = t[i];
    if (comilla !== '"' && comilla !== "'") continue;
    const fin = t.indexOf(comilla, i + 1);
    if (fin < 0) break;
    if (nombre && !Object.hasOwn(a, nombre)) a[nombre] = t.slice(i + 1, fin);
    i = fin + 1;
  }
  return a;
}

/** Recorre las etiquetas de apertura en orden. `ver` recibe el nombre sin prefijo; devolver `false` termina el recorrido. */
function recorrer(xml: string, nombres: ReadonlySet<string>, ver: (nombre: string, a: Atributos) => boolean): void {
  let i = 0;
  for (;;) {
    i = xml.indexOf('<', i);
    if (i < 0) return;
    if (xml.startsWith('<!--', i)) { const f = xml.indexOf('-->', i + 4); if (f < 0) return; i = f + 3; continue; }
    if (xml.startsWith('<![CDATA[', i)) { const f = xml.indexOf(']]>', i + 9); if (f < 0) return; i = f + 3; continue; }
    if (xml.startsWith('<?', i)) { const f = xml.indexOf('?>', i + 2); if (f < 0) return; i = f + 2; continue; }
    // El `>` que cierra es el primero FUERA de comillas: un valor puede llevar «>».
    let j = i + 1;
    let comilla = '';
    while (j < xml.length) {
      const c = xml[j];
      if (comilla) { if (c === comilla) comilla = ''; } else if (c === '"' || c === "'") comilla = c; else if (c === '>') break;
      j++;
    }
    if (j >= xml.length) return;
    if (xml[i + 1] !== '/') {
      let k = i + 1;
      while (k < j && !esEspacio(xml[k]) && xml[k] !== '/') k++;
      const completo = xml.slice(i + 1, Math.min(k, i + 121));
      const nombre = completo.slice(completo.indexOf(':') + 1);
      if (nombres.has(nombre) && !ver(nombre, atributosDe(xml.slice(k, j)))) return;
    }
    i = j + 1;
  }
}

const ENTIDADES: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };

/** Texto para una sola línea: entidades resueltas, y saltos de línea, tabuladores y demás controles vueltos un espacio. */
function textoDeUnaLinea(v: string | undefined, max = 200): string | null {
  if (v === undefined) return null;
  const s = v.slice(0, 4_000)
    .replace(/&(quot|apos|lt|gt|amp|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g, (todo, e: string) => {
      if (e[0] !== '#') return ENTIDADES[e];
      const n = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : todo;
    })
    .split(/[\u0000-\u0020\u007f-\u009f\u2028\u2029]/).filter(Boolean).join(' ');
  return s ? s.slice(0, max) : null;
}

const importe = (v: string | undefined): number => {
  const n = v === undefined ? 0 : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function leerDescripcionPrimerConcepto(xml: string): string | null {
  let r: string | null = null;
  recorrer(xml, new Set(['Concepto']), (_n, a) => { r = textoDeUnaLinea(a.Descripcion); return false; });
  return r;
}

export function leerEmisorNombre(xml: string): string | null {
  let r: string | null = null;
  recorrer(xml, new Set(['Emisor']), (_n, a) => { r = textoDeUnaLinea(a.Nombre); return false; });
  return r;
}

/** ¿El CFDI declara un traslado de IVA (002) con importe? Distingue el IVA a tasa 0 % de «no trae IVA». */
export function declaraIva(xml: string): boolean {
  let r = false;
  recorrer(xml, new Set(['Traslado']), (_n, a) => { r = a.Impuesto === '002' && !!a.Importe; return !r; });
  return r;
}

export function impuestosLocales(xml: string): { traslados: number; retenciones: number } {
  const r = { traslados: 0, retenciones: 0 };
  recorrer(xml, new Set(['ImpuestosLocales']), (_n, a) => {
    r.traslados += importe(a.TotaldeTraslados); r.retenciones += importe(a.TotaldeRetenciones);
    return true;
  });
  return r;
}

/** Lo más que cabe en las columnas de importe (numeric 12,2). */
export const MAX_IMPORTE = 9_999_999_999.99;
export const importeGuardable = (n: number | null | undefined): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_IMPORTE;

const pesos = (n: number): string => n.toFixed(2);

/**
 * ¿Cuadran los importes del comprobante? SubTotal − Descuento + traslados − retenciones = Total, al centavo. `null` = cuadran; si no,
 * el motivo con las cifras. No decide que la factura sea falsa: dice que una persona la mire.
 */
export function descuadreDeCfdi(
  x: Partial<Pick<CfdiXmlData, 'subTotal' | 'descuento' | 'total' | 'ivaTraslado' | 'iepsTraslado' | 'ivaRetenido' | 'isrRetenido' | 'iepsRetenido'>>, xml: string,
): string | null {
  if (typeof x.subTotal !== 'number') return 'el XML no trae subtotal: no se pudo cuadrar contra el total';
  const locales = impuestosLocales(xml);
  const montos = [x.subTotal, x.descuento ?? 0, x.total ?? NaN, x.ivaTraslado ?? 0, x.iepsTraslado ?? 0, x.ivaRetenido ?? 0, x.isrRetenido ?? 0, locales.traslados, locales.retenciones, x.iepsRetenido ?? 0];
  if (!montos.every(importeGuardable)) return 'el XML trae un importe negativo o fuera de rango';
  const traslados = montos[3] + montos[4] + montos[7];
  const retenciones = montos[5] + montos[6] + montos[8] + montos[9];
  const esperado = montos[0] - montos[1] + traslados - retenciones;
  if (Math.abs(Math.round(esperado * 100) - Math.round(montos[2] * 100)) <= 1) return null;
  return `los importes no cuadran: subtotal ${pesos(montos[0])} - descuento ${pesos(montos[1])} + impuestos ${pesos(traslados)} - retenciones ${pesos(retenciones)} = ${pesos(esperado)}, y el total dice ${pesos(montos[2])}`;
}

/** `AAAA-MM-DD` de una fecha que existe en el calendario, o `null`. */
export function fechaDeCfdi(v: string | null | undefined): string | null {
  const f = (v ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return null;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f ? f : null;
}
