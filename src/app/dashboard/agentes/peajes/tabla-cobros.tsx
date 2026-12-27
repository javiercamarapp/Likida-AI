'use client';

import { useState } from 'react';
import { Boton, Insignia, SinDato, Vacio } from '@/app/ui-proto/piezas';
import { Cajon } from '@/app/ui-proto/capas';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import type { FilaCobro } from './cobros-modelo';

/** La tabla de Conciliación: una página de cobros; el renglón abre su cajón con el detalle y, si es un candidato pendiente, sus acciones. */
export function TablaCobros({ filas, desglose, vacio, decidir }: {
  filas: FilaCobro[]; desglose: string; vacio: { titulo: string; sub?: string };
  /** La misma acción de servidor de Excepciones (repite su puerta adentro). Sin ella el cajón es de solo lectura. */
  decidir?: (fd: FormData) => Promise<void>;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const [abierta, setAbierta] = useState<string | null>(null);
  const sel = filas.find((f) => f.id === abierta) ?? null;
  if (filas.length === 0) return <div className="pj-vacio"><Vacio titulo={vacio.titulo} sub={vacio.sub} icono="checkc" /></div>;
  const columnas = [tx('pjp.col.fecha'), tx('pjp.col.caseta'), tx('pjp.col.unidad'), tx('pjp.col.cobrado'), tx('pjp.col.esperado'), tx('pjp.col.diferencia'), tx('pjp.col.estado')];
  return (
    <>
      <div className="tbl-w">
        <table className="tbl tbl-m" role="table" aria-label={tx('pjp.tabla')}>
          <thead role="rowgroup"><tr role="row">{columnas.map((c, i) => <th key={c} scope="col" role="columnheader" className={i >= 3 && i <= 5 ? 'num' : undefined}>{c}</th>)}</tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={f.id} role="row" className="pj-fila" onClick={() => setAbierta(f.id)}>
                <td role="cell" className="w m-c"><button type="button" className="pj-abrir" aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); setAbierta(f.id); }}>{f.fecha ?? <SinDato />}{f.hora ? ` ${f.hora}` : ''}</button></td>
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
      <Cajon abierto={sel !== null} titulo={tx('pjp.cajon')} alCerrar={() => setAbierta(null)}>
        {sel && (
          <div className="stack">
            <div className="row"><b className="pj-grande">{sel.caseta ?? <SinDato />}</b><Insignia tono={sel.tono}>{sel.estado}</Insignia></div>
            {sel.nota && <div className="card soft"><div className="card-b">{sel.nota}</div></div>}
            <dl className="kv">{sel.detalle.map(([k, v]) => <div key={k} className="pj-kv"><dt>{k}</dt><dd>{v ?? <SinDato />}</dd></div>)}</dl>
            {sel.candidatos.map((c) => (
              <section key={c.categoria} className="pj-candidato">
                <div className="row"><h3>{c.etiqueta}</h3><Insignia tono={c.pendiente ? 'alerta' : 'gris'}>{c.estado}</Insignia></div>
                <p>{c.quePaso}</p>
                <p className="muted sm">{c.queHacer}</p>
                {c.pendiente && decidir && (
                  <>
                    {c.puedeReclamar && (
                      <form action={decidir}>
                        <Campos desglose={desglose} indice={c.indice} categoria={c.categoria} accion="reclamado" />
                        <Boton type="submit" variante="p" icono="send">{tx('pjp.reclamar')}</Boton>
                      </form>
                    )}
                    <form action={decidir}>
                      <Campos desglose={desglose} indice={c.indice} categoria={c.categoria} accion="justificado" />
                      <label className="fld"><span>{tx('pjp.motivo')}</span><input className="inp" name="motivo" required minLength={3} maxLength={300} /></label>
                      <Boton type="submit" icono="check">{tx('pjp.correcto')}</Boton>
                    </form>
                  </>
                )}
              </section>
            ))}
            {sel.candidatos.length === 0 && <p className="muted sm">{tx('pjp.sin_candidato')}</p>}
          </div>
        )}
      </Cajon>
    </>
  );
}

function Campos({ desglose, indice, categoria, accion }: { desglose: string; indice: number; categoria: string; accion: string }) {
  return (
    <>
      <input type="hidden" name="desglose" value={desglose} />
      <input type="hidden" name="modo" value="fila" />
      <input type="hidden" name="accion" value={accion} />
      <input type="hidden" name="indice" value={indice} />
      <input type="hidden" name="categoria" value={categoria} />
    </>
  );
}
