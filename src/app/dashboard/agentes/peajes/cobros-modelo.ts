import { fechaCorta, mxn, type IdiomaFormato } from '@/lib/formato';
import type { CobroDeArchivo } from '@/lib/likida/peajes/repo';
import { ETIQUETA_ESTADO_CANDIDATO, aplicaAccion, type FilaCandidato } from '@/lib/likida/peajes/candidatos_tabla';
import type { TAgentes } from '../i18n-agentes';
import type { Cobertura } from '@/lib/likida/peajes/cobertura_bitacora';

// Puro: del renglón de la base (y su tarifa, si la hay) a lo que pinta la tabla de Conciliación. `null` se pinta «sin dato», nunca 0.

export interface CandidatoDeCobro { indice: number; categoria: string; etiqueta: string; estado: string; pendiente: boolean; quePaso: string; queHacer: string; puedeReclamar: boolean }
export interface FilaCobro {
  id: string; fecha: string | null; hora: string | null; caseta: string | null; unidad: string | null; cobrado: string;
  esperado: string | null; notaEsperado: string | null; diferencia: string | null;
  tono: 'ok' | 'alerta' | 'gris'; estado: string; nota: string | null; detalle: Array<[string, string | null]>; candidatos: CandidatoDeCobro[];
}
export interface TarifaDeCobro { importe: number; confirmada: boolean; clase: number }

const MOTIVOS = ['sin_fecha', 'sin_gastos_en_ventana', 'contraparte_ya_reclamada', 'ambigua_monto_exacto', 'ambigua_en_tolerancia', 'monto_distinto'] as const;

export function filasDeCobros(cobros: readonly CobroDeArchivo[], o: {
  tarifas: ReadonlyMap<number, TarifaDeCobro>; candidatos: readonly FilaCandidato[]; reclamados: ReadonlySet<number>; idioma: IdiomaFormato; t: TAgentes;
  /** B2: solo cuando la flota no tiene viajes y sí bitácoras. Es un renglón del detalle; no toca el estado. */
  bitacora?: (unidad: string | null, fecha: string | null) => Cobertura | null;
}): FilaCobro[] {
  const { t, idioma } = o;
  return cobros.map((c) => {
    const tarifa = o.tarifas.get(c.indice) ?? null;
    const propios = o.candidatos.filter((x) => x.indices.includes(c.indice));
    const reclamado = o.reclamados.has(c.indice);
    const estado = reclamado ? t('pjp.e.reclamacion') : c.estatus === 'cuadra' ? t('pjp.e.conciliado') : c.estatus === 'no_cuadra' ? t('pjp.e.no_cuadra') : c.estatus === 'sin_contraparte' ? t('pjp.e.sin_contraparte') : t('pjp.e.pendiente');
    const motivo = c.motivo === null ? null : (MOTIVOS as readonly string[]).includes(c.motivo) ? t(`pjp.m.${c.motivo as (typeof MOTIVOS)[number]}`) : null;
    const nota = tarifa === null ? null : tarifa.confirmada ? t('pjp.tarifa_confirmada', { clase: tarifa.clase }) : t('pjp.tarifa_sin_confirmar', { clase: tarifa.clase });
    const unidad = c.unidadEconomico ?? c.unidadArchivo;
    return {
      id: c.id, fecha: c.fecha ? fechaCorta(c.fecha, idioma) : null, hora: c.hora, caseta: c.caseta, unidad, cobrado: mxn(c.monto, idioma),
      esperado: tarifa ? mxn(tarifa.importe, idioma) : null, notaEsperado: nota,
      diferencia: tarifa ? mxn(Math.round((c.monto - tarifa.importe) * 100) / 100, idioma) : null,
      tono: reclamado ? 'gris' : c.estatus === 'cuadra' ? 'ok' : 'alerta', estado, nota: motivo,
      detalle: [
        [t('pjp.d.fecha'), c.fecha ? `${fechaCorta(c.fecha, idioma)}${c.hora ? ` ${c.hora}` : ''}` : null],
        [t('pjp.col.unidad'), unidad], ['TAG', c.tag], [t('pjp.d.clase'), c.clase === null ? null : String(c.clase)],
        [t('pjp.d.viaje'), c.viajeFolio ?? (c.tieneViaje ? t('pjp.d.viaje_sin_folio') : t('pjp.d.sin_viaje'))],
        ...(o.bitacora ? [[t('pjp.b.rotulo'), textoCobertura(o.bitacora(c.unidadArchivo, c.fecha), t)] as [string, string | null]] : []),
        [t('pjp.col.cobrado'), mxn(c.monto, idioma)],
        [t('pjp.d.tarifa'), tarifa ? `${mxn(tarifa.importe, idioma)} · ${nota}` : null],
        [t('pjp.d.contra_gasto'), c.diferencia === null ? null : mxn(c.diferencia, idioma)],
      ],
      candidatos: propios.map((x) => ({
        indice: x.indice, categoria: x.categoria, etiqueta: x.etiquetaCategoria, estado: ETIQUETA_ESTADO_CANDIDATO[x.estado], pendiente: x.estado === 'pendiente',
        quePaso: x.quePaso, queHacer: x.queHacer, puedeReclamar: x.estado === 'pendiente' && aplicaAccion(x, 'reclamado').ok,
      })),
    };
  });
}

const textoCobertura = (c: Cobertura | null, t: TAgentes): string | null => (c === null ? null : t(`pjp.b.${c}`));

/** Las casetas con más candidatos pendientes (máx. 5). */
export function casetasConMasDiferencias(filas: readonly FilaCandidato[], tope = 5): Array<{ etiqueta: string; valor: number }> {
  const n = new Map<string, number>();
  for (const f of filas) if (f.estado === 'pendiente' && f.caseta) n.set(f.caseta, (n.get(f.caseta) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, tope).map(([etiqueta, valor]) => ({ etiqueta, valor }));
}

/**
 * «Por tipo de diferencia»: lo que las reglas de cobro señalan y nadie ha decidido, más lo que no concilia con los gastos de viaje. Son dos revisiones
 * distintas del mismo archivo: un cobro puede estar en las dos, por eso no se suman.
 */
export function tiposDeDiferencia(filas: readonly FilaCandidato[], archivo: { noCuadra: number; sinContraparte: number }, t: TAgentes): Array<{ etiqueta: string; valor: number }> {
  const porCategoria = new Map<string, Set<number>>();
  for (const f of filas) {
    if (f.estado !== 'pendiente') continue;
    const s = porCategoria.get(f.etiquetaCategoria) ?? new Set<number>();
    for (const i of f.indices) s.add(i);
    porCategoria.set(f.etiquetaCategoria, s);
  }
  return [...[...porCategoria].map(([etiqueta, s]) => ({ etiqueta, valor: s.size })), { etiqueta: t('pjp.e.no_cuadra'), valor: archivo.noCuadra }, { etiqueta: t('pjp.e.sin_contraparte'), valor: archivo.sinContraparte }]
    .filter((x) => x.valor > 0).sort((a, b) => b.valor - a.valor || a.etiqueta.localeCompare(b.etiqueta));
}
