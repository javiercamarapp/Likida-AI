import { NextResponse } from 'next/server';
import { procesarLiquidacionesExternas, type ResumenPasada } from '@/lib/likida/liquidacion_externa/servicio';
import { conRelojDuro } from '../_reloj_duro';
import { leerInterruptor } from '@/lib/likida/interruptores';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { alertarOperador } from '@/lib/observability/alerta';
import { puertaCron, registrarLatido } from '@/lib/admin/salud';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Una pasada firma, encola y concilia un lote de 50 contra el outbox: segundos,
// no minutos. No habla con Meta (eso es de `wa-outbox`).
export const maxDuration = 60;

/** A37-S09-02: el reloj SUAVE (las fases dejan de empezar trabajo) y el DURO (la ruta deja de esperar) — ambos con margen
 *  para latir y responder dentro del `maxDuration`. */
const MARGEN_SUAVE_MS = 20_000;
const MARGEN_DURO_MS = 8_000;

const RESUMEN_CORTADO = (): ResumenPasada => ({
  tomadas: 0, en_cola: 0, enviadas: 0, reintentar: 0, fallidas: 0, sin_cambio: 0,
  avisos: { tomados: 0, enviados: 0, reintentar: 0, fallidos: 0, en_curso: 0 }, cortadoPorReloj: true,
});

// ═══════════════════════════════════════════════════════════════════════════
// EL CRON QUE ENTREGA Y CONCILIA LAS LIQUIDACIONES EXTERNAS (0370).
//
// El POST intenta entregar de inmediato, pero la entrega es asíncrona: pasa por
// la cola de WhatsApp (`wa_outbox`), que reintenta y puede enterrar. Este cron
// hace las dos cosas que el POST no puede esperar:
//
//   · lo que no se pudo ENCOLAR (el outbox no respondió) se reintenta con
//     backoff, y al agotar intentos queda `fallida` a la vista del panel;
//   · lo que SÍ está en la cola se CONCILIA: cuando Meta aceptó el mensaje pasa
//     a `enviada` (con su wamid), y cuando la ventana de 24 h estaba cerrada y
//     la sesión murió, cae a la plantilla — una sola vez;
//   · el aviso a la oficina cuando un chofer responde «No coincide» (0643/0644)
//     tiene su propio estado: lo que no llegó se reintenta aquí con espera
//     creciente y, agotado, queda `fallido` hasta que alguien pulsa «Reavisar».
//
// Respeta la palanca `global` y falla CERRADO si no puede leerla, igual que sus
// hermanos. No tiene palanca propia: el catálogo de interruptores se enumera
// entero en cada migración (lección de la 0227) y un motor que solo mueve filas
// hacia una cola que ya tiene la suya no la justifica.
// ═══════════════════════════════════════════════════════════════════════════

function ilegible() {
  return {
    corrio: false,
    error: 'No se pudo leer el interruptor global: no se corre sin saber si está apagado.',
    codigo: 'interruptor_ilegible',
    interruptor: 'global',
  };
}

