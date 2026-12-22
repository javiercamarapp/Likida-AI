import { firmarFlotaPintada } from '@/lib/auth/tenant-atado';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { logger } from '@/lib/logger';
import { CONFIG_GUARDADA_POR_OMISION, type ConfigGuardadaSinAtender } from '@/lib/likida/vigia/sin_atender_aviso/motor';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { depsSinAtenderReales, revisarSinAtender, VISTA_PREVIA_PANTALLA } from '@/lib/likida/vigia/sin_atender_aviso/acciones';
import { destinatariosDelResumen } from '@/lib/likida/vigia/sin_atender_aviso/destinatarios';
import { resumenHabilitado } from '@/lib/likida/vigia/sin_atender_aviso/interruptor';
import { enviarResumenAccion, guardarConfigAccion, revisarSinAtenderAccion } from './acciones';
import { VistaSinAtender } from './vista';
import type { TrAgentes } from '../../i18n-agentes';

/**
 * Los chats exportados que nadie ha contestado (antes la página «Sin atender»): la segunda vista de la Bandeja. Solo lectura: no guarda
 * nada. El resumen por correo se manda desde aquí, por clic, y solo lo puede mandar quien administra.
 */
export async function ContenidoSinAtender({ tenantId, userId, rol, sufijo, tr }: { tenantId: string; userId: string; rol: string; sufijo: string; tr: TrAgentes }) {
  const flota = firmarFlotaPintada(tenantId, userId);

  let error: string | null = null;
  let resultado = null;
  let destinatarios: ReturnType<typeof destinatariosDelResumen>['destinatarios'] = [];
  let gruposRevisados = 0;
  let gruposOmitidos = 0;
  try {
    const r = await revisarSinAtender(tenantId, {}, VISTA_PREVIA_PANTALLA);
    if (!r.ok) error = r.error;
    else {
      resultado = r.revision.resultado;
      gruposRevisados = r.revision.gruposRevisados;
      gruposOmitidos = r.revision.gruposOmitidos;
      destinatarios = destinatariosDelResumen({ crudos: r.revision.crudos, alertas: resultado.alertas, clienteDeChat: r.revision.clienteDeChat, ahora: new Date() }).destinatarios;
    }
  } catch (e) {
    logger.warn('vigia.sin_atender_no_leido', { err: e instanceof Error ? e.message : String(e) });
    error = mensajeParaPantalla(e, 'revisar las conversaciones');
  }
  const correoEncendido = (await resumenHabilitado()).ok;
  // Lo que la flota dejó guardado. Si no se pudo leer, se dice (no se enseña «apagado» como si fuera lo guardado).
  let guardada: ConfigGuardadaSinAtender = { ...CONFIG_GUARDADA_POR_OMISION, palabrasClave: [], palabrasUrgentes: [], equipoNombres: [] };
  let configLeida = true;
  try {
    guardada = (await depsSinAtenderReales.puertoConfig.leer(tenantId)) ?? guardada;
  } catch (e) {
    configLeida = false;
    logger.warn('vigia.sin_atender_config_no_leida', { err: e instanceof Error ? e.message : String(e) });
  }

  return (
    <VistaSinAtender
      tr={tr}
      sufijo={sufijo} error={error} resultado={resultado} gruposRevisados={gruposRevisados} gruposOmitidos={gruposOmitidos}
      destinatarios={destinatarios} correoEncendido={correoEncendido} puedeEnviar={puedeAdministrar(rol)} flota={flota ?? undefined}
      guardada={guardada} configLeida={configLeida}
      acciones={{ revisar: revisarSinAtenderAccion, enviar: enviarResumenAccion, guardar: guardarConfigAccion }}
    />
  );
}
