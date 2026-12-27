import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { notFound } from 'next/navigation';
import { getConversacion, type ConversacionActiva } from '@/lib/admin/negocio';
import { fechaHoraMx, numero } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Insignia, Kpi, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import '../../../bo/bo.css';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * ADM-1 — el detalle de UNA conversación por su propia URL: el hueco que
 * dejaba `/admin/conversaciones` (solo las 20 más recientes, sin ruta por
 * conversación). Mismo patrón que `corridas/[id]`: un `tenant` que ni
 * siquiera es uuid es un 404, no un error de consulta; una lectura que
 * falla se dice, no se confunde con "no existe" (`getConversacion` = null).
 * `requireSuperadmin()` ya lo hizo el layout de /admin.
 */
export default async function ConversacionPage({
  params,
}: {
  params: Promise<{ tenant: string; telefono: string }>;
}) {
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const { tenant, telefono: telefonoParam } = await params;
  if (!UUID.test(tenant)) notFound();

  let conversacion: ConversacionActiva | null | undefined;
  try {
    // A37-S05-06: Next ya entrega el parámetro decodificado; decodificarlo OTRA VEZ lanzaba URIError (500) con
    // un % mal formado y doble-decodificaba un %25 legítimo. Se busca tal cual y, solo si no existe, con una
    // decodificación protegida (por si algún camino lo entrega crudo).
    conversacion = await getConversacion(tenant, telefonoParam);
    if (conversacion === null && telefonoParam.includes('%')) {
      let alterno: string | null = null;
      try { alterno = decodeURIComponent(telefonoParam); } catch { /* % mal formado: no existe */ }
      if (alterno && alterno !== telefonoParam) conversacion = await getConversacion(tenant, alterno);
    }
  } catch {
    conversacion = undefined;
  }
  if (conversacion === null) notFound();

  const { t } = await getT('admin_inicio');
  const { t: tc } = await getT('admin_agentes');
  const deChofer = conversacion?.turns.filter((x) => x.role === 'user').length ?? 0;
  return (
    <>
      <EncabezadoPagina
        titulo={conversacion === undefined ? tc('conversaciones_pagina.det_titulo') : tc('conversaciones_pagina.det_titulo_tel', { telefono: conversacion.telefono })}
        sub={conversacion?.tenantNombre}
        acciones={<BotonEnlace href="/admin/soporte?conversaciones=1">{tc('conversaciones_pagina.det_volver')}</BotonEnlace>}
      />
      {conversacion === undefined ? (
        <Tarjeta><Vacio titulo={tc('conversaciones_pagina.det_error')} icono="alert" /></Tarjeta>
      ) : (
        <>
          <FilaKpi columnas={3}>
            <Kpi icono="chat" tono="dark" etiqueta={t('ficha_conv.mensajes')} valor={numero(conversacion.turns.length)} />
            <Kpi icono="truck" etiqueta={tc('conversaciones_pagina.seg_choferes')} valor={numero(deChofer)} sub={`${tc('conversaciones_pagina.seg_bot')}: ${numero(conversacion.turns.length - deChofer)}`} />
            <Kpi icono="clock" etiqueta={t('ficha_conv.ultima')} valor={fechaHoraMx(conversacion.actualizadaEn)} />
          </FilaKpi>
          <Tarjeta titulo={tc('conversaciones_pagina.det_historial')} clase="mt">
            {conversacion.turns.length === 0 ? <Vacio titulo={tc('conversaciones_pagina.det_vacio')} icono="wa" /> : (
              <ol className="bo-hilo">
                {conversacion.turns.map((x, i) => (
                  <li key={i} data-rol={x.role}>
                    <Insignia tono={x.role === 'user' ? 'gris' : 'dark'}>{x.role === 'user' ? tc('conversaciones_pagina.seg_choferes') : tc('conversaciones_pagina.seg_bot')}</Insignia>
                    <p>{x.content}</p>
                  </li>
                ))}
              </ol>
            )}
          </Tarjeta>
        </>
      )}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_agentes');
  return { title: t('conversaciones_pagina.det_titulo') };
}
