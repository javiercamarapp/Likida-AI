import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import type { InfoClave } from '@/app/ui-proto/info';
import { leerResultado, type ResultadoUI } from '@/app/ui-proto/logica/resultado';
import { BotonReintentar, ConAyuda, TextoAg } from './cliente';
import { cx } from '@/app/ui-proto/logica/clases';
import { numero } from '@/lib/formato';
import { FilaKpi, Kpi, SinDato } from '@/app/ui-proto/piezas';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { Ilustracion, type NombreRender } from '@/app/ui-proto/visual/ilustracion';
import './piezas.css';

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE LE FALTA A `ui-proto/piezas.tsx` PARA PORTAR LAS FICHAS DE AGENTE (Servicio al cliente, Apoyo a conductores, Comprobantes).
//
// Las pantallas de estos agentes son sobre todo formularios, avisos y tablas ya cableados a sus server actions. Estas piezas conservan
// la firma con la que esas pantallas ya hablan (para no tocar una sola acción, permiso ni validación) y pintan SOLO clases de
// `proto.css` (`.card .btn .inp .tbl .badge .vacio-box .kpi`). Aquí no hay lógica de negocio ni tokens propios.
// ═══════════════════════════════════════════════════════════════════════════

export type VarianteBoton = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-soft' | 'suave';
export type TamanoBoton = 'md' | 'sm';
const CLASE_BOTON: Record<VarianteBoton, string> = { primary: 'btn-p', secondary: 'btn-s', suave: 'btn-s', ghost: 'btn-g', danger: 'btn-s ag-peligro', 'danger-soft': 'btn-s ag-peligro' };

export function clasesBoton(variante: VarianteBoton = 'secondary', tamano: TamanoBoton = 'md', extra?: string): string {
  return cx('btn', CLASE_BOTON[variante], tamano === 'sm' && 'btn-sm', extra);
}

interface ComunBoton { variante?: VarianteBoton; tamano?: TamanoBoton; icono?: ReactNode; children: ReactNode }

export function Boton({ variante = 'secondary', tamano = 'md', icono, loading = false, className, children, disabled, type = 'button', ...resto }:
  ComunBoton & { loading?: boolean; ref?: Ref<HTMLButtonElement> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} {...resto} disabled={disabled || loading} aria-busy={loading || undefined} className={clasesBoton(variante, tamano, className)}>
      {icono}{children}
    </button>
  );
}

export function BotonEnlace({ variante = 'secondary', tamano = 'md', icono, href, className, children, ...resto }:
  ComunBoton & { href: string } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const clases = clasesBoton(variante, tamano, className);
  const interno = href.startsWith('/') && !href.startsWith('/api/');
  return interno ? <Link href={href} className={clases} {...resto}>{icono}{children}</Link> : <a href={href} className={clases} {...resto}>{icono}{children}</a>;
}

export function Icono({ icono: Glifo, tam = 16, className, etiqueta }: { icono: LucideIcon; tam?: number; className?: string; etiqueta?: string }) {
  return <Glifo width={tam} height={tam} strokeWidth={1.75} className={cx('ag-ic', className)} focusable="false" {...(etiqueta ? { role: 'img', 'aria-label': etiqueta } : { 'aria-hidden': true })} />;
}

// ── Insignias ────────────────────────────────────────────────────────────
export type TonoEstado = 'ok' | 'warn' | 'bad' | 'info' | 'neutral' | 'muted';
export type TonoChip = 'neutral' | 'ok' | 'warn' | 'bad' | 'info';
const CLASE_TONO: Record<TonoEstado, string> = { ok: 'b-ok', warn: 'b-alerta', bad: 'b-critico', info: 'b-gris', neutral: 'b-gris', muted: 'b-gris' };

export function StatusChip({ tono = 'neutral', children, title }: { tono?: TonoEstado; children: ReactNode; title?: string }) {
  return <span className={`badge ${CLASE_TONO[tono]}`} title={title}>{children}</span>;
}
export function Chip({ tono = 'neutral', children }: { tono?: TonoChip; tamano?: 'estado' | 'delta'; children: ReactNode }) {
  return <span className={`badge ${CLASE_TONO[tono]}`}>{children}</span>;
}

// ── Avisos ───────────────────────────────────────────────────────────────
export type TonoAviso = 'info' | 'warn' | 'error' | 'ok';

