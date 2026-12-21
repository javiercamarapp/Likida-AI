'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { ProspectoMapa } from '@/lib/admin/prospectos-mapa-client';
import { numero } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { Boton, Insignia, Vacio } from '../../ui-proto/piezas';
import { textosDelMapa, type EstadoCartera } from './cerebro';
import { nivelPuntaje, puntajeDe } from './color';
import { PASOS, PASO_PERDIDO, esPaso, nombreEtapa, tonoEtapa } from './etapas';
import { MapaCartera, type PuntoCartera } from './mapa-cartera';
import type { AccionesSeguimiento } from './seguimiento';
import { TarjetaProspecto } from './tarjeta-prospecto';

/** Filas que se pintan de entrada y las que se suman al llegar al final: la lista completa puede traer ~33 mil. */
const TANDA = 60;

export function Puntaje({ n }: { n: number }) {
  return <span className="score" style={{ ['--v' as string]: n } as CSSProperties}><span>{n}</span></span>;
}

function ListaProspectos({ c, filas }: { c: EstadoCartera; filas: readonly ProspectoMapa[] }) {
  const { tx, idioma, elegido, setElegido, filtros } = c;
  const [cuantas, setCuantas] = useState(TANDA);
  const fin = useRef<HTMLButtonElement>(null);
  const faltan = filas.length > cuantas;
  useEffect(() => {
    if (!faltan || !fin.current || typeof IntersectionObserver === 'undefined') return;
    const ojo = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) setCuantas((n) => n + TANDA); }, { rootMargin: '300px' });
    ojo.observe(fin.current);
    return () => ojo.disconnect();
  }, [faltan, cuantas]);
  return (
    <>
      {filas.slice(0, cuantas).map((p) => (
        <button key={p.id} type="button" className={p.id === elegido ? 'item-sel on' : 'item-sel'} aria-pressed={p.id === elegido} onClick={() => setElegido(p.id)}
          data-nuevo={c.recientes.has(p.id) || undefined}>
          <Puntaje n={puntajeDe(p, filtros.orden)} />
          <span className="sp cer-item">
            <b>{p.empresa}</b>
            <span className="muted sm">{p.ciudad ?? p.entidad ?? tx('ven21.sin_ciudad')} · {p.numUnidades === null ? tx('ven21.flota_sin_dato') : tx('mapa_prospectos_cerebro.n_unidades', { n: numero(p.numUnidades, idioma) })}</span>
          </span>
          <Insignia tono={tonoEtapa(p.estado)}>{nombreEtapa(p.estado, tx)}</Insignia>
        </button>
      ))}
      {faltan ? <button ref={fin} type="button" className="btn btn-g cer-mas" onClick={() => setCuantas((n) => n + TANDA)}>{tx('ven21.ver_mas', { n: numero(filas.length - cuantas, idioma) })}</button> : null}
    </>
  );
}

