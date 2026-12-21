import { hoyMx, inicioDiaMx } from '@/lib/formato';
import { contarParaNomina, type ConteosNomina } from '@/lib/likida/liquidacion_externa/repo';
import { BloqueCifras } from '@/app/ui-v2/esqueletos';
import './liquidacion.css';
import { cifrasDeFichas, VistaDesgloses } from './desgloses';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { EnlaceAtencion } from './enlace-atencion';
import { contarAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { fraseDiaCorreo, LineaFrase } from './frase-dia';

// ═══════════════════════════════════════════════════════════════════════════
// LA VISTA DEL ROL `nomina` (0949) — Liquidaciones, SOLO CONTEOS.
//
// Nómina y RH ve cuántos desgloses llegaron, salieron, se retuvieron, rebotaron o esperan póliza. NADA más: ni un peso, ni un
// neto, ni el nombre de un operador, ni la lista de desgloses, ni el detalle, ni las cargas, ni el formato, ni la configuración.
// Por eso esta vista no usa `cargarDesgloses`/`fichasDesgloses` de la página del dueño (leen `total_origen` y el nombre del
// operador para armar las filas): lee SOLO `contarParaNomina` (seis `count` con `head: true`, ninguna columna de dinero) y pinta
// las fichas SIN enlace (la lista a la que llevarían tiene nombres y netos).
//
// EXCEPCIÓN DELIBERADA (30-nov-2026, decisión del dueño del producto): «Necesitan atención» (`/atencion`) SÍ se abre a Nómina y RH,
// con neto, renglones y operador, porque son quienes deciden si una bitácora retenida o extraordinaria se libera, queda pendiente o
// se descarta (y ya reciben esos mismos desgloses en el lote de RH). Esta vista de conteos sigue igual; solo gana el enlace a la bandeja.
//
// Mismas piezas y clases (`liquidacion.css`) que la pantalla del dueño. Sin ⓘ a propósito: el ⓘ es un botón y esta vista no lleva ninguno. La ficha se reutiliza de `desgloses.tsx` (sin `href` no es enlace).
// ═══════════════════════════════════════════════════════════════════════════

const DIA_MS = 24 * 3600 * 1000;

/** Las ventanas de las fichas: hoy y los últimos 30 días (hoy y los 29 anteriores), como las del dueño. */
export function ventanaNomina(ahora: Date = new Date()): { hoyDesde: Date; manana: Date; desde30: Date } {
  const hoy = hoyMx(ahora);
  const hoyDesde = new Date(inicioDiaMx(hoy));
  return { hoyDesde, manana: new Date(hoyDesde.getTime() + DIA_MS), desde30: new Date(hoyDesde.getTime() - 29 * DIA_MS) };
}

/** Trae los conteos de la flota de la sesión. Nunca lanza: un conteo que no se pudo leer es `null` (se pinta «—»). */
export async function leerConteosNomina(tenantId: string): Promise<ConteosNomina> {
  try {
    return await contarParaNomina(tenantId, ventanaNomina());
  } catch {
    return { recibidosHoy: null, enviados: null, entregados: null, rebotados: null, retenidos: null, sinPoliza: null };
  }
}

export function SeccionConteosNomina({ conteos, tr = TR_ES }: { conteos: ConteosNomina; tr?: TrAgentes }) {
  const { t: tx } = tr;
  // La misma tira del dueño, SIN enlaces: la lista a la que llevarían tiene nombres y netos. Fase 4a: sin el aviso azul de arriba
  // (la frase del día ya dice qué es esto con cifras).
  return (
    <div id="desgloses" className="rv-ag-pila">
      <BloqueCifras cifras={cifrasDeFichas({ fichas: conteos, tx })} etiqueta={tx('rest.desgloses_de_pago')} />
    </div>
  );
}

/** La pantalla completa del rol `nomina`: el mismo marco que la del dueño, con los conteos y el enlace a «Necesitan atención». */
export async function PaginaConteosNomina({ tenantId, contexto = [] }: { tenantId: string; contexto?: Array<[string, string]> }) {
  // 30-nov-2026: Nómina y RH decide sobre las retenidas, extraordinarias y excepciones (`puedeDecidirAtencion`): su bandeja es una
  // sub-pantalla de ésta (`/atencion`), con su propio detalle. Aquí solo el enlace con cuántas esperan (`null` = no se pudo contar).
  const [conteos, atencion] = await Promise.all([leerConteosNomina(tenantId), contarAtencion(tenantId)]);
  // Fase 4a: «Hoy llegaron N desgloses; M esperan tu decisión.» con los MISMOS conteos de la vista (ni un peso, ni un nombre).
  return (
    <VistaDesgloses
      frase={<LineaFrase texto={fraseDiaCorreo({ recibidosHoy: conteos.recibidosHoy, esperan: atencion })} />}
      desgloses={<SeccionConteosNomina conteos={conteos} />} atencion={<EnlaceAtencion n={atencion} contexto={contexto} />}
    />
  );
}
