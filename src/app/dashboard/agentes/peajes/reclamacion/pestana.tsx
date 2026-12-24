import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeOperarAgente, puedeVerRuta } from '@/lib/auth/visibilidad';
import { importeDeNota } from '@/lib/likida/peajes/importe_nota';
import { sufijoTenant } from '../../../sufijo';
import { logger } from '@/lib/logger';

import { hoyMx } from '@/lib/formato';
import { reporteReclamacion } from '@/lib/likida/peajes/bitacora_conciliada';
import type { ReporteReclamacion } from '@/lib/likida/peajes/reclamacion';
import {
  cierreMensualDeFlota, cierreDosMesesDeFlota,
  type ReporteRevision, type ReclamoVista,
} from '@/lib/likida/peajes/revision_cobros';
import type { CierreMensual, CierreDosMeses } from '@/lib/likida/peajes/cierre_mensual';
import { mesesRecientes } from '@/lib/likida/peajes/periodo';
import type { ResumenSeguimiento } from '@/lib/likida/peajes/reclamos_seguimiento';
import { casarNota } from '@/lib/likida/peajes/notas_credito';
import type { PropuestaNota } from './revision';
import { superficiePeajesDeTenant } from '@/lib/likida/peajes/superficie_perfil';
import { leerMargenLejosM, listarAtipicosDeDesglose, reclamosParaCasar, type AtipicoGuardado } from '@/lib/likida/peajes/datos';
import { MOTIVOS_VISIBLES_CINCO_AGENTES } from '@/lib/likida/peajes/reclamacion_perfil';
import { filasDeCandidatos, normalizarFiltros, tablaDeCandidatos, type TablaCandidatos, type AccionCandidato, type DecisionGuardada, type FilaCandidato } from '@/lib/likida/peajes/candidatos_tabla';
import { aplicablesDelFiltro } from '../acciones-candidatos';
import { accionesDeReclamos, RUTA } from './acciones';
import { VistaReclamacionPeajes } from './vista';
import { getT } from '@/lib/i18n/servidor';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * El reporte de reclamación de un desglose de peaje: los cruces que el GPS no
 * respalda, con el porqué y la evidencia, para pedirle al proveedor la revisión.
 * Se lee COMPLETO (primaria, sin `safe` mudo): si no se pudo leer, la pantalla lo
 * dice; jamás «no hay nada que reclamar» estando ciega.
 */
export interface ParamsReclamos {
  vista?: string; tenant?: string; rol?: string; desglose?: string; mes?: string; meses?: string; nota?: string; aviso?: string; error?: string;
  cat?: string; estado?: string; unidad?: string; caseta?: string; desde?: string; hasta?: string; orden?: string; pag?: string;
}

