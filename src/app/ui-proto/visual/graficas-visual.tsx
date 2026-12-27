import type { ReactNode } from 'react';
import { numero, porcentaje } from '@/lib/formato';
import Link from 'next/link';
import { Icono } from '../iconos';

// ═══════════════════════════════════════════════════════════════════════════
// FORMAS NUEVAS DE GRÁFICA (además de las de `graficas.tsx`). Una protagonista por página; vecinas con formas distintas.
// Reglas: 12 px mínimo, el estado siempre escrito, nada estimado, y si las partes no suman el total NO se dibuja (devuelven `null`).
// La entrada usa solo `transform`/`opacity` y la enciende `.anim`. Sin 'use client'.
// ═══════════════════════════════════════════════════════════════════════════

export type TonoParte = 'tinta' | 'medio' | 'claro' | 'ok' | 'alerta' | 'critico';
type Formato = (v: number) => string;
const nf: Formato = (v) => numero(v);
const i = (n: number) => ({ ['--i' as string]: n });

/** ¿Las partes suman el total? Tolera el redondeo a centavos. */
export const suman = (partes: readonly number[], total: number) => Math.abs(partes.reduce((a, b) => a + b, 0) - total) < 0.011;

export interface ParteFranja { etiqueta: string; valor: number; tono: TonoParte; href?: string | null }

/** FRANJA: un total repartido en una sola barra, con su lista debajo. ¿De qué está hecho este total? */
export function Franja({ partes, total, formato = nf, aria }: { partes: readonly ParteFranja[]; total?: number; formato?: Formato; aria: string }) {
  const suma = partes.reduce((a, p) => a + p.valor, 0);
  if (suma <= 0 || partes.some((p) => p.valor < 0) || (total !== undefined && !suman(partes.map((p) => p.valor), total))) return null;
  return (
    <div className="vz-franja">
      <div className="vz-franja-b" role="img" aria-label={`${aria}: ${partes.map((p) => `${p.etiqueta} ${formato(p.valor)}`).join(', ')}`}>
        {partes.map((p, n) => (p.valor > 0 ? <i key={p.etiqueta} className={`vz-t-${p.tono}`} style={{ ...i(n), flexGrow: p.valor }} title={`${p.etiqueta}: ${formato(p.valor)}`} /> : null))}
      </div>
      <ul className="vz-franja-l">
        {partes.map((p) => (
          <li key={p.etiqueta}><i className={`vz-t-${p.tono}`} aria-hidden="true" />{p.href ? <Link href={p.href}>{p.etiqueta}</Link> : <span>{p.etiqueta}</span>}<b>{formato(p.valor)}</b></li>
        ))}
      </ul>
    </div>
  );
}

/** ANILLO: cuánto va de un total conocido. El centro dice la proporción; `sub` dice de qué. */
export function Anillo({ hecho, total, sub, lado = 132, aria }: { hecho: number; total: number; sub?: ReactNode; lado?: number; aria: string }) {
  if (total <= 0 || hecho < 0 || hecho > total) return null;
  const pct = (hecho / total) * 100;
  const r = lado / 2 - 9;
  return (
    <div className="vz-anillo">
      <svg viewBox={`0 0 ${lado} ${lado}`} width={lado} height={lado} role="img" aria-label={`${aria}: ${numero(hecho)} / ${numero(total)}`}>
        <circle className="vz-anillo-f" cx={lado / 2} cy={lado / 2} r={r} />
        {hecho > 0 ? <circle className="vz-anillo-v" cx={lado / 2} cy={lado / 2} r={r} pathLength={100} strokeDasharray={`${pct.toFixed(2)} 100`} transform={`rotate(-90 ${lado / 2} ${lado / 2})`} /> : null}
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central">{porcentaje(pct, 0)}</text>
      </svg>
      {sub ? <div className="vz-anillo-s">{sub}</div> : null}
    </div>
  );
}

export interface PasoCascada { etiqueta: string; valor: number }

/** CASCADA: de un monto inicial al final, sumando y restando. Si la cuenta no da el final, no se dibuja. */
export function Cascada({ inicio, pasos, fin, formato = nf, aria }: { inicio: PasoCascada; pasos: readonly PasoCascada[]; fin: PasoCascada & { texto?: string }; formato?: Formato; aria: string }) {
  if (!suman([inicio.valor, ...pasos.map((p) => p.valor)], fin.valor)) return null;
  const filas: Array<{ etiqueta: string; de: number; a: number; valor: number; clase: string }> = [{ etiqueta: inicio.etiqueta, de: 0, a: inicio.valor, valor: inicio.valor, clase: 'medio' }];
  let va = inicio.valor;
  for (const p of pasos) { filas.push({ etiqueta: p.etiqueta, de: va, a: va + p.valor, valor: p.valor, clase: p.valor < 0 ? 'resta' : 'claro' }); va += p.valor; }
  filas.push({ etiqueta: fin.etiqueta, de: 0, a: fin.valor, valor: fin.valor, clase: fin.valor < 0 ? 'critico' : 'tinta' });
  const mx = Math.max(0, ...filas.flatMap((f) => [f.de, f.a]));
  const mn = Math.min(0, ...filas.flatMap((f) => [f.de, f.a]));
  const span = mx - mn || 1;
  return (
    <ul className="vz-cascada" aria-label={aria}>
      {filas.map((f, n) => (
        <li key={`${n}-${f.etiqueta}`} className={n === filas.length - 1 ? 'fin' : undefined}>
          <span>{f.etiqueta}</span>
          <span className="vz-cascada-p" aria-hidden="true"><i className={`vz-t-${f.clase}`} style={{ ...i(n), left: `${((Math.min(f.de, f.a) - mn) / span) * 100}%`, width: `${Math.max((Math.abs(f.a - f.de) / span) * 100, 0.6)}%` }} /></span>
          <b>{n === filas.length - 1 && fin.texto ? fin.texto : formato(f.valor)}</b>
        </li>
      ))}
    </ul>
  );
}

