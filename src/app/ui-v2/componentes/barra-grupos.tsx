'use client';

import { useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { TRAZO_ICONO } from './icono';

// ═══════════════════════════════════════════════════════════════════════════
// LA BARRA SUPERIOR EN PÍLDORA (rediseño del 21-dic-2026, fase 1; estilo «01 · Base» del prototipo): una píldora con el Resumen y los
// GRUPOS desplegables del menú. UNA sola pieza para /dashboard y /admin: cada panel le da sus datos ya resueltos (nombres traducidos, hrefs
// con su sufijo, contadores) y ella solo dibuja y maneja el foco. Es la ÚNICA navegación visible en escritorio (landmark <nav>).
//
// Contrato de accesibilidad: cada grupo es un botón con `aria-expanded` y `aria-controls`; su panel es una región con enlaces reales (`<a href>`),
// cerrado = `visibility: hidden` (no se tabula ni se lee, pero los enlaces existen en el DOM para el recorrido guiado). Esc cierra y devuelve el
// foco al botón; un clic fuera, o navegar, cierran. Una sola píldora abierta a la vez. La pantalla actual lleva `aria-current="page"`.
// ═══════════════════════════════════════════════════════════════════════════

const ID_MAS = 'mas';

type IconoBarra = ComponentType<{ width?: number; height?: number; strokeWidth?: number; className?: string; 'aria-hidden'?: boolean }>;

export interface EnlaceBarra {
  /** Destino ya armado (con el sufijo `?tenant=` del superadmin cuando aplica). */
  href: string;
  /** Texto visible, ya traducido. */
  nombre: string;
  Icono: IconoBarra;
  /** Es la pantalla (o la entrada) abierta. */
  activo?: boolean;
  /** Nombre accesible si difiere del texto (p. ej. «X, próximamente»). */
  rotulo?: string;
  /** Etiqueta corta a la derecha («Próximamente»). Un enlace con chip no se marca como activo. */
  chip?: string;
  /** Pendientes (> 0); ausente = sin cifra. Nunca un 0 inventado. */
  contador?: number;
  contadorRotulo?: string;
  /** Ancla estable del recorrido guiado (`data-tour`). */
  ancla?: string;
  /** Se pinta SIN enlace (p. ej. un agente en «Próximamente» para la flota): texto y chip, nada que abrir. */
  inactivo?: boolean;
}

export interface GrupoBarra {
  id: string;
  titulo: string;
  items: EnlaceBarra[];
}

/** Entre 768 y 1023 px caben estos grupos; los demás se pliegan en «Más» (los de ≥1024 no cambian). */
export const GRUPOS_VISIBLES_INTERMEDIO = 3;

function Enlace({ e, alNavegar, copia = false }: { e: EnlaceBarra; alNavegar: () => void; copia?: boolean }) {
  const activo = e.activo && !e.chip;
  if (e.inactivo) {
    return (
      <li>
        <span className="rv-barra__link" aria-disabled="true" aria-label={e.rotulo} title={e.rotulo ?? e.nombre}
          data-tour={e.ancla && !copia ? `nav-${e.ancla}` : undefined}>
          <e.Icono className="rv-barra__ico" width={16} height={16} strokeWidth={TRAZO_ICONO} aria-hidden />
          <span className="rv-barra__txt">{e.nombre}</span>
          {e.chip && <span className="rv-barra__chip" aria-hidden>{e.chip}</span>}
        </span>
      </li>
    );
  }
  return (
    <li>
      <Link href={e.href} className="rv-barra__link" aria-current={activo ? 'page' : undefined} aria-label={e.rotulo} title={e.rotulo ?? e.nombre}
        data-tour={e.ancla && !copia ? `nav-${e.ancla}` : undefined} onClick={alNavegar}>
        <e.Icono className="rv-barra__ico" width={16} height={16} strokeWidth={TRAZO_ICONO} aria-hidden />
        <span className="rv-barra__txt">{e.nombre}</span>
        {e.chip && <span className="rv-barra__chip" aria-hidden>{e.chip}</span>}
        {!e.chip && e.contador !== undefined && e.contador > 0 && (
          <span className="rv-contador" aria-label={e.contadorRotulo}>{e.contador > 99 ? '99+' : e.contador}</span>
        )}
      </Link>
    </li>
  );
}

export default function BarraGrupos({ etiqueta, inicio, grupos, extra, etiquetaMas = 'Más' }: {
  /** Nombre accesible del landmark <nav>. */
  etiqueta: string;
  /** Enlaces sueltos antes de los grupos (el Resumen). */
  inicio: EnlaceBarra[];
  grupos: GrupoBarra[];
  /** Algo a la derecha de los grupos dentro de la píldora (p. ej. un enlace suelto). */
  extra?: ReactNode;
  /** Texto del grupo que, entre 768 y 1023 px, junta los grupos que no caben. */
  etiquetaMas?: string;
}) {
  const pathname = usePathname();
  const base = useId();
  const [abierto, setAbierto] = useState<string | null>(null);
  const raiz = useRef<HTMLElement>(null);
  // Navegar (incluido el botón «atrás») cierra el panel: se ajusta durante el render, no en un efecto.
  const [ruta, setRuta] = useState(pathname);
  if (ruta !== pathname) { setRuta(pathname); setAbierto(null); }

  useEffect(() => {
    if (abierto === null) return;
    const fuera = (ev: PointerEvent) => { if (raiz.current && ev.target instanceof Node && !raiz.current.contains(ev.target)) setAbierto(null); };
    document.addEventListener('pointerdown', fuera);
    return () => document.removeEventListener('pointerdown', fuera);
  }, [abierto]);

  const cerrar = () => setAbierto(null);
  const plegados = grupos.length > GRUPOS_VISIBLES_INTERMEDIO ? grupos.slice(GRUPOS_VISIBLES_INTERMEDIO) : [];
  const alTeclear = (ev: React.KeyboardEvent<HTMLElement>) => {
    if (ev.key !== 'Escape' || abierto === null) return;
    ev.stopPropagation();
    const id = `${base}-${abierto}`;
    setAbierto(null);
    document.getElementById(id)?.focus();
  };

  return (
    <nav ref={raiz} aria-label={etiqueta} className="rv-barra" onKeyDown={alTeclear}>
      {inicio.length > 0 && (
        <ul className="rv-barra__lista">
          {inicio.map((e) => (
            <li key={e.href}>
              <Link href={e.href} className="rv-barra__top" aria-current={e.activo ? 'page' : undefined} aria-label={e.rotulo} data-tour={e.ancla ? `nav-${e.ancla}` : undefined} onClick={cerrar}>
                <e.Icono className="rv-barra__ico" width={16} height={16} strokeWidth={TRAZO_ICONO} aria-hidden />
                <span className="rv-barra__top-txt">{e.nombre}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {grupos.map((g, i) => {
        const idBoton = `${base}-${g.id}`;
        const esta = abierto === g.id;
        const conActivo = g.items.some((x) => x.activo && !x.chip);
        const plegable = grupos.length > GRUPOS_VISIBLES_INTERMEDIO && i >= GRUPOS_VISIBLES_INTERMEDIO;
        return (
          <div key={g.id} className={plegable ? 'rv-barra__grupo rv-barra__grupo--plegable' : 'rv-barra__grupo'} data-abierto={esta ? '' : undefined} data-activo={conActivo ? '' : undefined}>
            <button type="button" id={idBoton} className="rv-barra__top rv-barra__tog" aria-expanded={esta} aria-controls={`${idBoton}-c`}
              onClick={() => setAbierto(esta ? null : g.id)}>
              <span>{g.titulo}</span>
              <ChevronDown className="rv-barra__chev" width={14} height={14} strokeWidth={TRAZO_ICONO} aria-hidden />
            </button>
            <div id={`${idBoton}-c`} className="rv-barra__panel" role="region" aria-labelledby={idBoton}>
              <ul className="rv-barra__items">
                {g.items.map((e) => <Enlace key={e.href} e={e} alNavegar={cerrar} />)}
              </ul>
            </div>
          </div>
        );
      })}
      {plegados.length > 0 && (() => {
        const idBoton = `${base}-${ID_MAS}`;
        const esta = abierto === ID_MAS;
        const conActivo = plegados.some((g) => g.items.some((x) => x.activo && !x.chip));
        // Solo se ve entre 768 y 1023 px (marco-riel.css). Copia los enlaces de los grupos plegados, sin anclas del recorrido guiado.
        return (
          <div className="rv-barra__grupo rv-barra__grupo--mas" data-abierto={esta ? '' : undefined} data-activo={conActivo ? '' : undefined}>
            <button type="button" id={idBoton} className="rv-barra__top rv-barra__tog" aria-expanded={esta} aria-controls={`${idBoton}-c`}
              onClick={() => setAbierto(esta ? null : ID_MAS)}>
              <span>{etiquetaMas}</span>
              <ChevronDown className="rv-barra__chev" width={14} height={14} strokeWidth={TRAZO_ICONO} aria-hidden />
            </button>
            <div id={`${idBoton}-c`} className="rv-barra__panel" role="region" aria-labelledby={idBoton}>
              {plegados.map((g) => (
                <div key={g.id} className="rv-barra__seccion">
                  <p className="rv-barra__seccion-tit">{g.titulo}</p>
                  <ul className="rv-barra__items">
                    {g.items.map((e) => <Enlace key={e.href} e={e} alNavegar={cerrar} copia />)}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        );
      })()}
      {extra}
    </nav>
  );
}
