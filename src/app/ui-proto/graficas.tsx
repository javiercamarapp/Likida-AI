import { numero } from '@/lib/formato';
import { Globo } from './graficas-cliente';

// ═══════════════════════════════════════════════════════════════════════════
// LAS GRÁFICAS DEL PROTOTIPO (`u.bars`, `u.line`, `u.donut`, `u.leyenda`, `u.hbars`, `u.progress`, `u.spark`, `u.embudo`), en SVG puro
// y con las MISMAS medidas. La animación de entrada (barras que crecen, línea que se traza, dona que barre) la pone el CSS con
// `.anim` en el contenedor de la vista, solo con movimiento permitido. Escala de grises; las series se distinguen por tono y etiqueta.
// Sin 'use client'. Las cifras de los títulos se formatean con `lib/formato.ts`. Quien llama nunca pasa una serie vacía: dibuja `Vacio`.
// ═══════════════════════════════════════════════════════════════════════════

const f1 = (n: number) => n.toFixed(1);

/** Desde este ancho de dibujo las etiquetas van FUERA del SVG: dentro se encogen con él y a 390 px quedaban de 4 px. */
const ANCHO_ETIQUETAS_FUERA = 600;
/** Lo que mide por dentro una tarjeta a 390 px de pantalla (a la baja), para decidir cuántas etiquetas caben a 11 px. */
export const ANCHO_CELULAR = 300;
/** Cada cuántas barras cabe una etiqueta de 11 px en el celular. */
export const pasoCelular = (etiquetas: readonly string[], n: number) =>
  Math.max(1, Math.ceil((n * (Math.max(0, ...etiquetas.map((e) => e.length)) * 6.2 + 6)) / ANCHO_CELULAR));

/** Barras verticales (`.chart .bar`). `hi` resalta una barra (tinta). */
export function Barras({ valores, etiquetas = [], ancho = 360, alto = 150, hi, aria, formato = (v: number) => numero(v), textos }: {
  valores: number[]; etiquetas?: string[]; ancho?: number; alto?: number; hi?: number; aria?: string; formato?: (v: number) => string;
  /** El texto completo del globo de cada barra, cuando «etiqueta: valor» no basta. */
  textos?: string[];
}) {
  const mx = Math.max(...valores, 1);
  // Un neto puede ser negativo: la base baja lo necesario y esa barra cuelga de ella. Sin negativos, todo queda igual.
  const mn = Math.min(...valores, 0);
  const porUnidad = (alto - 26) / (mx - mn);
  const base = alto - 20 + mn * porUnidad;
  const bw = ancho / Math.max(valores.length, 1);
  const paso = Math.ceil(valores.length / Math.max(4, Math.floor(ancho / 34)));
  const fuera = ancho >= ANCHO_ETIQUETAS_FUERA;
  // Dentro del SVG una etiqueta más ancha que su barra se cortaría en las orillas: se rotula solo donde cabe entera y sin encimarse.
  const anchoEtq = Math.max(0, ...etiquetas.map((e) => e.length)) * 6.2;
  const pasoDentro = Math.max(paso, Math.ceil((anchoEtq + 4) / bw));
  const orilla = Math.max(0, Math.ceil(anchoEtq / 2 / bw - 0.5));
  const rotula = (i: number) => i >= orilla && i < valores.length - orilla && (i - orilla) % pasoDentro === 0;
  // Se salta contando desde la barra resaltada (hoy) o la última, para que esa siempre lleve su etiqueta.
  const ancla = hi ?? valores.length - 1;
  const pasoCel = pasoCelular(etiquetas, valores.length);
  const svg = (
    <Globo forma="barras"><svg className="chart" viewBox={`0 0 ${ancho} ${fuera ? alto - 20 : alto}`} preserveAspectRatio={fuera ? 'none' : undefined} role={aria ? 'img' : undefined} aria-label={aria} aria-hidden={aria ? undefined : true}>
      {valores.map((v, i) => {
        const bh = Math.max(Math.abs(v) * porUnidad, 1);
        return (
          <g key={i}>
            <rect className={hi === i ? 'bar hi' : 'bar'} style={{ ['--i' as string]: i }} x={f1(i * bw + bw * 0.16)} y={f1(v < 0 ? base : base - v * porUnidad)}
              width={f1(bw * 0.68)} height={f1(bh)} rx="4">
              <title>{textos?.[i] ?? `${etiquetas[i] ?? ''}: ${formato(v)}`}</title>
            </rect>
            {!fuera && rotula(i) ? <text className="axis" x={f1(i * bw + bw / 2)} y={alto - 4} textAnchor="middle">{etiquetas[i] ?? ''}</text> : null}
          </g>
        );
      })}
    </svg></Globo>
  );
  if (!fuera) return svg;
  return (
    <div className="chart-caja">
      {svg}
      <div className="chart-dias" aria-hidden="true">
        {valores.map((_, i) => <span key={i} className={(ancla - i) % pasoCel === 0 ? undefined : 'salta'}>{(ancla - i) % paso === 0 ? etiquetas[i] ?? '' : ''}</span>)}
      </div>
    </div>
  );
}

