'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';

export interface SelectorBo { nombre: string; etiqueta: string; valor: string; opciones: ReadonlyArray<{ valor: string; rotulo: string }> }
export interface CampoFiltroBo { nombre: string; etiqueta: string; valor: string; tipo?: 'text' | 'date'; placeholder?: string }

/** La barra de filtros (`.toolbar`): cada cambio se escribe en la dirección. Sin JavaScript es un formulario GET con su botón de Enter. */
export function FiltrosBo({ base, selectores = [], campos = [], ocultos = {}, etiqueta, children }: {
  base: string; selectores?: SelectorBo[]; campos?: CampoFiltroBo[]; ocultos?: Record<string, string>; etiqueta: string; children?: ReactNode;
}) {
  const router = useRouter();
  const enviar = (forma: HTMLFormElement | null) => {
    if (!forma) return;
    const q = new URLSearchParams();
    for (const [k, v] of new FormData(forma)) if (typeof v === 'string' && v.trim()) q.set(k, v.trim());
    const s = q.toString();
    router.replace(s ? `${base}?${s}` : base, { scroll: false });
  };
  return (
    <form className="toolbar" action={base} role="search" aria-label={etiqueta} onSubmit={(e) => { e.preventDefault(); enviar(e.currentTarget); }}>
      {Object.entries(ocultos).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {campos.map((c) => (
        <input
          key={`${c.nombre}:${c.valor}`} className="inp" type={c.tipo ?? 'text'} name={c.nombre} defaultValue={c.valor} aria-label={c.etiqueta} title={c.etiqueta}
          placeholder={c.placeholder ?? c.etiqueta} maxLength={80} autoComplete="off" onBlur={(e) => { if (e.currentTarget.value !== c.valor) enviar(e.currentTarget.form); }}
        />
      ))}
      {selectores.map((s) => (
        <select key={`${s.nombre}:${s.valor}`} className="sel" name={s.nombre} defaultValue={s.valor} aria-label={s.etiqueta} onChange={(e) => enviar(e.currentTarget.form)}>
          {s.opciones.map((o) => <option key={o.valor} value={o.valor}>{o.rotulo}</option>)}
        </select>
      ))}
      {children}
    </form>
  );
}