export async function GET(req: Request) {
  const puerta = await puertaCron('liquidaciones-externas', req, 'La entrega de liquidaciones externas no corre sin él.');
  if (puerta) return puerta;

  const global = await leerInterruptor('global');
  if (global === 'ilegible') {
    await registrarLatido('liquidaciones-externas', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json(ilegible(), { status: 500 });
  }
  if (global === 'apagado') {
    logger.warn('cron.liquidaciones_externas.saltado', { interruptor: 'global' });
    await registrarLatido('liquidaciones-externas', 'saltado', { interruptor: 'global' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor global' });
  }

  // La palanca del agente: apagar «Liquidación» apaga también la entrega de las
  // externas. Se pregunta DESPUÉS de la global y también falla cerrado.
  const agente = await leerInterruptor('agente:liquidacion');
  if (agente === 'ilegible') {
    await registrarLatido('liquidaciones-externas', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json({ ...ilegible(), interruptor: 'agente:liquidacion' }, { status: 500 });
  }
  if (agente === 'apagado') {
    logger.warn('cron.liquidaciones_externas.saltado', { interruptor: 'agente:liquidacion' });
    await registrarLatido('liquidaciones-externas', 'saltado', { interruptor: 'agente:liquidacion' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor agente:liquidacion' });
  }

  try {
    const inicio = Date.now();
    const venceEn = inicio + maxDuration * 1000 - MARGEN_SUAVE_MS;
    const r = await conRelojDuro(
      procesarLiquidacionesExternas(undefined, undefined, venceEn),
      inicio + maxDuration * 1000 - MARGEN_DURO_MS,
      RESUMEN_CORTADO,
    );
    if (r.cortadoPorReloj) logger.warn('cron.liquidaciones_externas.cortado_por_reloj', { tomadas: r.tomadas, enviadas: r.enviadas });
    logger.info('cron.liquidaciones_externas.ok', { ...r });
    // `fallidas` y `reintentar` son trabajo que NO terminó: ni «ok» ni «fallo»
    // total, que son las dos maneras de mentir aquí.
    // Un aviso de «No coincide» que no llegó (por reintentar o ya fallido) es trabajo que tampoco terminó: la oficina no sabe.
    // Lo mismo para el correo (fallidas, por reintentar, sin configurar, sin confirmar, errores de fila) y el pull (una flota que no se pudo leer).
    const c = r.correo;
    const riesgoReenvio = !!c && ((c.sinAnotar ?? 0) > 0 || (c.duplicadosDetenidos ?? 0) > 0);
    // R4-T3/T4: también es trabajo sin terminar lo que el resumen cuenta aparte: entregas que el reloj aplazó a la pasada siguiente (con varias
    // flotas con cola y descargas lentas el latido decía «ok» mientras nada salía) y un reclamo que cayó del reparto por turnos al de antigüedad.
    const correoSinTerminar = !!c && (c.fallidas > 0 || c.reintentar > 0 || c.sinConfigurar > 0 || c.sinConfirmar > 0 || c.errores > 0 || riesgoReenvio
      || (c.aplazadasPorTiempo ?? 0) > 0 || (c.reclamoEquitativoFallo ?? 0) > 0 || (c.sinCuota ?? 0) > 0);
    const parcial = r.fallidas > 0 || r.reintentar > 0 || r.avisos.reintentar > 0 || r.avisos.fallidos > 0
      || correoSinTerminar || r.cortadoPorReloj === true || (r.pull?.errores ?? 0) > 0 || (r.huerfanasCorreo?.confirmadas ?? 0) > 0
      // 30-nov-2026: una flota cuya fase «Necesitan atención» falló no avisó a su encargado.
      || (r.atencion?.errores ?? 0) > 0;
    await registrarLatido('liquidaciones-externas', parcial ? 'parcial' : 'ok', { ...r });
    // A37-A1-liquidaciones-06: la flota deja de recibir nóminas si el pull no avanza (credencial, ítem envenenado…): el latido
    // `parcial` solo no avisa a nadie. `alertarOperador` ya limita a una alerta por hora y por incidente.
    const atascadas = r.pull?.flotasAtascadas ?? [];
    if (atascadas.length > 0) {
      await alertarOperador('cron.liquidaciones_externas.pull_atascado', { flotas: atascadas.length, tenants: atascadas.slice(0, 20), error: r.pull?.error ?? 'error' });
    }
    // El correo de la liquidación que AGOTÓ sus reintentos (`fallida`) o quedó «sin confirmar» (decisión humana) no tiene otra
    // señal visible: el latido `parcial` se pisa en la pasada siguiente (5 min) y las filas `fallida` solo se ven abriendo el
    // desglose. Un aviso por hora (piso de `alertarOperador`), SOLO conteos: ni correos, ni flotas, ni importes.
    // A64-OP-01: `errores` cuenta la fila del lote que NO se pudo anotar, y eso NO es un detalle contable: el correo YA salió,
    // la fila se queda en `enviando`, al vencer el lease de 120 s `reclamar_entregas_correo` la vuelve a tomar y el lote se
    // REENVÍA —la nómina otra vez a todos los buzones de RH y, por `bcc`, al buzón comercial—. Hasta hoy `errores` solo
    // degradaba el latido a `parcial`, que no avisa a nadie: por eso el reenvío del 30-nov (A63-LOTE-01) corrió en producción
    // sin una sola señal y lo encontró el dueño mirando. Un conteo más en el mismo aviso por hora, sin correos ni importes.
    if (c && (c.fallidas > 0 || c.sinConfirmar > 0 || c.errores > 0)) {
      await alertarOperador('cron.liquidaciones_externas.correo_fallido', { fallidas: c.fallidas, sinConfirmar: c.sinConfirmar, reclamadas: c.reclamadas, errores: c.errores });
    }
    // C04 (auditoría 30-nov-2026): la señal que precedió al triple envío a RH del 30-nov (un correo de lote ACEPTADO que no se pudo
    // anotar) y el fusible que detuvo un desglose que ya había salido. El evento `liqcorreo.*` es de dinero: sale también por WhatsApp.
    if (c && riesgoReenvio) {
      await alertarOperador('liqcorreo.lote_riesgo_reenvio', { sinAnotar: c.sinAnotar ?? 0, duplicadosDetenidos: c.duplicadosDetenidos ?? 0 });
    }
    return NextResponse.json({ corrio: true, ...r });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const codigo = codigoDeError(e);
    logger.error('cron.liquidaciones_externas.fallo', { error, codigo });
    await alertarOperador('cron.liquidaciones_externas', { error, codigo });
    await registrarLatido('liquidaciones-externas', 'fallo', { error, codigo });
    return NextResponse.json({ corrio: false, error, codigo }, { status: 500 });
  }
}
