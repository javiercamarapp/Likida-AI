import { getT } from '@/lib/i18n/servidor';
import { hoyMx, inicioDiaMx } from '@/lib/formato';
import { importe } from '@/lib/likida/liquidacion_externa/presentacion';
import { totalNetoDeLaFlota, type TotalNetoMoneda } from '@/lib/likida/liquidacion_externa/repo_correo';

/** El mes de calendario en hora de México que contiene `hoy` (AAAA-MM-DD): del día 1 al día 1 del mes siguiente. */
export function ventanaDelMes(hoy: string): { desde: string; hasta: string } {
  const [a, m] = hoy.split('-').map(Number);
  const sig = m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
  return { desde: inicioDiaMx(`${hoy.slice(0, 7)}-01`), hasta: inicioDiaMx(`${sig}-01`) };
}

/** Lee el total neto de la flota en el mes en curso. Lanza si no pudo leer todo: el `Bloque` que lo envuelve dice que no se leyó. */
export function leerTotalNetoDelMes(tenantId: string): Promise<TotalNetoMoneda[]> {
  return totalNetoDeLaFlota(tenantId, ventanaDelMes(hoyMx()));
}

/**
 * Fase 3 (D5): el total neto de la flota en el mes, para Nómina y RH. Una línea, por moneda, con cuántos desgloses lo forman; los que
 * llegaron sin neto se dicen aparte y no se suman. Sin desgloses en el mes lo dice: nunca un «$0.00» que parezca medición.
 */
export async function TotalNetoDelMes({ totales }: { totales: Promise<TotalNetoMoneda[]> }) {
  const [{ t }, lista] = await Promise.all([getT('dashboard_b'), totales]);
  const conDesgloses = lista.filter((x) => x.desgloses > 0 || x.sinNeto > 0);
  if (conDesgloses.length === 0) return <p className="muted liqp-pie" data-testid="total-neto">{t('lq.neto_mes_vacio')}</p>;
  const montos = conDesgloses.map((x) => {
    const parte = t('lq.neto_n', { monto: importe(x.neto, x.moneda), n: String(x.desgloses) });
    return x.sinNeto > 0 ? `${parte} · ${t('lq.neto_sin', { n: String(x.sinNeto) })}` : parte;
  }).join('; ');
  return <p className="muted liqp-pie" data-testid="total-neto">{t('lq.neto_mes', { montos })}</p>;
}
