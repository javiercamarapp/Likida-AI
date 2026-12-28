import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icono, type NombreIcono } from './iconos';
import { Ilustracion, PlacaIcono, renderDeIcono, type NombreRender } from './visual/ilustracion';
import { textoUi } from './logica/texto-ui';
import { PestanasNav } from './pestanas-nav';
import { FilasQueAbren } from './filas-que-abren';

// ═══════════════════════════════════════════════════════════════════════════
// LAS PIEZAS DEL PROTOTIPO EN REACT (equivalentes a `u.card`, `u.kpi`, `u.tabla`, `u.tabs`, `u.chips`, `u.pageHead`, `u.vacio`,
// `u.btn`, `u.badge`/`u.estado` de `prototipo/core/util.js`). Mismo HTML y mismas clases: el CSS es `proto.css`.
// Sin 'use client' y sin datos: se usan desde páginas de servidor. Las cifras que cuentan viven en `cifra.tsx` (cliente).
// Reglas: nunca una cifra inventada (sin dato = `<SinDato/>`), estado siempre con texto (nunca solo color).
// ═══════════════════════════════════════════════════════════════════════════

const une = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/**
 * El enlace de todas las piezas. Una ruta /api es una descarga, no una pantalla: <Link> la pediría sola al aparecer (`?_rsc`), y hay
 * descargas que escriben (la plantilla del TMS sella «exportado»). Por eso /api va en un <a> simple: solo se pide al pulsarla.
 */
export function Enlace({ href, children, ...resto }: { href: string; children?: ReactNode } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  return href.startsWith('/api/') ? <a href={href} {...resto}>{children}</a> : <Link href={href} {...resto}>{children}</Link>;
}

/** «sin dato»: lo que se pinta cuando no hay lectura. Nunca un 0. */
export function SinDato({ texto }: { texto?: string }) {
  return <span className="sd">{texto ?? textoUi()('vend.sin_dato')}</span>;
}

/** Encabezado de página (`.ph`): título, una línea de apoyo y las acciones a la derecha. */
export function EncabezadoPagina({ titulo, sub, acciones }: { titulo: ReactNode; sub?: ReactNode; acciones?: ReactNode }) {
  return (
    <div className="ph" data-onboarding="pantalla.titulo">
      <div>
        <h1>{titulo}</h1>
        {sub ? <p className="ph-s">{sub}</p> : null}
      </div>
      <div className="ph-a">{acciones}</div>
    </div>
  );
}

export type VarianteTarjeta = 'dark' | 'soft' | 'flush';

/** Tarjeta (`.card`): título opcional, acción a la derecha del título y cuerpo. */
export function Tarjeta({ titulo, accion, variante, clase, children, etiqueta, id }: {
  titulo?: ReactNode; accion?: ReactNode; variante?: VarianteTarjeta; clase?: string; children?: ReactNode;
  /** Nombre accesible de la sección cuando no hay título visible. */
  etiqueta?: string;
  /** Ancla estable (p. ej. «Agentes» del menú lleva a `#tus-agentes`). */
  id?: string;
}) {
  return (
    <section id={id} className={une('card', variante, clase)} aria-label={etiqueta}>
      {titulo || accion ? (
        <div className="card-h">
          {titulo ? <h3>{titulo}</h3> : <span className="sp" />}
          {accion}
        </div>
      ) : null}
      <div className="card-b">{children}</div>
    </section>
  );
}

/** Fila de cifras (`.kpis`): 4 columnas (2 bajo 1100 px). `k3`/`k5` para 3 o 5. */
export function FilaKpi({ children, columnas = 4 }: { children: ReactNode; columnas?: 3 | 4 | 5 }) {
  return <div className={une('kpis', columnas === 3 && 'k3', columnas === 5 && 'k5')}>{children}</div>;
}

/**
 * Una cifra con su etiqueta (`.kpi`). `valor` normalmente es un `<Cifra/>`; con `href` la cifra es enlace. `icono` pone la placa a la
 * derecha de la etiqueta y `grafica` una micrográfica (`Spark`, `Progreso`) con datos reales; toda la fila los lleva o ninguna.
 */
export function Kpi({ etiqueta, valor, sub, tono, href, icono, grafica }: {
  etiqueta: ReactNode; valor: ReactNode; sub?: ReactNode; tono?: 'acc' | 'dark'; href?: string | null; icono?: NombreIcono; grafica?: ReactNode;
}) {
  return (
    <div className={une('kpi', tono)}>
      {icono ? <span className="kpi-c"><span className="kpi-l">{etiqueta}</span><PlacaIcono icono={icono} tam="s" /></span> : <span className="kpi-l">{etiqueta}</span>}
      <b className={une('kpi-v', typeof valor === 'string' && valor.length > 7 && !/\d/.test(valor) && 'kpi-t')}>{href ? <Enlace href={href}>{valor}</Enlace> : valor}</b>
      {sub ? <span className="kpi-s">{sub}</span> : null}
      {grafica ? <span className="kpi-g">{grafica}</span> : null}
    </div>
  );
}