/** Un recuadro claro con el tono dicho en una insignia de texto: nunca solo color. `error` se anuncia (`role="alert"`). */
export function Aviso({ tono = 'info', titulo, children, acciones }: { tono?: TonoAviso; titulo?: string; children?: ReactNode; acciones?: ReactNode }) {
  return (
    <div className="ag-aviso" data-tono={tono} role={tono === 'error' ? 'alert' : 'status'}>
      <span className="ag-aviso__marca" aria-hidden="true" />
      <div className="ag-aviso__txt">{titulo ? <b>{titulo} </b> : null}{children}</div>
      {acciones}
    </div>
  );
}
export function AvisoCompacto({ tono = 'info', resumen, mas, etiquetaMas }: { tono?: TonoAviso; resumen: ReactNode; mas?: ReactNode; etiquetaMas?: string }) {
  return (
    <Aviso tono={tono}>
      {resumen}
      {mas ? <details className="ag-mas"><summary>{etiquetaMas ?? <TextoAg k="ver_mas" />}</summary><div>{mas}</div></details> : null}
    </Aviso>
  );
}
export function AvisoResultado({ estado }: { estado: ResultadoUI; compacto?: boolean }) {
  const r = leerResultado(estado);
  return r ? <Aviso tono={r.tono === 'ok' ? 'ok' : 'error'}>{r.texto}</Aviso> : null;
}
/** UNA línea de estado: texto con su punto. Un fallo se anuncia. */
export function LineaEstado({ tono, children, accion, testId }: { tono?: 'ok' | 'warn' | 'bad'; children: ReactNode; accion?: ReactNode; testId?: string }) {
  return (
    <p className="ag-linea" data-tono={tono} data-testid={testId} role={tono === 'bad' ? 'alert' : undefined}>
      <span className="ag-aviso__marca" aria-hidden="true" /><span>{children}{accion ? <> {accion}</> : null}</span>
    </p>
  );
}

// ── Vacíos y errores ─────────────────────────────────────────────────────
/** `render` = el vacío principal de la pantalla (uno); con `icono` solo, la placa. */
export function EstadoVacio({ titulo, children, accion, icono, render }: { titulo: ReactNode; children?: ReactNode; accion?: ReactNode; icono?: LucideIcon; render?: NombreRender; contenido?: boolean; pantalla?: boolean }) {
  return (
    <div className="vacio-box" role="status">
      {render ? <Ilustracion nombre={render} lado={96} /> : icono ? <span className="vz-placa vz-placa-l" aria-hidden="true"><Icono icono={icono} tam={22} className="ic" /></span> : null}
      <b>{titulo}</b>
      {children ? <div className="sm">{children}</div> : null}
      {accion}
    </div>
  );
}
export const VacioAgente = EstadoVacio;
export function EstadoError({ titulo, children, reintentar }: { titulo?: string; children?: ReactNode; reintentar?: boolean; compacto?: boolean }) {
  return <Aviso tono="error" acciones={reintentar ? <BotonReintentar /> : null}>{titulo ?? <TextoAg k="no_disponible" />}. {children ?? <TextoAg k="no_es_cero" />}</Aviso>;
}

// ── Tarjetas y plegables ─────────────────────────────────────────────────
export function Tarjeta({ titulo, info, acciones, estado = 'ok', mensaje, detalle, accionVacio, children, id, sinRelleno, iconoVacio, renderVacio, reintentar }: {
  titulo: string; info?: InfoClave; acciones?: ReactNode; estado?: 'ok' | 'vacio' | 'error'; mensaje?: string; detalle?: string;
  accionVacio?: ReactNode; iconoVacio?: LucideIcon; renderVacio?: NombreRender; reintentar?: boolean; children?: ReactNode; id?: string; contenida?: boolean; className?: string;
  /** El cuerpo llega al borde (tablas y listas): `.card.flush`. */
  sinRelleno?: boolean;
}) {
  // La explicación del catálogo va en el `title` del encabezado: el prototipo no lleva ⓘ.
  return (
    <section className={cx('card', sinRelleno && estado === 'ok' && 'flush', 'ag-card')} id={id}>
      {/* sin-info: la explicación del catálogo va en el `title` del propio encabezado */}
      <div className="card-h"><h3>{info ? <ConAyuda clave={info}>{titulo}</ConAyuda> : titulo}</h3>{acciones}</div>
      <div className="card-b">
        {estado === 'vacio' ? <EstadoVacio titulo={mensaje ?? titulo} icono={iconoVacio} render={renderVacio} accion={accionVacio}>{detalle}</EstadoVacio>
          : estado === 'error' ? <EstadoError reintentar={reintentar}>{mensaje}</EstadoError> : children}
      </div>
    </section>
  );
}
export function FilaTarjetas({ variante, children }: { variante: '8-4' | '4-4-4' | '6-6' | '4-8' | '12'; llena?: boolean; className?: string; children?: ReactNode }) {
  const cols = { '8-4': 'grid g21', '4-8': 'grid g12', '4-4-4': 'grid g3', '6-6': 'grid g2', '12': 'stack' }[variante];
  return <div className={cols}>{children}</div>;
}
export function Disclosure({ titulo, resumen, abierto, variante = 'tarjeta', children }: {
  titulo: ReactNode; resumen?: ReactNode; abierto?: boolean; variante?: 'tarjeta' | 'linea'; className?: string; children: ReactNode;
}) {
  return (
    <details className={variante === 'tarjeta' ? 'card ag-plegable' : 'ag-plegable ag-plegable--linea'} open={abierto || undefined}>
      <summary><b>{titulo}</b>{resumen ? <span className="muted sm">{resumen}</span> : null}</summary>
      <div className="ag-plegable__cuerpo">{children}</div>
    </details>
  );
}

