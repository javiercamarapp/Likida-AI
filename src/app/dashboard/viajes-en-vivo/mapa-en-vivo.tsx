'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Icono } from '@/app/ui-proto/iconos';
import { Insignia, RenglonElegible, SinDato, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { MapaSeguimiento, type CamionEnMapa, type TextosMapa } from '@/app/ui-v2/mapa/mapa-seguimiento';
import type { IdiomaFormato } from '@/lib/formato';

/** Una fila de la lista, ya redactada en el servidor: aquí no se calcula ni se formatea nada. */
export interface FilaEnVivo {
  id: string; folio: string; ruta: string; quien: string;
  /** «hace 12 min», o null si el tractor no tiene posición. */
  senal: string | null;
  insignia: { tono: TonoInsignia; texto: string } | null;
  masVieja: boolean;
  /** El detalle del viaje (último hito, excepciones): se pinta en la ficha al elegirlo. */
  detalle: ReactNode;
}

export interface TextosEnVivo {
  lista: string; ficha: string; masVieja: string; sinPosicion: { titulo: string; sub: string }; leyenda: { con: string; sin: string }; nota: string; etiquetaMapa: string; mapa: TextosMapa;
}

/**
 * Lista de viajes a la izquierda, mapa al centro y la ficha del elegido a la derecha. Elegir en
 * la lista acerca el mapa a ese camión, y pulsar un camión elige su fila.
 */
export function EnVivo({ filas, camiones, textos, idioma, inicial, cabeza }: {
  filas: FilaEnVivo[]; camiones: CamionEnMapa[]; textos: TextosEnVivo; idioma: IdiomaFormato; inicial?: string | null;
  /** Lo que va arriba de la lista (los puntos con y sin señal). */
  cabeza?: ReactNode;
}) {
  const [elegido, setElegido] = useState<string | null>(inicial ?? null);
  const sel = filas.find((f) => f.id === elegido) ?? filas[0];
  const sinRutas = useMemo(() => [], []);
  return (
    <div className="split vv-split">
      <div className="lst card flush">
        {cabeza ? <div className="vv-cab">{cabeza}</div> : null}
        <div role="group" aria-label={textos.lista}>
          {filas.map((f) => (
            <RenglonElegible key={f.id} elegido={f.id === sel?.id} data-mas-vieja={f.masVieja || undefined} onClick={() => setElegido(f.id)}>
              <span className="n"><Icono nombre="truck" /></span>
              {/* Tres renglones de alto fijo: la lista no se mueve al cargar la letra y caben más unidades. La ruta completa está en la ficha. */}
              <span className="sp">
                <span className="vv-l"><b>{f.folio}</b>{f.senal ? <b>{f.senal}</b> : <SinDato />}</span>
                <span className="vv-t" title={f.ruta}>{f.ruta}</span>
                <span className="vv-l"><span className="muted sm vv-t">{f.quien}</span>{f.insignia ? <Insignia tono={f.insignia.tono}>{f.insignia.texto}</Insignia> : null}</span>
                {f.masVieja ? <span className="sm vv-vieja">{textos.masVieja}</span> : null}
              </span>
            </RenglonElegible>
          ))}
        </div>
      </div>
      {/* Va después de la lista y antes del mapa: en celular la ficha queda junto a lo que se eligió; en escritorio la hoja de estilos la pone a la derecha. */}
      {sel ? <Tarjeta clase="vv-det" etiqueta={textos.ficha}><div aria-live="polite"><div key={sel.id} className="vv-det-c">{sel.detalle}</div></div></Tarjeta> : null}
      <div className="mapa-w vv-mapa">
        {camiones.length === 0 ? <div className="vv-sin"><Vacio titulo={textos.sinPosicion.titulo} sub={textos.sinPosicion.sub} icono="live" /></div> : (
          <>
            <MapaSeguimiento camiones={camiones} rutas={sinRutas} nota={textos.nota} etiqueta={textos.etiquetaMapa} textos={textos.mapa} idioma={idioma}
              elegido={elegido} alElegir={setElegido} />
            <div className="mleg glass"><span><i className="vv-con" />{textos.leyenda.con}</span><span><i className="vv-sinp" />{textos.leyenda.sin}</span></div>
          </>
        )}
      </div>
    </div>
  );
}
