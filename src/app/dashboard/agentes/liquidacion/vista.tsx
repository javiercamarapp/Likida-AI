import Link from 'next/link';
import { ArrowRight, Bot, BellRing, Flag, Link2, Settings } from 'lucide-react';
import './proto.css';
import type { LiqRow, DashboardKpis, HechoSolo, DineroObservadoTipo } from '@/lib/likida/analytics';
import { etiquetaConcepto, type PoliticaGasto } from '@/lib/likida/cuadre/engine';
import { mxn, mxnCompacto, numero, fechaCorta } from '@/lib/formato';
import { Bloque } from '../../bloque';
import { SeccionCola, type ColaProps } from './cola';

// El rótulo de cada tipo de diferencia vive en `rotulo-diferencia.ts`, tipado
// contra `TipoDiferencia` completo (M10) — aquí había 3 renglones para ~35 tipos.
import { rotuloDiferencia as rotuloTipo } from './rotulo-diferencia';
import { Barras, Dona } from '@/app/ui-proto/graficas';
import { BarList, EsqBloque, EsqCifras, EstadoVacio, FilaTarjetas, Icono, StatusChip, Tarjeta, TablaBase, TiraCifras, type TonoEstado } from '../piezas';
import { TR_ES, rico, type TrAgentes } from '../i18n-agentes';
import { getT } from '@/lib/i18n/servidor';

/** Los conteos del ciclo. `porRevisar` sale de los KPIs; los otros tres, de
 *  `contarViajes`. Van juntos porque los pinta UNA sola tarjeta. */
export interface CicloLiquidacion {
  abiertos: number | null;
  enCuadre: number | null;
  porRevisar: number;
  liquidados: number | null;
}

/** Las cuatro fuentes de "Lo que hizo solo", en un solo paquete: la tarjeta
 *  aterriza completa y no a pedazos. */
export interface HizoSolo {
  hechos: HechoSolo[] | null;
  huerfanos: { resueltos: number; totales: number } | null;
  docsProcesados: number | null;
  /** Lecturas de IA del agente (sin chat). null = no se pudo leer. */
  actividadIa: number | null;
}

/**
 * FE-14: `extra` ya no es un paquete de VALORES sino de PROMESAS. La página
 * las lanza todas juntas y cada tarjeta espera SOLO la suya — pasar el valor
 * ya esperado volvería a serializar aquí lo que allá se paralelizó.
 */
export interface ExtraAgenteLiquidacion {
  /** ¿El rol puede abrir /dashboard/configuracion? (El contador no —
   *  esconder el link vale más que un clic que rebota.) No es una lectura:
   *  se resuelve con la sesión y viaja como valor. */
  puedeVerReglas: boolean;
  ciclo: Promise<CicloLiquidacion>;
  /** Cierres por día (últimas 12 semanas). null = no se pudo leer. */
  cierresPorDia: Promise<Array<{ fecha: string; valor: number }> | null>;
  hizoSolo: Promise<HizoSolo>;
  porTipo: Promise<DineroObservadoTipo[] | null>;
  /** Diferencias por operador, ya en forma de barras (top, solo >0). */
  operadores: Promise<Array<{ etiqueta: string; valor: number }> | null>;
  politica: Promise<PoliticaGasto[] | null>;
}

/**
 * El render del Agente de Liquidación de Ruta (v2, 13-ago-2026: "gráficas,
 * algo visual… estilo minimalista elegante premium como el dashboard
 * inicial"). Tres zonas: la firma del humano (cola), la evidencia de que el
 * agente trabaja (ciclo, calendario, lo-que-hizo-solo), y el criterio con el
 * que juzga (dinero observado, operadores, sus reglas).
 *
 * Cada sección degrada por su cuenta: un dato que no se pudo leer enseña su
 * leyenda honesta sin tumbar la página — y un cero MEDIDO sí se grafica. Y
 * desde FE-14 cada una además LLEGA por su cuenta: la barra de página sale
 * con el primer flush y las nueve tarjetas aterrizan conforme contestan sus
 * consultas, cada una con un esqueleto de su alto.
 */
