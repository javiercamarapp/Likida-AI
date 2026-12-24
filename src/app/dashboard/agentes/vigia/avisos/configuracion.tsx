'use client';

import { useActionState } from 'react';
import { useFormStatus } from 'react-dom';
import { Save } from 'lucide-react';
import {
  Aviso as AvisoV2, AvisoResultado, Boton, BotonEnlace, Campo, CampoSelect, CampoTexto, Casilla, Icono, LineaEstado, PantallaAgente, Tarjeta,
} from '@/app/dashboard/agentes/piezas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { type TAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { TarjetaAlias, type LecturaAlias } from './alias';

// ═══════════════════════════════════════════════════════════════════════════
// CONFIGURACIÓN DEL AVISO DE VIAJE (Agente 4, T-A4-23). Requisitos E4, E5 y E6.
//
//  · E5: dos llaves, apagadas al nacer (mig. 1047, `aviso/llaves.ts`): la casilla ARMA los avisos y los deja en la bandeja; el modo
//    «sin revisión» los ENVÍA, y aun así se gana por cliente (T-A4-20). Lo que se pinta es lo efectivo, no lo que la 0797 decía.
//  · E4: «listo» = caja + unidad + carta porte en el conjunto que la flota elija (lista editable). El mapa de colores NO se
//    inventa: queda deshabilitado con «Esperando el archivo con colores» hasta que exista la leyenda real (B1).
//  · E6: licencia, vigencia y teléfono del operador son datos personales de un tercero: apagados por defecto y solo la
//    dueña de la flota (`flota_admin`) los habilita. Cada cambio queda en la bitácora (quién, cuándo, antes y después).
//
// Esta vista es solo de presentación: no valida nada que importe (el servidor vuelve a validar todo, ver `page.tsx`) y los
// catálogos y los límites le llegan por props desde el servidor, de modo que no hay una segunda copia que se desincronice.
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoConfig = null | { ok: true; mensaje: string } | { ok: false; error: string };
export type AccionConfig = (previo: ResultadoConfig, fd: FormData) => Promise<ResultadoConfig>;

export interface ConfigPantalla {
  habilitado: boolean;
  modo: 'confirmar' | 'autonomo';
  canalDefault: 'ejecutivo_copia' | 'cliente_1a1';
  ccpListos: string[];
  exigirTransito: boolean;
  secciones: string[];
  horasAntesCita: number | null;
  /** `null` = sin restricción de horario. */
  ventana: { desde: string; hasta: string } | null;
  maxReenvios: number;
  debounceMin: number;
  /** Datos del operador que el cliente puede recibir (además de nombre, unidad, placas y caja). */
  operador: { licencia: boolean; vigencia: boolean; telefono: boolean };
}

export interface OpcionConfig { valor: string; rotulo: string }
export interface LimitesConfig {
  horasAntes: { min: number; max: number };
  debounce: { min: number; max: number };
  reenvios: { min: number; max: number };
}
export interface OpcionesConfigPantalla {
  ccp: OpcionConfig[];
  secciones: OpcionConfig[];
  /** Campos personales del operador, con el nombre del control que los envía. */
  operador: Array<{ campo: 'licencia' | 'vigencia' | 'telefono'; control: string; rotulo: string }>;
  limites: LimitesConfig;
}

/** Texto del mapa de colores mientras no exista la leyenda real (B1, E4). */
export const textoColores = (tx: TAgentes = TR_ES.t) => (tx('rest.esperando_el_archivo_con_colores'));
export const TEXTO_COLORES = textoColores();
export const textoPrivacidad = (tx: TAgentes = TR_ES.t) => (tx('rest.al_cliente_siempre_le_llegan_la')
  + tx('rest.la_licencia_su_vigencia_y_el')
  + tx('rest.los_habilita_aqui_y_el_cambio'));
export const TEXTO_PRIVACIDAD = textoPrivacidad();

function Aviso({ children }: { children: React.ReactNode }) {
  return <AvisoV2 tono="error">{children}</AvisoV2>;
}

function Guardar() {
  const { t: tx } = useT('agentes', agentesEs);
  const { pending } = useFormStatus();
  return <Boton type="submit" loading={pending} icono={<Icono icono={Save} tam={14} />}>{tx('conductores.forma.guardar_configuracion')}</Boton>;
}

function Seccion({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="ag-grupo" id={id}>
      <legend className="sr">{titulo}</legend>
      <Tarjeta titulo={titulo}><div className="ag-pila">{children}</div></Tarjeta>
    </fieldset>
  );
}

function Casillas({ nombre, opciones, marcadas, deshabilitado }: { nombre: string; opciones: OpcionConfig[]; marcadas: string[]; deshabilitado: boolean }) {
  return (
    <div className="row">
      {opciones.map((o) => (
        <Casilla key={o.valor} name={nombre} value={o.valor} defaultChecked={marcadas.includes(o.valor)} disabled={deshabilitado} etiqueta={o.rotulo} />
      ))}
    </div>
  );
}

