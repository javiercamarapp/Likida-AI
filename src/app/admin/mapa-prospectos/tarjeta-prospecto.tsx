'use client';

import Link from 'next/link';
import { esProspectoTerminal, type ProspectoMapa, type TextosProspecto } from '@/lib/admin/prospectos-mapa-client';
import { fechaHoraMx, numero } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';
import { nombreGiroTr } from '@/lib/i18n/rotulos_tr';
import { correoConFormaDeCorreo, hrefMailtoSeguro } from '@/lib/seguridad/forma_correo_publico';
import { Boton, Insignia, SinDato } from '../../ui-proto/piezas';
import { Progreso } from '../../ui-proto/graficas';
import { useNotificar } from '@/app/ui-proto/notificaciones';
import { nivelUrgencia, rotuloNivel } from './color';
import { nombreEtapa, tonoEtapa } from './etapas';
import { esperandoTextos, hrefCorreo, hrefWa, mensajeWa } from './mensajes';
import { BotonesEtapa, type AccionesSeguimiento } from './seguimiento';
import type { AvisoIa } from './usar-cartera';

/** Barra de % (urgencia, cierre, ICP, necesidad): el número siempre va escrito. */
export function BarraPct({ etiqueta, pct }: { etiqueta: string; pct: number }) {
  return (
    <div className="cer-pct">
      <span>{etiqueta}</span>
      <Progreso pct={pct} tinta etiqueta={etiqueta} />
      <b>{pct}%</b>
    </div>
  );
}

/**
 * F29: el correo de un prospecto puede venir del formulario público (lo escribe un anónimo). Solo es enlace si tiene forma de
 * correo y entonces va codificado (`hrefMailtoSeguro`): `a@b.com?bcc=otro%40x.com&body=…` ya no abre cabeceras en el cliente de
 * correo de quien hace clic. Si no la tiene, se ve como texto, sin enlace.
 */
export function EnlaceCorreo({ correo: crudo }: { correo: string }) {
  // Un espacio en los extremos (filas del censo, pegados) no debe quitarle el enlace a un correo legítimo.
  const correo = crudo.trim();
  const href = hrefMailtoSeguro(correo);
  return href ? <a href={href}>{correo}</a> : <span>{correo}</span>;
}

/** Lo que espera a una persona, con lo que tiene que hacer. */
export function AvisoPendiente({ pendiente }: { pendiente: ProspectoMapa['pendiente'] }) {
  const { t: tx } = useT('admin_sistema', admin_sistemaEs);
  if (!pendiente) return null;
  const clave = pendiente === 'cita' ? 'cita_por_confirmar' : 'por_revisar';
  return <p className="sm cer-aviso" role="note"><Insignia tono="alerta">{tx(`cer61.${clave}`)}</Insignia> {tx(`cer61.${clave}_nota`)}</p>;
}

