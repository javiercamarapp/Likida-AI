// LAS FICHAS PROPIAS QUE SE MUEREN. El resto de la vigilancia mira hacia afuera (qué publicó el DOF); nada miraba la fecha de
// muerte que las fichas ya traen escrita. El 1-ene-2027 vencen juntas la RMF, la RFA y la LIF de 2026 (A85-FIS-07) y quien
// tiene que capturar las nuevas se enteraba por un papel con «VENCIDA» en manos del cliente.

import { NORMAS } from '../indice';
import { finDeVigencia } from '../consulta';
import { sumarDias } from './fechas';
import type { Aviso } from './estado';

/** Con cuántos días de anticipación se avisa. */
export const DIAS_DE_ANTICIPACION = 31;

/** ¿Ya está capturada la ficha del ejercicio siguiente? («lif-2026-art-20-A» → «lif-2027-art-20-A»). */
function tieneSucesora(id: string, ids: ReadonlySet<string>): boolean {
  const m = /^([a-z]+-)(\d{4})(-.+)$/.exec(id);
  return m !== null && ids.has(`${m[1]}${Number(m[2]) + 1}${m[3]}`);
}

/** Una línea por instrumento y fecha: cada línea del correo se recorta a 300 caracteres. */
export function avisosDeCaducidad(hoy: string, ids: readonly string[] = Object.keys(NORMAS)): Aviso[] {
  const limite = sumarDias(hoy, DIAS_DE_ANTICIPACION);
  const todas = new Set(ids);
  const grupos = new Map<string, { familia: string; hasta: string; fichas: string[] }>();
  for (const id of ids) {
    const hasta = finDeVigencia(id);
    if (hasta === null || hasta > limite || tieneSucesora(id, todas)) continue;
    const familia = /^[a-z]+-\d{4}/.exec(id)?.[0] ?? 'criterios';
    const g = grupos.get(`${familia}|${hasta}`) ?? { familia, hasta, fichas: [] };
    g.fichas.push(id);
    grupos.set(`${familia}|${hasta}`, g);
  }
  return [...grupos.values()].map(({ familia, hasta, fichas }) => ({
    tipo: 'caducidad' as const,
    linea: `${hasta < hoy ? 'VENCIDAS' : 'Por vencer'} el ${hasta}, sin ficha del ejercicio siguiente: ${fichas.length} de ${familia} · `
      + `${fichas.slice(0, 6).join(', ')}${fichas.length > 6 ? ` (+${fichas.length - 6})` : ''} · capturar la nueva publicación`,
  }));
}
