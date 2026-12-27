'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { Icono } from '@/app/ui-proto/iconos';
import { Insignia, RenglonElegible, SinDato, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { MapaSeguimiento, type CamionEnMapa, type TextosMapa } from '@/app/ui-v2/mapa/mapa-seguimiento';
import type { IdiomaFormato } from '@/lib/formato';

/** Una fila de la lista, ya redactada en el servidor: aquí no se calcula ni se formatea nada. */
export interface FilaEnVivo {
  id: string; folio: string; ruta: string; quien: string;
  /** «hace 12 min», o null si el tractor no tiene posición. */
  senal: string | null;
  insignia: { tono: TonoInsignia; texto: string } | null;
  masVieja: boolean;
  /** El detalle del viaje (último hito, excepciones): se pinta bajo la lista al elegirlo. */
  detalle: ReactNode;
}

export interface TextosEnVivo {
  lista: string; masVieja: string; sinPosicion: { titulo: string; sub: string }; leyenda: { con: string; sin: string }; nota: string; etiquetaMapa: string; mapa: TextosMapa;
}

/**
 * La pantalla partida del prototipo: a la izquierda la lista de viajes y el detalle del elegido; a la derecha el mapa a toda la altura. Elegir en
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
              <span className="sp">
                <span className="vv-t"><b>{f.folio}</b> · {f.ruta}</span>
                <span className="muted sm vv-t">{f.quien}</span>
              </span>
              <span className="vv-fin">
                {f.senal ? <b>{f.senal}</b> : <SinDato />}
                {f.insignia ? <span><Insignia tono={f.insignia.tono}>{f.insignia.texto}</Insignia></span> : null}
                {f.masVieja ? <span className="sm vv-vieja">{textos.masVieja}</span> : null}
              </span>
            </RenglonElegible>
          ))}
        </div>
        {sel ? <div className="vv-det" key={sel.id}>{sel.detalle}</div> : null}
      </div>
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
