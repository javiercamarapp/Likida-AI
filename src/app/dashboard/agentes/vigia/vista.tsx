import { Clock, History, Mail } from 'lucide-react';
import { esperaCorta, numero, fechaHoraMx } from '@/lib/formato';
import type { DatosTablero } from '@/lib/likida/vigia/repo';
import { Bloque } from '../../bloque';
import {
  FormaConfig, FormaAlta, FormaDirector, FormaServicio, AccionesContacto, type AccionVigia,
} from './controles';
import {
  BotonEnlace, Chip as ChipV2, Disclosure, EsqBloque, Icono, PantallaAgente, Tarjeta, VacioAgente,
} from '@/app/dashboard/agentes/piezas';
import { TR_ES, type TrAgentes, type TAgentes } from '../i18n-agentes';
import { getT } from '@/lib/i18n/servidor';

export interface AccionesVigia {
  config: AccionVigia;
  alta: AccionVigia;
  contacto: AccionVigia;
  /** 0673: alta, corrección y baja de un director de la lista de avisos (solo el dueño). */
  director: AccionVigia;
  /** 0798: alta, corrección y baja de una persona de «servicio al cliente» (solo el dueño). */
  servicio?: AccionVigia;
}

/** Una espera: el formato vive en `lib/formato.ts` (desde dos días, en días). */
export const duracion = esperaCorta;

const NOMBRE_INTENCION = (tx: TAgentes): Record<string, string> => ({
  ubicacion: tx('vigia.vista.donde_va_su_viaje'), eta: tx('vigia.vista.a_que_hora_llega'), documentos: tx('vigia.vista.ni_documentos'), factura_pod: tx('vigia.vista.ni_factura_pod'),
  queja: tx('vigia.vista.ni_queja'), pide_humano: tx('vigia.vista.pide_hablar_con_una_persona'), saludo: tx('vigia.vista.ni_saludo'), otro: tx('vigia.vista.otro_no_se_entendio'),
});

const NOMBRE_EVENTO = (tx: TAgentes): Record<string, string> => ({
  entrante: tx('vigia.vista.llego_un_mensaje'), borrador: tx('vigia.vista.el_vigia_redacto_una_respuesta'), aprobado: tx('vigia.vista.un_gerente_aprobo_una_respuesta'), rechazado: tx('vigia.vista.un_gerente_descarto_una_respuesta'),
  enviado: tx('vigia.vista.se_envio_una_respuesta'), autoenviado: tx('vigia.vista.se_envio_una_respuesta_sola'), fallo_envio: tx('vigia.vista.fallo_un_envio'), tomada: tx('vigia.vista.un_gerente_tomo_el_hilo'),
  devuelta: tx('vigia.vista.el_hilo_volvio_al_vigia'), cerrada: tx('vigia.vista.se_cerro_una_conversacion'), molestia: tx('vigia.vista.se_detecto_molestia'), sin_respuesta: tx('vigia.vista.ev_sin_respuesta'),
  escalada: tx('vigia.vista.ev_escalada'), sin_destinatario: tx('vigia.vista.no_habia_a_quien_avisar'), optout: tx('vigia.vista.un_cliente_pidio_su_baja'), alta: tx('vigia.vista.se_autorizo_un_contacto'),
  baja_manual: tx('vigia.vista.se_dio_de_baja_un'), suprimido: tx('vigia.vista.se_suprimieron_los_datos_de'), spam: tx('vigia.vista.se_detecto_spam'),
  sin_dato: tx('vigia.vista.faltaba_un_dato_real_se'), inyeccion: tx('vigia.vista.ev_inyeccion'), otro_cliente: tx('vigia.vista.pregunto_por_un_folio_que'),
  adjunto_enviado: tx('vigia.vista.se_envio_el_archivo_adjunto'), adjunto_pendiente: tx('vigia.vista.el_archivo_no_salio_la'),
  adjunto_fallo: tx('vigia.vista.no_se_pudo_mandar_el'),
  correo_enviado: tx('vigia.vista.se_mando_el_aviso_de'),
  correo_fallo: tx('vigia.vista.no_se_pudo_mandar_el_2'),
});

