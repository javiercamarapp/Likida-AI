import { Bell, Flag } from 'lucide-react';
import { fechaCorta, mxnEntero, numero, porcentaje } from '@/lib/formato';
import { BotonEnlace, StatusChip, Tarjeta, TablaBase, type TonoEstado } from '@/app/ui-v2/componentes';
import { BarList, Bullet, Columnas, KindBadge, type ItemKpi } from '@/app/ui-v2/graficas';
import { rotuloDiferencia } from './agentes/liquidacion/rotulo-diferencia';
import { PERIODO_RANGO, RUTA_LIQUIDACION, type DatosResumen, type ViajeReciente } from './resumen-modelo';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';

/** ¿Este rol (en este perfil) abre esa pantalla? Sin ello el enlace no se ofrece: nunca un KPI que rebota. */
type PuedeRuta = (ruta: string) => boolean;
const siempre: PuedeRuta = () => true;

// Las tarjetas de datos del Resumen v2. Componentes de servidor, puros sobre `DatosResumen`: sin lectura propia, sin cifra
// inventada (null = «—» / «No es cero»).

/** La tira de KPI: una celda por área (DISENO-ACUERDO #9). Sin acceso al dinero, las mismas áreas pero con conteos. */
export function itemsKpi(d: DatosResumen, sufijo: string, puede: PuedeRuta = siempre, t: TResto = T_RESTO_ES): ItemKpi[] {
  const enlace = (ruta: string) => (puede(ruta) ? `${ruta}${sufijo}` : undefined);
  const k = d.kpis;
  const periodo = PERIODO_RANGO[d.rango];
  const selloLiq = `Liquidaciones · ${periodo}`;
  const hrefLiq = enlace(RUTA_LIQUIDACION);
  const cp = d.cartaPorte;
  const cartaPorte: ItemKpi = {
    etiqueta: t('op.carta_porte_completas'), metrica: 'cumplimiento_carta_porte', info: 'resumen.carta_porte_completas', href: enlace('/dashboard/agentes/carta-porte'),
    valor: cp === null || cp.total === 0 ? null : cp.completas,
    sello: cp === null ? undefined : cp.total === 0 ? 'Sin viajes abiertos' : `de ${numero(cp.total)} · viajes abiertos`,
    conteo: true,
  };
  const porRevisar: ItemKpi = {
    etiqueta: t('op.por_revisar_2'), metrica: 'requiere_accion', info: 'resumen.por_firmar', href: hrefLiq,
    valor: k ? k.porRevisar : null, sello: selloLiq, conteo: true,
  };
  if (d.veDinero) {
    const p = d.peajes;
    return [
      { etiqueta: t('op.monto_comprobado'), metrica: 'dinero_comprobado', info: 'resumen.monto_comprobado', href: hrefLiq, valor: k ? mxnEntero(k.montoComprobado) : null, sello: selloLiq },
      porRevisar,
      {
        etiqueta: t('op.peajes_del_periodo'), metrica: 'gasto_peajes', info: 'resumen.peajes_periodo', href: enlace('/dashboard/agentes/peajes'),
        valor: p && p.total !== null ? mxnEntero(p.total) : null,
        sello: p && p.total !== null ? (p.semanas === 1 ? t('op.casetas_semana_en_curso') : t('op.casetas_ultimas_semanas', { semanas: p.semanas })) : undefined,
      },
      cartaPorte,
    ];
  }
  return [
    { etiqueta: t('op.liquidaciones_cerradas'), metrica: 'volumen_viajes', info: 'resumen.liquidaciones_cerradas', href: hrefLiq, valor: k ? k.viajesLiquidados : null, sello: selloLiq, conteo: true,
      // Sparkline REAL: los cierres de las últimas semanas (la misma lectura de «Liquidaciones cerradas por semana»); sin lectura no hay línea.
      serie: d.cierres && d.cierres.some((c) => c.valor > 0) ? d.cierres.map((c) => c.valor) : undefined },
    porRevisar,
    // Es un CONTEO de liquidaciones ya cerradas (observado), no una proyección: el sello «Estimado» queda para lo que se estima.
    { etiqueta: t('op.con_diferencias'), metrica: 'diferencias_por_cuadrar', tipo: 'observado', info: 'resumen.con_diferencias', href: hrefLiq, valor: k ? k.conDiferencias : null, sello: selloLiq, conteo: true },
    cartaPorte,
  ];
}