/** Línea con área (`.chart .ln`/`.area`), puntos si hay 14 o menos. */
export function Linea({ valores, etiquetas = [], ancho = 360, alto = 150, aria, formato = (v: number) => numero(v), textos }: {
  valores: number[]; etiquetas?: string[]; ancho?: number; alto?: number; aria?: string; formato?: (v: number) => string; textos?: string[];
}) {
  const p = 16;
  const mx = Math.max(...valores, 1);
  const mn = Math.min(...valores, 0);
  const pts = valores.map((v, i) => [p + (i * (ancho - 2 * p)) / Math.max(valores.length - 1, 1), alto - 24 - ((v - mn) / (mx - mn || 1)) * (alto - 40)] as const);
  const d = pts.map((q, i) => `${i ? 'L' : 'M'}${f1(q[0])} ${f1(q[1])}`).join('');
  const step = Math.ceil(etiquetas.length / 7) || 1;
  const ultimo = pts[pts.length - 1];
  const fuera = ancho >= ANCHO_ETIQUETAS_FUERA;
  const svg = (
    <Globo forma="linea"><svg className="chart" style={fuera ? { minHeight: 0 } : undefined} viewBox={`0 0 ${ancho} ${fuera ? alto - 18 : alto}`} role={aria ? 'img' : undefined} aria-label={aria} aria-hidden={aria ? undefined : true}>
      <line className="grid" x1={p} x2={ancho - p} y1={alto - 24} y2={alto - 24} />
      {pts.length ? <path d={`${d} L${ultimo[0]} ${alto - 24} L${pts[0][0]} ${alto - 24}Z`} className="area" /> : null}
      <path d={d} className="ln" pathLength={1} />
      {pts.map((q, i) => (
        <circle key={i} className="dot" cx={f1(q[0])} cy={f1(q[1])} r={valores.length > 14 ? 0 : 3.2}><title>{textos?.[i] ?? `${etiquetas[i] ?? ''}: ${formato(valores[i])}`}</title></circle>
      ))}
      {fuera ? null : etiquetas.map((l, i) => (i % step === 0 && pts[i] ? <text key={i} className="axis" x={f1(pts[i][0])} y={alto - 4} textAnchor="middle">{l}</text> : null))}
    </svg></Globo>
  );
  if (!fuera) return svg;
  // Cada etiqueta va bajo su punto; se salta contando desde la última, que siempre queda.
  const n = pts.length;
  const paso = Math.ceil(n / Math.floor(ancho / 34));
  const pasoCel = pasoCelular(etiquetas, n);
  return (
    <div className="chart-caja">
      {svg}
      <div className="chart-dias" aria-hidden="true" style={{ position: 'relative', height: 14 }}>
        {pts.map((q, i) => ((n - 1 - i) % paso === 0 ? (
          <span key={i} className={(n - 1 - i) % pasoCel === 0 ? undefined : 'salta'} style={{ position: 'absolute', left: `${f1((q[0] / ancho) * 100)}%`, transform: 'translateX(-50%)' }}>{etiquetas[i] ?? ''}</span>
        ) : null))}
      </div>
    </div>
  );
}

export interface ParteDona { etiqueta: string; valor: number }

/** Dona (`.donut`): arcos en la rampa neutra y una cifra al centro. */
export function Dona({ partes, centro, lado = 124, aria, formato = (v: number) => numero(v) }: { partes: ParteDona[]; centro?: string; lado?: number; aria?: string; formato?: (v: number) => string }) {
  const r = lado / 2 - 12;
  const tot = partes.reduce((a, x) => a + x.valor, 0) || 1;
  const largos = partes.map((x) => (x.valor / tot) * 100);
  const inicios = largos.map((_, i) => largos.slice(0, i).reduce((a, b) => a + b, 0));
  return (
    <Globo forma="dona"><svg className="donut" viewBox={`0 0 ${lado} ${lado}`} width={lado} height={lado} role={aria ? 'img' : undefined} aria-label={aria} aria-hidden={aria ? undefined : true}>
      <g transform={`rotate(-90 ${lado / 2} ${lado / 2})`}>
        {partes.map((x, i) => {
          const visible = Math.max(largos[i] - 0.8, 0.2);
          return (
            <circle key={i} className={`arc a${i % 6}`} cx={lado / 2} cy={lado / 2} r={r} pathLength={100}
              strokeDasharray={`${visible.toFixed(2)} ${(100 - visible).toFixed(2)}`} strokeDashoffset={(-inicios[i]).toFixed(2)}>
              <title>{`${x.etiqueta}: ${formato(x.valor)} (${Math.round(largos[i])}%)`}</title>
            </circle>
          );
        })}
      </g>
      <text className="donut-n" x="50%" y="50%" textAnchor="middle" dominantBaseline="central">{centro ?? ''}</text>
    </svg></Globo>
  );
}

