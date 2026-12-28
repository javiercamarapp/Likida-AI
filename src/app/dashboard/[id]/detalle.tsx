import '../agentes/liquidacion/proto.css';
import './detalle.css';
import { EncabezadoPagina, FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { Cascada, suman, type PasoCascada } from '@/app/ui-proto/visual/graficas-visual';
import { EscenarioVehiculo, tipoDeVehiculo } from '@/app/ui-proto/visual/vehiculo';
import { Icono } from '@/app/ui-proto/iconos';
import { Aviso, BotonEnlace, Casilla, Disclosure, FormaConAviso, type ResultadoAccion, type TonoEstado } from '../agentes/piezas';
import type { LiquidacionDetalle } from '@/lib/likida/analytics';
import type { VehiculoDeViaje } from '@/lib/likida/viaje_vehiculo';
import type { ResumenLaboral } from '@/lib/likida/laboral/pagadero';
import { filasDeducibilidad } from '@/lib/likida/liquidacion/deducibilidad';
import { LEYENDA_CORTA } from '@/lib/likida/cuadre/leyendas';
import { mxn, litros, fechaMx, fechaCorta } from '@/lib/formato';
import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { rico } from '@/lib/i18n/rico';
import type { BuscarCatalogo } from '../combo-catalogo';
import { VIS_ES, type TrVis } from '../viajes/vis';
import { PanelRevision, type GastoAjustable } from './revision-panel';
import { FormaReasignar } from './reasignar-forma';
import { PanelDiferencias } from './diferencias-panel';
import { ReabrirForma } from './reabrir-forma';
import type { RevisionDetalle } from '@/lib/likida/revision';
import type { DecisionesLiquidacion } from '@/lib/likida/diferencia_decision';
import {
  PillRenglon, RecorridoViaje, estadoRenglon, etiquetaFormaPago, plural, TIPOS_TOPE, TONO_INSIGNIA, type Hito,
} from './vista';

// ═══════════════════════════════════════════════════════════════════════════
// EL DETALLE DE LIQUIDACIÓN, EN PANTALLA (aspecto del prototipo).
//
// Pura props: la sesión, el tenant, los permisos y las acciones las decide
// `page.tsx`; aquí se pinta. Así se puede mirar con fixtures bajo un preview
// temporal (CLAUDE.md §Cómo se verifica) sin montar un login — y lo que se
// mira es el componente REAL, no una copia.
//
// Orden de lectura: encabezado → avisos que ponen en duda lo demás → cifras → el viaje (camión, ruta y recorrido) → cascada y acreditable → diferencias →
// comprobantes → firma → reabrir → leyenda.
// ═══════════════════════════════════════════════════════════════════════════

/** Cuántos conceptos caben en la cascada antes de juntar los chicos en «Otros conceptos». */
const MAX_CONCEPTOS = 5;

export interface PropsDetalle {
  d: LiquidacionDetalle;
  /** `?tenant=`/`?vista=`/`?rol=` para los links de vuelta (sufijo.ts). */
  sufijo: string;
  /** A dónde vuelve «Volver»: `viajes` solo si el rol ve el área de operación; el contador no la tiene y esa ruta lo redirigía al Resumen. */
  volverA?: 'viajes' | 'contador';
  /** Estatus de la liquidación ya resuelto por `dashboard/estatus.ts`. */
  estatus: { label: string; estado: TonoEstado };
  /** La etiqueta del renglón (la del motor, igual que el PDF) — vive en la
   *  página porque `etiquetas_panel.test.ts` la vigila ahí. */
  etiqueta: (g: { concepto: string; ocrExtra?: Record<string, unknown> }) => string;
  /** `/api/export/pdf/<id>` si hay PDF, el rol puede exportar, la revisión
   *  se pudo leer y NO dice 'rechazada'; si no, null (BE-A1/FE-M2). */
  pdfHref: string | null;
  /** true si `leerRevision` LANZÓ (fail-closed) en vez de responder "no hay
   *  revisión". Distinto de `revision === null`: aquí SÍ pudo haber una
   *  revisión —quizás una que dice 'rechazada'— y no se pudo confirmar, así
   *  que la pantalla no puede afirmar que la liquidación está vigente. */
  revisionIlegible?: boolean;
  reintentarPdf?: ((previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>) | null;
  /** `https://wa.me/…` del operador, o null si no hay teléfono. */
  wa: string | null;
  /** El formulario de reasignar, solo si el rol puede asignar. FE-2: ya no
   *  trae el catálogo de choferes (a 7,500, PostgREST lo recortaba a 1,000 en
   *  silencio) sino el buscador del servidor y el conteo real. */
  reasignar: {
    buscar: BuscarCatalogo;
    /** Cuántos choferes activos hay; `null` = no se pudo contar. */
    total: number | null;
    actual: string;
    /** El nombre del chofer ACTUAL — viene con el detalle, así que el control
     *  arranca lleno sin pedirle nada al catálogo. */
    actualNombre: string;
    /** FE-11: devuelve el rechazo en vez de lanzarlo — un chofer dado de baja
     *  no puede tumbar la pantalla entera por `error.tsx`. */
    accion: (previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>;
  } | null;
  /** La acción de reabrir, solo si el rol administra. */
  reabrir: ((previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>) | null;
  /** La firma humana (BLOQ-6, mig. 0299). `null` = no se pudo leer el estado
   *  de la revisión; entonces NO se pinta el panel, porque unos botones sin
   *  saber si la liquidación ya está firmada invitan a firmarla dos veces. */
  revision: {
    estado: RevisionDetalle;
    gastos: GastoAjustable[];
    /** `null` = el rol ve la firma pero no la pone. */
    accion: ((previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>) | null;
    /** A37-P-01: corregir el monto de un comprobante disputado por el operador. `null` = sin permiso. */
    corregir?: ((previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>) | null;
    /** Confirmar los litros de una factura que no coinciden con el ticket. `null` = sin permiso. */
    confirmarLitros?: ((previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>) | null;
  } | null;
  /** Qué se decidió sobre cada diferencia (mig. 1046). `estado` null = no se pudo leer: se ven las diferencias, sin botones. */
  decisiones?: {
    estado: DecisionesLiquidacion | null;
    /** `null` = el rol las ve pero no decide. */
    accion: ((previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>) | null;
    /** El CSV del contador, solo si el rol puede exportar. */
    exportar: { ocultos: ReadonlyArray<readonly [string, string]>; desde: string; hasta: string } | null;
  };
  /** Qué camión se dibuja y si hay mercancía capturada; sin él, un tractocamión cerrado y «no se pudo leer». */
  vehiculo?: VehiculoDeViaje | null;
  /** El traductor del namespace «dinero» (la página lo obtiene con `getT`); sin él, español. */
  tr?: Tr;
  /** Los textos de la capa visual (`getT('vis_operacion')`); sin él, español. */
  vis?: TrVis;
}

export function DetalleLiquidacion({ d, sufijo, volverA, estatus, etiqueta, pdfHref, revisionIlegible, reintentarPdf, wa, reasignar, reabrir, revision, decisiones, vehiculo = null, tr = trEs, vis = VIS_ES }: PropsDetalle) {
  // LA FOTO DEL TICKET SE GUARDA (CFF art. 30, conservación 5 años) PERO NO SE
  // ENSEÑA AQUÍ. El aviso de privacidad (privacidad.ts:498) le promete al
  // operador que un dato sensible que aparezca por accidente en su ticket "no
  // se usa para nada" — pero ni `subirComprobante` ni nada en este flujo filtra
  // contenido sensible de la IMAGEN (solo del texto que el OCR extrae de ella,
  // ver sanitizar.ts). Enseñarla en un clic desde el panel del contralor sí es
  // "usarla": convertía la promesa en falsa. AUDITORÍA 9, CRÍTICO legal. Por
  // eso la tabla de abajo dice "Foto archivada" y NO pinta miniatura ni link.
  const hayAcred = d.litrosDiesel > 0 || d.ieps > 0 || d.iva > 0 || d.peaje > 0;
  // Las tres cubetas SIEMPRE suman totalComprobado (types/likida.ts). Se le
  // pasa el total PERSISTIDO junto a las cubetas RECONSTRUIDAS a propósito: si
  // los dos no cuadran, `filasDeducibilidad` devuelve null y no se pinta nada.
  // Un desglose que contradice al total que tiene tres centímetros arriba es
  // peor que no tener desglose.
  const deducibilidad = d.deducibilidad
    // FIS-6: sin `gastos`, `filasDeducibilidad` no puede ver la forma de pago
    // de cada comprobante y el pie de "Por confirmar" cae a la razón
    // genérica ("falta timbrar la factura o acreditar el medio de pago") aun
    // cuando el motivo real es un crédito (forma de pago '99') sin
    // complemento de pago — que el PDF SÍ nombra (LEYENDA_PAGO_PENDIENTE). Un
    // mismo comprobante con dos razones distintas en dos papeles es
    // exactamente lo que este producto existe para no hacer.
    ? filasDeducibilidad({
        ...d.deducibilidad, totalComprobado: d.totalComprobado, diferencias: d.diferencias, gastos: d.gastos,
      })
    : null;

  // ── Las diferencias, por comprobante ──
  // El motor cuelga cada diferencia de su `gastoId`; de ahí salen el estado
  // de cada renglón y los dos KPIs "Sin CFDI" / "Sobre tope". Un KPI se
  // calcula SOLO con lo que se puede cruzar: si una diferencia vieja no trae
  // `gastoId`, su monto no se conoce y la cifra se deja en guion con la nota.
  const tiposPorGasto = new Map<string, string[]>();
  for (const df of d.diferencias) {
    if (!df.gastoId) continue;
    tiposPorGasto.set(df.gastoId, [...(tiposPorGasto.get(df.gastoId) ?? []), df.tipo]);
  }
  const montoPorGasto = new Map(d.gastos.filter((g) => g.id).map((g) => [g.id as string, g.monto]));
  const difsSinCfdi = d.diferencias.filter((df) => df.tipo === 'sin_cfdi');
  const idsSinCfdi = new Set(difsSinCfdi.map((df) => df.gastoId).filter((x): x is string => !!x));
  const sinCfdiCruzable = difsSinCfdi.every((df) => df.gastoId && montoPorGasto.has(df.gastoId));
  const montoSinCfdi = [...idsSinCfdi].reduce((s, gid) => s + (montoPorGasto.get(gid) ?? 0), 0);
  const difsTope = d.diferencias.filter((df) => TIPOS_TOPE.has(df.tipo));
  const excedenteTope = difsTope.reduce((s, df) => s + (df.monto > 0 ? df.monto : 0), 0);
  const comprobantes = (n: number) => plural(tr, 'liquidacion.detalle.nComprobantes', n);

  const firma = revision?.estado ?? null;
  const hitos: Hito[] = [
    { etiqueta: tr('liquidacion.detalle.hitoAvisado'), cuando: d.viaje.avisadoEn, pendiente: tr('liquidacion.detalle.hitoAvisadoVacio') },
    { etiqueta: tr('liquidacion.detalle.hitoAcepto'), cuando: d.viaje.aceptadoEn, pendiente: tr('liquidacion.detalle.hitoAceptoVacio') },
    ...(d.viaje.llegadaEn ? [{ etiqueta: tr('liquidacion.detalle.hitoLlego'), cuando: d.viaje.llegadaEn }] : []),
    ...(d.viaje.descargaEn ? [{ etiqueta: tr('liquidacion.detalle.hitoDescarga'), cuando: d.viaje.descargaEn }] : []),
    ...(d.viaje.regresoEn ? [{ etiqueta: tr('liquidacion.detalle.hitoRegreso'), cuando: d.viaje.regresoEn }] : []),
    {
      etiqueta: tr('liquidacion.detalle.hitoComprobantes'),
      cuando: d.comprobantesEntre.ultimo,
      pendiente: tr('liquidacion.detalle.hitoComprobantesVacio'),
      nota: d.comprobantesEntre.n > 0
        ? (d.comprobantesEntre.n > 1 && d.comprobantesEntre.primero
          ? plural(tr, 'liquidacion.detalle.hitoPrimero', d.comprobantesEntre.n, { fecha: fechaCorta(d.comprobantesEntre.primero) })
          : comprobantes(d.comprobantesEntre.n))
        : undefined,
    },
    { etiqueta: tr('liquidacion.detalle.hitoCuadre'), cuando: d.creadoEn },
    d.pdfPath
      ? { etiqueta: tr('liquidacion.detalle.hitoPdf'), cuando: null, textoSinHora: tr('liquidacion.detalle.hitoPdfListo') }
      : { etiqueta: tr('liquidacion.detalle.hitoPdf'), cuando: null, pendiente: tr('liquidacion.detalle.hitoPdfVacio') },
    // La firma solo aparece si su estado se pudo leer; pendiente es lo que sigue, no un sello perdido.
    ...(firma ? [{
      etiqueta: vis.t('det.firma'), cuando: firma.revisadaEn, pendiente: vis.t(`det.firma.${firma.revision}`),
      nota: firma.revisadaEn ? vis.t(`det.firma.${firma.revision}`) : undefined,
      estado: firma.revision === 'pendiente' ? 'ahora' as const : firma.revision === 'rechazada' ? 'alerta' as const : 'hecho' as const,
    }] : []),
  ];

  // ── La cascada: anticipo − cada concepto = saldo ── Con los renglones a la vista solo si suman el total guardado; si no, un solo paso.
  const porConcepto = new Map<string, number>();
  for (const g of d.gastos) porConcepto.set(etiqueta(g), (porConcepto.get(etiqueta(g)) ?? 0) + g.monto);
  const conceptos = [...porConcepto].map(([nombre, valor]) => ({ etiqueta: nombre, valor: -valor })).sort((a, b) => a.valor - b.valor);
  const detallada = d.comprobantesCuadran && conceptos.length > 0 && suman(conceptos.map((c) => -c.valor), d.totalComprobado);
  const resto = conceptos.slice(MAX_CONCEPTOS);
  const pasos: PasoCascada[] = !detallada ? [{ etiqueta: vis.t('det.comprobado'), valor: -d.totalComprobado }]
    : resto.length > 1 ? [...conceptos.slice(0, MAX_CONCEPTOS), { etiqueta: vis.t('det.resto'), valor: resto.reduce((s, c) => s + c.valor, 0) }]
      : conceptos;
  const hayCascada = (d.totalAnticipo !== 0 || d.totalComprobado !== 0) && suman([d.totalAnticipo, ...pasos.map((p) => p.valor)], d.diferencia);

  const ruta = d.viaje.origen && d.viaje.destino
    ? `${d.viaje.origen} → ${d.viaje.destino}`
    : d.viaje.origen ?? d.viaje.destino ?? null;
  const sumaRenglones = d.gastos.reduce((s, g) => s + g.monto, 0);
  const montoTotal = d.comprobantesCuadran ? d.totalComprobado : sumaRenglones;

  const vacio = (texto: string) => <span className="muted">{texto}</span>;
  return (
    <div className="liqp anim">
      <EncabezadoPagina
        titulo={tr('liquidacion.detalle.titulo', { folio: d.folio })}
        sub={tr('liquidacion.detalle.apoyo')}
        acciones={(
          <>
            <BotonEnlace variante="ghost" href={volverA === 'contador' ? `/dashboard/contador${sufijo}` : `/dashboard/viajes${sufijo}`}>
              {volverA === 'contador' ? tr('liquidacion.detalle.volverContador') : tr('liquidacion.detalle.volverViajes')}
            </BotonEnlace>
            {wa && (
              <BotonEnlace href={wa} target="_blank" rel="noopener noreferrer" icono={<Icono nombre="chat" />}>{tr('liquidacion.detalle.verWhatsapp')}</BotonEnlace>
            )}
            {revision?.accion && revision.estado.firmable ? <BotonEnlace variante={pdfHref ? 'secondary' : 'primary'} href="#firma">{vis.t('det.ir_a_firmar')}</BotonEnlace> : null}
            {/* El PDF existía, estaba autenticado y no había forma de llegar a él (auditoría 5, frontend, MEDIO 5). */}
            {pdfHref && <BotonEnlace variante="primary" href={pdfHref} icono={<Icono nombre="download" />}>{tr('liquidacion.detalle.descargarPdf')}</BotonEnlace>}
          </>
        )}
      />
      {/* No se pudo leer el estado de revisión (BE-A1/FE-M2): esta pantalla NO puede afirmar que la liquidación está vigente. Va PRIMERO
          porque pone en duda todo lo que sigue. */}
      {revisionIlegible && (
        <div className="liqp-avisos"><Aviso tono="error" titulo={tr('liquidacion.detalle.revisionIlegibleTitulo')}>{tr('liquidacion.detalle.revisionIlegibleCuerpo')}</Aviso></div>
      )}
      <div className="row liqp-avisos liqp-estado">
        <Insignia tono={TONO_INSIGNIA[estatus.estado]}>{estatus.label}</Insignia>
        {/* Hora de México, no UTC: `.slice(0,10)` fechaba en agosto una liquidación cerrada el 31 de julio a las 20:00 (ver formato.ts). */}
        <span className="muted sm">{tr('liquidacion.detalle.cerradaEl', { fecha: fechaMx(d.creadoEn) })}</span>
        {difsTope.length > 0 && (
          <Insignia tono="alerta">{tr('liquidacion.detalle.sobreTope')}: {mxn(excedenteTope)} · {plural(tr, 'liquidacion.detalle.sobreTopeNota', difsTope.length)}</Insignia>
        )}
      </div>

      {/* «—» cuando no se puede cruzar: nada se rellena con un cero que nadie midió. */}
      <FilaKpi columnas={4}>
        <Kpi tono="dark" etiqueta={tr('liquidacion.detalle.comprobado')} icono="receipt" valor={mxn(d.totalComprobado)}
          sub={d.comprobantesCuadran ? plural(tr, 'liquidacion.detalle.comprobadoValidos', d.gastos.length) : tr('liquidacion.detalle.comprobadoPersistido')} />
        <Kpi etiqueta={tr('liquidacion.detalle.anticipo')} icono="wallet" valor={mxn(d.totalAnticipo)} sub={tr('liquidacion.detalle.anticipoNota')} />
        <Kpi etiqueta={tr('liquidacion.detalle.diferencia')} icono="swap"
          valor={d.diferencia === 0 ? tr('liquidacion.detalle.cuadraExacto') : <span className={d.diferencia < 0 ? 'liqp-neg' : undefined}>{mxn(Math.abs(d.diferencia))}</span>}
          sub={d.diferencia === 0 ? tr('liquidacion.detalle.cuadraNota') : d.diferencia > 0 ? tr('liquidacion.detalle.sobranteNota') : tr('liquidacion.detalle.faltanteNota')} />
        <Kpi etiqueta={tr('liquidacion.detalle.sinCfdi')} icono="doc" valor={difsSinCfdi.length === 0 ? mxn(0) : sinCfdiCruzable ? mxn(montoSinCfdi) : '—'}
          sub={difsSinCfdi.length === 0 ? tr('liquidacion.detalle.sinCfdiTodoTrae')
            : sinCfdiCruzable ? plural(tr, 'liquidacion.detalle.sinCfdiNota', idsSinCfdi.size) : plural(tr, 'liquidacion.detalle.sinCfdiNoCruzable', difsSinCfdi.length)} />
      </FilaKpi>

      {/* El viaje, de un vistazo: ruta, camión y quién lo lleva; al lado, en qué va. Aquí no va ni un peso: las cifras viven en sus tarjetas. */}
      <div className="mt det-viaje">
        <EscenarioVehiculo prioridad etiqueta={vis.t('det.escenario')} tipo={tipoDeVehiculo(vehiculo?.configVehicular)} conCarga={vehiculo?.mercancia === true}
          titulo={ruta ?? tr('liquidacion.detalle.sinRuta')} sub={d.operadorNombre}
          datos={[
            { etiqueta: tr('liquidacion.detalle.unidad'), valor: d.viaje.unidadEco
              ? <>{d.viaje.unidadEco}{d.viaje.unidadPlacas && <span className="muted"> · {d.viaje.unidadPlacas}</span>}</> : vacio(tr('liquidacion.detalle.sinUnidad')) },
            { etiqueta: tr('liquidacion.detalle.cliente'), valor: d.viaje.clienteNombre ?? vacio(tr('liquidacion.detalle.sinCliente')) },
            { etiqueta: tr('liquidacion.detalle.inicio'), valor: d.viaje.fechaInicio ? fechaMx(d.viaje.fechaInicio) : '—' },
            { etiqueta: vis.t('det.mercancia'), valor: vehiculo?.mercancia ? vis.t('det.mercancia.si') : vacio(vis.t(vehiculo?.mercancia === false ? 'det.mercancia.no' : 'det.mercancia.nd')) },
            { etiqueta: tr('liquidacion.detalle.comprobantes'), valor: d.comprobantesEntre.n > 0 ? comprobantes(d.comprobantesEntre.n) : '—' },
          ]}
          // Solo dueño/encargado (permisos.ts: puedeAsignar): un contador no mueve viajes de chofer.
          acciones={reasignar ? (
            <FormaReasignar accion={reasignar.accion} buscar={reasignar.buscar}
              actual={reasignar.actual} actualNombre={reasignar.actualNombre} total={reasignar.total} />
          ) : null}
          lateral={(
            <>
              <h3>{vis.t('base.titulo')}</h3>
              <RecorridoViaje hitos={hitos} aria={vis.t('base.titulo')} tr={tr} />
              <p className="muted sm">{tr('liquidacion.detalle.lineaNota')}</p>
            </>
          )} />
      </div>

      <div className={hayCascada ? 'grid g2 mt' : 'mt'}>
        {hayCascada ? (
          <Tarjeta titulo={vis.t('det.dinero')}>
            <Cascada aria={vis.t('det.dinero.aria')} formato={(v) => mxn(v)} inicio={{ etiqueta: vis.t('det.anticipo'), valor: d.totalAnticipo }} pasos={pasos}
              fin={{ etiqueta: vis.t(d.diferencia > 0 ? 'det.sobrante' : d.diferencia < 0 ? 'det.faltante' : 'det.saldo'), valor: d.diferencia, texto: mxn(Math.abs(d.diferencia)) }} />
            <p className="muted sm mt-s">{vis.t(d.pdfPath ? 'det.dinero.nota' : 'det.dinero.nota_sin_pdf')}</p>
          </Tarjeta>
        ) : null}

      {/* ── Acreditable ── Litros, no pesos: el estímulo del LIF 20-A es cuota semanal del DOF × litros y esa cuota no la tenemos. `ieps` solo
          puede venir de filas viejas escritas antes del cambio; se conserva para no ocultarlas. */}
      <Tarjeta titulo={tr('liquidacion.detalle.acreditableTitulo')}>
        {hayAcred && (
          <dl className="liqp-datos">
            <div><dt>{tr('liquidacion.detalle.dieselElegible')}</dt><dd>{d.litrosDiesel > 0 ? litros(d.litrosDiesel) : '—'}</dd></div>
            <div><dt>{tr('liquidacion.detalle.iepsDiesel')}</dt><dd>{d.ieps > 0 ? mxn(d.ieps) : '—'}</dd></div>
            <div><dt>{tr('liquidacion.detalle.ivaAcreditable')}</dt><dd>{d.iva > 0 ? mxn(d.iva) : '—'}</dd></div>
            <div><dt>{tr('liquidacion.detalle.peaje50')}</dt><dd>{d.peaje > 0 ? mxn(d.peaje) : '—'}</dd></div>
          </dl>
        )}
        {/* AUDITORÍA 12, ALTO (fiscal): el peaje acreditable no es automático — el motor no verifica las condiciones de la ficha. */}
        <p className="muted sm">{hayAcred ? tr('liquidacion.detalle.acreditableNota') : tr('liquidacion.detalle.acreditableNada')}</p>
        {/* ── De lo comprobado, cuánto sobrevive al SAT ── */}
        {deducibilidad && (
          <section>
            <h4 className="liqp-h">{tr('liquidacion.detalle.deducibleTitulo')}</h4>
            <div className="liqp-lineas">
              {deducibilidad.map((f) => (
                <div key={f.label}>
                  <span>{f.label}{f.pie && <span className="muted sm liqp-ayuda">{f.pie}</span>}</span>
                  <span className={f.tono === 'malo' ? 'liqp-num liqp-neg' : 'liqp-num'}>{mxn(f.monto)}</span>
                </div>
              ))}
            </div>
            <p className="muted sm">{tr('liquidacion.detalle.deducibleNota')}</p>
          </section>
        )}
        {/* DEDUCIBLE ≠ PAGADERO: el mismo resumen que imprime el PDF (LFT 110/111/263). */}
        {d.laboral && <SeccionLaboral laboral={d.laboral} tr={tr} />}
      </Tarjeta>
      </div>

      {reintentarPdf && (
        <Tarjeta clase="mt" titulo={tr('liquidacion.detalle.pdfPendienteTitulo')}>
          <p className="muted">{tr('liquidacion.detalle.pdfPendienteTexto')}</p>
          <FormaConAviso accion={reintentarPdf} boton={tr('liquidacion.detalle.reintentarPdf')} columnas="md:grid-cols-1">
            <span className="muted sm">{tr('liquidacion.detalle.reintentarPdfNota')}</span>
          </FormaConAviso>
        </Tarjeta>
      )}

      <PanelDiferencias diferencias={d.diferencias} decisiones={decisiones?.estado ?? null}
        accion={decisiones?.accion ?? null} exportar={decisiones?.exportar ?? null} />

      {/* ── Comprobantes ── Los renglones son los mismos que imprime el PDF (duplicados y montos inválidos fuera) y el total va al pie. */}
      <Tarjeta clase="mt" variante="flush" titulo={tr('liquidacion.detalle.comprobantesTitulo')}>
        {d.comprobantesExcluidos > 0 && <p className="muted sm liqp-pad">{plural(tr, 'liquidacion.detalle.excluidos', d.comprobantesExcluidos)}</p>}
        {d.gastos.length === 0 ? (
          // Pasa de verdad: hay liquidaciones con total guardado y cero filas en `gasto`. Se dice qué pasó, no se pinta una tabla hueca.
          <Vacio icono="receipt" titulo={tr('liquidacion.detalle.sinRenglonesTitulo')} sub={tr('liquidacion.detalle.sinRenglones', { total: mxn(d.totalComprobado) })} />
        ) : (
          <>
            <Tabla etiqueta={tr('liquidacion.detalle.renglonesTabla')}
              columnas={[
                { titulo: tr('liquidacion.detalle.colConcepto'), movil: 'a' }, { titulo: tr('liquidacion.detalle.colFolio') }, { titulo: tr('liquidacion.detalle.colFecha'), movil: 'c' },
                { titulo: tr('liquidacion.detalle.colFormaPago') }, { titulo: tr('liquidacion.detalle.colMonto'), num: true, movil: 'b' }, { titulo: tr('liquidacion.detalle.colEstado'), movil: 'd' },
              ]}
              filas={d.gastos.map((g, i) => ({
                clave: g.id ?? `${i}-${g.concepto}`,
                celdas: [
                  <span key="c"><b>{etiqueta(g)}</b>{g.imagenUrl && <span className="muted sm liqp-ayuda">{tr('liquidacion.detalle.fotoArchivada')}</span>}</span>,
                  <span key="f">{g.folio ?? '—'}{g.cfdiUuid && <span className="muted sm liqp-uuid" title={g.cfdiUuid}>{g.cfdiUuid}</span>}</span>,
                  g.fecha ? fechaMx(g.fecha) : '—',
                  g.formaPago ? etiquetaFormaPago(g.formaPago, tr) : '—',
                  mxn(g.monto),
                  <PillRenglon key="e" tr={tr} e={estadoRenglon(g, g.id ? (tiposPorGasto.get(g.id) ?? []) : [])} />,
                ],
              }))} />
            <div className="liqp-lineas liqp-pad">
              <div data-total=""><span>{d.comprobantesCuadran ? tr('liquidacion.detalle.totalComprobado') : tr('liquidacion.detalle.sumaRenglones')} <span className="muted sm">{comprobantes(d.gastos.length)}</span></span><span className="liqp-num">{mxn(montoTotal)}</span></div>
            </div>
          </>
        )}
        {!d.comprobantesCuadran && d.gastos.length > 0 && <p className="muted sm liqp-pad">{tr(Math.abs(sumaRenglones - d.totalComprobado) < 0.005 ? 'liquidacion.detalle.noCuadranIguales' : 'liquidacion.detalle.noCuadran', { total: mxn(d.totalComprobado) })}</p>}
      </Tarjeta>

      {/* La firma va ANTES de «reabrir»: es lo que se hace todos los días; reabrir es lo excepcional y destructivo. */}
      {revision && (
        <div id="firma" className="liqp-ancla"><PanelRevision estado={revision.estado} gastos={revision.gastos}
          accion={revision.accion} folio={d.folio} corregir={revision.corregir ?? null} confirmarLitros={revision.confirmarLitros ?? null} /></div>
      )}

      {reabrir && (
        <Tarjeta clase="mt" titulo={tr('liquidacion.detalle.reabrirTitulo')}>
          <p className="muted">{rico(tr('liquidacion.detalle.reabrirTexto'), { strong: (c) => <strong>{c}</strong> })}</p>
          <ReabrirForma accion={reabrir} boton={tr('liquidacion.detalle.reabrirBoton')}>
            <Casilla name="confirmar" etiqueta={tr('liquidacion.detalle.reabrirEntiendo', { folio: d.folio })} />
          </ReabrirForma>
        </Tarjeta>
      )}

      <div className="mt">
        <Disclosure titulo={`${tr('liquidacion.detalle.saberSiTitulo')} · ${tr('liquidacion.detalle.saberNoTitulo')}`}>
          <h4 className="liqp-h">{tr('liquidacion.detalle.saberSiTitulo')}</h4>
          <ul className="liqp-porque">{(['saberSi1', 'saberSi2', 'saberSi3'] as const).map((k) => <li key={k}>{tr(`liquidacion.detalle.${k}`)}</li>)}</ul>
          <h4 className="liqp-h">{tr('liquidacion.detalle.saberNoTitulo')}</h4>
          <ul className="liqp-porque">{(['saberNo1', 'saberNo2', 'saberNo3'] as const).map((k) => <li key={k}>{tr(`liquidacion.detalle.${k}`)}</li>)}</ul>
        </Disclosure>
      </div>
      <p className="muted sm mt">{LEYENDA_CORTA}</p>
    </div>
  );
}

/** DEDUCIBLE ≠ PAGADERO en pantalla — exportada para probarla sin montar el
 *  detalle entero. El texto es EL MISMO que imprime el PDF (`resumenLaboral`):
 *  dos redacciones de la misma obligación laboral serían dos opiniones
 *  legales, y este producto emite una. */
export function SeccionLaboral({ laboral, tr = trEs }: { laboral: ResumenLaboral; tr?: Tr }) {
  return (
    <section>
      <h4 className="liqp-h">{tr('liquidacion.detalle.laboralTitulo')}</h4>
      <div className="liqp-lineas">
        <div><span>{laboral.texto}</span>{laboral.montoPagadero > 0 && <span className="liqp-num">{mxn(laboral.montoPagadero)}</span>}</div>
      </div>
      <p className="muted sm">{tr('liquidacion.detalle.laboralNota')}</p>
    </section>
  );
}
