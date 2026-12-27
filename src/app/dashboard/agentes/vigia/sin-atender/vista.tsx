import { fechaHoraMx, numero } from '@/lib/formato';
import type { ResultadoSinAtender } from '@/lib/likida/vigia/sin_atender_aviso/motor';
import type { DestinatarioResumen } from '@/lib/likida/vigia/sin_atender_aviso/destinatarios';
import {
  Aviso, LineaEstado, Tarjeta, TiraCifras,
} from '@/app/dashboard/agentes/piezas';
import type { InfoClave } from '@/app/ui-proto/info';
import type { ConfigGuardadaSinAtender } from '@/lib/likida/vigia/sin_atender_aviso/motor';
import { FormaRevision, type AccionEnviar, type AccionRevisar } from './formas';
import { FormaConfiguracion, type AccionGuardarConfig } from './configuracion';
import { CajonConfiguracionSinAtender } from './cajon-config';
import { textoHorario } from './texto_horario';
import { TablaSinAtender, duracion } from './tabla';
import { type TAgentes, type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { rico as ricoT } from '@/lib/i18n/rico';

function Seccion({ titulo, info, children }: { id?: string; titulo: string; info: InfoClave; children: React.ReactNode }) {
  return (
    <Tarjeta titulo={titulo} info={info}>
      <div className="ag-pila">{children}</div>
    </Tarjeta>
  );
}

const origenTr = (tx: TAgentes = TR_ES.t) => ({ servicio: tx('vigia.vista.servicio_al_cliente'), nivel1: 'Nivel 1', nivel2: tx('rest.nivel_2_solo_si_hay_una') } as const);

export function VistaSinAtender({ sufijo, error, resultado, gruposRevisados, gruposOmitidos, destinatarios, correoEncendido, puedeEnviar, flota, guardada, configLeida, acciones, tr = TR_ES }: {
  sufijo: string;
  /** Si no se pudo leer, el motivo en palabras llanas: no se enseña un vacío que parezca «todo atendido». */
  error: string | null;
  resultado: ResultadoSinAtender | null;
  gruposRevisados: number;
  gruposOmitidos: number;
  destinatarios: readonly DestinatarioResumen[];
  correoEncendido: boolean;
  puedeEnviar: boolean;
  flota?: string;
  /** Lo que la flota dejó guardado (todo apagado si no hay nada). */
  guardada: ConfigGuardadaSinAtender;
  /** false = no se pudo leer lo guardado. */
  configLeida: boolean;
  acciones: { revisar: AccionRevisar; enviar: AccionEnviar; guardar: AccionGuardarConfig }; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const r = resultado?.resumen;
  const horario = textoHorario(guardada.horarioAtencion);
  return (
    <div className="stack">
      <div className="row">
        <LineaEstado>{ricoT(tx('rest.esta_lista_sale_de_los_chats'), { e0: (c) => <a className="ag-enlace" href={`/dashboard/agentes/vigia/historial${sufijo}`}>{c}</a> })}</LineaEstado>
        {puedeEnviar && error === null && (
          <span className="ag-fin">
            <CajonConfiguracionSinAtender disparador={tx('f26d8.sin_atender.configuracion')} titulo={tx('rest.configuracion_de_tu_flota')}>
              <FormaConfiguracion guardar={acciones.guardar} flota={flota} guardada={guardada} configLeida={configLeida} />
            </CajonConfiguracionSinAtender>
          </span>
        )}
      </div>
      {error !== null ? <Aviso tono="error">{error}</Aviso> : null}
      {/* Solo con lectura real: sin ella no se pinta ninguna cifra (nunca un cero que parezca «todo atendido»). */}
      {error === null && r && (r.alertas > 0 || gruposRevisados > 0) ? (
        <TiraCifras etiqueta={tx('rest.sin_atender')} items={[
          { placa: 'alert', etiqueta: tx('rest.sin_atender'), valor: numero(r.alertas) },
          { placa: 'flag', etiqueta: tx('f26d.sin_atender.prioridad_alta'), valor: numero(r.altas) },
          { placa: 'clock', etiqueta: tx('f26d.sin_atender.mas_antigua'), valor: r.masAntiguaMin !== null ? duracion(r.masAntiguaMin) : null },
          { placa: 'users', etiqueta: tx('f26d.sin_atender.grupos_revisados'), valor: numero(gruposRevisados), nota: gruposOmitidos > 0 ? tx('rest.quedaron_fuera_grupos_por_el_tope', { numero: numero(gruposOmitidos) }) : undefined },
        ]} />
      ) : null}
      {error === null && (
        <>
          <Seccion id="sin-atender-lista" titulo={tx('rest.sin_atender')} info="vigia_sin_atender.lista">
            {r && (
              <p className="ag-nota">{tx('rest.grupos_revisados_conversaciones_sin_atender_de', { numero: numero(gruposRevisados), numero2: numero(r.alertas), numero3: numero(r.altas) })}{r.masAntiguaMin !== null ? tx('rest.la_mas_antigua_lleva', { duracion: duracion(r.masAntiguaMin) }) : ''}{tx('rest.revision_de', { fechaHoraMx: fechaHoraMx(resultado?.ahoraEn) })}{gruposOmitidos > 0 ? tx('rest.quedaron_fuera_grupos_por_el_tope', { numero: numero(gruposOmitidos) }) : ''}
              </p>
            )}
            {(r?.chatsSinEquipo ?? 0) > 0 && (
              <p className="ag-nota" role="note">
                {numero(r?.chatsSinEquipo ?? 0)} {r?.chatsSinEquipo === 1 ? tx('rest.grupo_no_tiene') : tx('rest.grupos_no_tienen')}{' '}{tx('rest.a_nadie_de_tu_equipo_identificado')}</p>
            )}
            <p className="ag-nota">
              {horario !== null
                ? tx('rest.horario_de_atencion_activo_la_espera', { horario })
                : tx('rest.sin_horario_de_atencion_guardado_el')}
            </p>
            <p className="ag-nota">{tx('rest.vigia_por_exportacion_de_chats_sin')} {tx('rest.los_mensajes_que_solo_traen_una')}</p>
            <FormaRevision revisar={acciones.revisar} enviar={acciones.enviar} flota={flota} puedeEnviar={puedeEnviar} inicial={<TablaSinAtender tr={tr} alertas={resultado?.alertas ?? []} />} />
          </Seccion>

          <Seccion id="sin-atender-correo" titulo={tx('rest.resumen_por_correo')} info="vigia_sin_atender.correo">
            <p className="ag-nota">
              {!correoEncendido
                ? tx('rest.el_envio_por_correo_esta_apagado')
                : guardada.resumenCorreoHabilitado
                  ? tx('rest.el_envio_por_correo_esta_encendido')
                  : tx('rest.el_resumen_por_correo_esta_apagado')}
            </p>
            {destinatarios.length === 0 ? (
              <p className="ag-nota">{ricoT(tx('rest.hoy_nadie_recibiria_el_resumen_agrega'), { e0: (c) => <a className="ag-enlace" href={`/dashboard/agentes/vigia${sufijo}${sufijo ? '&' : '?'}ajustes=1`}>{c}</a> })}</p>
            ) : (
              <ul className="ag-puntos" aria-label={tx('rest.quien_recibiria_el_resumen_ahora')}>
                {destinatarios.map((d) => <li key={d.correo}>{d.nombre} · {origenTr(tx)[d.origen]}</li>)}
              </ul>
            )}
            <p className="ag-micro" data-tono="muted">{tx('rest.el_correo_lleva_el_grupo_la')}</p>
            {!puedeEnviar && <p className="ag-micro" data-tono="muted">{tx('rest.solo_quien_administra_la_flota_puede_4')}</p>}
          </Seccion>
        </>
      )}
    </div>
  );
}