export interface DiaCalor { dia: string; valor: number | null; texto: string }

/** CALENDARIO: un cuadro por día (lunes a domingo). `null` = sin dato, rayado; 0 = cero medido. */
export function Calendario({ dias, iniciales, aria, leyenda }: { dias: readonly DiaCalor[]; iniciales: readonly string[]; aria: string; leyenda?: { menos: string; mas: string; sinDato?: string } }) {
  if (!dias.length || iniciales.length !== 7) return null;
  const mx = Math.max(1, ...dias.map((d) => d.valor ?? 0));
  const hueco = (new Date(`${dias[0].dia}T12:00:00Z`).getUTCDay() + 6) % 7;
  const nivel = (v: number | null) => (v === null ? 'nd' : v <= 0 ? '0' : String(Math.max(1, Math.ceil((v / mx) * 4))));
  return (
    <div className="vz-cal">
      <div className="vz-cal-g" role="img" aria-label={`${aria}: ${dias.map((d) => d.texto).join(', ')}`}>
        {iniciales.map((x, n) => <span key={n} className="vz-cal-d">{x}</span>)}
        {Array.from({ length: hueco }, (_, n) => <span key={`h${n}`} />)}
        {dias.map((d, n) => <span key={d.dia} className={`vz-cal-c n${nivel(d.valor)}`} style={i(n)} title={d.texto}>{Number(d.dia.slice(8, 10))}</span>)}
      </div>
      {leyenda ? <div className="vz-cal-l" aria-hidden="true"><span>{leyenda.menos}</span>{['0', '1', '2', '3', '4'].map((x) => <i key={x} className={`vz-cal-c n${x}`} />)}<span>{leyenda.mas}</span>{leyenda.sinDato && dias.some((d) => d.valor === null) ? <><i className="vz-cal-c nnd" /><span>{leyenda.sinDato}</span></> : null}</div> : null}
    </div>
  );
}

export interface Hito { etiqueta: ReactNode; detalle?: ReactNode; estado: 'hecho' | 'ahora' | 'falta' | 'alerta' }

/** RECORRIDO: las paradas de un proceso en orden, como una ruta. En el celular se pone vertical. */
export function Recorrido({ hitos, aria }: { hitos: readonly Hito[]; aria: string }) {
  if (!hitos.length) return null;
  return (
    <ol className="vz-rec" aria-label={aria}>
      {hitos.map((h, n) => (
        <li key={n} className={h.estado} style={i(n)} aria-current={h.estado === 'ahora' ? 'step' : undefined}>
          <span className="vz-rec-p" aria-hidden="true">{h.estado === 'hecho' ? <Icono nombre="check" /> : h.estado === 'alerta' ? '!' : n + 1}</span>
          <span className="vz-rec-t"><b>{h.etiqueta}</b>{h.detalle ? <small>{h.detalle}</small> : null}</span>
        </li>
      ))}
    </ol>
  );
}

/** PUNTOS: cada punto es una unidad (hasta 60). ¿Cuántos de cuántos, uno por uno? */
export function Puntos({ partes, aria }: { partes: readonly ParteFranja[]; aria: string }) {
  const total = partes.reduce((a, p) => a + p.valor, 0);
  if (total <= 0 || total > 60 || partes.some((p) => p.valor < 0 || !Number.isInteger(p.valor))) return null;
  const puntos = partes.flatMap((p) => Array.from({ length: p.valor }, () => p));
  return (
    <div className="vz-puntos">
      <div className="vz-puntos-g" role="img" aria-label={`${aria}: ${partes.map((p) => `${p.etiqueta} ${numero(p.valor)}`).join(', ')}`}>
        {puntos.map((p, n) => <i key={n} className={`vz-t-${p.tono}`} style={i(n)} title={p.etiqueta} />)}
      </div>
      <ul className="vz-franja-l">{partes.map((p) => <li key={p.etiqueta}><i className={`vz-t-${p.tono}`} aria-hidden="true" /><span>{p.etiqueta}</span><b>{numero(p.valor)}</b></li>)}</ul>
    </div>
  );
}

/** COMPARACIÓN: dos medidas de lo mismo, una sobre otra y a la misma escala (este periodo y el anterior). */
export function Comparacion({ actual, anterior, formato = nf }: { actual: PasoCascada; anterior: PasoCascada; formato?: Formato }) {
  const mx = Math.max(actual.valor, anterior.valor);
  if (mx <= 0 || actual.valor < 0 || anterior.valor < 0) return null;
  return (
    <ul className="vz-cmp">
      {[{ ...actual, c: 'tinta' }, { ...anterior, c: 'claro' }].map((f, n) => (
        <li key={f.etiqueta}><span>{f.etiqueta}</span><span className="vz-cmp-p" aria-hidden="true"><i className={`vz-t-${f.c}`} style={{ ...i(n), width: `${(f.valor / mx) * 100}%` }} /></span><b>{formato(f.valor)}</b></li>
      ))}
    </ul>
  );
}
