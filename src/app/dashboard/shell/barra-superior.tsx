'use client';

import { shell as shellEs } from '@/lib/i18n/es/shell';
import { etiquetaNav } from '@/lib/i18n/nav';
import { useT } from '@/lib/i18n/proveedor';
import { moduloProximamenteDeRuta, rutaProximamente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { Item } from '../rutas';
import MenuGuia from './menu-guia';
import BotonBuscar from './boton-buscar';
import { itemsVisibles, useMenuV2 } from './navegacion-v2';
import { anclaDe } from './nav-utiles';
import { hrefActivo, HREF_CONFIGURACION } from './menu-por-perfil';
import BarraGrupos, { type EnlaceBarra } from '../../ui-v2/componentes/barra-grupos';

const HREF_CHAT = '/dashboard/chat';

/**
 * La barra superior de escritorio (rediseño del 21-dic-2026): UNA píldora con el Resumen y los grupos desplegables del menú del rol y perfil
 * (`menuPorPerfil`: el mismo filtro `puedeVerRuta` que gatea las páginas), el buscador ⌘K chico al centro y la Guía a la derecha. Es la ÚNICA
 * navegación visible en escritorio (el riel de la izquierda trae acciones, no el árbol). Bajo 768 px no existe: la reemplaza `CabeceraMovil`.
 * «Pregunta a tus datos» vive en el riel; «Puesta en marcha» <6/6, también (con su avance); Configuración cuelga del grupo Cuenta.
 */
export default function BarraSuperior({ rol, perfil, insignias }: { rol: string; perfil?: PerfilTenant | null; insignias?: Record<string, string> }) {
  const tr = useT('shell', shellEs);
  const { pathname, sufijo, menu } = useMenuV2(rol, perfil);
  const activo = hrefActivo(pathname, menu);
  const enlace = (it: Item): EnlaceBarra => {
    // «Próximamente» (fase 1 del perfil): el módulo se ve pero su enlace va a la pantalla única de anuncio.
    const modulo = perfil ? moduloProximamenteDeRuta(perfil, it.href) : null;
    const nombre = etiquetaNav(tr, it.nombre);
    // «Próximamente» por flota (1038): con la etiqueta y SIN enlace.
    if (it.proximamente) {
      return {
        href: it.href, nombre, Icono: it.Icono, activo: false, inactivo: true,
        rotulo: tr.t('nav.proximamente', { nombre }), chip: tr.t('nav.proximamente.chip'), ancla: anclaDe(it.href),
      };
    }
    const ins = insignias?.[it.href];
    const n = ins && /^\d+$/.test(ins) ? Number(ins) : undefined;
    return {
      href: `${modulo ? rutaProximamente(modulo) : it.href}${sufijo}`, nombre, Icono: it.Icono, activo: activo === it.href,
      rotulo: modulo ? tr.t('nav.proximamente', { nombre }) : undefined, chip: modulo ? tr.t('nav.proximamente.chip') : undefined,
      contador: n, contadorRotulo: n ? tr.tp('nav.pendientes', n) : undefined, ancla: anclaDe(it.href),
    };
  };
  const suelto = menu.pie.filter((i) => i.href === HREF_CONFIGURACION);
  const grupos = menu.grupos.map((g) => {
    const items = itemsVisibles(g, insignias);
    return { id: g.id, titulo: etiquetaNav(tr, g.titulo), items: [...items, ...(g.id === 'cuenta' ? suelto : [])].map(enlace) };
  }).filter((g) => g.items.length > 0);
  const inicio = menu.resumen.filter((i) => i.href !== HREF_CHAT).map(enlace);
  return (
    <header className="rv-cab-esc">
      <BarraGrupos etiqueta={tr.t('nav.principal')} inicio={inicio} grupos={grupos} etiquetaMas={tr.t('nav.mas')} />
      <div className="rv-cab-esc__centro"><BotonBuscar /></div>
      <div className="rv-cab-esc__der"><MenuGuia rol={rol} perfil={perfil} /></div>
    </header>
  );
}

