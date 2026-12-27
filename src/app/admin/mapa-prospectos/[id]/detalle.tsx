'use client';

// ═══════════════════════════════════════════════════════════════════════════
// LA FICHA DE UN PROSPECTO: todo lo que el mapa resume en un panel, aquí desglosado: decisor(es) con su fuente y confianza (0138),
// flota e historia (0140; lo que no se encontró se dice, nunca se infiere), los porcentajes con su criterio, el seguimiento (etapa,
// vendedor, nota, correo a la cola) y los mensajes con sus botones de envío reales. Nada se manda solo.
// ═══════════════════════════════════════════════════════════════════════════

import { useState, type ReactNode } from 'react';
import type { DetalleProspecto } from '@/lib/admin/prospectos-mapa-client';
import { esProspectoTerminal } from '@/lib/admin/prospectos-mapa-client';
import { fechaHoraMx, numero } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { rico } from '@/lib/i18n/rico';
import { nombreGiroTr } from '@/lib/i18n/rotulos_tr';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import { leerONull } from '@/lib/observability/leer_o_null';
import { Icono } from '../../../ui-proto/iconos';
import { Boton, BotonEnlace, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, SinDato, Tarjeta, Vacio, type TonoInsignia } from '../../../ui-proto/piezas';
import { nombreEtapa, tonoEtapa } from '../etapas';
import { hrefWa, hrefCorreo, mensajeWa, correoProspecto } from '../mensajes';
import { leerRespuestaMensaje } from '../respuesta_mensaje';
import { Seguimiento, type AccionesSeguimiento } from '../seguimiento';
import { AvisoPendiente, BarraPct, EnlaceCorreo } from '../tarjeta-prospecto';
import '../cerebro.css';

const CONFIANZA_TONO: Record<string, TonoInsignia> = { alta: 'ok', media: 'alerta', baja: 'gris' };
const confianzaLabel = (t: TSistema): Record<string, string> => ({ alta: t('mapa_prospectos_detalle.confianza_alta'), media: t('mapa_prospectos_detalle.confianza_media'), baja: t('mapa_prospectos_detalle.confianza_baja') });
const origenLabel = (t: TSistema): Record<string, string> => ({
  sitio_empresa: t('mapa_prospectos_detalle.origen_sitio_oficial'), linkedin: 'LinkedIn', directorio: t('mapa_prospectos_detalle.origen_directorio'),
  denue: 'DENUE', prensa: t('mapa_prospectos_detalle.origen_prensa'), inferido: t('mapa_prospectos_detalle.origen_inferido'), otro: t('mapa_prospectos_detalle.origen_otra'),
});

function Dato({ etiqueta, children }: { etiqueta: string; children: ReactNode }) {
  const { t } = useT('admin_sistema', admin_sistemaEs);
  const vacio = children === null || children === undefined || children === '';
  return <><dt>{etiqueta}</dt><dd>{vacio ? <SinDato texto={t('ven21.sin_dato')} /> : children}</dd></>;
}

