import { llaveUnidadVinculo } from './vincular_viaje';

// ═══════════════════════════════════════════════════════════════════════════
// CONTRASTE CONTRA LAS BITÁCORAS RECIBIDAS (B2). Una flota sin viajes en el sistema puede tener ya sus bitácoras (Liquidaciones), que
// traen unidad y periodo. Aquí solo se dice si la unidad y el día de un cobro caen en el periodo de UNA, VARIAS o NINGUNA bitácora.
//
// No es un vínculo a un viaje: una bitácora puede traer varios folios. No cambia el estado conciliado ni se guarda nada. PURO.
// ═══════════════════════════════════════════════════════════════════════════

export type Cobertura = 'una' | 'varias' | 'ninguna';

export interface BitacoraContraste { operadorId: string; unidad: string | null; desde: string; hasta: string }

/** Devuelve la función que clasifica un cobro; `null` = el cobro no trae una unidad identificable o una fecha. */
export function clasificadorDeBitacoras(bitacoras: readonly BitacoraContraste[]): (unidad: string | null, fecha: string | null) => Cobertura | null {
  // La misma bitácora recibida dos veces (una corrección) es una sola: operador, unidad y periodo iguales.
  const porUnidad = new Map<string, Map<string, { desde: string; hasta: string }>>();
  for (const b of bitacoras) {
    const k = llaveUnidadVinculo(b.unidad);
    if (!k) continue;
    const m = porUnidad.get(k) ?? new Map<string, { desde: string; hasta: string }>();
    m.set(`${b.operadorId}|${b.desde}|${b.hasta}`, { desde: b.desde, hasta: b.hasta });
    porUnidad.set(k, m);
  }
  return (unidad, fecha) => {
    const k = llaveUnidadVinculo(unidad);
    if (!k || !fecha) return null;
    let n = 0;
    for (const v of porUnidad.get(k)?.values() ?? []) if (v.desde <= fecha && fecha <= v.hasta) n++;
    return n === 0 ? 'ninguna' : n === 1 ? 'una' : 'varias';
  };
}

export interface ResumenCobertura { una: number; varias: number; ninguna: number; sinUnidad: number }

export function resumirCobertura(cobros: ReadonlyArray<{ unidad: string | null; fecha: string | null }>, clasificar: ReturnType<typeof clasificadorDeBitacoras>): ResumenCobertura {
  const r: ResumenCobertura = { una: 0, varias: 0, ninguna: 0, sinUnidad: 0 };
  for (const c of cobros) r[clasificar(c.unidad, c.fecha) ?? 'sinUnidad']++;
  return r;
}
