// «Yo me encargo» desde el WhatsApp de quien recibe los avisos.
//
// El aviso de escalamiento llega a la lista «A quién avisa» (coordinador, director, servicio al cliente), y esas personas pueden no tener
// cuenta en Likida o tener el rol `servicio_cliente`, que el bot de oficina no atiende. Aquí se atiende SOLO ese botón, y solo si el
// número está en la lista (o es una cuenta con rol que puede tomar) de la MISMA flota a la que pertenece el mensaje del botón. Aprobar y
// descartar respuestas siguen siendo de encargado y dueño (`atenderDecisionVigia`).
import { logger } from '@/lib/logger';
import { interpretarBoton } from './avisos';
import { hashTelefono, tomarConversacion } from './servicio';
import type { DepsVigia } from './puertos';

/** `null` = no es ese botón, o el número no puede tomar ese hilo (sigue el camino normal). `''` = consumido sin contestar (Próximamente). */
export async function atenderTomaPorAviso(
  m: { telefono: string; texto: string; tenantId: string | null }, deps: DepsVigia,
): Promise<string | null> {
  const b = interpretarBoton(m.texto);
  if (!b || b.accion !== 'tomar') return null;
  try {
    for (const quien of await deps.repo.quienPuedeTomar(m.telefono, m.tenantId)) {
      const mensaje = await deps.repo.mensaje(quien.tenantId, b.id);
      if (!mensaje) continue;
      if (deps.enStandBy && (await deps.enStandBy(quien.tenantId).catch(() => true))) return '';
      const r = await tomarConversacion({
        tenantId: quien.tenantId, userId: quien.userId, porAviso: { nombre: quien.nombre, destinatarioHash: hashTelefono(m.telefono) },
      }, mensaje.conversacionId, deps);
      return r.mensaje;
    }
    return null;
  } catch (e) {
    logger.error('vigia.toma_por_aviso_fallo', { tenant: m.tenantId, err: e instanceof Error ? e.message : String(e) });
    return 'No pude completar eso ahora. Inténtalo otra vez en un momento.';
  }
}
