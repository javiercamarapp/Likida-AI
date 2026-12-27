import { logger } from '@/lib/logger';
import { procesoSuspendido } from './presupuesto';

// ═══════════════════════════════════════════════════════════════════════════
// ¿LA FLOTA MANDA LA NÓMINA DE SUS OPERADORES POR CORREO? — señal del aviso.
//
// Auditoría 30-nov-2026 (C31 · H13-03): el aviso integral que Likida aloja se
// escribió para el intake por WhatsApp y no decía nada del agente que sí trata
// datos reales: el desglose de pago que el TMS manda (sueldo, IMSS, Infonavit,
// Fonacot, préstamos, pensión alimenticia) y que sale en Excel por correo a RH.
//
// Se mide aquí, una vez, para que el texto y su `versionAviso` salgan iguales en
// todos los caminos (mismo criterio que `senalGpsFlota`). Lo que se mide es la
// configuración del canal (`liquidacion_correo_config.canal`), no si ya hubo
// envíos: el aviso tiene que existir ANTES del primer correo.
//
// Nunca lanza. Si la lectura falla se devuelve `false` (el texto de siempre) y
// se registra: para las flotas SIN canal de correo (la mayoría) una caída de la
// base no cambia la firma del aviso ni dispara reenvíos.
// LÍMITE CONOCIDO (revisión 30-nov-2026): en una flota con canal `ambos` (correo
// y WhatsApp), una caída durante el primer mensaje de un operador registra la
// constancia con la versión SIN la sección de nómina, y el siguiente mensaje le
// reenvía el aviso completo. Es un reenvío de más, no un aviso de menos; evitarlo
// exige un estado «no medible» con texto condicional, como `senalGpsFlota`.
// ═══════════════════════════════════════════════════════════════════════════

export async function senalNominaPorCorreo(tenantId: string): Promise<boolean> {
  const inicio = Date.now();
  try {
    // Import dinámico: `repo_correo` depende de módulos que a su vez importan `repo.ts`.
    const { leerConfigCorreo } = await import('./liquidacion_externa/repo_correo');
    const l = await leerConfigCorreo(tenantId);
    return l.ok && (l.valor.canal === 'correo' || l.valor.canal === 'ambos');
  } catch (e) {
    // Congelada a media consulta (la pidió el sondeo de arranque): no es una falla de la base.
    (procesoSuspendido(inicio) ? logger.info : logger.error)('aviso.senal_nomina_no_medible', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
