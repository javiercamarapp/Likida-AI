import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fechaHoraMx } from '@/lib/formato';
import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { cobradoDelMesAnterior, leerVistaCierre } from '@/lib/backoffice/cierre';
import { armarUpdateInversionistas, leerUpdateInversionistas } from '@/lib/backoffice/reporte';
import { desplazarMes, esPeriodo, etiquetaMes, mesDeMx } from '@/lib/backoffice/periodo';
import { BotonEnlace, EncabezadoPagina, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { FormaConAviso } from '../bo/formas-compat';
import { DocumentoMd } from '../bo/documento-md';
import { Descarga, PestanasBo } from '../bo/piezas-bo';
import { accionGuardarUpdate } from './cierre/acciones';
import { SelectorMes } from './selector-mes';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

/**
 * Reportes · Update a inversionistas: el borrador del mes, armado con las cifras del cierre. Solo se ofrece si CADA cifra del texto existe
 * (nunca un hueco relleno), se descarga en Markdown y jamás se envía desde aquí. El tablero de áreas vive en Cierre mensual.
 */
export default async function BackOfficePage({ searchParams }: { searchParams?: Promise<{ mes?: string }> } = {}) {
  // La puerta de la PÁGINA, no solo la del layout: lo que se lee aquí cruza todas las flotas con service role.
  await requireSuperadmin();
  const { t } = await getT('admin_backoffice');
  const { t: tb } = await getT('admin_bo');
  const idioma = (await idiomaActual()) === 'en' ? 'en' : 'es';
  const mes = ((await searchParams) ?? {}).mes;
  const mesEnCurso = mesDeMx();
  const periodo = esPeriodo(mes) && mes <= mesEnCurso ? mes : desplazarMes(mesEnCurso, -1);

  const [vista, cobradoAnterior, update] = await Promise.all([leerVistaCierre(periodo), cobradoDelMesAnterior(periodo), leerUpdateInversionistas(periodo)]);
  const borrador = armarUpdateInversionistas(vista.cierre, t, { idioma, cobradoMesAnteriorCent: cobradoAnterior });
  const guardado = update.estado === 'ok' ? update.dato : null;
  const conCierre = vista.guardado.estado === 'ok' && vista.guardado.dato !== null;

  return (
    <>
      <EncabezadoPagina
        titulo={tb('rep.titulo')} sub={tb('rep.sub_update', { mes: etiquetaMes(periodo, idioma) })}
        acciones={(
          <>
            <SelectorMes t={t} base="/admin/back-office" param="mes" periodo={periodo} tope={mesEnCurso} completo />
            {borrador.ok ? <Descarga archivo={`update-${periodo.slice(0, 7)}.md`} contenido={borrador.markdown} tipo="text/markdown">{t('reporte.descargar')}</Descarga> : null}
          </>
        )}
      />
      <PestanasBo grupo="reportes" activa="/admin/back-office" t={tb} />
      <Tarjeta titulo={t('reporte.seccion')}>
        {borrador.ok ? (
          <>
            <DocumentoMd markdown={borrador.markdown} etiqueta={t('reporte.seccion')} />
            <p className="muted sm mb">
              {guardado ? t('reporte.guardado_el', { cuando: fechaHoraMx(guardado.actualizadoEn, idioma) }) : t('reporte.sin_guardar')} {t('reporte.nunca_se_envia')}
            </p>
            {conCierre ? (
              <FormaConAviso accion={accionGuardarUpdate} boton={t('reporte.guardar')}><input type="hidden" name="periodo" value={periodo} /></FormaConAviso>
            ) : <p className="muted">{t('reporte.requiere_borrador')}</p>}
          </>
        ) : (
          <>
            <Vacio titulo={t('reporte.no_se_ofrece')} sub={t('reporte.no_se_ofrece_texto', { cifras: borrador.fuera.join(', ') })} icono="doc" />
            <p className="row"><BotonEnlace href={`/admin/back-office/cierre?mes=${periodo}`} icono="chartbar">{tb('rep.ir_cierre')}</BotonEnlace></p>
          </>
        )}
      </Tarjeta>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.inversionistas') };
}
