import { NextResponse } from 'next/server';
import { procesarColaPeajes } from '@/lib/likida/peajes/ingesta';
import { ejecutarPulls, type ResumenPulls } from '@/lib/likida/peajes/pull';
import { ejecutarSftpPeajes, type ResumenSftpPeajes } from '@/lib/likida/peajes/ingesta_sftp';
import { reintentarAvisosPeajes, type ResumenAvisos } from '@/lib/likida/peajes/aviso_oficina';
import { reintentarAvisosAtipicos, type ResumenAvisosAtipicos } from '@/lib/likida/peajes/aviso_atipicos';
import { barrerAvisosPeajes, depsBarridoReales, type ResumenBarridoAvisos } from '@/lib/likida/peajes/aviso_barrido';
import { leerInterruptor } from '@/lib/likida/interruptores';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { alertarOperador } from '@/lib/observability/alerta';
import { puertaCron, registrarLatido } from '@/lib/admin/salud';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;
/** A2P-15: lo que se reserva para revisar UN archivo más en el barrido de plazo (lee hasta ~26 000 líneas): si no cabe antes del tope, se corta y se cuenta. */
const PRESUPUESTO_DESGLOSE_AVISOS_MS = 8_000;

// ═══════════════════════════════════════════════════════════════════════════
// EL CRON QUE PROCESA LOS DESGLOSES DE PEAJE RECIBIDOS (0376).
//
// Reclama archivos de la cola (`peaje_archivo_reclamar`: FOR UPDATE SKIP LOCKED
// + lease con token, así dos cron simultáneos no toman el mismo archivo y uno
// que murió suelta el suyo al vencer el lease), los importa, los cruza y los
// cierra solo si todavía tiene el token. Un formato que no entiende queda
// `fallida` con el motivo exacto (y una corrida de «fallo» en la bitácora del
// agente); un fallo de infraestructura reintenta con backoff.
//
// Además (A2 ola 1): AL FINAL los avisos proactivos de plazo de reclamo y de archivo decenal faltante
// (`peajes/aviso_barrido.ts`), apagados de origen por flota.
//
// Además (0563): PRIMERO consulta los endpoints de las flotas con pull activo
// (`peajes/pull.ts`: lo que traiga entra a la misma cola), TAMBIÉN PRIMERO las flotas
// con SFTP activo (0843, `peajes/ingesta_sftp.ts`: mismo molde, cuarto canal) y AL FINAL
// barre los avisos a la oficina que quedaron por enviar. Ninguno de los tres tumba la
// corrida: un pull, un SFTP o un aviso que falla se dice en el cuerpo y en el latido
// (`parcial`), la cola se procesa igual.
//
// Respeta la palanca `global` y la del agente de peajes y FALLA CERRADO si no
// puede leerlas, igual que sus hermanos. Un latido en TODO camino de salida.
// ═══════════════════════════════════════════════════════════════════════════

function ilegible(interruptor: string) {
  return {
    corrio: false,
    error: 'No se pudo leer el interruptor: no se corre sin saber si está apagado.',
    codigo: 'interruptor_ilegible',
    interruptor,
  };
}

