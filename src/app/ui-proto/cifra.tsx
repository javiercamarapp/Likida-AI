'use client';

import { useEffect, useState } from 'react';
import { mxnEntero, numero, porcentaje } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { proto as protoEs } from '@/lib/i18n/es/proto';
import { useInfoTexto, type InfoClave } from './info';

// ═══════════════════════════════════════════════════════════════════════════
// LA CIFRA QUE CUENTA (`u.cifra` + `u.contar` del prototipo): sube de 0 a su valor en 650 ms con salida cúbica, solo con movimiento
// permitido. `null` = «sin dato» y NUNCA se anima ni se vuelve 0; un 0 real se pinta quieto. El texto final (y el del servidor) es
// siempre el valor exacto formateado por `lib/formato.ts`, así que sin JavaScript se lee igual.
// ═══════════════════════════════════════════════════════════════════════════

export type FormatoCifra = 'num' | 'money' | 'pct';

const FMT: Record<FormatoCifra, (v: number) => string> = {
  num: (v) => numero(Math.round(v)),
  money: (v) => mxnEntero(v),
  pct: (v) => porcentaje(v, 0),
};

const DURACION_MS = 650;

/** `info`: la clave del catálogo de ⓘ (`ui-v2/info-catalogo.ts`) que explica qué es la cifra y de dónde sale; se ofrece como `title`. */
export function Cifra({ valor, formato = 'num', info }: { valor: number | null | undefined; formato?: FormatoCifra; info: InfoClave }) {
  const ayuda = useInfoTexto(info);
  const { t } = useT('proto', protoEs);
  const fmt = FMT[formato];
  const fin = typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
  const [texto, setTexto] = useState(() => (fin === null ? '' : fmt(fin)));

  useEffect(() => {
    if (fin === null) return;
    const quieto = fin === 0 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let cuadro = 0;
    if (quieto) { cuadro = requestAnimationFrame(() => setTexto(fmt(fin))); return () => cancelAnimationFrame(cuadro); }
    const t0 = performance.now();
    const paso = (t: number) => {
      const k = Math.min(1, (t - t0) / DURACION_MS);
      const e = 1 - Math.pow(1 - k, 3);
      setTexto(k < 1 ? fmt(fin * e) : fmt(fin));
      if (k < 1) cuadro = requestAnimationFrame(paso);
    };
    cuadro = requestAnimationFrame(paso);
    return () => cancelAnimationFrame(cuadro);
  }, [fin, fmt]);

  const titulo = `${ayuda.titulo}: ${ayuda.queEs}`;
  if (fin === null) return <span className="sd" title={titulo}>{t('ag.sin_dato')}</span>;
  // El lector de pantalla oye el valor final, no la cuenta.
  return <span title={titulo}><span className="sr">{fmt(fin)}</span><span aria-hidden="true">{texto}</span></span>;
}