export function VistaAgenteLiquidacion({
  kpis, liquidaciones, cola, extra, sufijo, notificaciones, externas, tr = TR_ES,
}: {
  /** Primario: falla CERRADO. Su bloque enseña `EstadoError` — nunca un
   *  "0 por revisar" que nadie midió. */
  kpis: Promise<DashboardKpis>;
  /** Las 50 liquidaciones más recientes — SOLO para «últimos cierres».
   *  La cola YA NO sale de aquí (FE-5): un recorte de 2.4 h escondía justo a
   *  las que más llevaban esperando firma. */
  liquidaciones: Promise<LiqRow[]>;
  /** La cola de revisión de verdad: su propia consulta, por antigüedad, por
   *  llave y con `count` real. Ver `cola.tsx`. */
  cola: ColaProps;
  extra: ExtraAgenteLiquidacion;
  sufijo: string;
  /** La sección de Notificaciones, ya renderizada en el servidor
   *  (`SeccionNotificaciones`). Entra como ReactNode y no como datos: esta
   *  vista no debe importar el motor de avisos, que trae `supabaseAdmin`. */
  notificaciones?: React.ReactNode;
  /** «Liquidaciones externas» (0370): las que calculó el SAP/TMS de la flota y
   *  Likida solo entrega. Entra ya renderizada (con su `Bloque`) por la misma
   *  razón que `notificaciones`: la vista no importa el repositorio de datos. */
  externas?: React.ReactNode; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  return (
    <div className="ag-pantalla stack">
      <Bloque mensaje={tx('liquidacion.vista.no_se_pudieron_leer_los')} esqueleto={<EsqCifras />}>
        <BloqueKpis kpis={kpis} />
      </Bloque>

      <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_leer_la')} esqueleto={<EsqBloque alto={260} />}>
        <SeccionCola {...cola} />
      </Bloque>

      {externas}

      {/* ── La evidencia de que trabaja ── */}
      <FilaTarjetas variante="4-4-4">
        <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_contar_el')} esqueleto={<EsqBloque alto={160} />}>
          <BloqueCiclo ciclo={extra.ciclo} />
        </Bloque>
        <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_leer_la_2')} esqueleto={<EsqBloque alto={160} />}>
          <BloqueCierres cierresPorDia={extra.cierresPorDia} />
        </Bloque>
        <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_leer_el')} esqueleto={<EsqBloque alto={160} />}>
          <BloqueHizoSolo hizoSolo={extra.hizoSolo} />
        </Bloque>
      </FilaTarjetas>

      {/* ── El criterio con el que juzga ── */}
      <FilaTarjetas variante="4-4-4">
        <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_leer_el_2')} esqueleto={<EsqBloque alto={240} />}>
          <BloqueDineroObservado porTipo={extra.porTipo} />
        </Bloque>
        <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_leer_el_3')} esqueleto={<EsqBloque alto={240} />}>
          <BloqueOperadores operadores={extra.operadores} />
        </Bloque>
        <Bloque mensaje={tx('liquidacion.vista.no_se_pudo_leer_la_3')} esqueleto={<EsqBloque alto={240} />}>
          <BloqueReglas politica={extra.politica} puedeVerReglas={extra.puedeVerReglas} sufijo={sufijo} />
        </Bloque>
      </FilaTarjetas>

      <Bloque mensaje={tx('liquidacion.vista.no_se_pudieron_leer_los_2')} esqueleto={<EsqBloque alto={260} />}>
        <BloqueUltimosCierres liquidaciones={liquidaciones} sufijo={sufijo} />
      </Bloque>

      {notificaciones}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// LOS BLOQUES. Cada uno espera SOLO su promesa.
// ═══════════════════════════════════════════════════════════════════════════

async function BloqueKpis({ kpis: pKpis }: { kpis: Promise<DashboardKpis> }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const kpis = await pKpis;
  return (
    <TiraCifras etiqueta={tx('liquidacion.vista.liquidaciones_de_la_flota')} items={[
      // FE-17: es el acumulado HISTÓRICO — a escala 50k son miles de millones y `$9,000,000,000.00` no cabe en un cuarto de fila.
      // `mxnCompacto` abrevia SOLO a partir del millón; debajo es `mxn()` exacto.
      { info: 'liquidacion.monto_comprobado', etiqueta: tx('liquidacion.vista.monto_comprobado'), valor: mxnCompacto(kpis.montoComprobado, tr.idioma), nota: tx('liquidacion.vista.historico_2') },
      { info: 'liquidacion.tasa_cuadre', etiqueta: tx('liquidacion.vista.tasa_de_cuadre'), valor: kpis.viajesLiquidados === 0 ? '—' : `${numero(kpis.tasaCuadre)}%`, nota: tx('liquidacion.vista.liquidaciones', { viajesLiquidados: numero(kpis.viajesLiquidados) }) },
      // BLOQ-6: este KPI es el del MOTOR («no pude cuadrarla»), no el de la firma. La cola de abajo cuenta lo que espera FIRMA —que incluye
      // las de diferencias— y sale de su propia consulta: dos números distintos con su rótulo distinto.
      { info: 'liquidacion.por_revisar', etiqueta: tx('liquidacion.vista.por_revisar'), valor: numero(kpis.porRevisar), nota: tx('liquidacion.vista.el_agente_no_pudo_cuadrarlas') },
      { info: 'liquidacion.con_diferencias', etiqueta: tx('liquidacion.vista.con_diferencias'), valor: numero(kpis.conDiferencias) },
    ]} />
  );
}

async function BloqueCiclo({ ciclo }: { ciclo: Promise<CicloLiquidacion> }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const funnel = await ciclo;
  // Barras SOLO de lo VIVO (auditoría 13-ago): "Liquidados" es acumulado
  // histórico y en meses domina la escala — las etapas vivas se volverían
  // astillas invisibles. Lo vivo se grafica; el histórico es una línea.
  const cicloVivoLegible = funnel.abiertos !== null && funnel.enCuadre !== null;
  const pasosVivos = cicloVivoLegible
    ? [
        { clave: 'abiertos', etiqueta: tx('liquidacion.vista.abiertos'), valor: funnel.abiertos as number },
        { clave: 'en_cuadre', etiqueta: tx('liquidacion.vista.en_cuadre'), valor: funnel.enCuadre as number },
        { clave: 'por_revisar', etiqueta: tx('liquidacion.vista.por_revisar'), valor: funnel.porRevisar },
      ]
    : [];
  const hayCicloVivo = cicloVivoLegible && pasosVivos.some((p) => p.valor > 0);
  if (!cicloVivoLegible) {
    return <Tarjeta titulo={tx('liquidacion.vista.viajes_en_curso')} info="liquidacion.viajes_en_curso" estado="error" mensaje={tx('liquidacion.vista.no_se_pudo_contar_el_2')} />;
  }
  if (!hayCicloVivo) {
    return (
      <Tarjeta titulo={tx('liquidacion.vista.viajes_en_curso')} info="liquidacion.viajes_en_curso" estado="vacio" mensaje={tx('liquidacion.vista.nada_vivo_en_el_ciclo')} detalle={tx('liquidacion.vista.el_proximo_viaje_que_despaches')}>
        {null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo={tx('liquidacion.vista.viajes_en_curso')} info="liquidacion.viajes_en_curso">
      <p className="muted sm">{tx('liquidacion.vista.la_foto_de_ahora_mismo')}</p>
      {/* BarList y no embudo A PROPÓSITO: el embudo imprime conversión paso a paso y este ciclo no es un embudo decreciente. */}
      <BarList etiqueta={tx('liquidacion.vista.viajes_en_curso_por_etapa')} items={pasosVivos} />
      {funnel.liquidados !== null && (
        <p className="muted sm liqp-pie">
          {rico(tx('liquidacion.vista.viajes_liquidados_en_total_historico'), { strong: <strong className="ag-num">{numero(funnel.liquidados)}</strong> })}
        </p>
      )}
    </Tarjeta>
  );
}

async function BloqueCierres({ cierresPorDia }: {
  cierresPorDia: Promise<Array<{ fecha: string; valor: number }> | null>;
}) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const dias = await cierresPorDia;
  const total = dias?.reduce((s, d) => s + d.valor, 0) ?? 0;
  if (dias === null) {
    return <Tarjeta titulo={tx('liquidacion.vista.cierres_por_dia')} info="liquidacion.cierres_por_dia" estado="error" mensaje={tx('liquidacion.vista.no_se_pudo_leer_la_4')} />;
  }
  if (total <= 0) {
    return (
      <Tarjeta titulo={tx('liquidacion.vista.cierres_por_dia')} info="liquidacion.cierres_por_dia" estado="vacio" mensaje={tx('liquidacion.vista.sin_cierres_en_12_semanas')} detalle={tx('liquidacion.vista.cada_dia_con_cierres_pinta')}>
        {null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo={tx('liquidacion.vista.cierres_por_dia')} info="liquidacion.cierres_por_dia">
      <p className="muted sm">{tx('liquidacion.vista.ultimas_12_semanas')}</p>
      <Barras aria={tx('liquidacion.vista.liquidaciones_cerradas_por_dia_ultim')} valores={dias.map((d) => d.valor)}
        etiquetas={dias.map((d) => fechaCorta(d.fecha, tr.idioma))} ancho={360} alto={150} hi={dias.length - 1} />
      <p className="muted sm liqp-pie">{tx('liquidacion.vista.liquidaciones_cerradas_en_la_ventana', { total: numero(total) })}</p>
    </Tarjeta>
  );
}

async function BloqueHizoSolo({ hizoSolo }: { hizoSolo: Promise<HizoSolo> }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { hechos, huerfanos, docsProcesados, actividadIa } = await hizoSolo;
  if (hechos === null) {
    return <Tarjeta titulo={tx('liquidacion.vista.lo_que_hizo_solo')} info="liquidacion.hizo_solo" estado="error" mensaje={tx('liquidacion.vista.no_se_pudo_leer_el_4')} />;
  }
  if (hechos.length === 0 && !(huerfanos && huerfanos.resueltos > 0)) {
    return (
      <Tarjeta titulo={tx('liquidacion.vista.lo_que_hizo_solo')} info="liquidacion.hizo_solo" estado="vacio" mensaje={tx('liquidacion.vista.aun_nada_que_presumir')}
        detalle={tx('liquidacion.vista.cuando_el_agente_mande_un')}>
        {null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo={tx('liquidacion.vista.lo_que_hizo_solo')} info="liquidacion.hizo_solo">
      <ul className="ag-lista">
        {hechos.map((h, i) => (
          <li key={i} className="liqp-hecho">
            <span className="ag-nota" data-tono={h.tipo === 'recordatorio' ? undefined : 'warn'}>
              <Icono icono={h.tipo === 'recordatorio' ? BellRing : Flag} />
            </span>
            <div>
              {h.tipo === 'recordatorio'
                ? <span>{rico(tx('liquidacion.vista.le_recordo_a_comprobar_el'), { strong: <strong>{h.operador ?? tx('liquidacion.vista.el_operador')}</strong>, folio: h.folio })}</span>
                : <span>{rico(tx('liquidacion.vista.escalo_el_viaje_para_atencion'), { strong: <strong>{h.folio}</strong> })}</span>}
              <span className="ag-sub">{fechaCorta(h.cuando, tr.idioma)}</span>
            </div>
          </li>
        ))}
        {huerfanos && huerfanos.resueltos > 0 && (
          <li className="liqp-hecho">
            <span className="ag-nota" data-tono="ok"><Icono icono={Link2} /></span>
            <span>{rico(tx('liquidacion.vista.amarro_solo_comprobantes_que_llegaro'), { strong: <strong>{numero(huerfanos.resueltos)}</strong> })}</span>
          </li>
        )}
      </ul>
      {(docsProcesados !== null || actividadIa !== null) && (
        <p className="muted sm liqp-pie">
          {rico(tx('liquidacion.vista.historico'), { v0: docsProcesados !== null && (
            <>{rico(tx('liquidacion.vista.comprobantes_leidos'), { strong: <strong className="ag-num">{numero(docsProcesados)}</strong> })}</>
          ), v1: docsProcesados !== null && actividadIa !== null && ' · ', v2: actividadIa !== null && (
            <>{rico(tx('liquidacion.vista.lecturas_de_ia'), { strong: <strong className="ag-num">{numero(actividadIa)}</strong> })}</>
          ), v3: ' ' })}
        </p>
      )}
    </Tarjeta>
  );
}

export async function BloqueDineroObservado({ porTipo: p }: { porTipo: Promise<DineroObservadoTipo[] | null> }) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const porTipo = await p;
  const totalObservado = porTipo?.reduce((s, t) => s + t.monto, 0) ?? 0;
  if (porTipo === null) {
    return <Tarjeta titulo={tx('liquidacion.vista.dinero_observado')} info="liquidacion.dinero_observado" estado="error" mensaje={tx('liquidacion.vista.no_se_pudo_leer_el_5')} />;
  }
  if (porTipo.length === 0) {
    return (
      <Tarjeta titulo={tx('liquidacion.vista.dinero_observado')} info="liquidacion.dinero_observado" estado="vacio" mensaje={tx('liquidacion.vista.sin_diferencias_detectadas')}
        detalle={tx('liquidacion.vista.cuando_el_agente_atrape_un')}>
        {null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo={tx('liquidacion.vista.dinero_observado')} info="liquidacion.dinero_observado">
      <p className="muted sm">{tx('liquidacion.vista.todas_las_diferencias_que_el')}</p>
      <div className="liqp-dona">
        <Dona formato={(v) => mxn(v, tr.idioma)} aria={tx('liquidacion.vista.dinero_observado_por_tipo_de')} partes={porTipo.map((t) => ({ etiqueta: rotuloTipo(t.tipo, tx), valor: t.monto }))} />
        <b className="ag-grande">{mxn(totalObservado, tr.idioma)}</b>
      </div>
      <ul className="ag-sinlista liqp-lineas">
        {porTipo.map((t) => (
          <li key={t.tipo}>
            <span className="muted">{rotuloTipo(t.tipo, tx)} · {numero(t.n)}</span>
            <span className="ag-num">{mxn(t.monto, tr.idioma)}</span>
          </li>
        ))}
      </ul>
    </Tarjeta>
  );
}

async function BloqueOperadores({ operadores: p }: {
  operadores: Promise<Array<{ etiqueta: string; valor: number }> | null>;
}) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const operadores = await p;
  if (operadores === null) {
    return <Tarjeta titulo={tx('liquidacion.vista.diferencias_por_operador')} info="liquidacion.por_operador" estado="error" mensaje={tx('liquidacion.vista.no_se_pudo_leer_el_5')} />;
  }
  if (operadores.length === 0) {
    return (
      <Tarjeta titulo={tx('liquidacion.vista.diferencias_por_operador')} info="liquidacion.por_operador" estado="vacio" mensaje={tx('liquidacion.vista.ningun_operador_acumula_diferencias')} detalle={tx('liquidacion.vista.la_senal_que_quieres_ver')}>
        {null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo={tx('liquidacion.vista.diferencias_por_operador')} info="liquidacion.por_operador">
      <p className="muted sm">{tx('liquidacion.vista.liquidaciones_con_diferencia_por_ope')}</p>
      <BarList etiqueta={tx('liquidacion.vista.liquidaciones_con_diferencia_por_ope_2')} items={operadores.map((o, i) => ({ clave: `${i}-${o.etiqueta}`, etiqueta: o.etiqueta, valor: o.valor }))} />
    </Tarjeta>
  );
}

async function BloqueReglas({ politica: p, puedeVerReglas, sufijo }: {
  politica: Promise<PoliticaGasto[] | null>; puedeVerReglas: boolean; sufijo: string;
}) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const politica = await p;
  /* "Ver", no "Editar": Configuración hoy es solo lectura — un botón que promete editar y no edita es un botón que miente.
     Cuando esa página edite, esto vuelve a ser "Editar". */
  const ver = puedeVerReglas ? (
    <Link href={`/dashboard/configuracion${sufijo}`} title={tx('liquidacion.vista.ver_la_configuracion_completa')} className="ag-enlace ag-nowrap">
      {rico(tx('liquidacion.vista.ver'), { el: <Icono icono={Settings} tam={14} /> })}
    </Link>
  ) : null;
  if (politica === null) {
    return <Tarjeta titulo={tx('liquidacion.vista.sus_reglas')} info="liquidacion.reglas" acciones={ver} estado="error" mensaje={tx('liquidacion.vista.no_se_pudo_leer_la_5')} />;
  }
  return (
    <Tarjeta titulo={tx('liquidacion.vista.sus_reglas')} info="liquidacion.reglas" acciones={ver}>
      <ul className="ag-sinlista liqp-lineas">
        {politica.map((pg) => (
          <li key={pg.concepto}>
            <span className="muted">{etiquetaConcepto(pg.concepto)}</span>
            <span className="ag-num">
              {pg.topeMonto !== undefined ? mxn(pg.topeMonto, tr.idioma) : pg.requiereCfdi ? tx('liquidacion.vista.requiere_cfdi') : tx('liquidacion.vista.sin_tope')}
            </span>
          </li>
        ))}
      </ul>
    </Tarjeta>
  );
}

async function BloqueUltimosCierres({ liquidaciones, sufijo }: {
  liquidaciones: Promise<LiqRow[]>; sufijo: string;
}) {
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const liqs = await liquidaciones;
  const cierres = liqs.filter((l) => l.estatus !== 'revisar').slice(0, 5);
  return (
    <Tarjeta titulo={tx('liquidacion.vista.ultimos_cierres')} info="liquidacion.ultimos_cierres">
      {cierres.length === 0 ? (
        <EstadoVacio icono={Bot} titulo={tx('liquidacion.vista.aun_sin_cierres')}>
          {tx('liquidacion.vista.el_agente_todavia_no_cierra')}
        </EstadoVacio>
      ) : (
        <TablaLiqs tr={tr} filas={cierres} sufijo={sufijo} conVer />
      )}
    </Tarjeta>
  );
}

const ESTATUS: Record<string, { rotulo: string; tono: TonoEstado }> = {
  cuadrada: { rotulo: 'Cuadrada', tono: 'ok' },
  con_diferencias: { rotulo: 'Con diferencias', tono: 'warn' },
  revisar: { rotulo: 'Por revisar', tono: 'bad' },
};

function TablaLiqs({ filas, sufijo, conVer, tr = TR_ES }: { filas: LiqRow[]; sufijo: string; conVer?: boolean; tr?: TrAgentes; }) {
  const { t: tx } = tr;
  return (
    <TablaBase<LiqRow>
      etiqueta={tx('liquidacion.vista.viajes_de_la_liquidacion')}
      filas={filas}
      idFila={(l) => l.id}
      columnas={[
        { id: 'viaje', titulo: tx('liquidacion.vista.viaje'), principal: true, celda: (l) => <strong>{l.folio}</strong> },
        { id: 'fecha', titulo: tx('liquidacion.vista.fecha'), celda: (l) => <span className="muted">{fechaCorta(l.creadoEn, tr.idioma)}</span> },
        { id: 'comprobado', titulo: tx('liquidacion.vista.comprobado'), alinear: 'der', celda: (l) => <span className="ag-num">{mxn(l.comprobado, tr.idioma)}</span> },
        { id: 'diferencia', titulo: tx('liquidacion.vista.diferencia'), alinear: 'der', celda: (l) => <span className={l.diferencia !== 0 ? 'ag-num liqp-neg' : 'ag-num'}>{mxn(l.diferencia, tr.idioma)}</span> },
        {
          id: 'estatus', titulo: tx('liquidacion.vista.estatus'), celda: (l) => {
            const e = ESTATUS[l.estatus] ?? { rotulo: l.estatus, tono: 'muted' as const };
            return <StatusChip tono={e.tono}>{e.rotulo}</StatusChip>;
          },
        },
        ...(conVer ? [{
          id: 'ver', titulo: tx('liquidacion.vista.ver_el_viaje'), alinear: 'der' as const, celda: (l: LiqRow) => (
            <Link href={`/dashboard/${l.id}${sufijo}`} className="ag-enlace ag-nowrap">{rico(tx('liquidacion.vista.ver_2'), { el: <Icono icono={ArrowRight} tam={14} /> })}</Link>
          ),
        }] : []),
      ]}
    />
  );
}