export async function GET(req: Request) {
  const puerta = await puertaCron('peajes', req, 'La ingesta de desgloses de peaje no corre sin él.');
  if (puerta) return puerta;

  for (const id of ['global', 'agente:peajes'] as const) {
    const estado = await leerInterruptor(id);
    if (estado === 'ilegible') {
      await registrarLatido('peajes', 'fallo', { codigo: 'interruptor_ilegible', interruptor: id });
      return NextResponse.json(ilegible(id), { status: 500 });
    }
    if (estado === 'apagado') {
      logger.warn('cron.peajes.saltado', { interruptor: id });
      await registrarLatido('peajes', 'saltado', { interruptor: id });
      return NextResponse.json({ corrio: false, saltado: `interruptor ${id}` });
    }
  }

  try {
    // Un margen para el latido: lo que no alcance queda con su lease y el
    // siguiente cron lo recupera.
    // A2P-16: UN solo reloj para toda la corrida. Antes cada paso calculaba su `venceEn` con `Date.now()` al llegar a él (pull 40 s + SFTP 40 s +
    // cola 100 s + avisos 15 s excedían `maxDuration`). Ahora todo cuelga del mismo `inicio` y el último paso cierra 10 s antes del tope.
    const inicio = Date.now();
    const venceTodo = inicio + (maxDuration - 10) * 1000;
    // 1. El pull: lo que traiga se encola y lo toma el paso 2 en esta misma corrida.
    let pulls: ResumenPulls | null = null;
    try { pulls = await ejecutarPulls({ limite: 3, venceEn: inicio + 25_000 }); } catch (e) {
      logger.error('cron.peajes.pull_fallo', { error: e instanceof Error ? e.message : String(e) });
    }
    // 1b. El SFTP (0843): mismo margen, mismo blindaje — una flota que falla nunca tumba el cron.
    let sftp: ResumenSftpPeajes | null = null;
    try { sftp = await ejecutarSftpPeajes({ limite: 3, venceEn: inicio + 45_000 }); } catch (e) {
      logger.error('cron.peajes.sftp_fallo', { error: e instanceof Error ? e.message : String(e) });
    }
    // 2. La cola.
    const r = await procesarColaPeajes({ limite: 3, venceEn: inicio + 85_000, terminaEn: venceTodo });
    // 3. Los avisos a la oficina que no salieron al procesar.
    let avisos: ResumenAvisos | null = null;
    try { avisos = await reintentarAvisosPeajes(5); } catch (e) {
      logger.error('cron.peajes.avisos_fallo', { error: e instanceof Error ? e.message : String(e) });
    }
    // 4. El resumen de cruces atípicos al supervisor (T-A2-14): sin destinatario no envía y no vuelve «parcial» el latido.
    let avisosAtipicos: ResumenAvisosAtipicos | null = null;
    try { avisosAtipicos = await reintentarAvisosAtipicos(5); } catch (e) {
      logger.error('cron.peajes.avisos_atipicos_fallo', { error: e instanceof Error ? e.message : String(e) });
    }
    // 5. Los avisos proactivos (A2 ola 1): cobros sin reclamar por vencer su plazo y archivo decenal faltante. Apagados de origen por
    //    flota; sin destinatario no envían y no vuelven «parcial» el latido. Una flota que no se pudo evaluar sí.
    let avisosProactivos: ResumenBarridoAvisos | null = null;
    try { avisosProactivos = await barrerAvisosPeajes(await depsBarridoReales(), { venceEn: venceTodo, presupuestoPorDesgloseMs: PRESUPUESTO_DESGLOSE_AVISOS_MS }); } catch (e) {
      logger.error('cron.peajes.avisos_proactivos_fallo', { error: e instanceof Error ? e.message : String(e) });
    }
    logger.info('cron.peajes.ok', { ...r, pulls, sftp, avisos, avisosAtipicos, avisosProactivos });
    // `fallidos` y `reintentar` son trabajo que NO terminó bien: ni «ok» ni «fallo»
    // total, que son las dos maneras de mentir aquí. Un pull, un SFTP fallido o un
    // aviso que no salió tampoco es «ok».
    const parcial = r.fallidos > 0 || r.reintentar > 0 || r.claimPerdido > 0
      || (r.barrido?.archivos ?? 0) > 0 || r.barrido?.estado === 'error'
      || (pulls?.fallidas ?? 0) > 0 || pulls === null
      || (sftp?.fallidas ?? 0) > 0 || sftp === null
      || avisos === null || avisos.pendientes > 0
      || avisosAtipicos === null || avisosAtipicos.pendientes > 0
      || avisosProactivos === null || avisosProactivos.fallidas > 0 || avisosProactivos.plazo.fallidos > 0 || avisosProactivos.recordatorios.fallidos > 0
      || (r.atipicos?.fallidos ?? 0) > 0
      || (r.discrepancia?.pendientes ?? 0) > 0;
    await registrarLatido('peajes', parcial ? 'parcial' : 'ok', { ...r, pulls, sftp, avisos, avisosAtipicos, avisosProactivos });
    return NextResponse.json({ corrio: true, ...r, pulls, sftp, avisos, avisosAtipicos, avisosProactivos });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const codigo = codigoDeError(e);
    logger.error('cron.peajes.fallo', { error, codigo });
    await alertarOperador('cron.peajes', { error, codigo });
    await registrarLatido('peajes', 'fallo', { error, codigo });
    return NextResponse.json({ corrio: false, error, codigo }, { status: 500 });
  }
}