/** La tira de una flota cuyas liquidaciones llegan de SU sistema (sin viajes cerrados aquí): cuatro ceros de viajes no la describen. */
export function itemsKpiDesgloses(
  d: DatosResumen, a: { recibidos: number; enviados: number; atencion?: number | null }, sufijo: string, puede: PuedeRuta = siempre, t: TResto = T_RESTO_ES,
): ItemKpi[] {
  const enlace = (ruta: string) => (puede(ruta) ? `${ruta}${sufijo}` : undefined);
  const periodo = `${t('op.liquidaciones_de_tu_sistema')} · ${PERIODO_RANGO[d.rango]}`;
  const carta = itemsKpi(d, sufijo, puede, t).at(-1)!;
  return [
    { etiqueta: t('op.desgloses_recibidos'), metrica: 'volumen_viajes', info: 'resumen.desgloses_recibidos', href: enlace(RUTA_LIQUIDACION), valor: a.recibidos, sello: periodo, conteo: true },
    { etiqueta: t('op.desgloses_enviados'), metrica: 'volumen_viajes', info: 'resumen.desgloses_enviados', href: enlace(RUTA_LIQUIDACION), valor: a.enviados, sello: periodo, conteo: true },
    { etiqueta: t('op.bitacoras_en_atencion'), metrica: 'requiere_accion', info: 'resumen.desgloses_atencion', href: enlace(`${RUTA_LIQUIDACION}/atencion`), valor: a.atencion ?? null, sello: t('op.liquidaciones_de_tu_sistema_ahora'), conteo: true },
    carta,
  ];
}

export function TarjetaCierres({ d, t = T_RESTO_ES }: { d: DatosResumen; t?: TResto }) {
  const c = d.cierres;
  const total = c ? c.reduce((s, x) => s + x.valor, 0) : 0;
  return (
    <Tarjeta
      titulo={t('op.liquidaciones_cerradas_por_semana')} info="resumen.cierres_semana" className="rv-res__cierres"
      estado={c === null ? 'error' : 'ok'} reintentar
      acciones={c && total > 0 ? <span className="rv-res__nota">{numero(total)}{' '}{t('op.en_semanas_la_ultima_en_curso', { length: c.length })}</span> : undefined}
    >
      {c ? <Columnas datos={c.map((x) => ({ etiqueta: x.etiqueta, valor: x.valor, parcial: x.parcial, largo: `Semana del ${x.etiqueta}` }))} unidad="cierres" matiz={1} etiqueta={t('op.liquidaciones_cerradas_por_semana_ultimas_ocho')} formato="numero" vacio={t('op.sin_liquidaciones_cerradas_en_las_ultimas')} /> : null}
    </Tarjeta>
  );
}

/** Columnas mensuales a todo el ancho (plantilla Portada de Rovaq): la misma serie diaria de cierres, por mes calendario. null = no se pudo leer. */
export function TarjetaCierresMensuales({ d, t = T_RESTO_ES }: { d: DatosResumen; t?: TResto }) {
  const m = d.mensuales ?? null;
  const total = m ? m.reduce((s, x) => s + x.valor, 0) : 0;
  return (
    <Tarjeta
      titulo={t('op.res.cierres_mes')} info="resumen.cierres_semana" className="rv-res__cierres"
      estado={m === null ? 'error' : 'ok'} reintentar
      acciones={m && total > 0 ? <span className="rv-res__nota">{t('op.res.cierres_mes_nota', { total: numero(total), n: m.length })}</span> : undefined}
    >
      {m ? <Columnas datos={m.map((x) => ({ etiqueta: x.etiqueta, valor: x.valor, parcial: x.parcial, largo: `Mes de ${x.etiqueta}` }))} unidad="cierres" matiz={1} etiqueta={t('op.res.cierres_mes')} formato="numero" vacio={t('op.res.cierres_mes_vacio')} /> : null}
    </Tarjeta>
  );
}

