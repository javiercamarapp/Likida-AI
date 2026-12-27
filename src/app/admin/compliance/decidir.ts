import { revalidatePath } from 'next/cache';
import { requireSuperadmin } from '@/lib/auth/guard';
import { decidirCliente, limpiarAltasAutomaticas } from '@/lib/mcp/oauth';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { logger } from '@/lib/logger';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { getT } from '@/lib/i18n/servidor';

/**
 * Decide un cliente OAuth del MCP y deja rastro. Vive aparte de la página para
 * poder probarse. A NIVEL DE MÓDULO: un server action serializa lo que captura
 * de su closure y una función no se serializa (server_actions_sin_closures.test.ts).
 *
 * A37-S07-03: aprobar/rechazar un cliente (rechazar revoca credenciales de varias
 * flotas, sin vuelta atrás) NO puede quedar sin rastro con la pantalla diciendo
 * «éxito». La anotación se reintenta una vez; si aun así no se escribe, la
 * decisión ya está aplicada (no se puede deshacer) y la pantalla lo DICE.
 */
export async function decidirYAnotar(
  decision: 'aprobado' | 'rechazado',
  fd: FormData,
): Promise<ResultadoAccion> {
  const s = await requireSuperadmin();
  const { t } = await getT('resto');
  const clientId = String(fd.get('cliente') ?? '');
  const r = await decidirCliente(clientId, decision, s.userId);
  if (!r.ok) return { error: r.detalle };
  revalidatePath('/admin/compliance');
  // Bitácora del superadmin: tenant ambiguo por diseño, se firma con el actor.
  const entrada = {
    tenantId: s.tenantId ?? null,
    actor: { id: s.userId },
    accion: decision === 'aprobado' ? 'mcp.cliente_aprobado' : 'mcp.cliente_rechazado',
    entidad: 'mcp_oauth_cliente' as const,
    entidadId: clientId,
    detalle: { tokens_revocados: r.revocados },
  };
  const opciones = { evento: 'mcp.bitacora' };
  const anotada = (await anotarBitacora(entrada, opciones)) || (await anotarBitacora(entrada, opciones));
  const ok = decision === 'aprobado'
    ? t('ctl.mcp_ok_aprobado')
    : t('ctl.mcp_ok_rechazado', { n: r.revocados });
  if (!anotada) {
    logger.error('mcp.cliente_bitacora_perdida', { accion: entrada.accion, clientId });
    return {
      ok: `${ok} ${t('ctl.mcp_sin_bitacora', { clientId, accion: entrada.accion })}`,
    };
  }
  return { ok };
}

/** F76: retira las altas automáticas que nadie usó y deja rastro de cuántas. */
export async function limpiarYAnotar(): Promise<ResultadoAccion> {
  const s = await requireSuperadmin();
  const { t } = await getT('resto');
  const r = await limpiarAltasAutomaticas(s.userId);
  revalidatePath('/admin/compliance');
  if (!r.ok) return { error: r.detalle };
  const entrada = {
    tenantId: s.tenantId ?? null, actor: { id: s.userId }, accion: 'mcp.altas_automaticas_retiradas',
    entidad: 'mcp_oauth_cliente' as const, entidadId: 'altas_automaticas', detalle: { retiradas: r.retiradas, quedan: r.quedan },
  };
  const opciones = { evento: 'mcp.bitacora' };
  const anotada = r.retiradas === 0 || (await anotarBitacora(entrada, opciones)) || (await anotarBitacora(entrada, opciones));
  const ok = r.quedan ? t('ctl.mcp_ok_limpieza_parcial', { n: r.retiradas }) : t('ctl.mcp_ok_limpieza', { n: r.retiradas });
  return { ok: anotada ? ok : `${ok} ${t('ctl.mcp_sin_bitacora', { clientId: '—', accion: entrada.accion })}` };
}
