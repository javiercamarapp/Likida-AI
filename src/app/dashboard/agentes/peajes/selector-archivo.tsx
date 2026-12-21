'use client';

import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';

/** El filtro de Peajes: qué archivo se ve y, en Conciliación, la búsqueda. Formulario GET: la URL dice exactamente lo que hay en pantalla. */
export function SelectorArchivo({ opciones, valor, ocultos, busqueda }: {
  opciones: Array<{ valor: string; rotulo: string }>; valor: string; ocultos: Array<[string, string]>;
  /** `undefined` = esta pestaña no busca. */
  busqueda?: string;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  return (
    <form method="get" action="/dashboard/agentes/peajes" className="row pj-filtro" role="search" aria-label={tx('pjp.filtro')}>
      {ocultos.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <select className="sel" name="desglose" key={valor} defaultValue={valor} aria-label={tx('pjp.archivo')} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
        {opciones.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
      </select>
      {busqueda !== undefined && <input className="inp" type="search" name="q" key={`q-${busqueda}`} defaultValue={busqueda} maxLength={60} placeholder={tx('pjp.buscar')} aria-label={tx('pjp.buscar')} />}
      <button type="submit" className="sr">{tx('pjp.aplicar')}</button>
    </form>
  );
}