/** El estado de un correo de respaldo, en palabras de la flota (la falta de configuración se dice tal cual: nada falla en silencio). */
export const TEXTO_ESTADO_CORREO = (tx: TAgentes): Record<string, string> => ({
  enviando: tx('vigia.vista.est_enviando'),
  enviado: tx('vigia.vista.est_enviado'),
  sin_configurar: tx('vigia.vista.no_se_pudo_mandar_por'),
  rechazado: tx('vigia.vista.el_proveedor_de_correo_lo'),
  red: tx('vigia.vista.no_se_pudo_mandar_por_2'),
});

/** Los ajustes del agente (`?ajustes=1`): encendido y plazos, clientes autorizados, a quién avisa, correos y bitácora. Lo diario es la Bandeja. */
export function VistaAgenteVigia({ pestanas, datos, puedeAdministrar, acciones, sufijo = '', standby = false, tr = TR_ES }: {
  /** Las pestañas de la ficha, ya filtradas por rol y perfil en el servidor. */
  pestanas?: React.ReactNode;
  datos: Promise<DatosTablero>;
  /** T-A4-32: perfil cinco_agentes → se ocultan los controles stand-by (autoenvío). Sin perfil: idéntico a hoy. */
  standby?: boolean;
  sufijo?: string;
  /** Solo el dueño configura, autoriza contactos y ejerce ARCO. */
  puedeAdministrar: boolean;
  acciones: AccionesVigia; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  return (
    <PantallaAgente pestanas={pestanas} titulo={tx('vigia.vista.servicio_al_cliente')} apoyo={tx('ag.vg.ajustes_apoyo')}
      acciones={<BotonEnlace tamano="sm" href={`/dashboard/agentes/vigia/bandeja${sufijo}`}>{tx('ag.vg.volver_bandeja')}</BotonEnlace>}>
      <Bloque mensaje={tx('vigia.vista.no_se_pudo_leer_la_2')} esqueleto={<EsqBloque />}>
        <BloqueConfiguracion datos={datos} puedeAdministrar={puedeAdministrar} acciones={acciones} standby={standby} />
      </Bloque>
      <Bloque mensaje={tx('vigia.vista.no_se_pudieron_leer_los_2')} esqueleto={<EsqBloque />}>
        <BloqueContactos datos={datos} puedeAdministrar={puedeAdministrar} acciones={acciones} />
      </Bloque>
      <Bloque mensaje={tx('vigia.vista.no_se_pudo_leer_la_4')} esqueleto={<EsqBloque />}>
        <BloqueDirectores datos={datos} puedeAdministrar={puedeAdministrar} acciones={acciones} />
      </Bloque>
      <Bloque mensaje={tx('vigia.vista.no_se_pudo_leer_la_5')} esqueleto={<EsqBloque />}>
        <BloqueServicio datos={datos} puedeAdministrar={puedeAdministrar} acciones={acciones} />
      </Bloque>
      <Bloque mensaje={tx('vigia.vista.no_se_pudieron_leer_los')} esqueleto={<EsqBloque />}>
        <BloqueCorreos datos={datos} />
      </Bloque>
      <Bloque mensaje={tx('vigia.vista.no_se_pudo_leer_la')} esqueleto={<EsqBloque />}>
        <BloqueBitacora datos={datos} />
      </Bloque>
    </PantallaAgente>
  );
}

function Chip({ children, tono }: { children: React.ReactNode; tono?: 'warn' | 'bad' | 'ok' }) {
  return <ChipV2 tono={tono ?? 'neutral'} tamano="estado">{children}</ChipV2>;
}

/** Lo que hay que saber antes de aprobar una respuesta: intención, riesgo, señales raras y el archivo que saldría con ella. */
export function SenalesBorrador({ m, standby, tr }: { m: DatosTablero['pendientes'][number]; standby: boolean; tr: TrAgentes }) {
  const { t: tx } = tr;
  return (
    <div className="row">
      {m.intencion && <Chip>{NOMBRE_INTENCION(tx)[m.intencion] ?? m.intencion}</Chip>}
      {m.riesgo && <Chip tono={m.riesgo === 'alto' ? 'bad' : m.riesgo === 'medio' ? 'warn' : 'ok'}>{tx('vigia.vista.riesgo', { riesgo: m.riesgo })}</Chip>}
      {m.senales.includes('inyeccion') && <Chip tono="bad">{tx('vigia.vista.mensaje_con_instrucciones_raras')}</Chip>}
      {m.senales.includes('folio_ajeno') && <Chip tono="warn">{tx('vigia.vista.pregunto_por_un_folio_que')}</Chip>}
      {!standby && m.adjuntos.length > 0 && <Chip>{tx('vigia.vista.adjuntara', { v0: m.adjuntos.join(', ') })}</Chip>}
      <span className="muted sm ag-fin">{fechaHoraMx(m.creadoEn, tr.idioma)}</span>
    </div>
  );
}

export async function BloqueConfiguracion({ datos: p, puedeAdministrar, acciones, standby = false }: { datos: Promise<DatosTablero>; puedeAdministrar: boolean; acciones: AccionesVigia; standby?: boolean }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { config } = await p;
  return (
    <div id="vg-config">
    <Tarjeta titulo={tx('vigia.vista.configuracion_y_sla')} info="vigia.configuracion">
      {puedeAdministrar ? (
        <FormaConfig accion={acciones.config} valores={config} standby={standby} />
      ) : (
        <ul className="ag-puntos">
          <li>{tx('vigia.vista.vigia', { v0: config.habilitado ? 'encendido' : 'apagado' })}</li>
          {(!standby || config.modoAprobacion === 'directo') && <li>{tx('vigia.vista.modo', { v0: config.modoAprobacion === 'siempre' ? 'siempre aprobar' : config.modoAprobacion === 'directo' ? tx('rest.contestar_directo_y_derivar') : 'autoenviar solo bajo riesgo ya validado' })}</li>}
          <li>{tx('vigia.vista.sla_de_respuesta_min_dueno', { slaRespuestaMin: numero(config.slaRespuestaMin), v1: numero(config.slaRespuestaMin + config.escalarNivel2Min), v2: numero(Math.min(config.slaRespuestaMin, config.slaCriticoMin)) })}</li>
          <li>{tx('vigia.vista.retencion_dias', { retencionDias: numero(config.retencionDias) })}</li>
          <li className="muted">{tx('vigia.vista.solo_el_dueno_de_la')}</li>
        </ul>
      )}
    </Tarjeta>
    </div>
  );
}

export async function BloqueBitacora({ datos: p }: { datos: Promise<DatosTablero> }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { eventos } = await p;
  return (
    <Tarjeta titulo={tx('vigia.vista.bitacora')} info="vigia.bitacora">
      {eventos.length === 0 ? (
        <VacioAgente icono={History} titulo={tx('vigia.vista.aun_sin_actividad')}>{tx('vigia.vista.aun_sin_actividad_2')}</VacioAgente>
      ) : (
      <div className="ag-pila">
        <p className="ag-nota">{tx('vigia.vista.lo_ultimo_que_hizo_el')}</p>
        <ul className="ag-lista">
          {eventos.map((e) => (
            <li key={e.id} className="row ag-nota">
              <Icono icono={Clock} tam={14} />
              <div>
                <span>{NOMBRE_EVENTO(tx)[e.tipo] ?? e.tipo}{e.nivel ? tx('vigia.vista.nivel_n', { nivel: e.nivel }) : ''}</span>
                <span className="ag-micro ag-sub">{fechaHoraMx(e.creadoEn, tr.idioma)}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
      )}
    </Tarjeta>
  );
}

export async function BloqueContactos({ datos: p, puedeAdministrar, acciones }: { datos: Promise<DatosTablero>; puedeAdministrar: boolean; acciones: AccionesVigia }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const d = await p;
  return (
    <Tarjeta titulo={tx('vigia.vista.clientes_autorizados')} info="vigia.clientes_autorizados">
      <div className="ag-pila">
        <p className="ag-nota">
          {tx('vigia.vista.solo_estos_numeros_reciben_atencion')}
        </p>
        {d.contactos.length === 0 ? (
          <p className="ag-nota">{tx('vigia.vista.todavia_no_autorizas_a_ningun')}</p>
        ) : (
          <ul className="ag-lista">
            {d.contactos.map((c) => (
              <li key={c.id} className="row ag-nota">
                <strong>{c.clienteNombre ?? tx('vigia.vista.cliente')}</strong>
                <span>{c.nombre ?? tx('vigia.vista.sin_nombre')} · …{c.telefonoTerminacion}</span>
                <Chip tono={c.estado === 'activo' ? 'ok' : 'warn'}>{c.estado === 'activo' ? tx('vigia.vista.activo') : c.estado === 'pendiente' ? tx('vigia.vista.por_confirmar') : tx('vigia.vista.dado_de_baja')}</Chip>
                {c.consentimientoEn && <span className="ag-micro">{tx('vigia.vista.consentimiento', { consentimientoEn: fechaHoraMx(c.consentimientoEn, tr.idioma) })}</span>}
                {puedeAdministrar && <span className="ag-fin"><AccionesContacto accion={acciones.contacto} id={c.id} activo={c.estado === 'activo' || c.estado === 'pendiente'} /></span>}
              </li>
            ))}
          </ul>
        )}
        {puedeAdministrar ? (
          <Disclosure titulo={tx('vigia.vista.autorizar_a_un_cliente')} variante="linea" abierto={d.contactos.length === 0}>
            {d.clientes.length === 0
              ? <p className="ag-nota">{tx('vigia.vista.primero_da_de_alta_al')}</p>
              : <FormaAlta accion={acciones.alta} clientes={d.clientes} gerentes={d.gerentes} />}
          </Disclosure>
        ) : (
          <p className="ag-micro">{tx('vigia.vista.solo_el_dueno_de_la_2')}</p>
        )}
      </div>
    </Tarjeta>
  );
}

const NOMBRE_NIVEL = (tx: TAgentes): Record<number, string> => ({ 1: tx('vigia.vista.nivel_1'), 2: tx('vigia.vista.nivel_2_director_o_dueno') });

/** 0673: a quién avisa el Vigía en cada nivel. Solo el dueño la edita; el resto la ve. */
export async function BloqueDirectores({ datos: p, puedeAdministrar, acciones }: { datos: Promise<DatosTablero>; puedeAdministrar: boolean; acciones: AccionesVigia }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const d = await p;
  return (
    <Tarjeta titulo={tx('vigia.vista.a_quien_avisa_el_vigia')} info="vigia.directores">
      <div className="ag-pila">
        <p className="ag-nota">
          {tx('vigia.vista.cuando_un_cliente_espera_de', { v0: ' ', v1: d.config.respaldoCorreo
            ? tx('vigia.vista.el_respaldo_por_correo_esta')
            : tx('vigia.vista.el_respaldo_por_correo_esta_2'), v2: ' ' })}
        </p>
        {[1, 2].map((nivel) => {
          const lista = (d.directores ?? []).filter((x) => x.nivel === nivel);
          return (
            <div key={nivel} className="ag-pila--s">
              <p className="ag-rotulo">{NOMBRE_NIVEL(tx)[nivel]}</p>
              {lista.length === 0 ? (
                <p className="ag-nota">{tx('vigia.vista.nadie_en_la_lista_se')}</p>
              ) : (
                <ul className="ag-lista">
                  {lista.map((x) => (
                    <li key={x.id} className="ag-bloque">
                      {!d.config.respaldoCorreo && !x.telefono && x.correo && (
                        <p role="alert" className="ag-nota" data-tono="bad">
                          {tx('vigia.vista.solo_tiene_correo_y_el', { nombre: x.nombre })}
                        </p>
                      )}
                      {puedeAdministrar ? (
                        <FormaDirector accion={acciones.director} director={x} />
                      ) : (
                        <div className="row">
                          <strong>{x.nombre}</strong>
                          {x.telefono && <Chip>{tx('vigia.vista.whatsapp', { v0: x.telefono.slice(-4) })}</Chip>}
                          {x.correo && <Chip>{tx('vigia.vista.correo')}</Chip>}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        {puedeAdministrar ? (
          <Disclosure titulo={tx('vigia.vista.agregar_a_la_lista')} variante="linea">
            <FormaDirector accion={acciones.director} />
          </Disclosure>
        ) : (
          <p className="ag-micro">{tx('vigia.vista.solo_el_dueno_de_la_3')}</p>
        )}
      </div>
    </Tarjeta>
  );
}

/**
 * 0798: «A quién avisa cuando no hay dato». Las personas de servicio al cliente a quienes el Vigía avisa primero cuando no tiene el dato
 * que el cliente pide (p. ej. la caja de una unidad). Solo el dueño la edita; quien solo mira ve el teléfono enmascarado y ningún correo.
 */
export async function BloqueServicio({ datos: p, puedeAdministrar, acciones }: { datos: Promise<DatosTablero>; puedeAdministrar: boolean; acciones: AccionesVigia }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const d = await p;
  const lista = d.servicio ?? [];
  const nombreCliente = new Map(d.clientes.map((c) => [c.id, c.nombre]));
  const accion = acciones.servicio;
  return (
    <Tarjeta titulo={tx('vigia.vista.a_quien_avisa_cuando_no')} info="vigia.servicio">
      <div className="ag-pila">
        <p className="ag-nota">
          {tx('vigia.vista.cuando_un_cliente_pregunta_algo', { v0: ' ' })}
        </p>
        {lista.length === 0 ? (
          <p className="ag-nota">{tx('vigia.vista.nadie_en_la_lista_se')}</p>
        ) : (
          <ul className="ag-lista">
            {lista.map((x) => (
              <li key={x.id} className="ag-bloque">
                {puedeAdministrar && accion ? (
                  <FormaServicio accion={accion} contacto={x} clientes={d.clientes} />
                ) : (
                  <div className="row">
                    <strong>{x.nombre}</strong>
                    <Chip>{x.clienteId ? (nombreCliente.get(x.clienteId) ?? tx('vigia.vista.un_cliente')) : tx('vigia.vista.todos_los_clientes')}</Chip>
                    {x.telefono && <Chip>{tx('vigia.vista.whatsapp', { v0: x.telefono.slice(-4) })}</Chip>}
                    {x.correo && <Chip>{tx('vigia.vista.correo')}</Chip>}
                    {!x.activo && <Chip>{tx('vigia.vista.pausado')}</Chip>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {puedeAdministrar && accion ? (
          <Disclosure titulo={tx('vigia.vista.agregar_a_servicio_al_cliente')} variante="linea">
            <FormaServicio accion={accion} clientes={d.clientes} />
          </Disclosure>
        ) : (
          <p className="ag-micro">{tx('vigia.vista.solo_el_dueno_de_la_3')}</p>
        )}
      </div>
    </Tarjeta>
  );
}

/** 0674: los últimos avisos mandados por correo como respaldo y su resultado. */
export async function BloqueCorreos({ datos: p }: { datos: Promise<DatosTablero> }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { correos = [] } = await p;
  return (
    <Tarjeta titulo={tx('vigia.vista.avisos_por_correo_respaldo')} info="vigia.correos">
      {correos.length === 0 ? (
        <VacioAgente icono={Mail} titulo={tx('vigia.vista.ningun_aviso_por_correo')}>{tx('vigia.vista.ningun_aviso_ha_necesitado_el')}</VacioAgente>
      ) : (
      <div className="ag-pila">
        <p className="ag-nota">
          {tx('vigia.vista.los_ultimos_avisos_que_se')}
        </p>
        <ul className="ag-lista">
          {correos.map((c) => (
            <li key={c.id} className="row ag-nota">
              <Chip tono={c.estado === 'enviado' ? 'ok' : c.estado === 'enviando' ? undefined : 'bad'}>{TEXTO_ESTADO_CORREO(tx)[c.estado] ?? c.estado}</Chip>
              <span>{tx('vigia.vista.nivel', { nivel: c.nivel })}</span>
              <span className="ag-micro ag-fin">{fechaHoraMx(c.creadoEn, tr.idioma)}</span>
            </li>
          ))}
        </ul>
      </div>
      )}
    </Tarjeta>
  );
}