/** `contador` = el pendiente que pide acción (burdeos); los demás son estados. */
export type TonoInsignia = 'ok' | 'alerta' | 'critico' | 'gris' | 'acc' | 'contador' | 'dark';

/** Insignia de estado (`.badge`): siempre con texto; los tonos ok/alerta/crítico además llevan su símbolo (✓, !, ▲). */
export function Insignia({ tono = 'gris', children }: { tono?: TonoInsignia; children: ReactNode }) {
  return <span className={`badge b-${tono}`}>{children}</span>;
}

/** Etiqueta pequeña en mayúsculas con filete (cuenta, plan, «superadmin»). */
export function Etiqueta({ children, titulo }: { children: ReactNode; titulo?: string }) {
  return <span className="etq" title={titulo}>{children}</span>;
}

/** Botón del prototipo (`.btn`). Las partículas al presionar las pone `Prensa` (una vez, en el marco). */
export function Boton({ variante = 's', tam, icono, children, ...resto }: {
  variante?: 'p' | 's' | 'g' | 'd'; tam?: 'sm' | 'l'; icono?: NombreIcono; children?: ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return (
    <button type="button" {...resto} className={une('btn', `btn-${variante}`, tam && `btn-${tam}`, resto.className)}>
      {icono ? <Icono nombre={icono} /> : null}
      {children}
    </button>
  );
}

/** Un chip (`.chip`) que ejecuta algo en la misma pantalla (llenar un ejemplo), no que navega. */
export function ChipBoton({ children, ...resto }: { children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return <button type="button" {...resto} className={une('chip', resto.className)}>{children}</button>;
}

/** Un renglón que se elige en una lista (`.item-sel`): se enciende con `elegido` y lo anuncia con `aria-pressed`. */
export function RenglonElegible({ elegido, children, ...resto }: { elegido: boolean; children: ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'>) {
  return <button type="button" aria-pressed={elegido} {...resto} className={une('item-sel', elegido && 'on', resto.className)}>{children}</button>;
}

/** El mismo botón como enlace (navegación). */
export function BotonEnlace({ href, variante = 's', tam, icono, children, clase, etiqueta }: {
  href: string; variante?: 'p' | 's' | 'g' | 'd'; tam?: 'sm' | 'l'; icono?: NombreIcono; children?: ReactNode; clase?: string;
  /** Nombre accesible cuando el texto visible se repite («Abrir» en varias tarjetas). */
  etiqueta?: string;
}) {
  return (
    <Enlace href={href} aria-label={etiqueta} className={une('btn', `btn-${variante}`, tam && `btn-${tam}`, clase)}>
      {icono ? <Icono nombre={icono} /> : null}
      {children}
    </Enlace>
  );
}

/**
 * Estado vacío honesto (`.vacio-box`): qué falta y, si aplica, cómo resolverlo. El render sale del ícono (`renderDeIcono`); un error de
 * lectura (`alert`) y lo ya resuelto (`checkc`) llevan placa: no se adorna un problema. `render={null}` lo quita donde no cabe.
 */
export function Vacio({ titulo, sub, icono = 'box', logo, render, children }: {
  titulo: ReactNode; sub?: ReactNode; icono?: NombreIcono; logo?: ReactNode; render?: NombreRender | null; children?: ReactNode;
}) {
  const imagen = render === undefined ? renderDeIcono(icono) : render;
  return (
    <div className="vacio-box">
      {logo ?? (imagen ? <Ilustracion nombre={imagen} lado={96} /> : <PlacaIcono icono={icono} tam="l" />)}
      <b>{titulo}</b>
      {sub ? <span>{sub}</span> : null}
      {children}
    </div>
  );
}

/** Rejilla del prototipo: `g2`, `g3`, `g4`, `g5`, `g21` (2/3 + 1/3), `g12`, `g32`. Colapsa a una columna bajo 1180 px. */
export function Rejilla({ cols, children, clase }: { cols: 'g2' | 'g3' | 'g4' | 'g5' | 'g21' | 'g12' | 'g32'; children: ReactNode; clase?: string }) {
  return <div className={une('grid', cols, clase)}>{children}</div>;
}

/** Columna con separación uniforme (`.stack`). */
export function Pila({ children }: { children: ReactNode }) {
  return <div className="stack">{children}</div>;
}

/** Lista con filas (`.lista`). */
export function Lista({ children, etiqueta }: { children: ReactNode; etiqueta?: string }) {
  return <div className="lista" role="list" aria-label={etiqueta}>{children}</div>;
}

/** Una fila de lista (`.li`): ícono en cuadro, título, línea secundaria y lo que va al final (insignia o chevrón). Con `href` es enlace. */
export function FilaLista({ href, icono, logo, titulo, sub, fin, chevron = false }: {
  /** `logo` = la placa de una marca (`LogoMarca tam="m"`); gana al ícono. */
  href?: string | null; icono?: NombreIcono; logo?: ReactNode; titulo: ReactNode; sub?: ReactNode; fin?: ReactNode; chevron?: boolean;
}) {
  const cuerpo = (
    <>
      {logo ?? (icono ? <span className="ico"><Icono nombre={icono} /></span> : null)}
      <div className="sp">
        <div className="li-t">{titulo}</div>
        {sub ? <div className="li-s">{sub}</div> : null}
      </div>
      {fin}
      {chevron ? <Icono nombre="chev" /> : null}
    </>
  );
  return href ? <Enlace href={href} className="li" role="listitem">{cuerpo}</Enlace> : <div className="li" role="listitem">{cuerpo}</div>;
}

/** `movil`: dónde cae la celda cuando la fila se vuelve ficha en el celular (`a` arriba a la izquierda, `b` arriba a la derecha, `c` y `d`
 *  debajo; `no` = solo en la ficha que abre la fila). Sin él, la celda ocupa su propio renglón. */
export interface ColumnaTabla { titulo: ReactNode; num?: boolean; movil?: 'a' | 'b' | 'c' | 'd' | 'no' }
export interface FilaTabla { clave: string; href?: string | null; celdas: ReactNode[] }

/** Tabla del prototipo (`.tbl`). Con `href` la primera celda es el enlace a la ficha. Sin filas: el vacío dice qué falta. */
export function Tabla({ columnas, filas, vacio, etiqueta }: {
  columnas: ColumnaTabla[]; filas: FilaTabla[]; vacio?: { titulo: string; sub?: string; icono?: NombreIcono }; etiqueta?: string;
}) {
  // En ficha la tabla cambia de `display` y el navegador le quita su semántica: se declara a mano.
  const conPosicion = columnas.some((c) => c.movil);
  // Sin posiciones declaradas la ficha se arma sola: la primera columna es el título y las demás dicen su nombre.
  const auto = !conPosicion && columnas.length > 1;
  const ficha = conPosicion || auto;
  const rol = (r: string) => (ficha ? { role: r } : {});
  const clase = (c: ColumnaTabla | undefined, i = -1) => une(c?.num && 'num', c?.movil && `m-${c.movil}`, auto && i === 0 && 'm-t') || undefined;
  const nombre = (i: number) => { const t = columnas[i]?.titulo; return auto && i > 0 && typeof t === 'string' && t ? t : undefined; };
  return (
    <div className="tbl-w">
      <table className={une('tbl', ficha && 'tbl-m', auto && 'tbl-auto')} aria-label={etiqueta} {...rol('table')}>
        <thead {...rol('rowgroup')}>
          <tr {...rol('row')}>{columnas.map((c, i) => <th key={i} scope="col" className={clase(c)} {...rol('columnheader')}>{c.titulo}</th>)}</tr>
        </thead>
        <FilasQueAbren>
          {filas.length ? filas.map((f) => (
            <tr key={f.clave} data-href={f.href} {...rol('row')}>
              {f.celdas.map((c, i) => (
                <td key={i} className={clase(columnas[i], i)} data-l={nombre(i)} {...rol('cell')}>
                  {i === 0 && f.href ? <Enlace href={f.href}>{c}</Enlace> : c}
                </td>
              ))}
            </tr>
          )) : (
            <tr><td colSpan={columnas.length}><Vacio titulo={vacio?.titulo ?? 'Sin registros'} sub={vacio?.sub} icono={vacio?.icono} /></td></tr>
          )}
        </FilasQueAbren>
      </table>
    </div>
  );
}

export interface ItemPestana { href: string; nombre: ReactNode; n?: number | null; activo?: boolean }

/** Pestañas en píldora (`.tabs`) como navegación entre pantallas hermanas: la activa lleva `aria-current`. */
export function Pestanas({ items, etiqueta = 'Secciones' }: { items: ItemPestana[]; etiqueta?: string }) {
  return (
    <PestanasNav etiqueta={etiqueta} activa={items.find((t) => t.activo)?.href ?? ''}>
      {items.map((t) => (
        <Enlace key={t.href} href={t.href} className={une('tab', t.activo && 'on')} aria-current={t.activo ? 'page' : undefined}>
          {t.nombre}
          {t.n !== undefined && t.n !== null ? <em>{t.n}</em> : null}
        </Enlace>
      ))}
    </PestanasNav>
  );
}

/** Chips de filtro (`.chip`) como enlaces: el activo con `aria-current`. */
export function Chips({ items, etiqueta = 'Filtros' }: { items: ItemPestana[]; etiqueta?: string }) {
  return (
    <nav className="row chips" aria-label={etiqueta}>
      {items.map((t) => (
        <Enlace key={t.href} href={t.href} className={une('chip', t.activo && 'on')} aria-current={t.activo ? 'true' : undefined}>
          {t.nombre}
          {t.n !== undefined && t.n !== null ? <b>{t.n}</b> : null}
        </Enlace>
      ))}
    </nav>
  );
}