const RAMPA = [1, 2, 4, 3, 5, 6];

/** Leyenda de una dona o serie (`.leyenda`): cuadro del tono + etiqueta + valor. */
export function Leyenda({ partes }: { partes: Array<{ etiqueta: string; valor: number | string }> }) {
  return (
    <div className="leyenda">
      {partes.map((x, i) => (
        <span key={i}><i style={{ background: `var(--c${RAMPA[i % 6]})` }} />{x.etiqueta} · {typeof x.valor === 'number' ? numero(x.valor) : x.valor}</span>
      ))}
    </div>
  );
}

/** Barras horizontales (`.hbars`) que se dibujan de izquierda a derecha. */
export function BarrasH({ filas, formato = (v: number) => numero(v) }: { filas: Array<{ etiqueta: string; valor: number }>; formato?: (v: number) => string }) {
  // El ancho mide el TAMAÑO del valor. Uno negativo daba un ancho inválido y el navegador pintaba la barra llena: el
  // cliente que pierde dinero parecía el mejor. Ahora se escala por tamaño y se pinta en rojo.
  const mx = Math.max(...filas.map((r) => Math.abs(r.valor)), 1);
  return (
    <Globo forma="filas"><div className="hbars">
      {filas.map((r, i) => (
        <div className="hb" key={i}>
          <span>{r.etiqueta}</span>
          <span className="hb-t"><i style={{ ['--i' as string]: i, width: `${((Math.abs(r.valor) / mx) * 100).toFixed(1)}%`, ...(r.valor < 0 ? { background: 'var(--bad)' } : {}) }} /></span>
          <span className="hb-v">{formato(r.valor)}</span>
        </div>
      ))}
    </div></Globo>
  );
}

/** Barra de avance (`.prog`), 0-100. */
export function Progreso({ pct, tinta = false, etiqueta }: { pct: number; tinta?: boolean; etiqueta?: string }) {
  const v = Math.max(0, Math.min(100, pct));
  return (
    <div className={tinta ? 'prog ink' : 'prog'} role="progressbar" aria-valuenow={Math.round(v)} aria-valuemin={0} aria-valuemax={100} aria-label={etiqueta}>
      <i style={{ width: `${v}%` }} />
    </div>
  );
}

/** Tendencia mínima (`.spark`). */
export function Spark({ valores, ancho = 120, alto = 34 }: { valores: number[]; ancho?: number; alto?: number }) {
  if (!valores.length) return null;
  const p = 2;
  const mx = Math.max(...valores, 1);
  const mn = Math.min(...valores, 0);
  const pts = valores.map((v, i) => [p + (i * (ancho - 2 * p)) / Math.max(valores.length - 1, 1), alto - p - ((v - mn) / (mx - mn || 1)) * (alto - 2 * p)]);
  const d = pts.map((q, i) => `${i ? 'L' : 'M'}${f1(q[0])} ${f1(q[1])}`).join('');
  return (
    <svg className="spark" viewBox={`0 0 ${ancho} ${alto}`} width={ancho} height={alto} aria-hidden="true">
      <path d={`${d} L${ancho - p} ${alto - p} L${p} ${alto - p}Z`} className="spark-fill" />
      <path d={d} className="spark-line" pathLength={1} />
    </svg>
  );
}

/** Embudo (`.fun`): cada etapa más clara que la anterior. */
export function Embudo({ filas }: { filas: Array<{ etiqueta: string; valor: number }> }) {
  const mx = Math.max(...filas.map((r) => r.valor), 1);
  return (
    <Globo forma="filas"><div className="fun">
      {filas.map((r, i) => (
        <div className="fun-r" key={i}>
          <span>{r.etiqueta}</span>
          <span className="fun-b"><i style={{ ['--i' as string]: i, ['--o' as string]: (1 - i * 0.13).toFixed(2), width: r.valor > 0 ? `${Math.max((r.valor / mx) * 100, 3).toFixed(1)}%` : 0 }} /></span>
          <b className="num">{numero(r.valor)}</b>
        </div>
      ))}
    </div></Globo>
  );
}