/** Las pestañas «Excepciones» y «Reclamaciones» de Peajes. Vuelve a resolver la sesión con SU ruta: la puerta no se hereda de la página. */
export async function PestanaReclamos({ sp, cual, previo, archivos }: {
  sp: ParamsReclamos; cual: 'excepciones' | 'reclamaciones';
  /** Lo que la página ya leyó del MISMO desglose y la misma flota (`null` = no se pudo): no se lee dos veces. */
  previo: { revision: ReporteRevision | null; decisiones: DecisionGuardada[] | null; seguimiento: { reclamos: ReclamoVista[]; resumen: ResumenSeguimiento } | null };
  archivos?: Array<{ valor: string; rotulo: string }>;
}) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);
  // T-A2-31/T-A2-24: el reporte con evidencia GPS completo es stand-by; con perfil `cinco_agentes` se arma RESTRINGIDO (solo `gps_lejos_de_caseta` y doble cobro,
  // todo como candidato, sin geocercas ni cursos). La revisión de cobros y el seguimiento siempre.
  const superficie = await superficiePeajesDeTenant(tenantId);

  const { accionCrearReclamo, accionMarcarEnviado, accionRegistrarNota, accionJustificarCruce, accionDecidirCandidato, accionGuardarMargen, accionRechazar, accionMarcarInusual } = accionesDeReclamos(sp, tenantId, sufijo);

  const puedeOperar = puedeOperarAgente(rol, 'peajes');
  const desglose = (sp.desglose ?? '').trim();
  const desgloseValido = UUID.test(desglose) ? desglose.toLowerCase() : null;
  let reporte: ReporteReclamacion | null = null;
  const revision = previo.revision;
  let estado: 'sin_desglose' | 'no_existe' | 'error' | 'ok' = 'sin_desglose';
  let errorGps = false;
  if (desglose) {
    if (!desgloseValido) estado = 'no_existe';
    else {
      // Los dos reportes son independientes: que falle el del GPS no esconde la revisión de cobros (ni al revés).
      if (cual === 'excepciones') {
        try {
          reporte = await (superficie.gps ? reporteReclamacion(tenantId, desgloseValido) : reporteReclamacion(tenantId, desgloseValido, { perfilRestringido: true }));
        } catch (e) {
          errorGps = true;
          logger.error('peajes.reclamacion_pagina', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
        }
      }
      // El desglose ya salió de la lista de la flota: sin revisión y sin reporte es un fallo de lectura, no «no existe».
      estado = reporte || revision ? 'ok' : cual === 'excepciones' ? 'error' : 'sin_desglose';
    }
  }

  // El cierre mensual (solo si se pide un mes) y el seguimiento de reclamos (siempre: los plazos corren aunque nadie mire).
  const mes = /^\d{4}-(0[1-9]|1[0-2])$/.test((sp.mes ?? '').trim()) ? (sp.mes as string).trim() : null;
  let cierre: CierreMensual | null = null;
  let cierreDos: CierreDosMeses | null = null;
  let errorCierre = false;
  // `?meses=2`: el mes elegido y el anterior juntos, para que los cobros tardíos se acomoden en la misma ventana.
  const dosMeses = (sp.meses ?? '').trim() === '2';
  if (mes) {
    try {
      if (dosMeses) {
        const c = await cierreDosMesesDeFlota(tenantId, mes);
        if ('error' in c) errorCierre = true; else cierreDos = c;
      } else {
        const c = await cierreMensualDeFlota(tenantId, mes);
        if ('error' in c) errorCierre = true; else cierre = c;
      }
    } catch (e) {
      logger.error('peajes.cierre_mensual_pagina', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
      errorCierre = true;
    }
  }
  // La tabla de candidatos (T-A2-28a): una página de la lista, con lo ya decidido. Si no se pudieron leer las decisiones, se dice.
  let tabla: TablaCandidatos | null = null;
  const filtros = normalizarFiltros({ ...sp });
  const aplicables: Record<AccionCandidato, number> = { reclamado: 0, descartado: 0, justificado: 0 };
  let filas: FilaCandidato[] | null = null;
  if (cual === 'excepciones' && revision && previo.decisiones) {
    filas = filasDeCandidatos(revision.revision.candidatos, revision.atipicos.atipicos, previo.decisiones);
    tabla = tablaDeCandidatos(filas, filtros);
    for (const a of ['reclamado', 'descartado', 'justificado'] as const) aplicables[a] = aplicablesDelFiltro(filas, filtros, a).length;
  }
  const errorTabla = cual === 'excepciones' && tabla === null;
  // Los hallazgos guardados (los del aviso). `null` = no se pudieron leer, y se dice.
  let inusuales: AtipicoGuardado[] | null = null;
  if (cual === 'excepciones' && desgloseValido) {
    try { inusuales = await listarAtipicosDeDesglose(tenantId, desgloseValido); } catch (e) {
      logger.error('peajes.inusuales_pagina', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
  const seguimiento = previo.seguimiento;
  const errorSeguimiento = seguimiento === null;

  // La propuesta de a qué reclamo corresponde una nota de crédito (`?nota=`): solo lectura, nada se registra.
  let propuestaNota: PropuestaNota | null = null;
  const textoNota = (sp.nota ?? '').trim().slice(0, 20);
  if (textoNota) {
    const importe = importeDeNota(textoNota);
    if (!importe.ok) propuestaNota = { texto: textoNota, importe: null, resultado: null, motivo: importe.motivo };
    else if (!(importe.monto > 0)) propuestaNota = { texto: textoNota, importe: null, resultado: null, motivo: tx('rest.el_importe_de_la_nota_debe') };
    else {
      try {
        propuestaNota = { texto: textoNota, importe: importe.monto, resultado: casarNota({ importe: importe.monto }, await reclamosParaCasar(tenantId)) };
      } catch (e) {
        logger.error('peajes.casar_nota_pagina', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
        propuestaNota = { texto: textoNota, importe: null, resultado: null, fallo: true };
      }
    }
  }

  // Perfil `cinco_agentes`: el margen de la flota para mostrarlo y fijarlo. Si no se puede leer se muestra el de siempre (la pantalla no se cae).
  let candidato: { motivos: typeof MOTIVOS_VISIBLES_CINCO_AGENTES; margenLejosM: number; guardarMargen: typeof accionGuardarMargen } | undefined;
  if (!superficie.gps) {
    let margenLejosM = 1000;
    try { margenLejosM = await leerMargenLejosM(tenantId); } catch (e) {
      logger.error('peajes.margen_gps_pagina', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }
    candidato = { motivos: MOTIVOS_VISIBLES_CINCO_AGENTES, margenLejosM, guardarMargen: accionGuardarMargen };
  }

  return (
    <VistaReclamacionPeajes tr={tr} cual={cual} archivos={archivos}
      sufijo={sufijo} desglose={desgloseValido} estado={estado} reporte={reporte} candidato={candidato}
      extras={{
        inusuales: cual === 'excepciones' && desgloseValido ? { filas: inusuales, marcar: puedeOperar ? accionMarcarInusual : undefined } : undefined,
        revision, candidatos: { tabla, filas, error: errorTabla, decidir: puedeOperar ? accionDecidirCandidato : undefined, aplicables }, errorGps, mes, cierre, errorCierre, mesesOpciones: mesesRecientes(hoyMx()), dosMeses, cierreDos, seguimiento, errorSeguimiento, propuestaNota,
        acciones: { crearReclamo: accionCrearReclamo, marcarEnviado: accionMarcarEnviado, registrarNota: accionRegistrarNota, rechazar: accionRechazar, justificarCruce: accionJustificarCruce },
      }}
    />
  );
}
