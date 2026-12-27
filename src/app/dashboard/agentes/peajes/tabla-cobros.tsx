'use client';

import { useState } from 'react';
import { Insignia, SinDato, Vacio } from '@/app/ui-proto/piezas';
import { Cajon } from '@/app/ui-proto/capas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { vis_dinero as visEs } from '@/lib/i18n/es/vis_dinero';
import type { FilaCobro } from './cobros-modelo';
import { DetalleCobro } from './detalle-cobro';

/** El mismo ancho en que `peajes.css` pone el cobro elegido al lado de la tabla. */
const AL_LADO = '(min-width: 1180px)';

/** La tabla de Conciliación y el cobro elegido: al lado cuando cabe (empieza por el primero de la lista) y en un cajón cuando no. */
export function TablaCobros({ filas, desglose, vacio, decidir }: {
  filas: FilaCobro[]; desglose: string; vacio: { titulo: string; sub?: string };
  /** La misma acción de servidor de Excepciones (repite su puerta adentro). Sin ella el detalle es de solo lectura. */
  decidir?: (fd: FormData) => Promise<void>;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const { t: v } = useT('vis_dinero', visEs);
  const [elegido, setElegido] = useState<string | null>(null);
  const [enCajon, setEnCajon] = useState(false);
  const sel = filas.find((f) => f.id === elegido) ?? filas[0] ?? null;
  if (sel === null) return <section className="card flush" aria-label={tx('pjp.tabla')}><div className="pj-vacio"><Vacio titulo={vacio.titulo} sub={vacio.sub} icono="checkc" /></div></section>;
  const elegir = (id: string) => { setElegido(id); if (!window.matchMedia(AL_LADO).matches) setEnCajon(true); };
  const columnas = [tx('pjp.col.fecha'), tx('pjp.col.caseta'), tx('pjp.col.unidad'), tx('pjp.col.cobrado'), tx('pjp.col.esperado'), tx('pjp.col.diferencia'), tx('pjp.col.estado')];
  return (
    <div className="pj-maestro">
      <section className="card flush" aria-label={tx('pjp.tabla')}>
        <div className="tbl-w">
          <table className="tbl tbl-m" role="table" aria-label={tx('pjp.tabla')}>
            <thead role="rowgroup"><tr role="row">{columnas.map((c, i) => <th key={c} scope="col" role="columnheader" className={i >= 3 && i <= 5 ? 'num' : undefined}>{c}</th>)}</tr></thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} role="row" className="pj-fila" data-elegida={f.id === sel.id ? '' : undefined} onClick={() => elegir(f.id)}>
                  <td role="cell" className="w m-c"><button type="button" className="pj-abrir" aria-pressed={f.id === sel.id} onClick={(e) => { e.stopPropagation(); elegir(f.id); }}>{f.fecha ?? <SinDato />}{f.hora ? ` ${f.hora}` : ''}</button></td>
                  <td role="cell" className="m-a">{f.caseta ?? <SinDato />}</td>
                  <td role="cell" className="w m-no">{f.unidad ?? <SinDato />}</td>
                  <td role="cell" className="num m-b">{f.cobrado}</td>
                  <td role="cell" className="num m-no" title={f.notaEsperado ?? undefined}>{f.esperado ?? <SinDato />}</td>
                  <td role="cell" className="num m-no">{f.diferencia ?? <SinDato />}</td>
                  <td role="cell" className="m-d"><Insignia tono={f.tono}>{f.estado}</Insignia></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <aside className="card pj-elegido" aria-label={v('pj.cobro.titulo')}>
        <DetalleCobro key={sel.id} cobro={sel} desglose={desglose} decidir={decidir} />
      </aside>
      <Cajon abierto={enCajon} titulo={tx('pjp.cajon')} alCerrar={() => setEnCajon(false)}>
        <DetalleCobro key={sel.id} cobro={sel} desglose={desglose} decidir={decidir} />
      </Cajon>
    </div>
  );
}
