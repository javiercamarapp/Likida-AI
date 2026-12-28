'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Icono } from '@/app/ui-proto/iconos';
import { Boton, BotonEnlace } from '@/app/ui-proto/piezas';
import MarcaLikida from './marca';
import BloqueRespuesta from './bloques';
import TarjetaAccion from './tarjeta-accion';
import { TrazaFinal, TrazaViva, textoMs } from './traza';
import { descargar, repartoACsv, serieACsv, tablaACsv, textoParaCopiar, visualesDe } from './exportar';
import type { PasoTraza, Respuesta } from './respuestas';
import type { Turno } from './use-analista';
import { vistaDe } from './vistas';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { rico } from '@/lib/i18n/rico';

/* Rediseño 21-dic: SIN máquina de escribir. El analista entrega el texto completo en el evento final (lo que llega en vivo son los
   PASOS, que ya pinta la traza), así que simular que se escribe letra por letra era inventar un streaming que no existe. La respuesta
   aparece entera como bloque (fundido y subida corta por CSS, ≤ 320 ms, solo sin «reducir movimiento») y sus tarjetas, fuentes y
   acciones entran escalonadas detrás. */

export function BurbujaUsuario({ turno }: { turno: Turno }) {
  return (
    <div className="rv-chat__usuario" data-nuevo={turno.nuevo}>
      <div className="rv-chat__burbuja">{turno.q}</div>
    </div>
  );
}

function Sello({ r }: { r: Respuesta }) {
  const { t: tx } = useT('resto', restoEs);
  if (!r.origen) return null;
  const partes = r.origen === 'analista' || r.origen === 'copiloto'
    ? [r.origen === 'copiloto' ? 'Respuesta del copiloto' : 'Respuesta del analista', r.hora, r.ms !== undefined ? textoMs(r.ms) : undefined]
    : [tx('ch.respuesta_de_reserva_con_lo_ultimo'), r.hora];
  return <p className="rv-chat__sello" data-origen={r.origen}>{partes.filter(Boolean).join(' · ')}</p>;
}

