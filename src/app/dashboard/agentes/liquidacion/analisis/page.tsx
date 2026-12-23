import { redirect } from 'next/navigation';
import { unstable_cache } from 'next/cache';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerArea, puedeVerRuta } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { hoyMx } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { filasParaAnalisis } from '@/lib/likida/liquidacion_externa/repo';
import { analizar, fechasDe, RANGOS, type Analisis, type RangoAnalisis } from '@/lib/likida/liquidacion_externa/analisis';
import { sufijoTenant } from '../../../sufijo';
import { panelesLiquidado } from '../../../periodos-liquidado';
import { MarcoLiquidaciones, RUTA_LIQ } from '../marco-liquidaciones';
import { VistaAnalisis, leerFiltros, type SpAnalisis } from './vista';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('liqp.tab.analisis') };
}
export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/liquidacion/analisis';

async function calcular(tenantId: string, desde: string | null, hasta: string | null, tipo: string | null): Promise<Analisis> {
  return analizar(await filasParaAnalisis(tenantId), { desde, hasta, tipo });
}
// Lee todas las bitácoras: el resultado (ya resumido) se guarda dos minutos. Un fallo lanza y por eso nunca se guarda.
const conCache = process.env.NEXT_RUNTIME === 'nodejs' ? unstable_cache(calcular, ['liquidacion-analisis'], { revalidate: 120 }) : calcular;

/**
 * «Análisis»: cuánto se ha liquidado, a quién y por qué conceptos, con TODAS las bitácoras guardadas (enviadas o no). Todo son importes:
 * lo abre quien ve el neto en Liquidaciones (área de dinero y Nómina y RH), nadie más.
 */
export default async function PaginaAnalisis({ searchParams }: { searchParams: Promise<SpAnalisis> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA) || !(rol === 'nomina' || puedeVerArea(rol, 'dinero'))) redirect('/dashboard');
  const [tr, { t: tp }] = await Promise.all([getT('agentes'), getT('proto')]);
  const hoy = hoyMx();
  const filtros = leerFiltros(sp);
  const rango: RangoAnalisis | null = filtros.desde || filtros.hasta ? null : RANGOS.find((r) => r === sp.r) ?? 'todo';
  const { desde, hasta } = rango ? fechasDe(rango, hoy) : filtros;
  const datos = await conCache(tenantId, desde, hasta, filtros.tipo).catch((e: unknown) => {
    logger.warn('dashboard.liquidacion.analisis', { tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return null;
  });
  const sufijo = sufijoTenant(sp);
  const fin = hasta && hasta < hoy ? hasta : hoy;
  return (
    <MarcoLiquidaciones activa="analisis" rol={rol} tenantId={tenantId} sufijo={sufijo} sub={tr.t('ana.nota')}>
      <VistaAnalisis
        tr={tr} datos={datos} filtros={filtros} rango={rango}
        contexto={(['tenant', 'vista', 'rol'] as const).flatMap((k) => (sp[k] ? [[k, sp[k]] as [string, string]] : []))}
        paneles={datos ? panelesLiquidado({ serie: datos.serie, hoy: fin, veDinero: true, idioma: tr.idioma, t: tp, ancho: 820, alto: 150, conCifra: false, conResumen: false }) : []}
        hrefOperador={puedeVerRuta(rol, '/dashboard/operadores') ? (id) => `/dashboard/operadores/${id}${sufijo}` : null}
        rutaPadre={`${RUTA_LIQ}${sufijo}`}
      />
    </MarcoLiquidaciones>
  );
}