// ── Cifras ───────────────────────────────────────────────────────────────
export interface PropsCifra {
  etiqueta: string; valor: string | number | null | undefined; nota?: string; sello?: string; estado?: 'ok' | 'vacio' | 'error'; mensaje?: string;
  tono?: 'ok' | 'warn' | 'bad'; info?: InfoClave; href?: string;
  /** La placa del ícono: se pinta solo si TODA la fila la trae. */
  placa?: NombreIcono;
  /** Micrográfica de una serie real ya leída, bajo la cifra. */
  grafica?: ReactNode;
  /** Adornos de la pieza anterior: se aceptan y no se pintan (el prototipo no los lleva). */
  matiz?: number; formato?: string; icono?: ReactNode; segmentos?: ReadonlyArray<{ etiqueta: string; valor: number }>;
}
/** Máximo cuatro cifras, la primera en oscuro como en el prototipo. Sin valor dice «sin dato», nunca un cero. */
export function TiraCifras({ items, etiqueta }: { items?: readonly PropsCifra[]; etiqueta?: string; sello?: string }) {
  if (!items || items.length === 0) return null;
  const cuatro = items.slice(0, 4);
  const conPlaca = cuatro.every((c) => c.placa);
  return (
    <div role="group" aria-label={etiqueta}>
      <FilaKpi columnas={cuatro.length === 3 ? 3 : 4}>
        {cuatro.map((c, i) => {
          const sin = c.valor === null || c.valor === undefined || c.valor === '—' || c.estado === 'vacio' || c.estado === 'error';
          const v = sin ? <SinDato /> : typeof c.valor === 'number' ? numero(c.valor) : c.valor;
          return <Kpi key={c.etiqueta} tono={i === 0 ? 'dark' : undefined} etiqueta={c.etiqueta} href={c.href} icono={conPlaca ? c.placa : undefined} grafica={sin ? undefined : c.grafica}
            valor={c.info ? <ConAyuda clave={c.info}>{v}</ConAyuda> : v} sub={(sin ? c.mensaje : undefined) ?? c.nota} />;
        })}
      </FilaKpi>
    </div>
  );
}
export interface ItemBarList { clave: string; etiqueta: string; valor: number | null; texto?: string; nota?: string }
export function BarList({ items, etiqueta, formato = (v) => numero(v) }: { items: readonly ItemBarList[]; etiqueta: string; formato?: (v: number) => string }) {
  const tope = Math.max(1, ...items.map((i) => i.valor ?? 0));
  return (
    <ul className="hbars ag-sinlista" aria-label={etiqueta}>
      {items.map((it, i) => (
        <li className="hb" key={it.clave} title={it.nota}>
          <span>{it.etiqueta}</span>
          <span className="hb-t"><i style={{ ['--i' as string]: i, width: `${(((it.valor ?? 0) / tope) * 100).toFixed(1)}%` }} /></span>
          <span className="hb-v">{it.valor === null ? <SinDato /> : it.texto ?? formato(it.valor)}</span>
        </li>
      ))}
    </ul>
  );
}

