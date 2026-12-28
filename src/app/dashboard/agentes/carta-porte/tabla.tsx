'use client';

import { useState, type MouseEvent } from 'react';
import { FilasQueAbren } from '@/app/ui-proto/filas-que-abren';
import Link from 'next/link';
import { BotonEnlace, Insignia, SinDato, Vacio } from '@/app/ui-proto/piezas';
import { Cajon } from '@/app/ui-proto/capas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { BotonEnvio, FormaAccion, type AccionDoc } from '../../carta-porte/documentos/forma_accion';
import type { FilaCp } from './filas';
import { AL_LADO, useEleccion } from './protagonista';

/**
 * La tabla de Carta Porte. Un documento abre su cajón (datos, lo que falta y el paso a la revisión lado a lado); un viaje abre el suyo por URL
 * (`hrefViaje`), porque ahí se declara y se captura con formularios que arma el servidor. Con el protagonista al lado, pulsar el renglón lo
 * elige y el nombre sigue abriendo el cajón; sin espacio para él, pulsar el renglón abre como siempre.
 */
export function TablaCartaPorte({ filas, sufijo, hrefViaje, vacio, procesar }: {
  filas: FilaCp[]; sufijo: string; hrefViaje: Record<string, string>; vacio: { titulo: string; sub?: string };
  /** Pedir la lectura de un documento recibido o que falló (la acción repite su puerta). */
  procesar: AccionDoc | null;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const [abierta, setAbierta] = useState<string | null>(null);
  const eleccion = useEleccion();
  const elegida = eleccion ? (filas.some((f) => f.clave === eleccion.elegida) ? eleccion.elegida : filas[0]?.clave) : null;
  const sel = filas.find((f) => f.clave === abierta) ?? null;
  /** `true` = el clic solo eligió el renglón y ya no debe abrir nada. */
  const elige = (e: MouseEvent, clave: string) => {
    if (!eleccion || (e.target as Element).closest('a,button') || !window.matchMedia(AL_LADO).matches) return false;
    e.stopPropagation(); eleccion.elegir(clave);
    return true;
  };
  if (filas.length === 0) return <Vacio titulo={vacio.titulo} sub={vacio.sub} icono="doc" />;
  return (
    <>
      <div className="tbl-w">
        <table className="tbl tbl-m" role="table" aria-label={tx('cpp.tabla')}>
          <thead role="rowgroup"><tr role="row">{(['documento', 'cliente', 'viaje', 'estado', 'falta'] as const).map((c) => <th key={c} scope="col" role="columnheader">{tx(`cpp.col.${c}`)}</th>)}</tr></thead>
          <FilasQueAbren>
            {filas.map((f) => (
              <tr key={f.clave} role="row" data-href={f.tipo === 'documento' ? undefined : hrefViaje[f.id]} className={f.tipo === 'documento' ? 'cpp-fila' : undefined} data-elegida={f.clave === elegida ? '' : undefined}
                onFocus={() => eleccion?.elegir(f.clave)} onClick={(e) => { if (!elige(e, f.clave) && f.tipo === 'documento') setAbierta(f.clave); }}>
                <td role="cell" className="cpp-doc m-a">
                  {f.tipo === 'documento'
                    ? <button type="button" className="cpp-abrir" aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); setAbierta(f.clave); }}><b>{f.documento}</b></button>
                    : <Link className="cpp-abrir" href={hrefViaje[f.id]} scroll={false}><b>{f.documento}</b></Link>}
                </td>
                <td role="cell" className="m-c">{f.cliente ?? <SinDato />}</td>
                <td role="cell" className="nowrap m-d">{f.viaje ?? <SinDato />}</td>
                <td role="cell" className="m-b"><Insignia tono={f.tono}>{f.estado}</Insignia></td>
                <td role="cell" className="cpp-falta">{f.falta ? <span className="sm">{f.falta}</span> : <span className="muted">{tx('cpp.f.nada')}</span>}</td>
              </tr>
            ))}
          </FilasQueAbren>
        </table>
      </div>
      <Cajon abierto={sel !== null} titulo={tx('cpp.cajon')} ancho={540} alCerrar={() => setAbierta(null)}
        pie={sel ? <BotonEnlace href={`/dashboard/carta-porte/documentos/${sel.id}${sufijo}`} variante="p" icono="doc">{tx(sel.porRevisar ? 'cpp.revisar' : 'cpp.ver')}</BotonEnlace> : undefined}>
        {sel && (
          <div className="stack">
            <div className="row"><b className="cpp-grande">{sel.documento}</b><Insignia tono={sel.tono}>{sel.estado}</Insignia></div>
            {sel.pendientes.length > 0 && (
              <div className="card soft"><div className="card-b">
                <b>{tx('cpp.falta_completar')}</b>
                <ul className="cpp-pendientes">{sel.pendientes.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </div></div>
            )}
            <dl className="kv">{sel.detalle.map(([k, v]) => <div key={k} className="cpp-kv"><dt>{k}</dt><dd>{v ?? <SinDato />}</dd></div>)}</dl>
            {sel.lectura && procesar && (
              <FormaAccion accion={procesar} className="stack">
                <input type="hidden" name="documentoId" value={sel.id} />
                <div><BotonEnvio variante="secundario" etiqueta={tx(`cpp.${sel.lectura}`)} pendiente={tx('cpp.leyendo')} /></div>
              </FormaAccion>
            )}
          </div>
        )}
      </Cajon>
    </>
  );
}

/** Cliente, envío (en Listas) y búsqueda. Formulario GET: la URL dice exactamente lo que hay en pantalla. */
export function FiltrosCartaPorte({ ocultos, clientes, cliente, envio, q }: {
  ocultos: Array<[string, string]>; clientes: Array<{ id: string; nombre: string }>; cliente: string; q: string;
  /** `undefined` = esta pestaña no filtra por envío. */
  envio?: { valor: string; opciones: Array<{ valor: string; rotulo: string }> };
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const enviar = (e: { currentTarget: HTMLSelectElement }) => e.currentTarget.form?.requestSubmit();
  return (
    <form method="get" action="/dashboard/agentes/carta-porte" className="row cpp-filtro" role="search" aria-label={tx('cpp.filtro')}>
      {ocultos.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {envio && (
        <select className="sel" name="envio" key={`e-${envio.valor}`} defaultValue={envio.valor} aria-label={tx('cpp.filtro_envio')} onChange={enviar}>
          {envio.opciones.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      )}
      <select className="sel" name="cliente" key={`c-${cliente}`} defaultValue={cliente} aria-label={tx('cpp.col.cliente')} onChange={enviar}>
        <option value="">{tx('cpp.todos_clientes')}</option>
        {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
      </select>
      <input className="inp" type="search" name="q" key={`q-${q}`} defaultValue={q} maxLength={60} placeholder={tx('cpp.buscar')} aria-label={tx('cpp.buscar')} />
      <input type="submit" className="sr" value={tx('cpp.aplicar')} />
    </form>
  );
}
