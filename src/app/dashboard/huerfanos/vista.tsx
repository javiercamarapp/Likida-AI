import type { HuerfanoDeFlota, MotivoHuerfano } from '@/lib/likida/repo';
import { etiquetaConcepto } from '@/lib/likida/cuadre/engine';
import { mxn, numero, fechaCorta } from '@/lib/formato';
import { FilaAcciones, type AccionHuerfano } from './acciones';
import type { BuscarViaje } from './combo-viaje';
import '../agentes/liquidacion/proto.css';
import { SinDato, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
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
  const sinMonto = pendientes.filter((h) => !(h.monto > 0)).length;
  const conMonto = pendientes.length - sinMonto;
  const suma = pendientes.reduce((a, h) => a + (h.monto > 0 ? h.monto : 0), 0);
  // Lo que se midió en las filas que llegaron; el total de la bandeja va aparte y, si no se pudo contar, no se afirma.
  const pie = [
    hayMas ? t('hf.de', { a: numero(pendientes.length, idioma), b: numero(totalPendientes!, idioma) }) : t('hf.pie', { n: numero(pendientes.length, idioma) }),
    conMonto > 0 ? `${mxn(suma, idioma)} ${hayMas ? t('hf.k.suma.parcial') : t('hf.k.suma.nota')}` : null,
    sinMonto > 0 ? `${t('hf.k.sinmonto')}: ${numero(sinMonto, idioma)}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <Tarjeta id="sin-viaje" variante="flush" clase="mt liqp-sec" titulo={t('hf.titulo')}
      accion={pendientes.length > 0 ? <span className="badge b-alerta">{totalPendientes === null ? `${numero(pendientes.length, idioma)}+` : numero(totalPendientes, idioma)}</span> : undefined}>
      {pendientes.length === 0 ? <Vacio icono="receipt" titulo={t('hf.vacio.titulo')} /> : (
        <>
          <Tabla etiqueta={t('hf.tabla.etiqueta')}
            columnas={[{ titulo: t('hf.col.recibido') }, { titulo: t('hf.col.operador') }, { titulo: t('hf.col.comprobante') }, { titulo: t('hf.col.motivo') }, { titulo: t('hf.col.monto'), num: true }, { titulo: t('hf.col.resolver') }]}
            filas={pendientes.map((h) => ({
              clave: h.id,
              celdas: [
                fechaCorta(h.creadoEn, idioma),
                h.operadorNombre ?? t('hf.sinnombre'),
                <span key="c">{etiquetaConcepto(h.concepto)}{h.fecha ? <span className="muted sm liqp-ayuda">{t('hf.del')} {fechaCorta(h.fecha, idioma)}</span> : null}</span>,
                MOTIVO[h.motivo] ? t(MOTIVO[h.motivo]) : h.motivo,
                // Un $0.00 aquí sería una cifra que nadie midió (el OCR no pudo leerla) — se dice, no se pinta.
                h.monto > 0 ? mxn(h.monto, idioma) : <SinDato key="m" texto={t('hf.sinmonto.celda')} />,
                <FilaAcciones key="a" huerfanoId={h.id} hayViajesVivos={hayViajesVivos} sinMonto={h.monto <= 0} buscarViaje={buscarViaje} adjuntar={acciones.adjuntar} descartar={acciones.descartar} />,
              ],
            }))} />
          <p className="muted sm liqp-pie liqp-pad">{pie}{hayMas ? ` · ${t('hf.nota.mas').trim()}` : ''}{hayViajesVivos ? <span className="liqp-ayuda">{t('hf.ayuda')}</span> : null}</p>
        </>
      )}
    </Tarjeta>
  );
}
