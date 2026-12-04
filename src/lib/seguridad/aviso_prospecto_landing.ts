// ═══════════════════════════════════════════════════════════════════════════
// F10 / F55 (escaneo Claude Security, 2-dic-2026) — el aviso al operador por un prospecto de la calculadora pública
// (POST /api/marketing/prospecto) se AGRUPA por ventana; ya no sale un correo por cada POST anónimo.
//
// EL PROBLEMA. La ruta avisaba con `alertarOperador('prospecto.landing', { prospectoId: id, … })`. El piso de una hora de
// `alertarOperador` es por `evento + huella del detalle`, y la huella incluye `prospectoId`: cada prospecto (cada POST de un
// anónimo) era su propio incidente y mandaba su propio correo «Falló prospecto.landing» —de tono urgente— a `ALERTA_EMAIL`.
// Un script lo convertía en miles de correos: satura la bandeja y la cuota de Resend, que es la MISMA que usan los correos
// que sí importan (el enlace mágico, el lote de liquidaciones a RH).
//
// QUÉ HAY AHORA (sin perder la señal):
//  · Se cuenta cada prospecto nuevo en una ventana de una hora (la del piso de la alerta).
//  · El aviso lleva ese conteo, y su huella es el ESCALÓN del conteo (1, 2, 4, 8, 16…) —la mayor potencia de dos que no pasa
//    de n—, NO el prospecto. El piso de una hora de `alertarOperador` hace el resto: sale un correo cuando la ventana llega a
//    1, otro al 2, otro al 4… Al ritmo normal (uno o dos prospectos por hora) cada prospecto sigue teniendo su correo en el
//    mismo día, como pidió el blueprint; en un envío masivo salen ~log2(n) correos por hora (7 para 100, 8 para 200: el tope
//    diario), cada uno con cuántos van. Los prospectos sin correo propio están igual en el Cerebro de ventas: el aviso es
//    la campana, no el registro.
//  · El detalle ya no lleva ningún identificador del prospecto (ni `prospectoId` ni UUID, que también entran a la huella).
//  · El texto deja de decir «Falló …» (no es una falla) y explica el agrupamiento.
//
// Solo cuenta y avisa; los TOPES (por IP, por contacto, global) son de la ruta y de `cupos_formularios_publicos.ts`.
// Nunca lanza: `rateLimit`, `cubetaActual` y `alertarOperador` atrapan todo.
// ═══════════════════════════════════════════════════════════════════════════
import { rateLimit, cubetaActual } from '@/lib/ratelimit';
import { alertarOperador, type TextoInformativo } from '@/lib/observability/alerta';
import { LLAVE_VENTANA_AVISOS_LANDING, VENTANA_AVISOS_LANDING_MS } from './cupos_formularios_publicos';

/** El escalón de un conteo: la mayor potencia de dos que no pasa de `n` (1, 2, 4, 8, …). Cualquier `n < 1` cuenta como 1. */
export function escalonDeAviso(n: number): number {
  const entero = Math.max(1, Math.floor(Number.isFinite(n) ? n : 1));
  return 2 ** Math.floor(Math.log2(entero));
}

/** Las cifras que el visitante YA calculó; `null` = sin dato (jamás se rellena con 0). */
export interface CifrasDelProspecto {
  unidades: number | null;
  litros: number | null;
  casetas: number | null;
}

/** El correo del aviso: informativo (no es una falla) y dice por qué este aviso no es uno por prospecto. */
function textoDelAviso(n: number): TextoInformativo {
  return {
    asunto: `[Likida] Prospecto de la calculadora (van ${n} en esta hora)`,
    titulo: 'Prospecto nuevo de la calculadora',
    avance: `Entró un prospecto por la calculadora pública; van ${n} en esta hora.`,
    parrafos: [
      'Entró un prospecto por la calculadora pública. Ya está en el Cerebro de ventas con lo que calculó en las notas: lo que sigue es contactarlo el mismo día.',
      `Para que un envío masivo no sature este correo, los avisos de la calculadora se agrupan por ventana de una hora: este lleva el conteo de la ventana (${n}) y el siguiente solo sale cuando ese conteo se duplique. Los prospectos que no tengan aviso propio están igual en el Cerebro de ventas.`,
    ],
  };
}

/**
 * Cuenta un prospecto nuevo de la calculadora en la ventana y avisa al operador según el escalón. Devuelve `true` si el correo
 * SALIÓ (el piso de `alertarOperador` lo descarta si ya salió uno de este escalón en la ventana).
 */
export async function avisarProspectoLanding(cifras: CifrasDelProspecto): Promise<boolean> {
  // Contabilidad, no un freno: si Redis falla se cuenta en esta instancia (fallaCerrado: false) en vez de negar nada.
  await rateLimit(LLAVE_VENTANA_AVISOS_LANDING, Number.MAX_SAFE_INTEGER, VENTANA_AVISOS_LANDING_MS, { fallaCerrado: false });
  const n = Math.max(1, await cubetaActual(LLAVE_VENTANA_AVISOS_LANDING, VENTANA_AVISOS_LANDING_MS));
  return alertarOperador(
    'prospecto.landing',
    {
      // La huella del piso: un aviso por ESCALÓN y ventana, no por prospecto.
      codigo: `prospecto_landing_escalon_${escalonDeAviso(n)}`,
      nuevosEnLaVentana: n,
      // Las cifras del prospecto que disparó el aviso (números, o «sin dato»).
      unidades: cifras.unidades ?? 'sin dato',
      litrosMes: cifras.litros ?? 'sin dato',
      casetasMes: cifras.casetas ?? 'sin dato',
    },
    textoDelAviso(n),
  );
}

/** El aviso de que se llenó el cupo global diario de la calculadora: uno por hora como mucho (huella fija). */
export async function avisarTopeGlobalLanding(tope: number): Promise<boolean> {
  return alertarOperador('prospecto.landing.tope_global', { tope, ventana_h: 24, codigo: 'prospecto_landing_tope_global' });
}
