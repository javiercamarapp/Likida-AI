// ═══════════════════════════════════════════════════════════════════════════
// LO QUE ESPERA LA REVISIÓN DE UNA PERSONA (migración 1061).
//
// Un envío público repetido o sospechoso no se descarta ni se esconde: entra como fila aparte, visible en el CRM, con el motivo en
// `prospecto.por_revisar` y en la nota. La redacción automática la salta hasta que alguien la revise.
// ═══════════════════════════════════════════════════════════════════════════

export type MotivoRevision = 'repetido' | 'empresa_repetida' | 'sobre_cupo';

const NOTA_REVISION: Record<MotivoRevision, string> = {
  repetido: 'POR REVISAR: envío repetido y sin verificar; el contacto coincide con otro prospecto. Compáralos antes de escribirle.',
  empresa_repetida: 'POR REVISAR: datos sin verificar; ya hay otro prospecto con este nombre de empresa. Confirma si es la misma.',
  sobre_cupo: 'POR REVISAR: llegó sin verificar cuando el formulario público pasaba su volumen normal del día.',
};

/** La nota con el motivo por delante: así se ve en el Cerebro, en la ficha y en el tablero de quien vende. */
export function notaPorRevisar(motivo: MotivoRevision, notas: string | null): string {
  return notas ? `${NOTA_REVISION[motivo]}\n${notas}` : NOTA_REVISION[motivo];
}
