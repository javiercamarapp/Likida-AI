// C14 (re-auditoría 1-dic-2026): la alerta diaria al equipo de Likida cuando un agente 2 a 5 de una flota con perfil `cinco_agentes`
// lleva DIAS_SIN_INSUMOS días (o nunca) sin recibir insumos. Nunca lanza: corre al final del runner y no puede tumbarlo.
import { logger } from '@/lib/logger';
import { hoyMx } from '@/lib/formato';
import { AGENTES_CON_INSUMO, DIAS_SIN_INSUMOS, agentesSinInsumos, lineaSinInsumos, type UltimosInsumos } from './sin_insumos';

export interface DepsAvisoSinInsumos {
  flotas(): Promise<Iterable<string>>;
  ultimos(tenantId: string): Promise<UltimosInsumos>;
  alertar: (evento: string, detalle: Record<string, unknown>, informativo: { asunto: string; titulo: string; avance: string; parrafos: string[] }) => Promise<boolean>;
}

/** A lo más cuántas flotas se detallan en el correo (el resto se cuenta). */
const MAX_FLOTAS_EN_DETALLE = 10;

export async function avisarAgentesSinInsumos(deps: DepsAvisoSinInsumos, ahora: Date = new Date()): Promise<{ flotasConFaltantes: number }> {
  try {
    const conFaltantes: Array<{ tenantId: string; linea: string }> = [];
    for (const tenantId of await deps.flotas()) {
      const faltan = agentesSinInsumos(await deps.ultimos(tenantId), ahora);
      // Nunca llegó nada a NINGUNO: esa flota no ha arrancado estos agentes (lo vigila el onboarding), no es algo que se cortó.
      if (faltan.length === AGENTES_CON_INSUMO.length && faltan.every((f) => f.dias === null)) continue;
      if (faltan.length > 0) conFaltantes.push({ tenantId, linea: lineaSinInsumos(faltan) });
    }
    if (conFaltantes.length === 0) return { flotasConFaltantes: 0 };
    const detalle: Record<string, unknown> = { codigo: 'agentes_sin_insumos', causa: hoyMx(ahora), flotas: conFaltantes.length };
    conFaltantes.slice(0, MAX_FLOTAS_EN_DETALLE).forEach((f, i) => { detalle[`flota${i + 1}`] = `${f.tenantId} — ${f.linea}`; });
    await deps.alertar('agentes.sin_insumos', detalle, {
      asunto: '[Likida] Agentes de una flota sin insumos',
      titulo: `Agentes sin insumos en ${DIAS_SIN_INSUMOS} días o más`,
      avance: `${conFaltantes.length} ${conFaltantes.length === 1 ? 'flota tiene' : 'flotas tienen'} agentes sin nada que procesar.`,
      parrafos: [
        'No es una falla técnica: el agente corre, pero no le llega nada (estados de cuenta de casetas, documentos de Carta Porte, mensajes de clientes u hitos de operadores).',
        'Revisa con la flota qué conexión o qué carga falta. Mientras tanto, su ficha en el Inicio ya dice lo que le falta.',
        'Este aviso sale una vez al día, en la corrida de la mañana, mientras siga así.',
      ],
    });
    return { flotasConFaltantes: conFaltantes.length };
  } catch (e) {
    logger.warn('insumos.aviso_error', { err: e instanceof Error ? e.message : String(e) });
    return { flotasConFaltantes: 0 };
  }
}