function Dato({ etiqueta, children, sello }: { etiqueta: string; children: React.ReactNode; sello?: React.ReactNode }) {
  return <div className="rv-dato"><dt>{etiqueta}</dt><dd>{children}{sello}</dd></div>;
}

export function TarjetaDiferencias({ d, t = T_RESTO_ES }: { d: DatosResumen; t?: TResto }) {
  const k = d.kpis;
  return (
    <Tarjeta titulo={d.veDinero ? t('op.diferencias_vs_recuperado') : t('op.diferencias_en_liquidaciones')} info="resumen.diferencias_recuperado" estado={k === null ? 'error' : 'ok'} reintentar>
      {k ? (
        <>
          <dl className="rv-datos">
            {d.veDinero ? <Dato etiqueta={t('op.diferencia_detectada')}>{mxnEntero(k.diferenciaDetectada)}</Dato> : null}
            {d.veDinero ? <Dato etiqueta={t('op.recuperado')} sello={<KindBadge tipo="sin_dato" />}>—</Dato> : null}
            <Dato etiqueta={t('op.con_diferencias')}>{numero(k.conDiferencias)} de {numero(k.viajesLiquidados)}</Dato>
            {!d.veDinero ? <Dato etiqueta={t('op.por_revisar_2')}>{numero(k.porRevisar)}</Dato> : null}
          </dl>
          <div data-cero-fuente="">
            <Bullet valor={k.viajesLiquidados > 0 ? k.tasaCuadre : null} maximo={100} matiz={3} etiqueta={t('op.cuadre_sin_diferencias')} formato={(v) => porcentaje(v, 0)} />
          </div>
        </>
      ) : null}
    </Tarjeta>
  );
}

/** «Top»: dónde más pesan las diferencias del historial, por tipo. Solo con acceso al dinero; null = «No es cero», nunca una barra en cero. */
export function TarjetaTopTipos({ d, t = T_RESTO_ES }: { d: DatosResumen; t?: TResto }) {
  const tipos = d.porTipo ? [...d.porTipo].filter((x) => x.monto > 0).sort((a, b) => b.monto - a.monto).slice(0, 5) : null;
  const tope = tipos && tipos.length ? tipos[0].monto : 1;
  return (
    <Tarjeta titulo={t('op.donde_mas_pesa_historial')} info="resumen.diferencias_recuperado" estado={tipos === null ? 'error' : tipos.length === 0 ? 'vacio' : 'ok'} reintentar
      mensaje={tipos && tipos.length === 0 ? t('op.sin_diferencias_registradas') : undefined}>
      {tipos && tipos.length > 0 ? (
        <BarList etiqueta={t('op.donde_mas_pesan_las_diferencias')} matiz={6} maximo={tope} formato={mxnEntero}
          items={tipos.map((x) => ({ clave: x.tipo, etiqueta: rotuloDiferencia(x.tipo), valor: x.monto }))} />
      ) : null}
    </Tarjeta>
  );
}

