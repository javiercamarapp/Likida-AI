import { NextResponse } from 'next/server';
import { procesarEntregas } from '@/lib/likida/buzon/entrega';
import { depsEntregaReales } from '@/lib/likida/buzon/servicio';
import { leerInterruptor } from '@/lib/likida/interruptores';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { alertarOperador } from '@/lib/observability/alerta';
import { puertaCron, registrarLatido } from '@/lib/admin/salud';
import { tenantsConPerfilASaltar } from '@/lib/auth/perfil_tenant';
import { reconsultarPendientesSat, type ResumenReconsulta } from '@/lib/likida/intake/reconsulta_sat';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Una pasada arma a lo más un lote por flota y envía ≤10 correos con CSV+ZIP: segundos; el reloj corta antes.
export const maxDuration = 60;

// ═══════════════════════════════════════════════════════════════════════════
// EL CRON DE LA ENTREGA AL CONTADOR (0531, Agente 9).
//
// Cada 15 minutos: arma el lote AUTOMÁTICO del día de las flotas que lo encendieron (apagado
// por omisión), envía los lotes vencidos (nuevos y reintentos con backoff, con claim y lease),
// y anota el retraso de los «enviados» que Resend no ha confirmado. La confirmación llega por
// el webhook de Resend (`api/correo/eventos`). Respeta la palanca `global` y falla CERRADO.
//
// ANTES de la entrega corre la RECONSULTA AL SAT (`intake/reconsulta_sat.ts`): las facturas sin veredicto se vuelven a
// preguntar, para que lo que se entrega vaya con su estado al día. Es de TODAS las flotas (también las de perfil: sus gastos
// se cuadran igual), con su propio tope de tiempo y su propio fallo: nunca impide la entrega.
// ═══════════════════════════════════════════════════════════════════════════

const MARGEN_MS = 12_000;
/** La reconsulta deja de empezar folios aquí… */
const RECONSULTA_MS = 12_000;
/** …y a lo más se le espera esto: el resto de la función es de la entrega. */
const RECONSULTA_TECHO_MS = 22_000;

async function reconsultar(inicio: number): Promise<ResumenReconsulta | { error: string }> {
  let reloj: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reconsultarPendientesSat({ venceEn: inicio + RECONSULTA_MS }),
      new Promise<never>((_, mal) => { reloj = setTimeout(() => mal(new Error('reconsulta_sat: timeout')), RECONSULTA_TECHO_MS); }),
    ]);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logger.error('cron.reconsulta_sat.fallo', { error });
    return { error };
  } finally {
    clearTimeout(reloj);
  }
}

export async function GET(req: Request) {
  const inicio = Date.now();
  const puerta = await puertaCron('buzon-entrega', req, 'La entrega de facturas al contador no corre sin él.');
  if (puerta) return puerta;

  const global = await leerInterruptor('global');
  if (global === 'ilegible') {
    await registrarLatido('buzon-entrega', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json({
      corrio: false,
      error: 'No se pudo leer el interruptor global: no se corre sin saber si está apagado.',
      codigo: 'interruptor_ilegible', interruptor: 'global',
    }, { status: 500 });
  }
  if (global === 'apagado') {
    logger.warn('cron.buzon_entrega.saltado', { interruptor: 'global' });
    await registrarLatido('buzon-entrega', 'saltado', { interruptor: 'global' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor global' });
  }

  const reconsulta = await reconsultar(inicio);

  try {
    // Las flotas con perfil (0770) se saltan: la entrega de facturas al contador es un módulo en
    // stand-by. Se recorta en los dos puntos por donde el barrido descubre flotas y lotes.
    const saltar = await tenantsConPerfilASaltar('buzon-entrega');
    const deps = depsEntregaReales();
    if (saltar.size > 0) {
      const { flotasConEntregaAutomatica, lotesParaEnviar } = deps.repo;
      deps.repo = {
        ...deps.repo,
        flotasConEntregaAutomatica: async (...a) => (await flotasConEntregaAutomatica(...a)).filter((f) => !saltar.has(f.tenantId)),
        lotesParaEnviar: async (...a) => (await lotesParaEnviar(...a)).filter((l) => !saltar.has(l.tenantId)),
      };
    }
    const r = await procesarEntregas(deps, { vencePorReloj: inicio + maxDuration * 1000 - MARGEN_MS });
    logger.info('cron.buzon_entrega.ok', { ...r, reconsulta });
    // Lotes fallidos o errores son trabajo que NO terminó: ni «ok» limpio ni «fallo» total.
    const parcial = r.fallidos > 0 || r.errores > 0 || 'error' in reconsulta || reconsulta.errores > 0;
    await registrarLatido('buzon-entrega', parcial ? 'parcial' : 'ok', { ...r, reconsulta });
    return NextResponse.json({ corrio: true, ...r, reconsulta });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const codigo = codigoDeError(e);
    logger.error('cron.buzon_entrega.fallo', { error, codigo });
    await alertarOperador('cron.buzon-entrega', { error, codigo });
    await registrarLatido('buzon-entrega', 'fallo', { error, codigo });
    return NextResponse.json({ corrio: false, error, codigo }, { status: 500 });
  }
}
