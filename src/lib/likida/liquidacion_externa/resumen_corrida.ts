// ═══════════════════════════════════════════════════════════════════════════
// EL BLOQUE «QUÉ PASÓ CON LA CORRIDA» DE LA COPIA DEL LOTE A LA OFICINA (1-dic-2026).
//
// El 1-dic llegaron 44 bitácoras del TMS y salieron 26: 18 quedaron retenidas («No hay regla de envío para operadores de tipo rabon»,
// una además con neto negativo) y nadie lo supo hasta revisar la base. La copia que recibe el correo emisor de la flota (ventas@ por
// omisión) dice ahora SIEMPRE: recibidas del TMS · enviadas · retenidas, y cada motivo con su conteo y sus bitácoras.
//
// Puro y sin base: la lectura vive en `repo_correo.ts` (`leerLlegadasDesde`) y el cableado en `entrega_correo.ts`. SIN importes: solo
// conteos y números de bitácora (el correo no lleva dinero).
//
// VENTANA DE «LA CORRIDA»: lo recibido desde las 00:00 de HOY, hora de México. El TMS entrega la corrida en una o varias tandas el
// mismo día; «desde la corrida anterior» exigiría guardar un cursor (migración) y partiría una corrida que llega en dos tandas. Una
// retenida de un día anterior que sigue sin decisión no se pierde: la bandeja «Necesitan atención» y su aviso al encargado la cubren.
// Un histórico omitido (`MARCA_RETENIDA_OMITIDA`) no cuenta: nadie lo va a enviar ni a liberar (mismo criterio que la bandeja).
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import { motivosDeRetencion } from './atencion';
import { motivoSinImporte } from './atencion_aviso';
import type { ResumenLiquidacionFila } from './repo_correo';

/** Cuántas bitácoras se listan por motivo; el resto se cuenta («…y N más»). */
export const MAX_BITACORAS_POR_MOTIVO = 20;
/** La ruta del panel donde se decide qué hacer con las retenidas. */
/** `detalle.accion` del evento que recuerda que el aviso de una corrida sin envíos ya salió (evento `aviso_oficina`). */
export const ACCION_COPIA_CORRIDA = 'copia_corrida';
export const RUTA_ATENCION = '/dashboard/agentes/liquidacion/atencion';

export interface MotivoRetenidas { motivo: string; n: number; bitacoras: string[] }

export interface ResumenCorrida {
  /** Liquidaciones recibidas del TMS hoy (hora de México), sin históricos omitidos. */
  recibidasHoy: number;
  /** Desgloses ya enviados a RH hoy, si se pudo leer (la copia toma el mayor entre esto y lo que salió en este envío). */
  enviadasHoy?: number;
  /** Retenidas agrupadas por motivo (una bitácora con dos motivos cuenta en los dos). */
  retenidas: MotivoRetenidas[];
  /** Cuántas bitácoras DISTINTAS están retenidas (la suma de `n` cuenta doble a las de dos motivos). */
  totalRetenidas?: number;
  /** Una liquidación retenida donde se ancla el evento que recuerda que el aviso ya salió (solo el aviso de una corrida sin envíos). */
  ancla?: string;
}

/** El motivo en palabras para una persona, sin importes ni el prefijo «Retenida: » (el bloque ya dice «retenidas»). */
function etiquetaMotivo(textoRetencion: string): string[] {
  const etiquetas = motivosDeRetencion(textoRetencion).map((m) => {
    const t = motivoSinImporte(m).replace(/^Retenida: /, '');
    return t.charAt(0).toUpperCase() + t.slice(1);
  });
  return etiquetas.length > 0 ? etiquetas : ['Requiere revisión'];
}

/** Las llegadas de hoy → el resumen: cuenta las recibidas y agrupa las retenidas por motivo. Puro. */
export function resumirCorrida(llegadas: ReadonlyArray<Pick<ResumenLiquidacionFila, 'id' | 'bitacora' | 'retenidaMotivo'>>, enviadasHoy?: number): ResumenCorrida {
  const vivas = llegadas.filter((l) => !l.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA));
  const porMotivo = new Map<string, string[]>();
  const distintas = new Set<string>();
  let ancla: string | undefined;
  for (const l of vivas) {
    if (!l.retenidaMotivo) continue;
    distintas.add(l.id);
    ancla ??= l.id;
    for (const e of new Set(etiquetaMotivo(l.retenidaMotivo))) porMotivo.set(e, [...(porMotivo.get(e) ?? []), l.bitacora]);
  }
  const retenidas = [...porMotivo.entries()]
    .map(([motivo, bitacoras]) => ({ motivo, n: bitacoras.length, bitacoras: [...bitacoras].sort((a, b) => a.localeCompare(b, 'es', { numeric: true })) }))
    .sort((a, b) => b.n - a.n || a.motivo.localeCompare(b.motivo, 'es'));
  return {
    recibidasHoy: vivas.length, retenidas, totalRetenidas: distintas.size,
    ...(enviadasHoy !== undefined ? { enviadasHoy } : {}), ...(ancla ? { ancla } : {}),
  };
}

/** Cuántas bitácoras distintas hay retenidas (usa `totalRetenidas` si viene; si no, la suma de los motivos). */
export const totalRetenidas = (r: ResumenCorrida): number => r.totalRetenidas ?? r.retenidas.reduce((s, m) => s + m.n, 0);

/**
 * Los párrafos del bloque. Siempre trae el renglón «Recibidas del TMS: N · Enviadas: M · Retenidas: K»; con retenidas, cada motivo con
 * su conteo y sus bitácoras (máx. `MAX_BITACORAS_POR_MOTIVO`, luego «…y N más») y la línea que manda al panel. Sin importes.
 */
export function bloqueCorrida(r: ResumenCorrida, enviadas: number): string[] {
  const k = totalRetenidas(r);
  const lineas = [`Recibidas del TMS: ${r.recibidasHoy} · Enviadas: ${enviadas} · Retenidas: ${k}`];
  if (k === 0) return lineas;
  for (const m of r.retenidas) {
    const lista = m.bitacoras.slice(0, MAX_BITACORAS_POR_MOTIVO).join(', ');
    const resto = m.bitacoras.length - MAX_BITACORAS_POR_MOTIVO;
    lineas.push(`${m.motivo}: ${m.n}${lista ? ` (${lista}${resto > 0 ? ` …y ${resto} más` : ''})` : ''}`.slice(0, 1500));
  }
  lineas.push(`Revísalas en «Necesitan atención» (${RUTA_ATENCION}): desde ahí se liberan, se dejan pendientes con una nota o se descartan.`);
  return lineas;
}

/** La huella del contenido del aviso: cambia solo si cambian las recibidas, las enviadas o las bitácoras retenidas de algún motivo. */
export function huellaCorrida(tenantId: string, fecha: string, r: ResumenCorrida, enviadas: number): string {
  const motivos = r.retenidas.map((m) => `${m.motivo}=${[...m.bitacoras].sort().join(',')}`).sort().join(';');
  return createHash('sha256').update(`${tenantId}|${fecha}|${r.recibidasHoy}|${enviadas}|${motivos}`, 'utf8').digest('hex').slice(0, 32);
}
