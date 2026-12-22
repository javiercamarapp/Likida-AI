import type { TonoEstado } from '@/app/ui-v2/componentes';
import { InsigniaEstado } from './marco-viajes';
import type { ViajeEnCursoRow } from '@/lib/likida/repo_paginado';
import type { Semaforo } from '@/lib/likida/conductor/tablero';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LAS TRES PASTILLAS DE ESTADO DE LA OPERACIÓN DE VIAJES, en un solo archivo (`pill_estatus_unico.test.ts` lo vigila):
//   · estatus del viaje (en ruta = abierto / en cuadre / liquidado)  → Registro de viajes
//   · estado del aviso al chofer (sin avisar → aceptó)      → Registro de viajes y Despacho
//   · semáforo del viaje (a tiempo / atrasado / sin reporte) → Viajes en vivo
// Todas pintan con `InsigniaEstado` (símbolo + texto): el estado nunca depende solo del color. Un estatus que el mapa no conoce se pinta
// crudo en neutro — visible, no roto. Dos copias de este mapa se separan en el primer estatus nuevo.
// ═══════════════════════════════════════════════════════════════════════════

const CLAVE_ESTATUS = {
  liquidado: 'viajes.estatus.liquidado', en_cuadre: 'viajes.estatus.en_cuadre', abierto: 'vj.estado.en_ruta',
} as const;

/** El tono de cada `viaje.estatus` (el dominio lo fija el constraint `viaje_estatus_dominio`). */
const TONO_ESTATUS: Record<keyof typeof CLAVE_ESTATUS, TonoEstado> = { liquidado: 'ok', en_cuadre: 'warn', abierto: 'neutral' };

/** `viaje.estatus`: el rótulo sale del diccionario y el tono de `TONO_ESTATUS`; un valor fuera del dominio se pinta crudo en neutro. */
export function PillEstatusViaje({ estatus, tr = TR_OPERACION_ES }: { estatus: string; tr?: TrOperacion }) {
  const conocido = estatus in CLAVE_ESTATUS;
  const clave = conocido ? CLAVE_ESTATUS[estatus as keyof typeof CLAVE_ESTATUS] : null;
  const tono = conocido ? TONO_ESTATUS[estatus as keyof typeof CLAVE_ESTATUS] : 'neutral';
  return <InsigniaEstado tono={tono}>{clave ? tr.t(clave) : estatus}</InsigniaEstado>;
}

/** El estado del aviso, con las marcas reales de la confirmación (0058): sin avisar → avisado (con el conteo) → aceptó / escalado. */
export function PillAviso({ v, tr = TR_OPERACION_ES }: { v: Pick<ViajeEnCursoRow, 'aceptadoEn' | 'escaladoEn' | 'avisadoEn' | 'avisosEnviados'>; tr?: TrOperacion }) {
  const { t } = tr;
  if (v.aceptadoEn) return <InsigniaEstado tono="ok">{t('viajes.aviso.acepto')}</InsigniaEstado>;
  if (v.escaladoEn) return <InsigniaEstado tono="bad">{t('viajes.aviso.escalado')}</InsigniaEstado>;
  if (v.avisadoEn) return <InsigniaEstado tono="warn">{v.avisosEnviados > 1 ? t('viajes.aviso.avisadoN', { n: v.avisosEnviados }) : t('viajes.aviso.avisado')}</InsigniaEstado>;
  return <InsigniaEstado tono="muted">{t('viajes.aviso.sinavisar')}</InsigniaEstado>;
}

const SEMAFORO = {
  sin_reporte: { etiqueta: 'viajes.semaforo.sin_reporte', tono: 'bad' },
  atrasado: { etiqueta: 'viajes.semaforo.atrasado', tono: 'warn' },
  a_tiempo: { etiqueta: 'viajes.semaforo.a_tiempo', tono: 'ok' },
  sin_ancla: { etiqueta: 'viajes.semaforo.sin_ancla', tono: 'muted' },
  completo: { etiqueta: 'viajes.semaforo.completo', tono: 'muted' },
} as const satisfies Record<Semaforo, { etiqueta: string; tono: TonoEstado }>;

/** El semáforo del viaje en el tablero en vivo. */
export function PillSemaforo({ semaforo, tr = TR_OPERACION_ES }: { semaforo: Semaforo; tr?: TrOperacion }) {
  const s = SEMAFORO[semaforo];
  return <InsigniaEstado tono={s.tono}>{tr.t(s.etiqueta)}</InsigniaEstado>;
}
