import type { NombreRender } from '@/app/ui-proto/visual/ilustracion';

/** La forma que suele tener la respuesta: qué trazo se dibuja en la tarjeta. Es un dibujo, nunca una cifra. */
export type FormaRespuesta = 'cifra' | 'lista' | 'barras' | 'linea' | 'reparto' | 'estado';
export interface VistaPregunta { render: NombreRender; forma: FormaRespuesta }

const plano = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// El orden importa: gana la primera que coincide, de lo más específico a lo más general. Español e inglés.
const REGLAS: ReadonlyArray<readonly [RegExp, NombreRender, FormaRespuesta]> = [
  [/\b(apaga|enciende|prende|turn (on|off)|switch (on|off))\b/, 'llave', 'estado'],
  [/diesel|combustible|gasolina|fuel|litros|liters/, 'diesel', 'cifra'],
  [/(cobro|cargo|charge)s?\b.*(revis|proveedor|review|provider)/, 'comprobantes', 'lista'],
  [/casetas y unidades|unidades con mas|units with|toll booths and units|plazas and units/, 'tractocamion', 'barras'],
  [/caseta|peaje|toll/, 'caseta', 'cifra'],
  [/cliente|customer|respuesta/, 'diadema', 'lista'],
  [/decision|decide/, 'calendario', 'lista'],
  [/agente|agent/, 'conexion', 'estado'],
  [/pantalla|screen/, 'telefono', 'lista'],
  [/costo|cost|subio/, 'grafica', 'linea'],
  [/negocio|business|embudo|funnel/, 'ruta', 'barras'],
  [/operador|operator|conductor|chofer|driver/, 'grafica', 'barras'],
  [/detenid|retenid|held|on hold|diferencia o|differences? or/, 'expediente', 'lista'],
  [/recib|receive/, 'bandeja', 'reparto'],
  [/tasa|rate/, 'grafica', 'reparto'],
  [/\biva\b|\bvat\b/, 'liquidacion', 'cifra'],
  [/acreditable|creditable|fiscal|tax/, 'expediente', 'reparto'],
  [/viaje|trip/, 'tractocamion', 'cifra'],
  [/comprob|supported|receipt|documented/, 'comprobantes', 'lista'],
  [/liquidaci|settlement|bitacora|logbook|cuadre/, 'liquidacion', 'reparto'],
];
const GENERAL: VistaPregunta = { render: 'grafica', forma: 'barras' };

/** Qué ilustración y qué trazo acompañan a una pregunta, por sus palabras. Sirve igual para las sugeridas y para las escritas a mano. */
export function vistaDe(pregunta: string): VistaPregunta {
  const q = plano(pregunta);
  const r = REGLAS.find(([re]) => re.test(q));
  return r ? { render: r[1], forma: r[2] } : GENERAL;
}

const monto = (v: string) => Number(v.replace(/[$,\s]/g, ''));

/**
 * El largo (0 a 100) de la barra de cada renglón de una tabla, o `null` si no se pueden comparar: solo entre PESOS (dos conteos pueden ser
 * cosas distintas: viajes contra litros), con tres renglones o más. El renglón «Total» no lleva barra: aplastaría a los demás.
 */
export function barrasDe(filas: ReadonlyArray<readonly [string, string]>): Array<number | null> | null {
  const datos = filas.map(([k, v]) => {
    return { total: /^total/i.test(k.trim()), n: /^\$\d[\d,.]*$/.test(v.trim()) && Number.isFinite(monto(v)) ? monto(v) : null };
  });
  const comparables = datos.filter((d) => !d.total);
  if (comparables.length < 3 || comparables.some((d) => d.n === null)) return null;
  const max = Math.max(...comparables.map((d) => d.n ?? 0));
  if (max <= 0) return null;
  return datos.map((d) => (d.total || d.n === null ? null : Math.round((d.n / max) * 1000) / 10));
}