/** El Mapa de prospectos: la lista por puntaje a la izquierda y el mapa a la derecha; al elegir uno, su panel y el vuelo a su punto. */
export function VistaMapa({ c, abrirFiltros, acciones }: { c: EstadoCartera; abrirFiltros: () => void; acciones?: AccionesSeguimiento }) {
  const { tx, idioma, listo, errorCarga, filtros, setFiltros, vista, ordenados, ficha, vendedores } = c;
  const tr = useT('shell', shellEs);
  const lista = useRef<HTMLDivElement>(null);
  // Al elegir desde el mapa, el panel queda a la vista aunque la lista estuviera a medio camino.
  useEffect(() => { if (c.elegido) lista.current?.scrollTo({ top: 0 }); }, [c.elegido]);

  // En el orden de la lista: el primero es el destino del 3D cuando no hay ninguno elegido.
  const puntos = useMemo<PuntoCartera[]>(() => ordenados
    .filter((p) => p.lat !== null && p.lng !== null)
    .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, nivel: nivelPuntaje(puntajeDe(p, filtros.orden)) })), [ordenados, filtros.orden]);
  const textos = useMemo(() => ({
    ...textosDelMapa(tx, idioma), niveles: { alto: tx('ven21.puntaje_alto'), medio: tx('ven21.puntaje_medio'), bajo: tx('ven21.puntaje_bajo') },
  }), [tx, idioma]);
  const vendedorDe = (p: ProspectoMapa) => (vendedores === null ? undefined : p.vendedorId ? vendedores.find((v) => v.id === p.vendedorId)?.nombre ?? tx('cer17.vendedor_sin_cuenta') : null);
  const etapa = (estados: readonly string[] | null) => setFiltros((f) => ({ ...f, etapas: estados ? new Set(estados) : null }));
  const hayFiltros = c.criterios > 0 || c.busqueda.trim() !== '';
  const sinPunto = vista.length - puntos.length;

  return (
    <div className="split">
      <section className="card flush lst cer-lista" aria-label={tx('ven21.lista')}>
        <div className="cer-lista__cab">
          <div className="row cer-lista__busca">
            <input className="inp" type="search" value={c.busqueda} onChange={(e) => c.setBusqueda(e.target.value)} disabled={!listo}
              placeholder={tx('ven21.buscar')} aria-label={tx('ven21.buscar')} />
            <Boton icono="sliders" onClick={abrirFiltros} disabled={!listo} aria-haspopup="dialog">{tx('ven21.filtros')}{c.criterios > 0 ? ` · ${c.criterios}` : ''}</Boton>
          </div>
          <div className="row cer-chips" role="group" aria-label={tx('mapa_prospectos_cerebro.etapa_del_embudo')}>
            <button type="button" className={filtros.etapas === null ? 'chip on' : 'chip'} aria-pressed={filtros.etapas === null} disabled={!listo} onClick={() => etapa(null)}>{tx('mapa_prospectos_cerebro.todas')}</button>
            {[...PASOS, PASO_PERDIDO].map((p) => {
              const on = esPaso(filtros.etapas, p.estados);
              return <button key={p.clave} type="button" className={on ? 'chip on' : 'chip'} aria-pressed={on} disabled={!listo} onClick={() => etapa(on ? null : p.estados)}>{nombreEtapa(p.clave, tx)}</button>;
            })}
          </div>
          {hayFiltros ? (
            <p className="muted sm cer-lista__resumen" role="status">
              {tx('ven21.n_de_total', { n: numero(vista.length, idioma), total: numero(c.prospectos.length, idioma) })}{' '}
              <button type="button" className="cer-enlace" onClick={c.quitarFiltros}>{tx('cer17.quitar_filtros')}</button>
            </p>
          ) : null}
        </div>
        <div className="cer-lista__filas" ref={lista}>
          {ficha ? (
            <TarjetaProspecto p={ficha} t={c.textos.get(ficha.id)} puntaje={puntajeDe(ficha, filtros.orden)} vendedor={vendedorDe(ficha)} nuevo={c.recientes.has(ficha.id)}
              afinando={c.afinando === ficha.id} onAfinar={(id) => void c.afinar(id)} onToque={c.tocar} avisoIa={c.avisosIa.get(ficha.id) ?? null}
              acciones={acciones} alCambiarEtapa={(estado) => c.parchar(ficha.id, { estado })} alCerrar={() => c.setElegido(null)} />
          ) : null}
          {errorCarga ? (
            <Vacio titulo={tr.t('mapa.errorCarga')} icono="alert"><Boton tam="sm" onClick={() => void c.cargarDetalle()} disabled={c.cargando}>{tr.t('mapa.reintentar')}</Boton></Vacio>
          ) : !listo ? <Vacio titulo={tr.t('mapa.cargando')} icono="target" />
            : c.prospectos.length === 0 ? <Vacio titulo={tx('ven21.vacio_titulo')} sub={tx('ven21.vacio_sub')} icono="target" />
              : vista.length === 0 ? <Vacio titulo={tx('ven21.sin_resultados')} sub={tx('ven21.sin_resultados_sub')} icono="search" />
                : <ListaProspectos key={c.encuadre} c={c} filas={ordenados} />}
        </div>
      </section>
      {puntos.length > 0 ? (
        <MapaCartera puntos={puntos} elegido={c.elegido} onElegir={c.setElegido} encuadre={c.encuadre} etiqueta={tx('mapa_prospectos_cerebro.mapa_de_la_cartera')} textos={textos} idioma={idioma}
          nota={sinPunto > 0 ? `${tx('cer17.nota_mapa', { n: numero(puntos.length, idioma) })} · ${tr.tp('mapa.sinPunto', sinPunto)}` : undefined} />
      ) : (
        <div className="mapa-w cer-mapa cer-mapa--espera" role="status"><p className="muted">{listo ? tx('ven21.sin_puntos') : errorCarga ? tr.t('mapa.errorCarga') : tr.t('mapa.cargando')}</p></div>
      )}
    </div>
  );
}
