import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { leerSenalesAsistente } from '@/lib/likida/asistente/senales';
import { sufijoTenant } from '../sufijo';
import type { IdPaso } from '@/lib/likida/asistente/pasos_cinco_agentes';
import { MarcoConexiones, pestanasConexiones } from '../conexiones/marco-conexiones';
import { getT } from '@/lib/i18n/servidor';
import { LanzadorRecorrido, VistaPuestaEnMarcha } from './vista';
import { SeccionListo } from './seccion_listo';
import { leerLecturasListo } from './listo_lecturas';
import { Bloque, EsqTabla, vigilar } from '../bloque';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Puesta en marcha' };

const PASOS: readonly IdPaso[] = ['equipo', 'tms', 'correo', 'catalogos', 'carta_porte', 'simulacro', 'whatsapp', 'peajes', 'vigia_conductor', 'legal'];

export const dynamic = 'force-dynamic';

/** La puerta de la ruta: esta cadena se clasifica en `AREA_POR_RUTA` y `RUTAS_PERFIL_CINCO_AGENTES` (visibilidad.ts). */
const RUTA = '/dashboard/puesta-en-marcha';

/**
 * Puesta en marcha — el asistente de conexiones del dueño (PLAN-MAESTRO §2.5).
 *
 * Ruta NUEVA y delgada: no reutiliza `/dashboard/arranque`, cuyas lecturas tocan recursos que el perfil niega. Las señales
 * salen de lectores que ya existen (`lib/likida/asistente/senales.ts`, sin consultas propias) y cada una cae a «no se pudo
 * comprobar» por separado. La pantalla (cliente) suma lo que la persona declara en su navegador.
 */
export default async function PaginaPuestaEnMarcha({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; paso?: string }>;
}) {
  const { t } = await getT('resto');
  const { t: tv } = await getT('vis_cuenta');
  const sp = await searchParams;
  const s = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(s.rol, RUTA)) redirect('/dashboard');
  // El asistente de seis pasos es del perfil de cinco agentes. Una flota sin perfil no lo tiene: va directo a Conexiones (el Checklist se retiró).
  const perfil = await perfilDeTenant(s.tenantId);
  const sufijo = sufijoTenant(sp);
  if (!perfil) redirect(`/dashboard/conexiones${sufijo}`);

  // Las comprobaciones llegan aparte, en su `Bloque`: los pasos no las esperan.
  const lecturasListo = vigilar(leerLecturasListo(s.tenantId));
  const senales = await leerSenalesAsistente(s.tenantId);
  // Viendo como otra persona (superadmin con ?tenant/?vista/?rol): se mira, pero no se escribe progreso.
  const soloLectura = Boolean(sp.tenant || sp.vista || sp.rol || s.tenantNombre);

  return (
    <MarcoConexiones t={t} sub={t('op.deja_lista_tu_operacion_seis_pasos')}
      titulo={t('cfg.puesta_en_marcha')}
      pestanas={pestanasConexiones({ activa: 'puesta', rol: s.rol, perfil, sufijo, t })}
      acciones={<LanzadorRecorrido id="dueno.completo" />}
    >
      <div className="rv-pem-2">
      <VistaPuestaEnMarcha
        senales={senales}
        ambito={`${s.tenantId}:${s.userId}`}
        tenantId={s.tenantId}
        sufijo={sufijo}
        soloLectura={soloLectura}
        pasoInicial={PASOS.find((x) => x === sp.paso)}
      />
      <div className="rv-pem rv-pem--listo">
        <Bloque mensaje={t('op.no_se_pudo_leer_no_es')} esqueleto={<EsqTabla filas={8} />}><Listo lecturas={lecturasListo} sufijo={sufijo} t={t} tv={tv} /></Bloque>
      </div>
      </div>
    </MarcoConexiones>
  );
}

/** «¿Estoy listo?» cuando llega su lectura. */
async function Listo({ lecturas, ...resto }: Omit<Parameters<typeof SeccionListo>[0], 'lecturas'> & { lecturas: ReturnType<typeof leerLecturasListo> }) {
  return <SeccionListo lecturas={await lecturas} {...resto} />;
}
