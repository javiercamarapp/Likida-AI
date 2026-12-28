'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { mxn, numero } from '@/lib/formato';
import { Dona, Leyenda, Linea } from '@/app/ui-proto/graficas';
import { useSearchParams } from 'next/navigation';
import { Icono } from '@/app/ui-proto/iconos';
import type { Visual } from './respuestas';
import { barrasDe } from './vistas';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';

/** La línea al ancho REAL de su tarjeta: así sus rótulos miden lo mismo en el panel de 400 px, en el teléfono y en la página. */
function LineaAlAncho(p: Omit<ComponentProps<typeof Linea>, 'ancho'>) {
  const caja = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(620);
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { const w = Math.round(el.clientWidth); if (w > 0) setAncho(w); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={caja}><Linea {...p} ancho={ancho} /></div>;
}

/** Descarga de un reporte del panel. Quien previsualiza una flota (`?tenant=`) baja el de ESA flota; la ruta de export valida sesión y permiso. */
function EnlaceReporte({ etiqueta, ruta }: { etiqueta: string; ruta: string }) {
  const tenant = useSearchParams()?.get('tenant');
  return <a className="btn rv-chat__reporte" data-tipo="reporte" href={tenant ? `${ruta}&tenant=${encodeURIComponent(tenant)}` : ruta} download>{etiqueta}<Icono nombre="download" /></a>;
}

/**
 * Los bloques de una respuesta: cifra, tabla, dona y serie. Los números ya vienen calculados del servidor; aquí solo se dibujan con las
 * gráficas del prototipo (escala de grises, leyenda con la cifra impresa). `nuevo` pone la clase `.anim`: la gráfica se traza una vez
 * al llegar la respuesta y nunca al reabrir una conversación. Nada se grafica sin dato real: con la flota en cero la respuesta trae
 * solo su texto honesto.
 */
export default function BloqueRespuesta({ v, indice, nuevo = false, t = T_RESTO_ES }: { v: Visual; indice: number; nuevo?: boolean; t?: TResto }) {
  const comunes = { 'data-i': Math.min(indice, 3), 'data-tipo': v.tipo };
  if (v.tipo === 'cifra') {
    return (
      <section className="rv-chat__bloque rv-chat__bloque--cifra" {...comunes}>
        <p className="rv-chat__kpi">{v.valor}</p>
        {v.nota && <p className="rv-chat__nota">{v.nota}</p>}
      </section>
    );
  }
  if (v.tipo === 'reporte') return <EnlaceReporte etiqueta={v.etiqueta} ruta={v.ruta} />;
  if (v.tipo === 'dona') {
    const total = v.segmentos.reduce((s, x) => s + x.valor, 0);
    return (
      <section className={nuevo ? 'rv-chat__bloque anim' : 'rv-chat__bloque'} {...comunes}>
        <div className="rv-chat__dona">
          <Dona partes={v.segmentos} centro={numero(total)} aria={t('ch.grafica_de_dona_de_la_respuesta')} />
          <Leyenda partes={v.segmentos} />
        </div>
      </section>
    );
  }
  if (v.tipo === 'serie') {
    const formato = v.formato === 'mxn' ? (n: number) => mxn(n) : (n: number) => numero(n);
    const valores = v.puntos.map((p) => p.valor);
    const pocos = valores.length < 2; // con un solo punto no hay línea que trazar: se dice el dato, no se dibuja una tendencia
    return (
      <section className={nuevo ? 'rv-chat__bloque anim' : 'rv-chat__bloque'} {...comunes}>
        {!pocos && <LineaAlAncho valores={valores} etiquetas={v.puntos.map((p) => p.dia)} alto={170} aria={t('ch.serie_de_la_respuesta')} formato={formato} />}
        {!pocos && (
          <p className="rv-chat__nota">
            {t('cta.pr.maximo')} <b>{formato(Math.max(...valores))}</b> · {t('cta.pr.ultimo')} <b>{formato(valores[valores.length - 1])}</b>
          </p>
        )}
        <dl className={pocos ? 'kv' : 'kv sr'}>
          {v.puntos.map((p, i) => <div key={i}><dt>{p.dia}</dt><dd>{formato(p.valor)}</dd></div>)}
        </dl>
      </section>
    );
  }
  const barras = barrasDe(v.filas);
  return (
    // FE-19: la tabla que devuelve el asistente es de ancho DESCONOCIDO (la arma una consulta): scrollea dentro de la tarjeta.
    // Son pares «dato — valor» sin encabezados: una lista de definiciones (dl), no una <table> a mano.
    <section className="rv-chat__bloque rv-chat__bloque--tabla" {...comunes}>
      <div className="rv-chat__tabla" tabIndex={0} role="region" aria-label={t('ch.tabla_de_la_respuesta')}>
        <dl className="rv-chat__kv" aria-label={t('op.datos_de_la_respuesta_del_asistente')}>
          {v.filas.map(([k, val], i) => (
            <div key={k} className="rv-chat__kv-fila">
              <dt>{k}</dt>
              <dd>{val}</dd>
              {barras?.[i] != null && <svg className="rv-chat__kv-barra" viewBox="0 0 100 3" preserveAspectRatio="none" aria-hidden="true"><rect width={barras[i]} height="3" /></svg>}
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
