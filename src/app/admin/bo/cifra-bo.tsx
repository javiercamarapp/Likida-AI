'use client';

import { useEffect, useState } from 'react';
import { mxnEntero, numero, porcentaje, usd } from '@/lib/formato';

// La cifra que cuenta del prototipo (`u.cifra` + `u.contar`) para el back-office. Es la misma conducta que `ui-proto/cifra.tsx`, con dos
// diferencias que esa pieza no tiene: dólares (el costo de IA se mide en US$) y una ayuda propia en vez de una clave del catálogo de ⓘ
// (que solo cubre pantallas de clientes). `null` = «sin dato» y NUNCA se anima ni se vuelve 0.

export type FormatoBo = 'num' | 'money' | 'usd' | 'pct';
const FMT: Record<FormatoBo, (v: number) => string> = {
  num: (v) => numero(Math.round(v)), money: (v) => mxnEntero(v), usd: (v) => usd(v), pct: (v) => porcentaje(v, 0),
};
const DURACION_MS = 650;

export function CifraBo({ valor, formato = 'num', ayuda, sinDato }: {
  valor: number | null | undefined; formato?: FormatoBo;
  /** Qué mide y de dónde sale (se ofrece como `title`). */
  ayuda?: string;
  /** El texto de «sin dato» en el idioma activo. */
  sinDato: string;
}) {
  const fmt = FMT[formato];
  const fin = typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
  const [texto, setTexto] = useState(() => (fin === null ? '' : fmt(fin)));
  useEffect(() => {
    if (fin === null) return;
    let cuadro = 0;
    if (fin === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      cuadro = requestAnimationFrame(() => setTexto(fmt(fin)));
      return () => cancelAnimationFrame(cuadro);
    }
    const t0 = performance.now();
    const paso = (t: number) => {
      const k = Math.min(1, (t - t0) / DURACION_MS);
      setTexto(k < 1 ? fmt(fin * (1 - Math.pow(1 - k, 3))) : fmt(fin));
      if (k < 1) cuadro = requestAnimationFrame(paso);
    };
    cuadro = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(cuadro);
  }, [fin, fmt]);
  if (fin === null) return <span className="sd" title={ayuda}>{sinDato}</span>;
  return <span title={ayuda}><span className="sr">{fmt(fin)}</span><span aria-hidden="true">{texto}</span></span>;
}