// ── Tablas ───────────────────────────────────────────────────────────────
export interface ColumnaBase<T> {
  id: string; titulo: string; celda: (fila: T) => ReactNode; alinear?: 'der'; principal?: boolean; etiquetaMovil?: string; tituloOculto?: boolean;
  corta?: boolean;
}
export function TablaBase<T>({ etiqueta, columnas, filas, idFila, vacio, filaElegida, cabecera, atributosFila }: {
  etiqueta: string; columnas: readonly ColumnaBase<T>[]; filas: readonly T[]; idFila: (fila: T) => string;
  vacio?: { titulo: string; texto?: ReactNode; accion?: ReactNode }; densa?: boolean; tarjetaMovil?: boolean; altoMaximo?: boolean;
  filaElegida?: string | null;
  atributosFila?: (fila: T) => Record<`data-${string}`, string | undefined>;
  /** Cabecera propia (orden por URL): la usa `TablaLista`. */
  cabecera?: (c: ColumnaBase<T>) => { nodo: ReactNode; aria: 'ascending' | 'descending' | 'none' } | null;
}) {
  if (filas.length === 0) return <EstadoVacio titulo={vacio?.titulo ?? <TextoAg k="sin_filas" />} accion={vacio?.accion}>{vacio?.texto}</EstadoVacio>;
  return (
    <div className="tbl-w ag-tbl" role="region" aria-label={etiqueta} tabIndex={0}>
      <table className="tbl tbl-m tbl-auto" role="table">
        <caption className="sr">{etiqueta}</caption>
        <thead role="rowgroup"><tr role="row">
          {columnas.map((c) => {
            const propia = cabecera?.(c) ?? null;
            return <th key={c.id} scope="col" role="columnheader" aria-sort={propia?.aria} className={c.alinear === 'der' ? 'num' : undefined}>{propia ? propia.nodo : c.tituloOculto ? <span className="sr">{c.titulo}</span> : c.titulo}</th>;
          })}
        </tr></thead>
        <tbody role="rowgroup">
          {filas.map((f) => (
            <tr key={idFila(f)} role="row" {...atributosFila?.(f)} aria-current={filaElegida === idFila(f) ? 'true' : undefined}>
              {columnas.map((c, i) => c.principal
                ? <th key={c.id} scope="row" role="rowheader">{c.celda(f)}</th>
                : <td key={c.id} role="cell" className={cx(c.alinear === 'der' && 'num', i === 0 && 'm-t') || undefined} data-l={i > 0 && !c.tituloOculto ? c.etiquetaMovil ?? c.titulo : undefined}>{c.celda(f)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Encabezados de tabla con el vacío debajo: se ve qué traerá la lista. */
export function TablaVacia({ etiqueta, titulos, titulo, children, render }: { etiqueta: string; titulos: readonly string[]; titulo: string; children?: ReactNode; render?: NombreRender }) {
  return (
    <>
      <div className="tbl-w ag-tbl"><table className="tbl"><caption className="sr">{etiqueta}</caption><thead><tr>{titulos.map((t) => <th key={t} scope="col">{t}</th>)}</tr></thead></table></div>
      <EstadoVacio titulo={titulo} render={render}>{children}</EstadoVacio>
    </>
  );
}

/** Un título suelto dentro de una pantalla; la explicación del catálogo va en su `title`. */
export function TituloRecuadro({ info, children, nivel: H = 'h3', id }: { info?: InfoClave; children: ReactNode; nivel?: 'h2' | 'h3'; id?: string; className?: string }) {
  return <H id={id} className="ag-titulo">{info ? <ConAyuda clave={info}>{children}</ConAyuda> : children}</H>;
}
/** Un control suelto de la barra de filtros con su rótulo. */
export function FiltroCampo({ etiqueta, pista, children }: { etiqueta: string; pista?: string; children: ReactNode; className?: string }) {
  return <label className="ag-filtro" title={pista}><span className="muted sm">{etiqueta}</span>{children}</label>;
}
/** El motivo de un control, en su `title`: sin burbuja propia. */
export function Tooltip({ texto, children }: { texto: string; children: ReactNode; lado?: 'arriba' | 'derecha'; className?: string }) {
  return <span title={texto}>{children}</span>;
}

// ── Pantalla ─────────────────────────────────────────────────────────────
/** Encabezado del prototipo (título + frase con el dato de hoy) + pestañas de la ficha + cifras + contenido. */
export function PantallaAgente({ titulo, apoyo, acciones, pestanas, avisos, cifras, etiquetaCifras, filtros, children, pie, vistaRapida }: {
  titulo: string; apoyo?: ReactNode; acciones?: ReactNode; pestanas?: ReactNode; avisos?: ReactNode; cifras?: readonly PropsCifra[];
  etiquetaCifras?: string; selloCifras?: string; filtros?: ReactNode; children?: ReactNode; pie?: ReactNode; vistaRapida?: ReactNode;
}) {
  return (
    <div className="ag-pantalla">
      <header className="ph" data-onboarding="pantalla.titulo">
        <div><h1>{titulo}</h1>{apoyo ? <p className="ph-s">{apoyo}</p> : null}</div>
        {acciones ? <div className="ph-a">{acciones}</div> : null}
      </header>
      {pestanas}
      <div className="stack">
        <TiraCifras items={cifras} etiqueta={etiquetaCifras} />
        {avisos ? <div className="ag-avisos">{avisos}</div> : null}
        {filtros}
        {children}
        {pie ? <p className="muted sm">{pie}</p> : null}
      </div>
      {vistaRapida}
    </div>
  );
}

/** Esqueletos de carga: tarjetas del mismo alto que lo que va a caer. */
export function EsqCifras(_p: { n?: number }) {
  return <div className="kpis" aria-hidden="true">{[0, 1, 2, 3].map((i) => <div key={i} className="kpi ag-esq ag-esq--kpi" />)}</div>;
}
export function EsqBloque({ alto }: { alto?: number }) {
  return <div className="card ag-esq" style={alto ? { minHeight: alto } : undefined} aria-hidden="true" />;
}
