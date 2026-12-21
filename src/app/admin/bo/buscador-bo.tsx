'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

/** El buscador de la barra (`.toolbar .inp`): filtra a los 250 ms de dejar de escribir, por la dirección (`?q=`). Sin JavaScript, Enter lo envía. */
export function BuscadorBo({ base, params, valor, placeholder }: {
  base: string; params: Record<string, string>; valor: string; placeholder: string;
}) {
  const router = useRouter();
  const [q, setQ] = useState(valor);
  const reloj = useRef<number | null>(null);
  useEffect(() => () => { if (reloj.current) window.clearTimeout(reloj.current); }, []);
  const ir = (texto: string) => {
    const sp = new URLSearchParams(params);
    if (texto.trim()) sp.set('q', texto.trim());
    const s = sp.toString();
    router.replace(s ? `${base}?${s}` : base, { scroll: false });
  };
  return (
    <form action={base} role="search" onSubmit={(e) => { e.preventDefault(); ir(q); }}>
      {Object.entries(params).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <input
        className="inp" type="search" name="q" value={q} placeholder={placeholder} aria-label={placeholder} maxLength={80} autoComplete="off"
        onChange={(e) => {
          const v = e.target.value;
          setQ(v);
          if (reloj.current) window.clearTimeout(reloj.current);
          reloj.current = window.setTimeout(() => ir(v), 250);
        }}
      />
    </form>
  );
}
