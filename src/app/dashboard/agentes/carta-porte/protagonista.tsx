'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { BotonEnlace, Insignia, SinDato } from '@/app/ui-proto/piezas';
import { Ilustracion } from '@/app/ui-proto/visual/ilustracion';
import { Vehiculo } from '@/app/ui-proto/visual/vehiculo';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { vis_cuenta as visCuentaEs } from '@/lib/i18n/es/vis_cuenta';
import type { FilaCp } from './filas';
import type { EscenaViaje } from './escena';

// LISTA PARA ELEGIR + PROTAGONISTA AL LADO. La tabla dice qué renglón está elegido y la tarjeta lo enseña: el camión, su mercancía declarada
// y lo que falta. Donde la tarjeta no cabe al lado (pantalla angosta) no se pinta y el renglón abre su cajón, como siempre.

const Eleccion = createContext<{ elegida: string | null; elegir: (clave: string) => void } | null>(null);
export const useEleccion = () => useContext(Eleccion);
/** El ancho desde el que la tarjeta va al lado de la tabla (el mismo corte de `.g21` en proto.css). */
export const AL_LADO = '(min-width: 1181px)';

export function EleccionCp({ inicial, children }: { inicial: string | null; children: ReactNode }) {
  const [elegida, elegir] = useState(inicial);
  return <Eleccion.Provider value={useMemo(() => ({ elegida, elegir }), [elegida])}>{children}</Eleccion.Provider>;
}

export function ProtagonistaCp({ filas, escenas, sufijo }: { filas: FilaCp[]; escenas: Readonly<Record<string, EscenaViaje>>; sufijo: string }) {
  const { t: tx } = useT('agentes', agentesEs);
  const { t: tv } = useT('vis_cuenta', visCuentaEs);
  const e = useEleccion();
  const f = filas.find((x) => x.clave === e?.elegida) ?? filas[0];
  if (!f) return null;
  const v = escenas[f.clave];
  const falta = f.pendientes.length ? f.pendientes.slice(0, 3) : f.falta ? [f.falta] : [];
  return (
    <section className="card cpp-prota" aria-label={tv('cp.esc.aria')} aria-live="polite">
      <header className="cpp-prota-h">
        <div><h2>{f.tipo === 'documento' ? f.documento : v?.folio ?? f.viaje}</h2><p>{v?.ruta ?? f.cliente ?? <SinDato />}</p></div>
        <Insignia tono={f.tono}>{f.estado}</Insignia>
      </header>
      {v ? <Vehiculo key={f.clave} tipo={v.tipo} conCarga={v.totalRenglones > 0} /> : <div className="cpp-prota-r"><Ilustracion nombre="expediente" lado={120} /></div>}
      {falta.length > 0 && <ul className="cpp-prota-f">{falta.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {v ? (
        <>
          <dl className="cpp-prota-d">
            {([['unidad', v.unidad], ['operador', v.operador], ['transportista', v.transportista], ['cliente', v.cliente]] as const).map(([k, x]) => (
              <div key={k}><dt>{tv(`cp.esc.${k}`)}</dt><dd>{x ?? <SinDato />}</dd></div>
            ))}
          </dl>
          <div className="cpp-prota-c">
            <h3>{tv('cp.esc.carga')}</h3>
            {v.totalRenglones === 0 ? <p className="muted sm">{tv('cp.esc.sin_carga')}</p> : (
              <>
                <ul>{v.carga.map((m) => (
                  <li key={m.id}><span>{m.descripcion}{m.peligroso ? <Insignia tono="alerta">{tv('cp.esc.peligroso')}</Insignia> : null}</span><b>{m.peso === null ? <SinDato /> : tv('cp.esc.kg', { kg: m.peso })}</b></li>
                ))}</ul>
                {/* Con un solo renglón pesado, el total repetiría la misma cifra. */}
                {v.totalRenglones > 1 || v.pesoTotal === null ? (
                  <p className="muted sm">
                    {v.totalRenglones > v.carga.length ? `${tv('cp.esc.mas', { n: v.totalRenglones - v.carga.length })}. ` : ''}
                    {v.pesoTotal !== null ? tv('cp.esc.peso', { kg: v.pesoTotal }) : tv('cp.esc.peso_falta', { n: v.sinPeso, total: v.totalRenglones })}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </>
      ) : <p className="muted sm">{tv('cp.esc.sin_viaje')}</p>}
      <div className="row">
        {f.tipo === 'documento'
          ? <BotonEnlace href={`/dashboard/carta-porte/documentos/${f.id}${sufijo}`} variante="p" icono="doc">{tx(f.porRevisar ? 'cpp.revisar' : 'cpp.ver')}</BotonEnlace>
          : v ? <><BotonEnlace href={v.hrefViaje} variante="p">{tv(f.porRevisar ? 'cp.esc.completar' : 'cp.esc.ver')}</BotonEnlace><BotonEnlace href={v.hrefBorrador} icono="doc">{tv('cp.esc.borrador')}</BotonEnlace></> : null}
      </div>
    </section>
  );
}
