import { requireSessionTenant } from '@/lib/auth/guard';
import { puedeOperarAgente } from '@/lib/auth/visibilidad';
import { logger } from '@/lib/logger';
import { actorDePanel } from '@/lib/likida/peajes/actor_panel';
import { revisionDeDesglose } from '@/lib/likida/peajes/revision_cobros';
import {
  listarDecisionesCandidatos, registrarDecisionesCandidatos, ligarDecisionesAReclamo, retirarDecisionesCandidatos,
  crearReclamoDeCandidatos, guardarJustificacionesDeCruces, montosReclamablesDeClase, ReclamoDeCategoriaAbierto,
} from '@/lib/likida/peajes/datos';
import {
  ACCIONES_CANDIDATO, aplicaAccion, filasDeCandidatos, filasFiltradas, normalizarFiltros, validarMotivoAccion,
  claveFila, type AccionCandidato, type FilaCandidato, type MotivoNoAplica,
} from '@/lib/likida/peajes/candidatos_tabla';
import { getT } from '@/lib/i18n/servidor';
import { type TAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import type { TrDe } from '@/lib/i18n/tr_tipos';

// ═══════════════════════════════════════════════════════════════════════════
// LAS ACCIONES SOBRE LA TABLA DE CANDIDATOS (T-A2-28b): reclamar / descartar / justificar,
// de a uno o en lote por filtro. NO es un archivo 'use server': la página envuelve cada llamada
// en una acción propia (capturando solo cadenas), igual que el resto de acciones de reclamación.
//
//   · IDEMPOTENTE: solo lo pendiente se decide. Un doble clic, o dos pestañas, dejan UN efecto:
//     la llave única de `peaje_candidato_accion` descarta la segunda inserción y, sin inserción
//     propia, no se crea ningún reclamo.
//   · AUDITADA: cada decisión guarda quién (rol del panel) y cuándo; descartar y justificar
//     exigen motivo.
//   · NO cambia el cobro del proveedor: no escribe nada en las líneas del desglose.
//   · EL LOTE se recalcula en el servidor con el mismo filtro y pide confirmación con el número
//     que la persona vio: si la lista cambió entre tanto, no aplica y lo dice.
// ═══════════════════════════════════════════════════════════════════════════

export const RUTA_CANDIDATOS = '/dashboard/agentes/peajes/reclamacion';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface EntradaAccion {
  desgloseId: string;
  accion: AccionCandidato;
  actor: string;
  motivo?: string | null;
  /** Fecha de envío (AAAA-MM-DD) si el reclamo ya se mandó al portal; vacío = «preparado». */
  enviadoEn?: string | null;
  /** UNA fila… */
  fila?: { indice: number; categoria: string };
  /** …o todo lo que cumple el filtro, con la confirmación y el número que la persona vio. */
  filtro?: { entrada: Record<string, string | undefined>; confirmar: boolean; esperado: number };
}

export type ResultadoAccion =
  | { ok: true; aplicadas: number; omitidas: number; reclamos: number; mensaje: string }
  | { ok: false; error: string };

const textoOmitida = (tx: TAgentes = TR_ES.t): Record<MotivoNoAplica | 'sin_tarifa', string> => ({
  sin_tarifa: tx('rest.son_de_clase_distinta_de_3'),
  ya_decidido: tx('rest.ya_tenian_decision'), no_reclamable: tx('rest.son_avisos_atipicos_o_asuntos_internos'), sin_fecha: tx('rest.no_traen_fecha_no_se_puede'),
});
const verbo = (t: TrDe<'dashboard_b'>): Record<AccionCandidato, { hecho: string; nada: string }> => ({
  reclamado: { hecho: t('acc.hecho.reclamado'), nada: t('acc.nada.reclamar') },
  descartado: { hecho: t('acc.hecho.descartado'), nada: t('acc.nada.descartar') },
  justificado: { hecho: t('acc.hecho.justificado'), nada: t('acc.nada.justificar') },
});

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Cuántas filas tocaría `accion` con ese filtro (las que de verdad aplican): es el número que la pantalla
 * enseña y que el lote exige de vuelta para confirmar.
 */
export function aplicablesDelFiltro(filas: readonly FilaCandidato[], filtros: ReturnType<typeof normalizarFiltros>, accion: AccionCandidato): FilaCandidato[] {
  return filasFiltradas(filas, filtros).filter((f) => aplicaAccion(f, accion).ok);
}

export async function aplicarAccionCandidatos(tenantId: string, e: EntradaAccion): Promise<ResultadoAccion> {
  const { t: tx } = await getT('agentes');
  const { t, tp } = await getT('dashboard_b');
  const VERBO = verbo(t);
  if (!UUID.test(e.desgloseId)) return { ok: false, error: tx('rest.falta_el_desglose') };
  if (!(ACCIONES_CANDIDATO as readonly string[]).includes(e.accion)) return { ok: false, error: tx('rest.accion_no_valida') };
  const m = validarMotivoAccion(e.accion, e.motivo);
  if (!m.ok) return { ok: false, error: m.error };
  const enviado = e.enviadoEn?.trim() || null;
  if (e.accion === 'reclamado' && enviado && !FECHA.test(enviado)) return { ok: false, error: tx('rest.la_fecha_de_envio_debe_ser') };
  if (e.accion !== 'reclamado' && enviado) return { ok: false, error: tx('rest.la_fecha_de_envio_solo_aplica') };
  if (!e.fila && !e.filtro) return { ok: false, error: tx('rest.no_se_indico_que_candidatos_decidir') };
  if (e.filtro && !e.filtro.confirmar) return { ok: false, error: tx('rest.marca_la_confirmacion_para_aplicar_a') };

  const desgloseId = e.desgloseId.toLowerCase();
  let reporte;
  let decisiones;
  try {
    reporte = await revisionDeDesglose(tenantId, desgloseId);
    if (!reporte) return { ok: false, error: tx('rest.ese_desglose_no_existe_en_tu') };
    decisiones = await listarDecisionesCandidatos(tenantId, desgloseId);
  } catch (err) {
    logger.error('peajes.candidatos_accion_lectura', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: tx('rest.no_se_pudo_leer_la_revision') };
  }
  const filas = filasDeCandidatos(reporte.revision.candidatos, reporte.atipicos.atipicos, decisiones);

  let objetivo: FilaCandidato[];
  if (e.fila) {
    const una = filas.find((f) => f.clave === claveFila(e.fila!.indice, e.fila!.categoria));
    if (!una) return { ok: false, error: tx('rest.ese_candidato_ya_no_aparece_en') };
    objetivo = [una];
  } else {
    const filtros = normalizarFiltros(e.filtro!.entrada);
    objetivo = filasFiltradas(filas, filtros);
    const cuantas = objetivo.filter((f) => aplicaAccion(f, e.accion).ok).length;
    if (cuantas !== e.filtro!.esperado) {
      return { ok: false, error: tx('rest.la_lista_cambio_ahora_serian_cruces', { cuantas, esperado: e.filtro!.esperado }) };
    }
  }

  const aplicables: FilaCandidato[] = [];
  const omitidasPor = new Map<MotivoNoAplica | 'sin_tarifa', number>();
  for (const f of objetivo) {
    const r = aplicaAccion(f, e.accion);
    if (r.ok) aplicables.push(f); else omitidasPor.set(r.motivo, (omitidasPor.get(r.motivo) ?? 0) + 1);
  }
  // A37-L-02: el monto de un reclamo de «clase distinta de 3 y 5» es el EXCESO contra la tarifa confirmada, no el cruce
  // completo. Sin tarifa confirmada con exceso no hay cifra defendible: esa fila no se reclama (y se dice).
  const montoReclamo = new Map<string, number>();
  if (e.accion === 'reclamado' && aplicables.some((f) => f.categoria === 'clase_fuera_de_3_5')) {
    let montos: Map<number, number | null>;
    try {
      montos = await montosReclamablesDeClase(tenantId, desgloseId);
    } catch (err) {
      logger.error('peajes.candidatos_accion_tarifas', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
      return { ok: false, error: tx('rest.no_se_pudo_leer_el_tarifario') };
    }
    for (let i = aplicables.length - 1; i >= 0; i--) {
      const f = aplicables[i]!;
      if (f.categoria !== 'clase_fuera_de_3_5') continue;
      const exceso = montos.get(f.indice) ?? null;
      if (exceso === null) {
        aplicables.splice(i, 1);
        omitidasPor.set('sin_tarifa', (omitidasPor.get('sin_tarifa') ?? 0) + 1);
      } else montoReclamo.set(f.clave, exceso);
    }
  }
  const textoOmitidas = [...omitidasPor].map(([k, n]) => `${n} ${textoOmitida(tx)[k]}`).join('; ');
  if (aplicables.length === 0) {
    // Una sola fila que no aplica es un error que se dice; un lote sin nada nuevo es un doble clic inocuo.
    return e.fila
      ? { ok: false, error: tx('rest.no_se_puede_ese_candidato', { nada: VERBO[e.accion].nada, v: textoOmitidas || t('acc.ya_decision') }) }
      : { ok: true, aplicadas: 0, omitidas: objetivo.length, reclamos: 0, mensaje: tx('rest.no_habia_nada_nuevo_que', { nada: VERBO[e.accion].nada, v: textoOmitidas ? ` (${textoOmitidas})` : '' }) };
  }

  try {
    // Un atípico cubre varios renglones: la decisión se guarda en todos, y la fila se cuenta por el primero.
    const items = aplicables.flatMap((f) => f.indices.map((indice) => ({ indice, categoria: f.categoria })));
    const insertadas = await registrarDecisionesCandidatos(tenantId, desgloseId, items, e.accion, { motivo: m.motivo, actor: e.actor });
    const propias = new Set(insertadas.map((i) => claveFila(i.indice, i.categoria)));
    // Las que otra pestaña ganó en este mismo instante no cuentan como nuestras: sin inserción propia no hay reclamo.
    const efectivas = aplicables.filter((f) => propias.has(f.clave));

    let reclamos = 0;
    if (e.accion === 'reclamado' && efectivas.length > 0) {
      const porCategoria = new Map<string, FilaCandidato[]>();
      for (const f of efectivas) porCategoria.set(f.categoria, [...(porCategoria.get(f.categoria) ?? []), f]);
      // A37-S14-01: los ids de cada categoría se calculan ANTES; si una falla, se retiran las suyas y las de TODAS las que
      // aún no se procesaron (antes quedaban «reclamado» sin reclamo_id: fuera del seguimiento y con reintento = ya_decidido).
      const idsPorCategoria = new Map<string, string[]>();
      for (const [categoria, grupo] of porCategoria) {
        idsPorCategoria.set(categoria, insertadas.filter((i) => i.categoria === categoria && grupo.some((f) => f.indice === i.indice)).map((i) => i.id));
      }
      const pendientes = [...porCategoria.keys()];
      for (const [categoria, grupo] of porCategoria) {
        const idsGrupo = idsPorCategoria.get(categoria) ?? [];
        try {
          const fechas = grupo.map((f) => f.fecha).filter((x): x is string => x !== null).sort();
          const reclamoId = await crearReclamoDeCandidatos(tenantId, {
            desgloseId, proveedor: reporte.proveedor, categoria, nCruces: grupo.length,
            monto: r2(grupo.reduce((s, f) => s + (montoReclamo.get(f.clave) ?? f.monto), 0)), fechaCobroMasAntigua: fechas[0]!, enviadoEn: enviado,
          });
          await ligarDecisionesAReclamo(tenantId, idsGrupo, reclamoId);
          reclamos++;
          pendientes.shift();
        } catch (err) {
          // Sin reclamo no hay «reclamado»: se retira lo de este grupo y lo de los que faltaban, para que pueda reintentarse.
          const sinReclamo = pendientes.flatMap((c) => idsPorCategoria.get(c) ?? []);
          await retirarDecisionesCandidatos(tenantId, sinReclamo).catch((eRetiro) => {
            logger.error('peajes.candidatos_retiro_fallo', { tenant: tenantId, n: sinReclamo.length, err: eRetiro instanceof Error ? eRetiro.message : String(eRetiro) });
          });
          logger.error('peajes.candidatos_reclamo_fallo', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
          if (err instanceof ReclamoDeCategoriaAbierto) {
            // A39-S14-01: un reclamo de TODA la categoría ya cubre esos cruces: reclamarlos por candidatos los duplicaría.
            return { ok: false, error: tx('rest.ya_registraste_un_reclamo_de_toda', { categoria }) };
          }
          return { ok: false, error: tx('rest.no_se_pudo_registrar_el_reclamo', { categoria, v: reclamos > 0 ? t('acc.anteriores', { n: reclamos }) : '' }) };
        }
      }
    }
    if (e.accion === 'justificado') {
      // Las casetas que no deben cruzarse se justifican también donde la regla las lee (misma tabla que «Justificar este cruce»).
      const prohibidas = efectivas.filter((f) => f.categoria === 'caseta_no_debe_cruzarse').map((f) => ({ indice: f.indice, motivo: m.motivo ?? '' }));
      if (prohibidas.length > 0) {
        try {
          await guardarJustificacionesDeCruces(tenantId, desgloseId, prohibidas);
        } catch (errJust) {
          // A37-S14-01: si la regla no pudo leer la justificación, la decisión no se queda guardada a medias: se retira y se reintenta.
          await retirarDecisionesCandidatos(tenantId, insertadas.map((i) => i.id)).catch((eRetiro) => {
            logger.error('peajes.candidatos_retiro_fallo', { tenant: tenantId, n: insertadas.length, err: eRetiro instanceof Error ? eRetiro.message : String(eRetiro) });
          });
          throw errJust;
        }
      }
    }

    logger.info('peajes.candidatos_decididos', {
      tenant: tenantId, desglose: desgloseId, accion: e.accion, filas: efectivas.length, reclamos, lote: e.filtro !== undefined, actor: e.actor,
    });
    const omitidas = objetivo.length - efectivas.length;
    const base = tp('acc.cruces', efectivas.length, { hecho: VERBO[e.accion].hecho, reclamos: reclamos > 0 ? tp('acc.en_reclamos', reclamos) : '' });
    return { ok: true, aplicadas: efectivas.length, omitidas, reclamos, mensaje: omitidas > 0 && textoOmitidas ? t('acc.omitieron', { base, lista: textoOmitidas }) : base };
  } catch (err) {
    logger.error('peajes.candidatos_accion_fallo', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: tx('rest.no_se_pudo_guardar_la_decision') };
  }
}

/**
 * El borde del formulario: repite la puerta ADENTRO (una acción es un endpoint por POST directo), lee los
 * campos y llama al núcleo. Devuelve el resultado; la página decide a dónde volver.
 */
export async function ejecutarAccionDeFormulario(tenantId: string, fd: FormData): Promise<ResultadoAccion> {
  const { t: tx } = await getT('agentes');
  const sesion = await requireSessionTenant(RUTA_CANDIDATOS);
  if (!puedeOperarAgente(sesion.rol, 'peajes')) return { ok: false, error: tx('rest.tu_rol_no_puede_operar_reclamos') };
  if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { ok: false, error: tx('rest.esta_flota_no_es_la_tuya') };

  const campo = (k: string) => String(fd.get(k) ?? '').trim();
  const accion = campo('accion') as AccionCandidato;
  const base = { desgloseId: campo('desglose'), accion, actor: actorDePanel(sesion), motivo: campo('motivo') || null, enviadoEn: campo('enviado_en') || null };
  if (campo('modo') === 'filtro') {
    const entrada: Record<string, string | undefined> = {};
    for (const k of ['cat', 'estado', 'unidad', 'caseta', 'desde', 'hasta', 'orden']) entrada[k] = campo(`f_${k}`);
    const esperado = Number.parseInt(campo('esperado'), 10);
    return aplicarAccionCandidatos(tenantId, {
      ...base, filtro: { entrada, confirmar: campo('confirmar') === 'on', esperado: Number.isFinite(esperado) ? esperado : -1 },
    });
  }
  const indice = Number.parseInt(campo('indice'), 10);
  if (!Number.isInteger(indice) || indice < 0 || !campo('categoria')) return { ok: false, error: tx('rest.falta_el_candidato') };
  return aplicarAccionCandidatos(tenantId, { ...base, fila: { indice, categoria: campo('categoria') } });
}