export function TarjetaHizoSolo({ d, sufijo, puede = siempre, t = T_RESTO_ES }: { d: DatosResumen; sufijo: string; puede?: PuedeRuta; t?: TResto }) {
  const h = d.hechos;
  return (
    <Tarjeta
      titulo={t('op.lo_que_hizo_solo')} info="resumen.lo_que_hizo_solo" estado={h === null ? 'error' : h.length === 0 ? 'vacio' : 'ok'} reintentar
      mensaje={h && h.length === 0 ? t('op.el_agente_todavia_no_ha_actuado') : undefined}
      acciones={puede(RUTA_LIQUIDACION) ? <BotonEnlace tamano="sm" variante="ghost" href={`${RUTA_LIQUIDACION}${sufijo}`}>{t('op.ver_actividad')}</BotonEnlace> : undefined}
    >
      {h && h.length ? (
        <ul className="rv-solo">
          {h.map((x) => (
            <li key={`${x.tipo}-${x.folio}-${x.cuando}`}>
              <span className="rv-solo__icono" aria-hidden="true">{x.tipo === 'escalado' ? <Flag width={14} height={14} /> : <Bell width={14} height={14} />}</span>
              <span className="rv-solo__texto" title={x.tipo === 'escalado' ? t('op.viaje_folio_escalado', { folio: x.folio }) : x.operador ? t('op.recordatorio_a_operador', { operador: x.operador }) : t('op.recordatorio_de_comprobacion')}>
                {x.tipo === 'escalado' ? <>{t('op.escalo_el_viaje')}{' '}<b className="rv-id">{x.folio}</b></> : <>{t('op.recordo_comprobar_a')}{' '}{x.operador ?? 'un operador'}</>}
              </span>
              <span className="rv-solo__cuando">{fechaCorta(x.cuando)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </Tarjeta>
  );
}

const TONO_VIAJE: Record<string, TonoEstado> = { liquidado: 'ok', en_cuadre: 'warn', abierto: 'neutral' };

/** «Viajes recientes» (plantilla PO, fila 6-6 junto a la serie): los últimos viajes con su estatus real y, con acceso al dinero, su diferencia. null = no se pudo leer. */
export function TarjetaViajesRecientes({ d, sufijo, puede = siempre, t = T_RESTO_ES }: { d: DatosResumen; sufijo: string; puede?: PuedeRuta; t?: TResto }) {
  const filas = d.recientes ?? null;
  const rotulo: Record<string, string> = { liquidado: t('op.res.est_liquidado'), en_cuadre: t('op.res.est_en_cuadre'), abierto: t('op.res.est_abierto') };
  return (
    <Tarjeta
      titulo={t('op.res.viajes_recientes')} className="rv-res__recientes"
      estado={filas === null ? 'error' : filas.length === 0 ? 'vacio' : 'ok'} reintentar
      mensaje={filas && filas.length === 0 ? t('op.res.sin_viajes_recientes') : undefined}
      acciones={puede('/dashboard/viajes') ? <BotonEnlace tamano="sm" variante="ghost" href={`/dashboard/viajes${sufijo}`}>{t('op.res.ver_viajes')}</BotonEnlace> : undefined}
    >
      {filas && filas.length > 0 ? (
        <TablaBase<ViajeReciente>
          etiqueta={t('op.res.viajes_recientes')} altoMaximo={false} tarjetaMovil
          filas={filas} idFila={(v) => v.id}
          columnas={[
            { id: 'folio', titulo: t('op.res.col_folio'), principal: true, celda: (v) => <b className="rv-id">{v.folio}</b> },
            { id: 'ruta', titulo: t('op.res.col_ruta'), celda: (v) => v.ruta ?? '—' },
            { id: 'estatus', titulo: t('op.res.col_estatus'), celda: (v) => <StatusChip tono={TONO_VIAJE[v.estatus] ?? 'neutral'}>{rotulo[v.estatus] ?? v.estatus}</StatusChip> },
            ...(d.veDinero ? [{ id: 'dif', titulo: t('op.res.col_diferencia'), alinear: 'der' as const, celda: (v: ViajeReciente) => (v.diferencia === null ? '—' : mxnEntero(v.diferencia)) }] : []),
          ]}
        />
      ) : null}
    </Tarjeta>
  );
}
