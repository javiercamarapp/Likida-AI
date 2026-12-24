import { NextResponse } from 'next/server';
import { toCsv, fechaIsoMx } from '@/lib/likida/export';
import { rateLimit, clientIp } from '@/lib/ratelimit';
import { resolverTenantApi } from '@/lib/auth/tenant-api';
import { puedeExportar } from '@/lib/auth/permisos';
import { puedeVerArea } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { logger } from '@/lib/logger';
import { decisionesDelPeriodo } from '@/lib/likida/diferencia_decision';
import { leerPeriodo } from '../liquidaciones/periodo';

export const runtime = 'nodejs';
export const maxDuration = 120;

// ═══════════════════════════════════════════════════════════════════════════
// LAS DECISIONES SOBRE DIFERENCIAS, PARA EL CONTADOR (mig. 1046).
//
//   GET ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD → CSV de lo decidido en ese periodo (máximo 3 meses).
//
// Archivo APARTE del de liquidaciones, cuyas columnas ya leen los ERP. Cada fila dice en `estado` si la decisión sigue en pie HOY:
// vigente, revertida, calculo_anterior (la diferencia cambió) o viaje_reabierto. `propuesta_descuento` es una propuesta: no es un
// movimiento de nómina ni un monto autorizado. Misma puerta que todo export de dinero.
// ═══════════════════════════════════════════════════════════════════════════

const COLUMNAS = [
  'fecha_decision', 'folio_viaje', 'operador', 'decision', 'estado', 'tipo_diferencia', 'diferencia', 'monto', 'motivo', 'decidio',
  'fecha_reversion', 'revirtio', 'motivo_reversion',
] as const;

export async function GET(req: Request) {
  if (!(await rateLimit(`export:${clientIp(req)}`, 10, 60_000))) return new NextResponse('Demasiadas peticiones', { status: 429 });
  const t = await resolverTenantApi(req.url);
  if (!t.ok) return new NextResponse(t.motivo, { status: t.status });
  if (!(await rateLimit(`export:tenant:${t.tenantId}`, 10, 60_000))) return new NextResponse('Demasiadas peticiones', { status: 429 });
  const { t: tr } = await getT('dinero');
  if (!puedeVerArea(t.rol, 'dinero')) {
    logger.warn('export.area_sin_permiso', { rol: t.rol });
    return new NextResponse(tr('liquidacion.decision.exportarSinArea'), { status: 403 });
  }
  if (!puedeExportar(t.rol)) {
    logger.warn('export.rol_sin_permiso', { rol: t.rol });
    return new NextResponse(tr('liquidacion.decision.exportarSinRol'), { status: 403 });
  }

  const periodo = leerPeriodo(new URL(req.url).searchParams);
  if (!periodo.ok) return new NextResponse(periodo.motivo, { status: 400 });

  try {
    const filas = (await decisionesDelPeriodo(t.tenantId, periodo.desde, periodo.hastaExclusivo)).map((f) => ({
      fecha_decision: fechaIsoMx(f.decidida_en), folio_viaje: f.folio ?? '', operador: f.operador ?? '',
      decision: f.accion === 'descuento' ? 'propuesta_descuento' : 'aprobada', estado: f.estado, tipo_diferencia: f.tipo,
      diferencia: f.nota ?? '', monto: Number(f.monto), motivo: f.motivo, decidio: f.decidio,
      fecha_reversion: fechaIsoMx(f.revertida_en), revirtio: f.revertida_por ?? '', motivo_reversion: f.motivo_reversion ?? '',
    }));
    // Un periodo sin decisiones es un archivo con encabezado y sin filas, no un archivo en blanco.
    const csv = filas.length > 0 ? toCsv(filas, [...COLUMNAS]) : `${COLUMNAS.join(',')}\n`;
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="decisiones_diferencias_${periodo.etiqueta.replace('..', '_a_')}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    logger.error('export.decisiones_diferencias', { tenant: t.tenantId, err: e instanceof Error ? e.message : String(e) });
    return new NextResponse(tr('liquidacion.decision.exportarFallo'), { status: 500 });
  }
}