export function Detalle({ p, acciones, vendedores = null }: {
  p: DetalleProspecto; acciones?: AccionesSeguimiento; vendedores?: ReadonlyArray<{ id: string; nombre: string }> | null;
}) {
  const { t, idioma } = useT('admin_sistema', admin_sistemaEs);
  const [afinando, setAfinando] = useState(false);
  const [datos, setDatos] = useState(p);
  const [avisoIa, setAvisoIa] = useState<{ texto: string; error: boolean } | null>(null);

  const tocar = (canal: 'whatsapp' | 'correo') => {
    void leerONull('ficha.toque_no_registrado', fetch('/api/admin/mapa-prospectos/toque', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: p.id, canal }),
    }));
  };

  const afinar = async () => {
    setAfinando(true);
    setAvisoIa(null);
    try {
      const r = await fetch('/api/admin/mapa-prospectos/mensaje', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id }),
      }).then((resp) => leerRespuestaMensaje(resp, t), () => ({ ok: false as const, error: t('mapa_prospectos_detalle.no_se_pudo_contactar_al_servidor') }));
      if (!r.ok) { setAvisoIa({ texto: r.error, error: true }); return; }
      if (r.aviso) setAvisoIa({ texto: r.aviso, error: false });
      setDatos((d) => ({ ...d, ...r.datos }));
    } finally {
      setAfinando(false);
    }
  };

  // La ficha SÍ trae los textos largos, así que se pasan explícitos (FE-16: sin ellos los href caerían a la plantilla determinista).
  const linkWa = hrefWa(datos, datos);
  const linkCorreo = hrefCorreo(datos, datos);
  const textoWa = datos.mensajeWaIa ?? mensajeWa(datos);
  const asuntoCorreo = datos.correoAsuntoIa ?? correoProspecto(datos).asunto;
  const cuerpoCorreo = datos.correoCuerpoIa ?? correoProspecto(datos).cuerpo;
  const resumen = [
    p.vacante ? t('mapa_prospectos_detalle.vacante_publicada', { vacante: p.vacante }) : null,
    nombreGiroTr(p.giro, t), p.ciudad ? `${p.ciudad}${p.entidad ? `, ${p.entidad}` : ''}` : null, p.tamano ? t('mapa_prospectos_detalle.personas_denue', { n: p.tamano }) : null,
  ].filter(Boolean).join(' · ');
  const pct = (n: number) => `${numero(n, idioma)} %`;
  const estimado = t('ven21.estimado');

  return (
    <div className="cer-ficha">
      <EncabezadoPagina titulo={p.empresa} sub={resumen} acciones={(
        <>
          <Insignia tono={tonoEtapa(datos.estado)}>{nombreEtapa(datos.estado, t)}</Insignia>
          <BotonEnlace href="/admin/mapa-prospectos?vista=cerebro" icono="brain">{t('mapa_prospectos.cerebro_de_ventas')}</BotonEnlace>
          <BotonEnlace href={`/admin/mapa-prospectos?vista=mapa&p=${encodeURIComponent(p.id)}`} icono="target">{t('ven21.ver_en_mapa')}</BotonEnlace>
        </>
      )} />
      <AvisoPendiente pendiente={p.pendiente} />
      {/* Los tres % son estimaciones deterministas, no mediciones: lo dice cada cifra. */}
      <FilaKpi>
        <Kpi icono="flag" tono="dark" etiqueta={t('mapa_prospectos_detalle.urgencia')} valor={pct(p.urgencia)} sub={estimado} />
        <Kpi icono="target" etiqueta={t('mapa_prospectos_detalle.cierre')} valor={pct(p.cierre)} sub={estimado} />
        <Kpi icono="list" etiqueta={t('mapa_prospectos_cerebro.datos_completos')} valor={pct(p.completitud)} sub={estimado} />
        <Kpi icono="clock" etiqueta={t('ven21.ultimo_contacto')} valor={p.ultimoToque ? fechaHoraMx(p.ultimoToque, idioma) : <SinDato texto={t('ven21.sin_contacto')} />} />
      </FilaKpi>

      <Rejilla cols={acciones ? 'g3' : 'g2'} clase="mt">
        <Tarjeta titulo={t('mapa_prospectos_detalle.ficha')}>
          <dl className="kv">
            <Dato etiqueta={t('mapa_prospectos_detalle.telefono')}>{p.telefono ? <a href={`tel:${p.telefono}`}>{p.telefono}</a> : null}</Dato>
            <Dato etiqueta={t('mapa_prospectos_detalle.correo')}>{p.correo ? <EnlaceCorreo correo={p.correo} /> : null}</Dato>
            <Dato etiqueta={t('mapa_prospectos_detalle.sitio')}>
              {p.sitio ? (
                <>
                  <a href={p.sitio.startsWith('http') ? p.sitio : `https://${p.sitio}`} target="_blank" rel="noreferrer">{p.sitio}</a>{' '}
                  <Insignia tono={p.sitioVerificado ? 'ok' : 'gris'}>{p.sitioVerificado ? t('mapa_prospectos.verificado') : t('mapa_prospectos_detalle.sin_verificar')}</Insignia>
                </>
              ) : null}
            </Dato>
            <Dato etiqueta={t('observabilidad.flota')}>{p.numUnidades !== null ? t('mapa_prospectos_cerebro.n_unidades', { n: numero(p.numUnidades, idioma) }) : null}</Dato>
            <Dato etiqueta={t('mapa_prospectos_detalle.viajes_mes_estimado')}>{p.viajesMesEstimado !== null ? `≈ ${numero(p.viajesMesEstimado, idioma)}` : null}</Dato>
            <Dato etiqueta={t('trust_safety.fuente')}>{p.fuenteCruda}</Dato>
            <Dato etiqueta={t('mapa_prospectos_detalle.registrado')}>{fechaHoraMx(p.creadoEn, idioma)}</Dato>
          </dl>
          {p.viajesMesEstimado !== null ? <p className="muted sm cer-otras">{t('mapa_prospectos_detalle.estimado_no_medido_unidades_18_viajes', { numero: numero(p.numUnidades ?? 0, idioma) })}</p> : null}
          {p.lat !== null ? (
            <p className="cer-otras"><a href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" className="btn btn-s btn-sm">{t('mapa_prospectos_calles.como_llegar')}</a></p>
          ) : null}
        </Tarjeta>

        <Tarjeta titulo={p.personas.length > 0 ? t(p.personas.length > 1 ? 'mapa_prospectos_detalle.decisores_investigados' : 'mapa_prospectos_detalle.decisor_investigado') : t('mapa_prospectos_detalle.decisor')}>
          {p.personas.length === 0 ? (p.contacto ? <p><b>{p.contacto}</b></p>
            : <Vacio titulo={t('mapa_prospectos_detalle.sin_decisor_confirmado')} sub={t('mapa_prospectos_detalle.ningun_agente_ha_encontrado_un_decisor')} icono="user" />) : null}
          {p.personas.map((per) => (
            <div key={per.id} className="cer-persona">
              <div className="row"><b className="sp">{per.nombre}</b><Insignia tono={CONFIANZA_TONO[per.confianza]}>{confianzaLabel(t)[per.confianza]}</Insignia></div>
              {per.puesto ? <span>{per.puesto}</span> : null}
              {per.telefono ? <a href={`tel:${per.telefono}`}>{per.telefono}</a> : null}
              {per.correo ? <EnlaceCorreo correo={per.correo} /> : null}
              {per.linkedin ? <a href={per.linkedin} target="_blank" rel="noreferrer">{t('mapa_prospectos_detalle.linkedin')}</a> : null}
              <span className="muted sm">{origenLabel(t)[per.origen] ?? per.origen}{per.evidencia ? `: ${per.evidencia}` : ''}</span>
            </div>
          ))}
        </Tarjeta>

        {acciones ? (
          <Tarjeta titulo={t('ven21.seguimiento')}>
            <Seguimiento p={datos} notas={datos.notas} vendedores={vendedores} acciones={acciones} alCambiar={(cambio) => setDatos((d) => ({ ...d, ...cambio }))} />
          </Tarjeta>
        ) : null}
      </Rejilla>

      <Rejilla cols="g2" clase="mt">
        <Tarjeta titulo={t('mapa_prospectos_detalle.de_investigacion_calculadas')}>
          <BarraPct etiqueta="ICP" pct={p.similitudIcpPct} />
          <p className="muted sm cer-explica">{t('mapa_prospectos_detalle.similitud_con_el_icp_giro_correcto')}</p>
          <BarraPct etiqueta={t('mapa_prospectos_detalle.necesid')} pct={p.necesidadPct} />
          <p className="muted sm">{t('mapa_prospectos_detalle.necesidad_vacante_de_liquidacion_cuadre_50')}</p>
        </Tarjeta>
        <Tarjeta titulo={t('mapa_prospectos_detalle.historia')}>
          {p.historia ? <p className="cer-texto">{p.historia}</p> : <SinDato texto={t('ven21.sin_dato')} />}
          {datos.notas ? <details className="cer-otras"><summary><b>{t('mapa_prospectos_detalle.notas_de_investigacion')}</b></summary><p className="cer-texto sm">{datos.notas}</p></details> : null}
        </Tarjeta>
      </Rejilla>

      <Tarjeta titulo={t('mapa_prospectos_detalle.mensajes')} clase="mt"
        accion={!esProspectoTerminal(datos.estado) ? (
          <Boton tam="sm" icono={datos.mensajesGeneradosEn ? 'refresh' : 'bolt'} onClick={() => void afinar()} disabled={afinando}>
            {afinando ? t('mapa_prospectos_detalle.redactando') : datos.mensajesGeneradosEn ? t('mapa_prospectos_detalle.redactar_de_nuevo_con_ia') : t('mapa_prospectos_detalle.redactar_con_ia')}
          </Boton>
        ) : undefined}>
        {avisoIa ? <p role="alert" className={avisoIa.error ? 'sm mb cer-error' : 'sm mb cer-aviso'}>{avisoIa.texto}</p> : null}
        {datos.mensajesGeneradosEn ? <p className="muted sm mb">{t('mapa_prospectos_detalle.ultima_redaccion_del_agente_experto')}{' '}{fechaHoraMx(datos.mensajesGeneradosEn, idioma)}</p> : null}
        <Rejilla cols="g2">
          <div className="cer-mensaje">
            <p><b>WhatsApp</b>{p.telefono ? ` · ${p.telefono}` : ''}</p>
            <p className="cer-texto">{textoWa}</p>
            {linkWa
              ? <a href={linkWa} target="_blank" rel="noreferrer" onClick={() => tocar('whatsapp')} className="btn btn-p"><Icono nombre="wa" />{t('mapa_prospectos_detalle.enviar_whatsapp')}</a>
              : <p className="muted sm">{t('mapa_prospectos_detalle.sin_telefono_no_se_puede_mandar')}</p>}
          </div>
          <div className="cer-mensaje">
            <p>{rico(t('mapa_prospectos_detalle.strong_correo_strong'), { strong: (c) => <b>{c}</b> })}{p.correo ? ` · ${p.correo}` : ''}</p>
            <p>{rico(t('mapa_prospectos_detalle.strong_asunto_strong'), { strong: (c) => <b>{c}</b> })}{' '}{asuntoCorreo}</p>
            <p className="cer-texto">{cuerpoCorreo}</p>
            {linkCorreo
              ? <a href={linkCorreo} onClick={() => tocar('correo')} className="btn btn-p"><Icono nombre="mail" />{t('mapa_prospectos_detalle.enviar_correo')}</a>
              : <p className="muted sm">{t('mapa_prospectos_detalle.sin_correo_no_se_puede_mandar')}</p>}
          </div>
        </Rejilla>
        <p className="muted sm mt">{t('mapa_prospectos_detalle.nada_se_manda_solo_los_botones')}</p>
      </Tarjeta>
    </div>
  );
}
