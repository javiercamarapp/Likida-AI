// ═══════════════════════════════════════════════════════════════════════════
// ESCALAR A UNA PERSONA — la validación pura de la única herramienta del
// orquestador que deja algo escrito.
//
// La regla de producto: la IA NO decide temas delicados (una emergencia, una
// diferencia de liquidación, un cliente molesto, una falla de un agente). Los
// deriva. Por eso esta herramienta solo puede una cosa: abrir una TAREA para una
// persona (tabla `orquestador_escalacion`, 0650). No manda mensajes, no cambia un
// viaje, no toca dinero.
//
// El modelo elige de listas CERRADAS (destino, motivo); lo único libre es el
// `resumen`, que viaja a una persona y NUNCA a una consulta, y aun así se limpia:
// sin números largos (teléfonos, cuentas), sin correos ni URL, acotado.
// ═══════════════════════════════════════════════════════════════════════════

export const DESTINOS = ['mesa_de_control', 'liquidacion', 'jefe_de_trafico', 'contador'] as const;
export type Destino = (typeof DESTINOS)[number];

export const MOTIVOS = ['operador_sin_respuesta', 'posible_emergencia', 'diferencia_liquidacion', 'cliente_molesto', 'falla_de_agente', 'duda_fiscal', 'otro'] as const;
export type Motivo = (typeof MOTIVOS)[number];
/** El motivo que nunca espera cupo ni se queda detrás de otra tarea. La 1064 lo lleva escrito en SQL: cambian juntos. */
export const MOTIVO_EMERGENCIA = 'posible_emergencia' satisfies Motivo;

export const ETIQUETA_DESTINO: Readonly<Record<Destino, string>> = {
  mesa_de_control: 'la mesa de control',
  liquidacion: 'el equipo de liquidación',
  jefe_de_trafico: 'el jefe de tráfico',
  contador: 'el contador',
};

export const ETIQUETA_MOTIVO: Readonly<Record<Motivo, string>> = {
  operador_sin_respuesta: 'El operador no responde',
  posible_emergencia: 'Posible emergencia',
  diferencia_liquidacion: 'Diferencia en una liquidación',
  cliente_molesto: 'Cliente molesto',
  falla_de_agente: 'Falla de un agente',
  duda_fiscal: 'Duda fiscal',
  otro: 'Otro asunto',
};

export const MAX_RESUMEN = 300;
/** Un folio es un código corto; cualquier otra cosa no se manda a la base. */
export const PATRON_FOLIO = /^[A-Za-z0-9][A-Za-z0-9._\-/]{0,39}$/;

export interface EscalacionValida {
  destino: Destino;
  motivo: Motivo;
  viajeFolio: string | null;
  resumen: string;
}

const esDigito = (c: string): boolean => c >= '0' && c <= '9';
const FECHA_ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Desde cuántos dígitos seguidos una racha es un teléfono, una cuenta, una CLABE o una tarjeta (10 = un teléfono de México). */
export const DIGITOS_DE_UN_NUMERO_PERSONAL = 10;

/**
 * Reemplaza toda racha de 10+ dígitos (separados, a lo sumo, por UN espacio, punto o guion) por «[número]». Barrido
 * lineal a propósito (sin regex con retroceso). Una fecha ISO (2026-10-02) no es un número personal y se respeta.
 */
export function taparNumerosLargos(t: string): string {
  let salida = '';
  let i = 0;
  while (i < t.length) {
    if (!esDigito(t[i])) { salida += t[i]; i++; continue; }
    let j = i; let digitos = 0; let fin = i;
    while (j < t.length) {
      if (esDigito(t[j])) { digitos++; j++; fin = j; }
      else if ((t[j] === ' ' || t[j] === '.' || t[j] === '-') && j + 1 < t.length && esDigito(t[j + 1])) j++;
      else break;
    }
    const racha = t.slice(i, fin);
    salida += digitos >= DIGITOS_DE_UN_NUMERO_PERSONAL && !FECHA_ISO.test(racha) ? '[número]' : racha;
    i = fin;
  }
  return salida;
}

/** Quita lo que una persona no necesita para actuar y el repo no debe guardar de más. */
export function limpiarResumen(crudo: string): string {
  return taparNumerosLargos(
    crudo
      .replace(/[\u0000-\u001f\u007f]+/g, ' ')
      .replace(/https?:\/\/\S+/gi, '[enlace]')
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[correo]')
      .replace(/\s+/g, ' ')
      .trim(),
  ).slice(0, MAX_RESUMEN);
}

export type ResultadoValidacionEscalar = { ok: true; valor: EscalacionValida } | { ok: false; error: string };

export function validarEscalacion(args: Record<string, unknown>): ResultadoValidacionEscalar {
  const destino = args.destino;
  if (typeof destino !== 'string' || !(DESTINOS as readonly string[]).includes(destino)) {
    return { ok: false, error: `destino inválido; usa uno de: ${DESTINOS.join(', ')}` };
  }
  const motivo = args.motivo;
  if (typeof motivo !== 'string' || !(MOTIVOS as readonly string[]).includes(motivo)) {
    return { ok: false, error: `motivo inválido; usa uno de: ${MOTIVOS.join(', ')}` };
  }
  let viajeFolio: string | null = null;
  const f = args.viaje_folio;
  if (f !== undefined && f !== null && f !== '') {
    if (typeof f !== 'string' || !PATRON_FOLIO.test(f.trim())) return { ok: false, error: 'viaje_folio inválido: es el folio tal cual aparece en el tablero' };
    viajeFolio = f.trim();
  }
  const resumen = typeof args.resumen === 'string' ? limpiarResumen(args.resumen) : '';
  if (!resumen) return { ok: false, error: 'resumen vacío: di en una frase qué pasa y qué necesita decidir la persona' };
  return { ok: true, valor: { destino: destino as Destino, motivo: motivo as Motivo, viajeFolio, resumen } };
}

/** Hash corto y estable (FNV-1a de 32 bits, dos pasadas) de un texto; solo distingue incidentes, no protege nada. */
function huellaCorta(t: string): string {
  let a = 0x811c9dc5; let b = 0x01000193;
  for (let i = 0; i < t.length; i++) {
    a = Math.imul(a ^ t.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b + t.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
}

/**
 * Una abierta por incidente. Con folio: (destino, motivo, viaje) —preguntar tres veces lo mismo no abre tres tareas—.
 * SIN folio: el índice único de la 0650 juntaría con «-» cualquier incidente distinto del mismo destino y motivo
 * (la falla del buzón se perdería detrás de la del Vigía), así que la llave suma la huella del resumen: el mismo
 * texto repetido sigue siendo la misma tarea; otro incidente es otra tarea.
 */
export function llaveDedupe(v: Pick<EscalacionValida, 'destino' | 'motivo'> & { resumen?: string }, viajeId: string | null): string {
  if (viajeId) return `${v.destino}|${v.motivo}|${viajeId}`;
  const r = (v.resumen ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
  return r ? `${v.destino}|${v.motivo}|t:${huellaCorta(r)}` : `${v.destino}|${v.motivo}|-`;
}

export interface TareaAbierta {
  id: string;
  creadaEn: string;
  destino: Destino;
  motivo: Motivo;
  viajeFolio: string | null;
  resumen: string;
  pedidaPorRol: string;
}
