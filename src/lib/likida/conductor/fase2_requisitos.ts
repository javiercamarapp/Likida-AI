import type { ConfigConductor } from './config';
import { FUNCIONES_FASE2, type FuncionFase2 } from './config_forma';
import { APROBADAS } from './plantillas_requeridas';

// ═══════════════════════════════════════════════════════════════════════════
// QUÉ LE FALTA A CADA FUNCIÓN OPCIONAL DEL CONDUCTOR para trabajar completa. Puro, sin I/O: la pantalla de configuración lo pinta junto a
// su casilla. No bloquea nada: encender algo sin su plantilla solo deja callado ese mensaje fuera de la ventana de 24 h.
// ═══════════════════════════════════════════════════════════════════════════

/** Las plantillas con que cada función escribe fuera de la ventana de 24 h. Las que no aparecen contestan solo dentro de ella, o no escriben. */
export const PLANTILLAS_FASE2: Readonly<Partial<Record<FuncionFase2, readonly string[]>>> = {
  asignacionBotonesActiva: ['viaje_asignado_confirmar_v1', 'viaje_instrucciones_ruta_v1'],
  gastosEtcActiva: ['viaje_gastos_etc_v1', 'aviso_operacion_v1'],
  deteccionParadaActiva: ['conductor_detencion_sin_aviso_v1', 'aviso_operacion_v1'],
  reporteLlegadaActivo: ['conductor_contacto_anden_v1', 'conductor_rampa_descarga_v1', 'conductor_como_descarga_v1'],
  patioEntregaActivo: ['aviso_supervisor_patio_distinto_v1'],
  estadiaDescargaInteractiva: ['conductor_estadia_descarga_v1', 'aviso_supervisor_estadia_descarga_v1'],
  resultadoDescargaActivo: ['aviso_operacion_v1'],
  pedirDocumentosCierreActivo: ['conductor_pedir_evidencia_v1'],
};

export type RequisitoFase2 = 'plantilla' | 'patios' | 'documentos' | 'umbral_descarga';
export type RequisitosFase2 = Partial<Record<FuncionFase2, RequisitoFase2[]>>;

export interface DatosRequisitosFase2 {
  config: Pick<ConfigConductor, 'estadiaAlertaDescargaMin' | 'estadiaDescargaMinPorCliente'>;
  /** Patios activos del catálogo de sitios. `null` = no se pudo leer: no se afirma que falten. */
  patios: number | null;
  /** Documentos dados de alta en el catálogo por cliente. `null` = no se pudo leer. */
  documentos: number | null;
  /** Por omisión, `APROBADAS`. */
  aprobadas?: readonly string[];
}

/** Lo que falta HOY, por función. Una función sin entrada no tiene pendientes conocidos. */
export function requisitosFase2(d: DatosRequisitosFase2): RequisitosFase2 {
  const aprobadas = new Set(d.aprobadas ?? APROBADAS);
  const salida: RequisitosFase2 = {};
  for (const f of FUNCIONES_FASE2) {
    const faltan: RequisitoFase2[] = [];
    if ((PLANTILLAS_FASE2[f] ?? []).some((p) => !aprobadas.has(p))) faltan.push('plantilla');
    if (f === 'patioEntregaActivo' && d.patios === 0) faltan.push('patios');
    if (f === 'pedirDocumentosCierreActivo' && d.documentos === 0) faltan.push('documentos');
    if (f === 'estadiaDescargaInteractiva' && d.config.estadiaAlertaDescargaMin === null && Object.keys(d.config.estadiaDescargaMinPorCliente ?? {}).length === 0) faltan.push('umbral_descarga');
    if (faltan.length > 0) salida[f] = faltan;
  }
  return salida;
}
