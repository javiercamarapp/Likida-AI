import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { diaEnZona, TZ_MX } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { zonaOCdmx } from '@/lib/likida/conductor/config';
import { armarFilasEstadias, desdePorOmision, rangoDeDias } from '@/lib/likida/conductor/estadias_lectura';
import { leerCatalogosFiltro, leerDatosEstadias } from '@/lib/likida/conductor/repo_validacion';
import { getZonaHorariaTenant } from '@/lib/likida/repo';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { urlCsvEstadias } from './csv_url';
import { VistaEstadias } from './vista';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('rest.estadias_en_anden') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/conductores/estadias';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Las estadías en andén del Agente 5 (0385): llegada→salida de cada carga y descarga, con la hora exacta del
 * mensaje, su fuente, la validación contra la ubicación y las fotos. Cero pesos en pantalla (área `operacion`):
 * el cobro (horas libres, tarifa, monto propuesto) va por el CSV de /v1/estadias para quien ve dinero.
 */
export default async function PaginaEstadias({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; desde?: string; hasta?: string; terminal?: string; cliente?: string; chofer?: string; pag?: string }>;
}) {
  const { t: tx } = await getT('agentes');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  // A37-S35-09: el periodo y las horas son de la zona de LA FLOTA (México si no se puede leer o es inválida).
  const zonaLeida = await getZonaHorariaTenant(tenantId).then(zonaOCdmx).catch(() => null);
  const zona = zonaLeida ?? TZ_MX; // solo para pintar los filtros: sin zona leída NO se consulta nada (abajo)
  const hasta = sp.hasta && FECHA.test(sp.hasta) ? sp.hasta : diaEnZona(new Date(), zona);
  const desde = sp.desde && FECHA.test(sp.desde) ? sp.desde : desdePorOmision(hasta);
  const uuidONada = (v: string | undefined) => (v && UUID.test(v) ? v.toLowerCase() : '');
  const filtros = { desde, hasta, terminalId: uuidONada(sp.terminal), clienteId: uuidONada(sp.cliente), operadorId: uuidONada(sp.chofer) };
  const rango = rangoDeDias(desde, hasta, 93, zona);

  const catalogos = await leerONull('dashboard.estadias.sin_catalogos', () => leerCatalogosFiltro(tenantId));
  let filas: ReturnType<typeof armarFilasEstadias> | null = null;
  let error: string | null = null;
  if (zonaLeida === null) error = tx('rest.no_se_pudo_leer_la_zona');
  else if ('error' in rango) error = rango.error;
  else {
    try {
      const datos = await leerDatosEstadias(tenantId, rango.desde, rango.hasta, {
        terminalId: filtros.terminalId || undefined, clienteId: filtros.clienteId || undefined, operadorId: filtros.operadorId || undefined,
      });
      // Sin pactos a propósito: esta pantalla no valora dinero (los minutos son lo que ve el jefe de tráfico).
      filas = armarFilasEstadias(datos, new Date(), { flota: null, porCliente: new Map() });
    } catch (e) {
      logger.error('estadias.pantalla_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      error = tx('rest.no_se_pudieron_leer_las_estadias');
    }
  }

  // El CSV con dinero solo lo ofrece quien ve dinero (la ruta lo vuelve a exigir: esto es cortesía, no el candado).
  const veDinero = puedeVerRuta(rol, '/dashboard/facturacion');
  const csvUrl = urlCsvEstadias({ desde, hasta, terminalId: filtros.terminalId, clienteId: filtros.clienteId, operadorId: filtros.operadorId }, sp.tenant);
  const ocultos: Record<string, string> = {};
  if (sp.tenant) ocultos.tenant = sp.tenant; else if (sp.vista) ocultos.vista = sp.vista;
  if (sp.rol) ocultos.rol = sp.rol;

  return (
    <VistaEstadias
      pestanas={<PestanasAgente ficha="conductores" activa="estadias" sp={sp} rol={rol} tenantId={tenantId} />} filtros={filtros} catalogos={catalogos}
      filas={filas?.filas ?? []}
      resumen={filas?.resumen ?? { paradas: 0, cerradas: 0, enCurso: 0, minutosCerradas: 0, minutosExcedentes: null, montoPropuesto: {}, sinPacto: 0 }}
      truncada={filas?.truncada ?? false} zonaHoraria={zona} error={error} csvUrl={veDinero ? csvUrl : null} ocultos={ocultos} pagina={sp.pag}
    />
  );
}
