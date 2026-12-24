'use client';

import { Fragment, type ReactNode } from 'react';
import { CampoSelect, CampoTexto, Casilla } from '@/app/dashboard/agentes/piezas';
import { FILAS_NUEVAS_DESCARGA, FUNCIONES_FASE2, type FuncionFase2 } from '@/lib/likida/conductor/config_forma';
import type { ConfigConductor } from '@/lib/likida/conductor/config';
import type { RequisitoFase2, RequisitosFase2 } from '@/lib/likida/conductor/fase2_requisitos';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';

// ═══════════════════════════════════════════════════════════════════════════
// LAS FUNCIONES OPCIONALES DEL CONDUCTOR: todas nacen apagadas y se encienden por flota. Cada una dice qué hace y, si hoy le falta algo
// (plantilla sin aprobar, patios, documentos, umbral), lo dice en su renglón. `f_fase2` marca que la sección viajó: sin ella, el servidor
// conserva lo vigente. Habilitar al agente (`agenteChoferHabilitado`) NO está aquí: es decisión aparte, con aviso de privacidad.
// ═══════════════════════════════════════════════════════════════════════════

type Clave = keyof typeof agentesEs;

const TEXTOS: Record<FuncionFase2, readonly [Clave, Clave]> = {
  asignacionBotonesActiva: ['conductores.f2.asignacion', 'conductores.f2.asignacion_ayuda'],
  gastosEtcActiva: ['conductores.f2.gastos', 'conductores.f2.gastos_ayuda'],
  exigirSelloInicio: ['conductores.f2.sello', 'conductores.f2.sello_ayuda'],
  compuertaMovimientoActiva: ['conductores.f2.compuerta', 'conductores.f2.compuerta_ayuda'],
  deteccionParadaActiva: ['conductores.f2.parada', 'conductores.f2.parada_ayuda'],
  reporteLlegadaActivo: ['conductores.f2.llegada', 'conductores.f2.llegada_ayuda'],
  patioEntregaActivo: ['conductores.f2.patio', 'conductores.f2.patio_ayuda'],
  estadiaDescargaInteractiva: ['conductores.f2.estadia', 'conductores.f2.estadia_ayuda'],
  resultadoDescargaActivo: ['conductores.f2.resultado', 'conductores.f2.resultado_ayuda'],
  pedirDocumentosCierreActivo: ['conductores.f2.documentos', 'conductores.f2.documentos_ayuda'],
  constanciaReportesActiva: ['conductores.f2.constancia', 'conductores.f2.constancia_ayuda'],
};

const FALTA: Record<RequisitoFase2, Clave> = {
  plantilla: 'conductores.f2.falta_plantilla',
  patios: 'conductores.f2.falta_patios',
  documentos: 'conductores.f2.falta_documentos',
  umbral_descarga: 'conductores.f2.falta_umbral',
};