export function VistaConfiguracionAviso({
  pestanas, sufijo, config, opciones, puedeEditar, puedeEditarPrivacidad, puedeEditarEnvio, ventanaIlegible, errorLectura, sinMigrar, accion, sinLlave = false, alias,
}: {
  pestanas?: React.ReactNode;
  sufijo: string;
  /** `null` cuando no se pudo leer (error o migración pendiente). */
  config: ConfigPantalla | null;
  opciones: OpcionesConfigPantalla;
  /** Dueño y encargado cambian la configuración; quien solo mira la ve sin controles. */
  puedeEditar: boolean;
  /** Solo la dueña de la flota (`flota_admin`) cambia qué datos del operador salen al cliente. */
  puedeEditarPrivacidad: boolean;
  /** A37-S15-05: encender/apagar el aviso y elegir modo y canal es de la dueña (`flota_admin`), como en la configuración
   *  del Vigía. Sin este permiso los tres controles se muestran sin poder cambiarlos y viajan ocultos con su valor actual
   *  (un control `disabled` no se envía: sin esto, guardar apagaría el aviso). Por defecto = `puedeEditarPrivacidad`. */
  puedeEditarEnvio?: boolean;
  /** La ventana de envío guardada no se puede leer: mientras tanto el aviso NO sale. */
  ventanaIlegible: boolean;
  errorLectura: string | null;
  sinMigrar: boolean;
  accion: AccionConfig;
  /** La configuración vieja decía «encendido», pero nadie encendió la llave (mig. 1047): sigue apagado y se pide confirmarlo. */
  sinLlave?: boolean;
  /** Los nombres del programa y su cliente (tarjeta aparte, con su propio formulario). */
  alias?: { lectura: LecturaAlias; accion: AccionConfig };
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const [estado, despachar] = useActionState(accion, null);
  const base = `/dashboard/agentes/vigia/avisos${sufijo}`;
  const lim = opciones.limites;
  const sd = !puedeEditar;
  const sdEnvio = sd || !(puedeEditarEnvio ?? puedeEditarPrivacidad);
  return (
    <PantallaAgente pestanas={pestanas} titulo={tx('vigia.vista.servicio_al_cliente')} apoyo={tx('rest.cuando_se_arman_y_se_envian')}
      acciones={<BotonEnlace tamano="sm" href={base}>{tx('rest.volver_a_los_avisos')}</BotonEnlace>}>
      {sinMigrar ? <Aviso>{tx('rest.la_base_de_datos_todavia_no')}</Aviso> : null}
      {errorLectura ? <Aviso>{errorLectura}</Aviso> : null}
      {!puedeEditar && config ? (
        <p className="ag-nota">{tx('rest.solo_el_dueno_o_el_encargado')}</p>
      ) : null}

      {config ? (
        <form action={despachar} className="ag-pila" aria-label={tx('rest.configuracion_del_aviso_de_viaje')}>
          {ventanaIlegible ? (
            <Aviso>{tx('rest.el_horario_de_envio_guardado_no')}</Aviso>
          ) : null}

          <Seccion id="cfg-envio" titulo={tx('rest.envio')}>
            <Casilla name="habilitado" value="1" defaultChecked={config.habilitado} disabled={sdEnvio} etiqueta={tx('rest.aviso_de_viaje_encendido')} />
            {sdEnvio && !sd ? (
              <>
                {config.habilitado ? <input type="hidden" name="habilitado" value="1" /> : null}
                <input type="hidden" name="modo" value={config.modo} />
                <input type="hidden" name="canal" value={config.canalDefault} />
                <p className="ag-nota">{tx('rest.solo_la_duena_de_la_flota')}</p>
              </>
            ) : null}
            {sinLlave ? <LineaEstado tono="warn" testId="sin-llave">{tx('vgllave.sin_confirmar')}</LineaEstado> : null}
            <p className="ag-nota">{tx('rest.apagado_no_se_arma_ni_se')}</p>
            <div className="ag-cuad">
              <CampoSelect id="cfg-modo" etiqueta={tx('rest.modo')} name={sdEnvio ? undefined : 'modo'} defaultValue={config.modo} disabled={sdEnvio}>
                <option value="confirmar">{tx('rest.confirmar_cada_aviso_recomendado')}</option>
                <option value="autonomo">{tx('rest.autonomo_solo_clientes_con_avisos_confirmados')}</option>
              </CampoSelect>
              <CampoSelect id="cfg-canal" etiqueta={tx('rest.canal_por_defecto')} name={sdEnvio ? undefined : 'canal'} defaultValue={config.canalDefault} disabled={sdEnvio}>
                <option value="ejecutivo_copia">{tx('rest.copia_para_el_ejecutivo_tu_lo')}</option>
                <option value="cliente_1a1">{tx('rest.whatsapp_directo_al_cliente')}</option>
              </CampoSelect>
            </div>
            <p className="ag-nota">{tx('vgllave.sin_revision_nota')}</p>
            {!sdEnvio && config.modo !== 'autonomo' ? <Casilla name="tms_no_emite" value="1" etiqueta={tx('vgllave.tms_no_emite')} /> : null}
            <div className="ag-cuad">
              <Campo id="cfg-desde" etiqueta={tx('rest.enviar_desde_hora')}><input name="ventana_desde" type="time" defaultValue={config.ventana?.desde ?? ''} disabled={sd} className="inp" /></Campo>
              <Campo id="cfg-hasta" etiqueta={tx('rest.enviar_hasta_hora')}><input name="ventana_hasta" type="time" defaultValue={config.ventana?.hasta ?? ''} disabled={sd} className="inp" /></Campo>
            </div>
            <p className="ag-nota">{tx('rest.fuera_de_ese_horario_el_aviso')}</p>
          </Seccion>

          <Seccion id="cfg-listo" titulo={tx('rest.cuando_un_servicio_esta_listo')}>
            <p className="ag-nota" data-testid="ayuda-listo">{tx('rest.regla_provisional_caja_unidad_carta_porte')}</p>
            <div className="ag-pila--s">
              <p className="ag-rotulo">{tx('rest.estatus_de_ccp_que_cuentan_como')}</p>
              <Casillas nombre="ccp" opciones={opciones.ccp} marcadas={config.ccpListos} deshabilitado={sd} />
            </div>
            <Casilla name="exigir_transito" value="1" defaultChecked={config.exigirTransito} disabled={sd} etiqueta={tx('rest.ademas_que_el_transito_no_este')} />
            <div className="ag-pila--s">
              <p className="ag-rotulo">{tx('rest.secciones_del_programa_que_generan_aviso')}</p>
              <Casillas nombre="seccion" opciones={opciones.secciones} marcadas={config.secciones} deshabilitado={sd} />
              <p className="ag-nota">{tx('rest.las_cancelaciones_nunca_generan_este_aviso')}</p>
            </div>
            <CampoTexto id="cfg-horas" etiqueta={tx('rest.horas_antes_de_la_cita_vacio')} name="horas_antes" tipo="number" inputMode="numeric" step={1}
              min={lim.horasAntes.min} max={lim.horasAntes.max} defaultValue={config.horasAntesCita ?? ''} disabled={sd} />
            <div className="ag-pila--s">
              <p className="ag-rotulo">{tx('rest.mapa_de_colores')}</p>
              <p className="ag-bloque ag-nota" aria-disabled="true" data-testid="colores">{textoColores(tx)}</p>
            </div>
          </Seccion>

          <Seccion id="cfg-cambios" titulo={tx('rest.cambios_y_reenvios')}>
            <div className="ag-cuad">
              <CampoTexto id="cfg-debounce" etiqueta={tx('rest.minutos_de_calma_antes_de_reenviar', { min: lim.debounce.min, max: lim.debounce.max })} name="debounce_min" tipo="number" inputMode="numeric" step={1} required
                min={lim.debounce.min} max={lim.debounce.max} defaultValue={config.debounceMin} disabled={sd} />
              <CampoTexto id="cfg-reenvios" etiqueta={tx('rest.maximo_de_reenvios_por_servicio_a', { min: lim.reenvios.min, max: lim.reenvios.max })} name="max_reenvios" tipo="number" inputMode="numeric" step={1} required
                min={lim.reenvios.min} max={lim.reenvios.max} defaultValue={config.maxReenvios} disabled={sd} />
            </div>
          </Seccion>

          <Seccion id="cfg-privacidad" titulo={tx('rest.datos_del_operador_que_recibe_el')}>
            <p className="ag-nota" data-testid="privacidad">{textoPrivacidad(tx)}</p>
            {puedeEditarPrivacidad ? <input type="hidden" name="op_presente" value="1" /> : null}
            <div className="row">
              {opciones.operador.map((o) => (
                <Casilla key={o.campo} name={o.control} value="1" defaultChecked={config.operador[o.campo]} disabled={!puedeEditarPrivacidad} etiqueta={o.rotulo} />
              ))}
            </div>
            {puedeEditar && !puedeEditarPrivacidad ? (
              <p className="ag-nota" data-testid="solo-duena">{tx('rest.solo_la_duena_de_la_flota_2')}</p>
            ) : null}
          </Seccion>

          {puedeEditar ? <div><Guardar /></div> : null}
          {estado ? <AvisoResultado estado={estado} /> : null}
        </form>
      ) : null}
      {config && alias ? <TarjetaAlias lectura={alias.lectura} puedeEditar={puedeEditar} accion={alias.accion} /> : null}
    </PantallaAgente>
  );
}