/** El prospecto elegido, arriba de la lista: sus datos, sus porcentajes y todo lo que se puede hacer con él. */
export function TarjetaProspecto({ p, t, puntaje, vendedor, nuevo, afinando, onAfinar, onToque, avisoIa, acciones, alCambiarEtapa, alCerrar }: {
  p: ProspectoMapa;
  /** Los textos largos de ESTE prospecto (FE-16): llegan por su cuenta, poco después de que la tarjeta se pinta. `undefined` = todavía en camino. */
  t?: TextosProspecto;
  puntaje?: number;
  /** El nombre del vendedor; `null` = sin asignar; `undefined` = no se pudo leer la lista. */
  vendedor?: string | null;
  nuevo: boolean; afinando?: boolean; onAfinar?: (id: string) => void;
  onToque?: (id: string, canal: 'whatsapp' | 'correo') => void;
  /** Lo que el servidor dijo al pedir «Mensaje IA» (error o aviso de que no se guardó): se muestra, no se traga. */
  avisoIa?: AvisoIa | null;
  acciones?: AccionesSeguimiento;
  alCambiarEtapa?: (estado: string) => void;
  alCerrar?: () => void;
}) {
  const { t: tx, idioma } = useT('admin_sistema', admin_sistemaEs);
  const { notificar } = useNotificar();
  // El mensaje del agente experto MANDA sobre la plantilla: mientras no llegue, el botón no se abre. Abrirlo con la plantilla mandaría
  // el texto equivocado, firmado por Javier, y eso no se deshace.
  const esperando = esperandoTextos(p, t);
  // F29 y R3-6: se recorta UNA vez y todo lo de abajo usa el valor recortado; sin forma de correo se ve como texto y no hay botón de Correo.
  const correo = p.correo?.trim() || null;
  const correoSeguro = correoConFormaDeCorreo(correo);
  const nivel = nivelUrgencia(p);
  const etapa = nombreEtapa(p.estado, tx);
  const copiar = () => {
    const texto = t?.mensajeWaIa ?? mensajeWa(p);
    void (navigator.clipboard ? navigator.clipboard.writeText(texto) : Promise.reject(new Error('sin portapapeles'))).then(
      () => notificar({ tono: 'ok', mensaje: tx('ven21.mensaje_copiado') }), () => notificar({ tono: 'error', mensaje: tx('ven21.no_se_pudo_copiar') }));
  };
  return (
    <article className="cer-panel" data-nuevo={nuevo || undefined} data-urgencia={nivel}
      aria-label={tx('cer16.tarjeta_aria', { empresa: p.empresa, etapa, urgencia: rotuloNivel(nivel, tx) })}>
      <div className="row">
        <Link href={`/admin/mapa-prospectos/${p.id}`} className="cer-panel__nombre">{p.empresa}</Link>
        <Insignia tono={tonoEtapa(p.estado)}>{etapa}</Insignia>
        {alCerrar ? <Boton tam="sm" variante="g" icono="x" onClick={alCerrar} aria-label={tx('cer17.cerrar_ficha')} title={tx('cer17.cerrar_ficha')} /> : null}
      </div>
      <p className="muted sm">{[nombreGiroTr(p.giro, tx), p.ciudad, p.entidad].filter(Boolean).join(' · ')} {tx('mapa_prospectos_cerebro.datos', { completitud: p.completitud })}</p>
      <AvisoPendiente pendiente={p.pendiente} />
      <dl className="kv">
        <dt>{tx('ven21.puntaje')}</dt><dd>{tx('ven21.de_100', { n: puntaje ?? p.urgencia })}</dd>
        <dt>{tx('mapa_prospectos_detalle.urgencia')}</dt><dd>{rotuloNivel(nivel, tx)}</dd>
        <dt>{tx('ven21.unidades')}</dt><dd>{p.numUnidades === null ? <SinDato /> : numero(p.numUnidades, idioma)}</dd>
        <dt>{tx('ven21.empleados')}</dt><dd>{p.tamano ?? <SinDato />}</dd>
        <dt>{tx('cer17.filtro_vendedor')}</dt><dd>{vendedor === undefined ? <SinDato /> : vendedor ?? tx('cer17.sin_vendedor')}</dd>
        <dt>{tx('ven21.ultimo_contacto')}</dt><dd>{p.ultimoToque ? fechaHoraMx(p.ultimoToque, idioma) : <SinDato texto={tx('ven21.sin_contacto')} />}</dd>
        {p.contacto ? <><dt>{tx('mapa_prospectos_detalle.decisor')}</dt><dd>{p.contacto}</dd></> : null}
        {p.telefono ? <><dt>{tx('mapa_prospectos_detalle.telefono')}</dt><dd><a href={`tel:${p.telefono}`}>{p.telefono}</a></dd></> : null}
        {correo ? <><dt>{tx('ven21.correo')}</dt><dd><EnlaceCorreo correo={correo} /></dd></> : null}
      </dl>
      <div className="cer-pcts">
        <BarraPct etiqueta={tx('mapa_prospectos_detalle.urgencia')} pct={p.urgencia} />
        <BarraPct etiqueta={tx('mapa_prospectos_detalle.cierre')} pct={p.cierre} />
        <BarraPct etiqueta="ICP" pct={p.similitudIcpPct} />
        <BarraPct etiqueta={tx('mapa_prospectos_detalle.necesid')} pct={p.necesidadPct} />
      </div>
      {p.vacante ? <p className="muted sm"><b>{tx('mapa_prospectos_cerebro.vacante')}</b> {p.vacante}</p> : null}
      {t?.notas ? <p className="muted sm cer-panel__notas" title={t.notas}>{t.notas}</p> : null}
      {p.mensajesGeneradosEn ? <p className="muted sm">{tx('mapa_prospectos_cerebro.con_mensaje_del_agente_experto_listo')}</p> : null}
      <div className="row cer-panel__acciones">
        {acciones && alCambiarEtapa ? <BotonesEtapa p={p} acciones={acciones} alCambiar={alCambiarEtapa} soloAvanzar /> : null}
        {p.telefono ? (esperando
          ? <span aria-disabled className="btn btn-s btn-sm" title={tx('mapa_prospectos_cerebro.el_mensaje_que_redacto_el_agente')}>{tx('mapa_prospectos_cerebro.whatsapp')}</span>
          : <a href={hrefWa(p, t)!} target="_blank" rel="noreferrer" onClick={() => onToque?.(p.id, 'whatsapp')} className="btn btn-s btn-sm">{tx('mapa_prospectos_cerebro.whatsapp_2')}</a>
        ) : null}
        {correo && correoSeguro ? (esperando
          ? <span aria-disabled className="btn btn-s btn-sm" title={tx('mapa_prospectos_cerebro.el_correo_que_redacto_el_agente')}>{tx('mapa_prospectos_cerebro.correo')}</span>
          : <a href={hrefCorreo({ ...p, correo }, t)!} onClick={() => onToque?.(p.id, 'correo')} className="btn btn-s btn-sm">{tx('mapa_prospectos_cerebro.correo_2')}</a>
        ) : null}
        {!esperando ? <Boton tam="sm" onClick={copiar}>{tx('ven21.copiar_mensaje')}</Boton> : null}
        {onAfinar && !esProspectoTerminal(p.estado) && (p.telefono || correo) ? (
          <Boton tam="sm" icono={p.mensajesGeneradosEn ? 'refresh' : 'bolt'} title={tx('mapa_prospectos_cerebro.el_agente_experto_redacta_el_primer')} disabled={afinando} onClick={() => onAfinar(p.id)}>
            {afinando ? tx('mapa_prospectos_detalle.redactando') : tx('mapa_prospectos_cerebro.mensaje_ia')}
          </Boton>
        ) : null}
        {p.lat !== null ? (
          <a href={`https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" className="btn btn-s btn-sm">{tx('mapa_prospectos_calles.como_llegar')}</a>
        ) : null}
        <Link href={`/admin/mapa-prospectos/${p.id}`} className="btn btn-g btn-sm">{tx('ven21.ficha_completa')}</Link>
      </div>
      {avisoIa ? <p role="alert" className={avisoIa.error ? 'sm cer-error' : 'sm cer-aviso'}>{avisoIa.texto}</p> : null}
    </article>
  );
}
