'use client';

import { createContext, useContext, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CircleHelp, LayoutGrid, LifeBuoy, Users } from 'lucide-react';
import BarraGrupos, { type EnlaceBarra } from '../ui-v2/componentes/barra-grupos';
import BotonBuscar from '../dashboard/shell/boton-buscar';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { useT } from '@/lib/i18n/proveedor';
import { Popover, MenuList, Tooltip } from '../ui-v2/componentes/overlay';
import { entradaDeRuta, COPILOTO, BANDEJA, SECCIONES, type Item } from './rutas';
import { TRAZO_ICONO } from '../ui-v2/componentes/icono';
import type { RequiereAccion } from './requiere-accion';
import { etiquetaNav } from '@/lib/i18n/nav';
import { crearTraductor, type Traductor } from '@/lib/i18n/traducir';
import type { DiccionarioDe } from '@/lib/i18n/catalogo';

/** El traductor en español: lo que dicen `etiquetaCampana` y las etiquetas sin proveedor de idioma (y las pruebas). */
const TRADUCTOR_ES: Traductor<DiccionarioDe<'shell'>> = crearTraductor<DiccionarioDe<'shell'>>('es', shellEs, shellEs);

const ContextoRequiereAccion = createContext<RequiereAccion | undefined>(undefined);

/** El layout (servidor) resuelve el dato y lo da por aquí: así `chrome.tsx` no necesita props nuevas. */
export function ProveedorRequiereAccion({ valor, children }: { valor: RequiereAccion; children: React.ReactNode }) {
  return <ContextoRequiereAccion.Provider value={valor}>{children}</ContextoRequiereAccion.Provider>;
}

/** El texto de la campana para lectores de pantalla y el tooltip. `null` = lectura caída: «sin dato», nunca «0». */
export function etiquetaCampana(r: RequiereAccion | undefined, tr: Traductor<DiccionarioDe<'shell'>> = TRADUCTOR_ES): string {
  if (!r) return tr.t('cab.notificaciones');
  if (r.pendientes === null) return tr.t('cab.notificaciones.sinDato');
  if (r.pendientes === 0) return tr.t('cab.notificaciones.nada');
  return tr.tp(r.hayUrgente ? 'cab.notificaciones.urgente' : 'cab.notificaciones.pendientes', r.pendientes);
}

/** Lo que «Avisos» del pie del sidebar lee del proveedor (el layout lo resuelve en el servidor). */
export function useRequiereAccion(): RequiereAccion | undefined {
  return useContext(ContextoRequiereAccion);
}

/**
 * El botón «Guía» de /admin: la misma pieza que `MenuGuia` del dashboard (píldora `.rv-guia__btn` en la topbar; solo icono de 44 px, con tooltip,
 * en la cabecera móvil). /admin aún no tiene recorrido guiado propio, así que el menú ofrece solo lo que existe: el Centro de ayuda y la salida
 * a los otros paneles (selector de flota). Sin recorrido que inventar.
 */
export function GuiaAdmin({ compacto = false }: { compacto?: boolean }) {
  const { t } = useT('shell', shellEs);
  const [abierto, setAbierto] = useState(false);
  const gatillo = useRef<HTMLButtonElement>(null);
  const idMenu = useId();
  const cerrar = () => setAbierto(false);
  const boton = (
    <button ref={gatillo} type="button" className={compacto ? 'rv-icono-boton' : 'rv-guia__btn'} aria-haspopup="menu" aria-expanded={abierto} aria-controls={abierto ? idMenu : undefined}
      aria-label={compacto ? t('cab.guia') : undefined} onClick={() => setAbierto((a) => !a)}>
      <CircleHelp width={compacto ? 18 : 14} height={compacto ? 18 : 14} strokeWidth={TRAZO_ICONO} aria-hidden />
      {!compacto && <span>{t('cab.guia')}</span>}
    </button>
  );
  return (
    <div className="rv-guia">
      {compacto ? <Tooltip texto={t('cab.guia')}>{boton}</Tooltip> : boton}
      <Popover abierto={abierto} onCerrar={cerrar} ancla={gatillo} etiqueta={t('cab.guia')} alineacion={compacto ? 'fin' : 'inicio'}>
        <div id={idMenu} onKeyDownCapture={(e) => { if (e.key === 'Tab') cerrar(); }}>
          <MenuList etiqueta={t('cab.guia')}>
            <Link role="menuitem" tabIndex={-1} href="/dashboard/soporte" className="rv-menu__item" onClick={cerrar}>
              <span className="rv-menu__icono" aria-hidden><LifeBuoy width={16} height={16} strokeWidth={TRAZO_ICONO} /></span>
              <span>{t('cab.guia.ayuda')}</span>
            </Link>
            <Link role="menuitem" tabIndex={-1} href="/admin/elegir-flota" className="rv-menu__item" onClick={cerrar}>
              <span className="rv-menu__icono" aria-hidden><Users width={16} height={16} strokeWidth={TRAZO_ICONO} /></span>
              <span>{t('cab.guia.paneles')}</span>
            </Link>
          </MenuList>
        </div>
      </Popover>
    </div>
  );
}

/**
 * La barra superior de /admin (rediseño del 21-dic-2026), la MISMA píldora que la del dashboard (`ui-v2/componentes/barra-grupos.tsx`): Resumen,
 * Copiloto y Bandeja a primer nivel y las cinco secciones de `rutas.ts` como grupos desplegables; el buscador ⌘K chico al centro y la Guía a la
 * derecha. Es la ÚNICA navegación visible en escritorio. La campana vive como «Avisos» en el pie del riel (mismo conteo real,
 * `useRequiereAccion`; lectura caída = «sin dato», nunca 0).
 */
export default function CabeceraAdmin() {
  const tr = useT('shell', shellEs);
  const pathname = usePathname() ?? '';
  const activo = entradaDeRuta(pathname)?.href ?? null;
  const enlace = (it: Item, esActivo: boolean): EnlaceBarra => ({ href: it.href, nombre: etiquetaNav(tr, it.nombre), Icono: it.Icono, activo: esActivo });
  const inicio = [
    enlace({ href: '/admin', nombre: 'Resumen', Icono: LayoutGrid }, pathname === '/admin'),
    ...[COPILOTO, BANDEJA].map((it) => enlace(it, activo === it.href)),
  ];
  const grupos = SECCIONES.map((s) => ({ id: s.titulo.toLowerCase().split(' ').join('-'), titulo: etiquetaNav(tr, s.titulo), items: s.items.map((it) => enlace(it, activo === it.href)) }));
  return (
    <header className="rv-cab-esc">
      <BarraGrupos etiqueta={tr.t('nav.consola')} inicio={inicio} grupos={grupos} etiquetaMas={tr.t('nav.mas')} />
      <div className="rv-cab-esc__centro"><BotonBuscar /></div>
      <div className="rv-cab-esc__der"><GuiaAdmin /></div>
    </header>
  );
}