export function FuncionesFase2({ config, valores, clientes, requisitos, compuertaFija, deshabilitada: off }: {
  config: ConfigConductor;
  valores: Record<string, string>;
  clientes: Array<{ id: string; nombre: string }>;
  requisitos: RequisitosFase2;
  /** El perfil de la flota obliga la compuerta de movimiento: se enseña encendida y no se puede apagar. */
  compuertaFija: boolean;
  deshabilitada: boolean;
}) {
  const { t } = useT('agentes', agentesEs);
  const porCliente = Object.entries(config.estadiaDescargaMinPorCliente ?? {});
  const filas = porCliente.length + FILAS_NUEVAS_DESCARGA;

  const extras: Partial<Record<FuncionFase2, ReactNode>> = {
    compuertaMovimientoActiva: compuertaFija
      ? (
        <>
          <input type="hidden" name="f_compuertaMovimientoActiva" value="si" />
          <p className="ag-nota">{t('conductores.f2.compuerta_fija')}</p>
        </>
      )
      : <Casilla name="f_sinGpsPermite" value="si" defaultChecked={config.sinGpsPermite === true} disabled={off} etiqueta={t('conductores.f2.sin_gps')} ayuda={t('conductores.f2.sin_gps_ayuda')} />,
    deteccionParadaActiva: (
      <div className="ag-cuad">
        <CampoTexto etiqueta={t('conductores.f2.parada_min')} name="f_detencionEscalaSinRespuestaMin" defaultValue={valores.detencionEscalaSinRespuestaMin} inputMode="numeric" disabled={off}
          placeholder={t('conductores.f2.vacio_sin_aviso')} ayuda={t('conductores.forma.de_5_a_720')} />
      </div>
    ),
    patioEntregaActivo: (
      <div className="ag-cuad">
        <CampoSelect etiqueta={t('conductores.f2.patio_manda')} name="f_patioQueManda" defaultValue={valores.patioQueManda} disabled={off}>
          <option value="entregar_en">{t('conductores.f2.patio_entregar_en')}</option>
          <option value="destino">{t('conductores.f2.patio_destino')}</option>
        </CampoSelect>
      </div>
    ),
    estadiaDescargaInteractiva: (
      <>
        <div className="ag-cuad">
          <CampoTexto etiqueta={t('conductores.f2.estadia_min')} name="f_estadiaDescargaSinRespuestaMin" defaultValue={valores.estadiaDescargaSinRespuestaMin} inputMode="numeric" disabled={off}
            ayuda={t('conductores.forma.de_5_a_720')} />
        </div>
        <p className="ag-nota">{t('conductores.f2.por_cliente')}</p>
        <input type="hidden" name="e_filas" value={filas} />
        {[...new Array<number>(filas).keys()].map((i) => {
          const [cliente, minutos] = porCliente[i] ?? ['', ''];
          const conocido = cliente === '' || clientes.some((c) => c.id.toLowerCase() === cliente);
          return (
            <div key={`${i}-${cliente || 'nuevo'}`} className="ag-cuad">
              <CampoSelect etiqueta={t('conductores.f2.cliente_n', { n: i + 1 })} etiquetaOculta name={`e_cliente_${i}`} defaultValue={cliente} disabled={off}>
                <option value="">{t('conductores.f2.elige_cliente')}</option>
                {!conocido && <option value={cliente}>{t('conductores.f2.cliente_fuera')}</option>}
                {clientes.map((c) => <option key={c.id} value={c.id.toLowerCase()}>{c.nombre}</option>)}
              </CampoSelect>
              <CampoTexto etiqueta={t('conductores.f2.minutos_n', { n: i + 1 })} etiquetaOculta name={`e_min_${i}`} defaultValue={String(minutos)} inputMode="numeric" disabled={off}
                placeholder={t('conductores.f2.minutos')} />
            </div>
          );
        })}
      </>
    ),
  };

  return (
    <>
      <input type="hidden" name="f_fase2" value="si" />
      <p className="ag-nota">{t('conductores.f2.intro')}</p>
      <div className="ag-cuad">
        <CampoSelect etiqueta={t('conductores.f2.cohorte')} name="f_cohortePiloto" defaultValue={valores.cohortePiloto} disabled={off} ayuda={t('conductores.f2.cohorte_ayuda')}>
          <option value="">{t('conductores.f2.cohorte_sin')}</option>
          <option value="sin_tableta_ni_macros">{t('conductores.f2.cohorte_sin_tableta')}</option>
          <option value="voluntarios_abiertos">{t('conductores.f2.cohorte_voluntarios')}</option>
        </CampoSelect>
      </div>
      {FUNCIONES_FASE2.map((f) => {
        const [etiqueta, ayuda] = TEXTOS[f];
        const fija = f === 'compuertaMovimientoActiva' && compuertaFija;
        const faltan = requisitos[f] ?? [];
        return (
          <Fragment key={f}>
            <Casilla name={fija ? undefined : `f_${f}`} value="si" defaultChecked={config[f] === true} disabled={off || fija} etiqueta={t(etiqueta)} ayuda={t(ayuda)} />
            {faltan.map((r) => <p key={r} className="ag-nota" data-tono="warn">{t(FALTA[r])}</p>)}
            {extras[f]}
          </Fragment>
        );
      })}
    </>
  );
}