export function RespuestaVista({ turno, ultimo, ocupado, fase, pasosVivos, onRepetir, acciones = false, endpointAccion, onEjecutada }: {
  turno: Turno;
  ultimo: boolean;
  ocupado: boolean;
  fase: string;
  pasosVivos: PasoTraza[];
  onRepetir: (id: string) => void;
  /** Modo superadmin: pinta la acción propuesta con su confirmación. Apagado, el bloque `accion` jamás se pinta (no existe en el cliente). */
  acciones?: boolean;
  endpointAccion?: string;
  onEjecutada?: (mensaje: string) => void;
}) {
  const { t: tx } = useT('resto', restoEs);
  const { r } = turno;
  const [copiado, setCopiado] = useState(false);
  const [errorArchivo, setErrorArchivo] = useState(false);
  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(false), 1500);
    return () => clearTimeout(t);
  }, [copiado]);

  if (r.pendiente) return <div className="rv-chat__respuesta" data-nuevo={turno.nuevo}><TrazaViva fase={fase} pasos={pasosVivos} render={vistaDe(turno.q).render} /></div>;
  if (r.cancelada) return <p className="rv-chat__cancelada" data-nuevo={turno.nuevo}>{r.texto}</p>;
  if (!turno.q.trim() && !r.texto) return null;

  const visuales = visualesDe(r);
  const tablas = visuales.filter((v): v is Extract<typeof v, { tipo: 'tabla' }> => v.tipo === 'tabla');
  const graficas = visuales.filter((v): v is Extract<typeof v, { tipo: 'serie' | 'dona' }> => v.tipo === 'serie' || v.tipo === 'dona');
  async function copiar() {
    try { await navigator.clipboard.writeText(textoParaCopiar(r)); setCopiado(true); } catch { setCopiado(false); }
  }
  // Ronda 7: «Reintentar» (respuesta de reserva) va en la MISMA fila que Copiar y Datos CSV, no sola en una segunda fila.
  const botonReintentar = (
    <Boton variante="g" tam="sm" icono="refresh" disabled={ocupado} onClick={() => onRepetir(turno.id)}>
      {rico(tx('ch.e0_reintentar_e0'), { e0: (c) => <span>{c}</span> })}</Boton>
  );
  return (
    <div className="rv-chat__respuesta" data-nuevo={turno.nuevo} data-fallo={r.fallo || undefined}>
      <div className="rv-chat__respuesta-texto">
        <MarcaLikida />
        {r.fallo ? (
          <div className="rv-chat__aviso" role="alert">
            <Icono nombre="alert" />
            <p className="rv-chat__texto">{r.texto}</p>
          </div>
        ) : <p className="rv-chat__texto">{r.texto}</p>}
      </div>
      {r.verificar && <div className="rv-chat__acciones"><BotonEnlace href={r.verificar} variante="p" tam="sm">{tx('ch.verificar_segundo_factor')}</BotonEnlace></div>}
      {visuales.map((v, j) => <BloqueRespuesta t={tx} key={j} v={v} indice={j} nuevo={turno.nuevo} />)}
      {acciones && r.accion && (r.archivada ? (
        // Una acción reabierta del historial NO trae botón: la previsualización vieja describe el estado de AQUEL día; ejecutarla hoy
        // firmaría sobre un efecto que ya no es verdad. Se pide de nuevo y el servidor la re-propone.
        <section className="rv-chat__bloque rv-accion" data-estado="archivada">
          <p className="rv-accion__linea">{tx('ch.propuesta_archivada_del_historial')}<span className="rv-accion__objetivo">{r.accion.objetivo}</span>{tx('ch.para_ejecutarla_pidela_de_nuevo_se')}</p>
        </section>
      ) : (
        <TarjetaAccion a={r.accion} endpoint={endpointAccion ?? ''} onEjecutada={(m) => onEjecutada?.(m)} />
      ))}
      {r.fuentes && r.fuentes.length > 0 && (
        <div className="rv-chat__fuentes" role="group" aria-label={tx('ch.fuentes')}>{rico(tx('ch.e0_fuentes_e0'), { e0: (c) => <span className="rv-chat__nota">{c}</span> })}{r.fuentes.map((f) => (
            <Link key={f.ruta} href={f.ruta} className="chip rv-chat__fuente">{f.etiqueta}<Icono nombre="arrow" /></Link>
          ))}
        </div>
      )}
      {r.pasos && <TrazaFinal pasos={r.pasos} ms={r.ms} />}
      <Sello r={r} />
      {r.texto.trim() && (
        <div className="rv-chat__acciones" role="group" aria-label={tx('ch.acciones_de_la_respuesta')}>
          <Boton variante="g" tam="sm" icono={copiado ? 'check' : 'copy'} onClick={() => void copiar()}>
            <span>{copiado ? tx('ch.copiado') : tx('ch.copiar')}</span>
          </Boton>
          {tablas.map((t, i) => (
            <Boton key={i} variante="g" tam="sm" icono="download"
              aria-label={tablas.length > 1 ? tx('ch.descargar_la_tabla_como_csv', { v: i + 1 }) : tx('ch.descargar_la_tabla_como_csv_2')}
              onClick={() => setErrorArchivo(!descargar(`likida-respuesta-${i + 1}.csv`, tablaACsv(t.filas), 'text/csv;charset=utf-8'))}>
              <span>CSV</span>
            </Boton>
          ))}
          {graficas.map((g, i) => (
            <Boton key={`g${i}`} variante="g" tam="sm" icono="download"
              aria-label={graficas.length > 1 ? tx('ch.descargar_los_datos_de_la_grafica', { v: i + 1 }) : tx('ch.descargar_los_datos_de_la_grafica_2')}
              onClick={() => setErrorArchivo(!descargar(`likida-grafica-${i + 1}.csv`, g.tipo === 'serie' ? serieACsv(g.puntos) : repartoACsv(g.segmentos), 'text/csv;charset=utf-8'))}>
              {rico(tx('ch.e0_datos_csv_e0'), { e0: (c) => <span>{c}</span> })}</Boton>
          ))}
          {ultimo && (r.origen === 'analista' || r.origen === 'copiloto') && (
            <Boton variante="g" tam="sm" icono="refresh" className="rv-chat__solo" aria-label={tx('cta.pr.regenerar')} disabled={ocupado} onClick={() => onRepetir(turno.id)}>
              {rico(tx('ch.e0_regenerar_e0'), { e0: (c) => <span>{c}</span> })}</Boton>
          )}
          {r.fallo && ultimo && botonReintentar}
          {errorArchivo && <span role="alert" className="rv-chat__error-linea">{tx('ch.no_se_pudo_crear_el_archivo')}</span>}
        </div>
      )}
      {r.fallo && ultimo && !r.texto.trim() && (
        <div className="rv-chat__acciones">
          {botonReintentar}
        </div>
      )}
    </div>
  );
}
