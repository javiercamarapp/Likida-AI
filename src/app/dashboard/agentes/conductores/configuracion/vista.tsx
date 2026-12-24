import type { ConfigConductor } from '@/lib/likida/conductor/config';
import type { ContactoTrafico } from '@/lib/likida/conductor/escalamiento';
import type { RequisitosFase2 } from '@/lib/likida/conductor/fase2_requisitos';
import type { ResultadoPreflight } from '@/lib/likida/conductor/preflight_piloto';
import { PanelPreflight } from './preflight';
import { FormaImportarRutas } from './forma_rutas';
import { PendientesRutas, type FilaPendienteRuta } from './pendientes_rutas';
import { DocumentosCliente } from './documentos_cliente';
import type { DocumentoCliente } from '@/lib/likida/conductor/documentos_cliente';
import type { AccionSitio } from '../sitios/formas';
import { FormaConfigConductor, SeccionVoluntarios, type AccionConfig, type AccionVoluntario, type DatosVoluntarios } from './forma';
import {
  EstadoError, LineaEstado, PantallaAgente, Tarjeta,
} from '@/app/dashboard/agentes/piezas';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

export function VistaConfigConductor({ pestanas, sufijo, config, valores, contactos, patios, puedeEditar, accionGuardar, voluntarios, accionAlta, accionBaja, preflight, puedeForzarPreflight, accionImportarRutas, rutasPendientes, totalRutas = 0, diasRevisionRutas = 90, accionRutaRevisada, documentosCliente, clientes, accionAltaDocumento, accionBajaDocumento, plegados, requisitosFase2, compuertaFija, tr = TR_ES }: {
  /** Las pestañas de la ficha, ya filtradas por rol y perfil en el servidor. */
  pestanas?: React.ReactNode;
  sufijo: string;
  /** `null` = no se pudo leer: se dice, no se enseña un formulario con los defaults como si fueran lo guardado. */
  config: ConfigConductor | null;
  valores: Record<string, string> | null;
  contactos: ContactoTrafico[] | null;
  patios: Array<{ id: string; nombre: string }>;
  puedeEditar: boolean;
  accionGuardar: AccionConfig;
  /** «Operadores del piloto» (0800). `undefined` = la pantalla no la trae; `null` = no se pudo leer. */
  voluntarios?: DatosVoluntarios | null;
  accionAlta?: AccionVoluntario;
  accionBaja?: AccionVoluntario;
  /** T-A5-25: «¿está lista la flota?». `undefined` = la pantalla no la trae (no se pinta); `null` = no se pudo leer. */
  preflight?: ResultadoPreflight | null;
  /** Solo el soporte de Likida (QA): casilla para encender la señal de vida saltando el preflight. */
  puedeForzarPreflight?: boolean;
  /** T-A5-48: importar rutas autorizadas de Google Maps (CSV). `undefined` = no se ofrece (sin permiso de asignar). */
  accionImportarRutas?: AccionSitio;
  /** T-A5-50: rutas sin revisar por antigüedad. `null`/`undefined` = no se pudo leer o no se ofrece: no se pinta la lista. */
  rutasPendientes?: FilaPendienteRuta[] | null;
  totalRutas?: number;
  diasRevisionRutas?: number;
  accionRutaRevisada?: AccionSitio;
  /** T-A5-52: documentos que pide cada cliente. `undefined` = la pantalla no lo trae (sin permiso de asignar); `null` = no se pudo leer. */
  documentosCliente?: DocumentoCliente[] | null;
  /** Clientes activos de la flota (para elegir de cuál es el documento). */
  clientes?: Array<{ id: string; nombre: string }>;
  accionAltaDocumento?: AccionSitio;
  accionBajaDocumento?: AccionSitio;
  /** Lo que hoy le falta a cada función opcional (`requisitosFase2`). */
  requisitosFase2?: RequisitosFase2;
  /** El perfil de la flota obliga la compuerta de movimiento. */
  compuertaFija?: boolean;
  /** Indicadores, resultados, estrategia, actividad y notificaciones, ya renderizados y plegados: se consultan de vez en cuando. */
  plegados?: React.ReactNode; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const legible = config !== null && valores !== null && contactos !== null;
  return (
    <PantallaAgente pestanas={pestanas} titulo={tx('ag.titulo.conductores')} apoyo={tx('rest.cuando_y_cuanto_insiste_el_agente')}>
      <LineaEstado>{tx('rest.lo_que_guardes_aplica_desde_la')}</LineaEstado>
      {preflight !== undefined && <PanelPreflight tr={tr} preflight={preflight} sufijo={sufijo} />}
      {legible ? (
        <FormaConfigConductor accion={accionGuardar} config={config} valores={valores} contactos={contactos} patios={patios} puedeEditar={puedeEditar} puedeForzarPreflight={puedeForzarPreflight}
          clientes={clientes} requisitosFase2={requisitosFase2} compuertaFija={compuertaFija} />
      ) : (
        <EstadoError compacto>{tx('rest.no_se_pudo_leer_la_configuracion_4')}</EstadoError>
      )}
      {voluntarios === null && (
        <EstadoError compacto>{tx('rest.no_se_pudo_leer_la_lista')}</EstadoError>
      )}
      {voluntarios && accionAlta && accionBaja && (
        <SeccionVoluntarios datos={voluntarios} puedeEditar={puedeEditar} accionAlta={accionAlta} accionBaja={accionBaja}
          parametros={[...new URLSearchParams(sufijo.replace(/^\?/, '')).entries()].filter(([k]) => k !== 'q')} />
      )}
      {accionImportarRutas && (
        <Tarjeta titulo={tx('rest.rutas_autorizadas_de_google_maps')} info="conductores_config.rutas">
          <div className="ag-pila">
            <p className="ag-nota">{tx('rest.la_base_de_rutas_hechas_con')}</p>
            <FormaImportarRutas accion={accionImportarRutas} />
            {rutasPendientes && (
              <div className="ag-pila">
                <p className="ag-rotulo">{tx('rest.rutas_por_revisar')}</p>
                <PendientesRutas pendientes={rutasPendientes} totalRutas={totalRutas} dias={diasRevisionRutas} accionRevisada={accionRutaRevisada} />
              </div>
            )}
          </div>
        </Tarjeta>
      )}
      {documentosCliente !== undefined && (
        <Tarjeta titulo={tx('rest.documentos_que_pide_cada_cliente')} info="conductores_config.documentos_cliente">
          <div className="ag-pila">
            <p className="ag-nota">{tx('rest.cada_cliente_pide_papeles_distintos_al')}</p>
            <DocumentosCliente clientes={clientes ?? []} documentos={documentosCliente} accionAlta={accionAltaDocumento} accionBaja={accionBajaDocumento} />
          </div>
        </Tarjeta>
      )}
      {plegados}
    </PantallaAgente>
  );
}
