import { Inbox } from 'lucide-react';
import type { HuerfanoDeFlota, MotivoHuerfano } from '@/lib/likida/repo';
import { etiquetaConcepto } from '@/lib/likida/cuadre/engine';
import { mxn, numero, fechaCorta } from '@/lib/formato';
import { FilaAcciones, type AccionHuerfano } from './acciones';
import type { BuscarViaje } from './combo-viaje';
import { Aviso, EstadoVacio, TablaBase, type ColumnaBase } from '@/app/ui-v2/componentes';
import { EsqueletoTablaMaestra } from '@/app/ui-v2/esqueletos';
import type { PropsCifra } from '@/app/ui-v2/graficas';
import '../caja-vacia.css';
import { fraseHuerfanos } from '../frases-operacion';
import './huerfanos.css';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

/** Por qué quedó suelto, en palabras de oficina. Un motivo nuevo cae al
 *  crudo en gris — visible, no roto. */
const MOTIVO: Record<MotivoHuerfano, 'hf.motivo.sin_viaje' | 'hf.motivo.tras_liquidar' | 'hf.motivo.fallo_ocr'> = {
  sin_viaje: 'hf.motivo.sin_viaje',
  tras_liquidar: 'hf.motivo.tras_liquidar',
  fallo_ocr: 'hf.motivo.fallo_ocr',
};

/**
 * La bandeja de comprobantes sin viaje (F2). Cada fila trae lo que el humano
 * necesita para decidir — fecha del papel, operador, concepto y monto — y
 * las dos salidas reales: adjuntar a un viaje VIVO o descartar. La foto no
 * se enseña (candado del 2-ago); el dato extraído sí.
 */
export function VistaHuerfanos({ tr = TR_OPERACION_ES, pendientes, hayViajesVivos, buscarViaje, totalPendientes, acciones }: { tr?: TrOperacion;
  pendientes: HuerfanoDeFlota[];
  /** FE-3: ya no se manda la lista completa de viajes vivos — el combo
   *  pregunta al servidor (`buscarViaje`), como en Despacho (FE-2). */
  hayViajesVivos: boolean;
  buscarViaje: BuscarViaje;
  /** FE-13: cuántos comprobantes sueltos hay DE VERDAD (`count exact`), no
   *  cuántos cupieron en la página. `getHuerfanosDeFlota` trae 200 como tope,
   *  y enseñar "200" a secas se lee como el total de la bandeja. `null` = no
   *  se pudo contar, y entonces no se enseña ninguna cifra total. */
  totalPendientes: number | null;
  acciones: { adjuntar: AccionHuerfano; descartar: AccionHuerfano };
}) {
  const { t, idioma } = tr;
  // El tope real de `getHuerfanosDeFlota`. Si la página viene llena Y el
  // conteo dice que hay más, se declara — "N de M", nunca "M" a secas.
  const hayMas = totalPendientes !== null && totalPendientes > pendientes.length;
  const columnas: ColumnaBase<HuerfanoDeFlota>[] = [
    { id: 'recibido', titulo: t('hf.col.recibido'), celda: (h) => fechaCorta(h.creadoEn, idioma) },
    { id: 'operador', titulo: t('hf.col.operador'), celda: (h) => h.operadorNombre ?? t('hf.sinnombre') },
    {
      id: 'comprobante', titulo: t('hf.col.comprobante'), principal: true,
      celda: (h) => (
        <>
          {etiquetaConcepto(h.concepto)}
          {h.fecha && <span className="rv-hf__tenue">{t('hf.del')} {fechaCorta(h.fecha, idioma)}</span>}
        </>
      ),
    },
    {
      id: 'monto', titulo: t('hf.col.monto'), alinear: 'der',
      // Un $0.00 aquí sería una cifra que nadie midió (el OCR no pudo leerla) — se dice, no se pinta.
      celda: (h) => (h.monto > 0 ? <span className="rv-hf__mono">{mxn(h.monto, idioma)}</span> : <span className="rv-hf__tenue">{t('hf.sinmonto.celda')}</span>),
    },
    { id: 'motivo', titulo: t('hf.col.motivo'), celda: (h) => (MOTIVO[h.motivo] ? t(MOTIVO[h.motivo]) : h.motivo) },
    {
      id: 'resolver', titulo: t('hf.col.resolver'), alinear: 'der',
      celda: (h) => (
        <FilaAcciones huerfanoId={h.id} hayViajesVivos={hayViajesVivos}
          sinMonto={h.monto <= 0} buscarViaje={buscarViaje}
          adjuntar={acciones.adjuntar} descartar={acciones.descartar} />
      ),
    },
  ];
  // Cifras: solo lo que se midió en las filas que llegaron. Si la página viene truncada, el conteo total se declara aparte.
  const conMonto = pendientes.filter((h) => h.monto > 0);
  const sumaMonto = conMonto.reduce((a, h) => a + h.monto, 0);
  const total = totalPendientes ?? (pendientes.length > 0 ? null : 0);
  const cifras = ([
    { etiqueta: t('hf.k.pendientes'), valor: total, formato: 'entero' as const, nota: hayMas ? t('hf.k.pendientes.mostrados', { n: numero(pendientes.length, idioma) }) : t('hf.k.pendientes.nota'), estado: total === null ? 'vacio' as const : 'ok' as const, mensaje: t('hf.k.sinconteo') },
    { etiqueta: t('hf.k.conmonto'), valor: conMonto.length, formato: 'entero' as const, nota: t('hf.k.conmonto.nota') },
    { etiqueta: t('hf.k.sinmonto'), valor: pendientes.length - conMonto.length, formato: 'entero' as const, nota: t('hf.k.sinmonto.nota'), tono: pendientes.length - conMonto.length > 0 ? 'warn' as const : undefined },
    { etiqueta: t('hf.k.suma'), valor: sumaMonto, formato: 'mxn' as const, nota: hayMas ? t('hf.k.suma.parcial') : t('hf.k.suma.nota') },
  ] as PropsCifra[]).map((c) => ({ ...c, matiz: c.matiz ?? 8 }));
  return (
    <EsqueletoTablaMaestra
      titulo={t('hf.titulo')}
      apoyo={fraseHuerfanos({ total, sinMonto: pendientes.length - conMonto.length }, tr)}
      avisos={hayMas ? <Aviso tono="info">{t('hf.nota.mas').trim()}</Aviso> : undefined}
      // Con la bandeja vacía la tira serían cuatro ceros: no se pinta (la frase del día ya lo dice).
      cifras={pendientes.length === 0 ? undefined : cifras}
      etiquetaCifras={t('hf.k.etiqueta')}
      pie={pendientes.length > 0 ? (hayMas ? t('hf.de', { a: numero(pendientes.length, idioma), b: numero(totalPendientes!, idioma) }) : t('hf.pie', { n: numero(pendientes.length, idioma) })) : undefined}
    >
      {pendientes.length === 0 ? (
        <div className="rv-caja-vacia">
          <EstadoVacio icono={Inbox} titulo={t('hf.vacio.titulo')} />
        </div>
      ) : (
        <TablaBase<HuerfanoDeFlota> etiqueta={t('hf.tabla.etiqueta')} columnas={columnas} filas={pendientes} idFila={(h) => h.id} tarjetaMovil />
      )}
    </EsqueletoTablaMaestra>
  );
}
