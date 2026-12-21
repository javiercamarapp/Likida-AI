import { numero } from '@/lib/formato';
import { type TAgentes, type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE LIQUIDACIÓN (rediseño, Fase 4a): UNA línea bajo el título con las cifras reales de hoy.
//
// Las funciones son puras: reciben conteos ya medidos y arman el texto. Un conteo que no se pudo leer (`null`) se escribe «—»,
// jamás 0. Los componentes solo esperan sus promesas y pintan la línea; si todo falla, la línea lo dice sin cifras.
// ═══════════════════════════════════════════════════════════════════════════

const cifra = (n: number | null): string => (n === null ? '—' : numero(n));
type Clave = Parameters<TAgentes>[0];
const plural = (n: number | null, uno: Clave, otros: Clave, tx: TAgentes): string => tx(n === 1 ? uno : otros, { n: cifra(n) });

export interface ConteosFraseCorreo {
  /** Desgloses que llegaron hoy del sistema de la flota. */
  recibidosHoy: number | null;
  /** Desgloses que hoy salieron por correo a RH. `undefined` = la vista no lo mide (rol nómina). */
  enviadosRhHoy?: number | null;
  /** Lo que espera una decisión en «Atención» (retenidas, extraordinarias, excepciones). */
  esperan: number | null;
}

/** «Hoy llegaron 12 desgloses, 9 salieron por correo a RH; 3 esperan tu decisión.» */
export function fraseDiaCorreo(c: ConteosFraseCorreo, tx: TAgentes = TR_ES.t): string {
  const llegaron = plural(c.recibidosHoy, 'f4a.liq.frase_llego', 'f4a.liq.frase_llegaron', tx);
  const rh = c.enviadosRhHoy === undefined ? '' : `, ${plural(c.enviadosRhHoy, 'f4a.liq.frase_rh_uno', 'f4a.liq.frase_rh_otros', tx)}`;
  const esperan = plural(c.esperan, 'f4a.liq.frase_espera', 'f4a.liq.frase_esperan', tx);
  return `${llegaron}${rh}; ${esperan}.`;
}

/** Modo de comprobantes por WhatsApp: «Ahora hay 2 liquidaciones por revisar y 1 con diferencias.» */
export function fraseDiaWhatsapp(c: { porRevisar: number | null; conDiferencias: number | null }, tx: TAgentes = TR_ES.t): string {
  return tx(c.porRevisar === 1 ? 'f4a.liq.frase_whatsapp_uno' : 'f4a.liq.frase_whatsapp', { r: cifra(c.porRevisar), d: cifra(c.conDiferencias) });
}

/** La línea, con la misma clase en los dos modos. */
export function LineaFrase({ texto }: { texto: string }) {
  return <p className="rv-liq-frase" data-testid="frase-dia">{texto}</p>;
}

const medido = async <T,>(p: Promise<T>): Promise<T | null> => { try { return await p; } catch { return null; } };

/** Espera los conteos (cada uno puede fallar solo) y pinta la frase del modo correo. */
export async function FraseDiaCorreo({ recibidosHoy, enviadosRhHoy, esperan, tr = TR_ES }: {
  recibidosHoy: Promise<number | null>; enviadosRhHoy?: Promise<number | null>; esperan: Promise<number | null>; tr?: TrAgentes;
}) {
  const [r, e, a] = await Promise.all([medido(recibidosHoy), enviadosRhHoy ? medido(enviadosRhHoy) : Promise.resolve(undefined), medido(esperan)]);
  return <LineaFrase texto={fraseDiaCorreo({ recibidosHoy: r, ...(e === undefined ? {} : { enviadosRhHoy: e }), esperan: a }, tr.t)} />;
}

/** Espera los KPIs del modo WhatsApp y pinta su frase. */
export async function FraseDiaWhatsapp({ kpis, tr = TR_ES }: { kpis: Promise<{ porRevisar: number; conDiferencias: number }>; tr?: TrAgentes }) {
  const k = await medido(kpis);
  return <LineaFrase texto={fraseDiaWhatsapp({ porRevisar: k?.porRevisar ?? null, conDiferencias: k?.conDiferencias ?? null }, tr.t)} />;
}
