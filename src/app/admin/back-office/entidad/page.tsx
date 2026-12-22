import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fechaHoraMx } from '@/lib/formato';
import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { candadoDeEntidad, leerEntidad } from '@/lib/backoffice/entidad';
import { EncabezadoPagina, Insignia, Rejilla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { CampoFecha, CampoTexto, FormaConAviso } from '../../bo/formas-compat';
import { PestanasBo } from '../../bo/piezas-bo';
import { accionGuardarEntidad } from './acciones';
import '../../bo/bo.css';

export const dynamic = 'force-dynamic';

export default async function EntidadPage() {
  const { t } = await getT('admin_backoffice');
  const { t: tb } = await getT('admin_bo');
  // La puerta de la PÁGINA, no solo la del layout.
  await requireSuperadmin();
  const idioma = (await idiomaActual()) === 'en' ? 'en' : 'es';
  const lectura = await leerEntidad();
  const candado = candadoDeEntidad(lectura);
  const e = lectura.estado === 'ok' ? lectura.dato : null;

  const estado: { texto: string; tono: TonoInsignia } = lectura.estado === 'no_disponible'
    ? { texto: t('bo.no_disponible'), tono: 'gris' }
    : lectura.estado === 'error'
      ? { texto: t('portada.no_se_pudo_leer'), tono: 'critico' }
      : candado === 'con_rfc'
        ? { texto: t('comun.ent_con_rfc'), tono: 'ok' }
        : { texto: t('comun.ent_sin_rfc'), tono: 'alerta' };

  // Con la entidad leída, la frase de arriba ya dice si falta el RFC: el aviso del candado solo queda cuando la tabla aún no existe.
  const aviso = candado === 'sin_rfc' && lectura.estado !== 'ok' ? { titulo: t('comun.candado_titulo'), texto: t('comun.candado_texto') }
    : candado === 'desconocido' ? { titulo: t('comun.entidad_ilegible_titulo'), texto: t('comun.entidad_ilegible_texto') }
      : null;

  const formulario = lectura.estado === 'no_disponible'
    ? <Vacio titulo={t('pul9.ent_sin_tabla')} icono="shield" />
    : lectura.estado === 'error'
      ? <Vacio titulo={t('portada.no_se_pudo_leer')} sub={t('comun.ent_err_leer')} icono="alert" />
      : (
        <>
          <FormaConAviso accion={accionGuardarEntidad} boton={t('comun.ent_guardar')} dos>
            <CampoTexto etiqueta={t('comun.ent_razon_social')} name="razonSocial" defaultValue={e?.razonSocial ?? ''} maxLength={200} autoComplete="off" />
            <CampoTexto etiqueta={t('comun.ent_rfc')} name="rfc" defaultValue={e?.rfc ?? ''} maxLength={13} autoComplete="off" ayuda={t('comun.ent_rfc_ayuda')} />
            <CampoTexto etiqueta={t('comun.ent_regimen')} name="regimenFiscal" defaultValue={e?.regimenFiscal ?? ''} maxLength={80} autoComplete="off" ayuda={t('comun.ent_regimen_ayuda')} />
            <CampoTexto etiqueta={t('comun.ent_cp')} name="domicilioFiscalCp" defaultValue={e?.domicilioFiscalCp ?? ''} maxLength={5} inputMode="numeric" autoComplete="off" />
            <CampoFecha etiqueta={t('comun.ent_constituida')} name="constituidaEl" defaultValue={e?.constituidaEl ?? ''} />
          </FormaConAviso>
          {lectura.estado === 'ok' && lectura.dato?.actualizadaEn
            ? <p className="muted sm mt">{t('comun.ent_actualizada', { cuando: fechaHoraMx(lectura.dato.actualizadaEn, idioma) })}</p>
            : null}
        </>
      );

  // Qué se destraba con el RFC propio: con RFC, esas piezas dejan de decir «no evaluable»; sin él, se dice y no se rellena nada.
  const bloqueadas = ['comun.ent_d_contabilidad', 'comun.ent_d_diot', 'comun.ent_d_cfdi', 'comun.ent_d_deducible'] as const;
  const destraba = (
    <ul className="bo-lista">
      {bloqueadas.map((clave) => (
        <li key={clave}>
          <b>{t(clave)}</b>
          <Insignia tono={candado === 'con_rfc' ? 'ok' : candado === 'sin_rfc' ? 'alerta' : 'gris'}>
            {candado === 'con_rfc' ? t('comun.ent_d_evaluable') : candado === 'sin_rfc' ? t('portada.v_no_evaluable') : t('bo.no_disponible')}
          </Insignia>
        </li>
      ))}
    </ul>
  );

  const apoyo = lectura.estado !== 'ok' ? t('comun.ent_apoyo')
    : candado === 'con_rfc' ? t('din4f.df_con_rfc', { rfc: e?.rfc ?? '', razon: e?.razonSocial ?? '—' })
      : t('din4f.df_sin_rfc', { n: bloqueadas.length });

  return (
    <>
      <EncabezadoPagina titulo={t('pul9.h_contabilidad')} sub={apoyo} />
      <PestanasBo grupo="contabilidad" activa="/admin/back-office/entidad" t={tb} />
      {aviso ? <div className="card soft mb" role="status"><div className="card-b"><Insignia tono="alerta">{aviso.titulo}</Insignia> <span className="muted">{aviso.texto}</span></div></div> : null}
      <Rejilla cols="g21">
        <Tarjeta titulo={t('comun.ent_datos')} accion={<Insignia tono={estado.tono}>{estado.texto}</Insignia>}>
          <p className="muted mb">{t('comun.ent_datos_desc')}</p>
          {formulario}
        </Tarjeta>
        <Tarjeta titulo={t('comun.ent_destraba')}>
          <p className="muted">{t('comun.ent_destraba_desc')}</p>
          {destraba}
        </Tarjeta>
      </Rejilla>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: `${t('din4f.df_titulo')} · ${t('bo.nombre')}` };
}
