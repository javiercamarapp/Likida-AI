import { logger } from '@/lib/logger';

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
// se registra: una caída de la base no debe cambiar la firma del aviso y
// disparar reenvíos a todos los operadores.
// ═══════════════════════════════════════════════════════════════════════════

export async function senalNominaPorCorreo(tenantId: string): Promise<boolean> {
  try {
    // Import dinámico: `repo_correo` depende de módulos que a su vez importan `repo.ts`.
    const { leerConfigCorreo } = await import('./liquidacion_externa/repo_correo');
    const l = await leerConfigCorreo(tenantId);
    return l.ok && (l.valor.canal === 'correo' || l.valor.canal === 'ambos');
  } catch (e) {
    logger.error('aviso.senal_nomina_no_medible', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
