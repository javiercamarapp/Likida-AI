import { ENTRADAS_DASHBOARD, type Entrada, type Item, type Pestana } from '../rutas';
import { puedeVerRuta, agenteProximamenteDeRuta, type PerfilTenant, type AgenteCliente } from '@/lib/auth/visibilidad';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ DEL PANEL — datos puros, sin React ni base.
//
// El menú no lista pantallas sino ENTRADAS (`ENTRADAS_DASHBOARD` en `../rutas.ts`), cada una con sus pantallas hermanas como PESTAÑAS. El
// filtro es el mismo que gatea las páginas, `puedeVerRuta(rol, href, perfil)`: dos listas que se desincronizan dejan un enlace que, al
// clic, rebota. Una pestaña solo existe si el rol y el perfil abren su ruta, y el `href` de la entrada es la PRIMERA pestaña visible.
// Una entrada sin ninguna pestaña visible no se pinta. Lo dibuja `marco/menu-dashboard.ts` con los grupos del prototipo.
// ═══════════════════════════════════════════════════════════════════════════

export interface GrupoMenu {
  /** Estable, para `id`/`aria-labelledby`. */
  id: string;
  titulo: string;
  items: Item[];
}

export interface MenuV2 {
  /** Inicio: Resumen y Agentes. */
  resumen: Item[];
  grupos: GrupoMenu[];
  /** Lo personal (menú de la cuenta): Pregúntale, Mi perfil y Soporte. */
  pie: Item[];
}

/**
 * La entrada tal como la ve un rol bajo un perfil: solo las pestañas cuya ruta abre, y `href` = la primera de ellas. `null` si
 * no abre ninguna (la entrada no existe para ese rol).
 */
export function entradaParaRol(
  e: Entrada, rol: string, perfil?: PerfilTenant | null, proximos: readonly AgenteCliente[] = [],
): Item | null {
  const visibles = e.pestanas.filter((t) => (!t.soloConPerfil || perfil) && puedeVerRuta(rol, t.href, perfil))
    // Las pantallas que cuelgan de la pestaña (`incluye`) también se recortan por rol: ninguna se ofrece para rebotar.
    .map((t) => (t.incluye ? { ...t, incluye: t.incluye.filter((s) => puedeVerRuta(rol, s.href, perfil)) } : t));
  if (visibles.length === 0) return null;
  // «Próximamente» por flota (1038): la entrada se sigue viendo, con la etiqueta, pero sin pestañas ni enlace al contenido.
  const prox = agenteProximamenteDeRuta(visibles[0].href, proximos);
  if (prox) return { href: visibles[0].href, nombre: e.nombre, Icono: e.Icono, pestanas: [], proximamente: prox };
  return { href: visibles[0].href, nombre: e.nombre, Icono: e.Icono, pestanas: visibles };
}

export const TITULO_OPERACION = 'Operación';
/** Los grupos con rótulo, por el grupo de cada entrada. «Agentes» son las fichas que se abren desde la pantalla Agentes. */
const GRUPOS: ReadonlyArray<{ id: string; titulo: string; grupo: Entrada['grupo'] }> = [
  { id: 'operacion', titulo: TITULO_OPERACION, grupo: 'operacion' },
  { id: 'agentes', titulo: 'Agentes', grupo: 'agentes' },
  { id: 'cuenta', titulo: 'Cuenta', grupo: 'cuenta' },
];

export const HREF_LIQUIDACION = '/dashboard/agentes/liquidacion';
const HREF_OPERADORES = '/dashboard/operadores';
export const HREF_NOTIFICACIONES = '/dashboard/notificaciones';

/** El menú de un rol bajo el perfil de su flota (`null` = flota completa). El mismo reparto para todos: solo cambia lo que cada quien abre. */
export function menuPorPerfil(rol: string, perfil?: PerfilTenant | null, proximos: readonly AgenteCliente[] = []): MenuV2 {
  const de = (grupo: Entrada['grupo']): Item[] => ENTRADAS_DASHBOARD.filter((e) => e.grupo === grupo)
    .map((e) => entradaParaRol(e, rol, perfil, proximos)).filter((i): i is Item => i !== null);
  return {
    resumen: de('inicio'),
    grupos: GRUPOS.map((g) => ({ id: g.id, titulo: g.titulo, items: de(g.grupo) })).filter((g) => g.items.length > 0),
    pie: de('pie'),
  };
}

const todosLosItems = (menu: MenuV2): Item[] => [...menu.resumen, ...menu.grupos.flatMap((g) => g.items), ...menu.pie];

/** Los `href` de entrada que el menú ofrece a un rol (para la hoja «Más» y las pruebas de contrato): uno por entrada. */
export function hrefsDelMenu(menu: MenuV2): string[] {
  return todosLosItems(menu).map((i) => i.href);
}

/** Todas las rutas que el menú alcanza: la de cada entrada y la de cada una de sus pestañas visibles (sin repetir). */
export function hrefsConPestanas(menu: MenuV2): string[] {
  return [...new Set(todosLosItems(menu).flatMap((i) => [i.href, ...(i.pestanas ?? []).flatMap(rutasDePestana)]))];
}

/** La ruta de la pestaña y las de las pantallas que cuelgan de ella (`incluye`). */
export function rutasDePestana(p: Pestana): string[] {
  return [p.href, ...(p.incluye ?? []).map((s) => s.href)];
}

/** Las que encienden la pestaña: las que ofrece y las fusionadas en ella (`enciende`), que no se ofrecen. */
export function rutasQueEncienden(p: Pestana): string[] {
  return [...rutasDePestana(p), ...(p.enciende ?? [])];
}

/** ¿La ruta abierta es esta ruta o una pantalla bajo ella? `/dashboard` y `/admin` solo en la raíz exacta. */
function bajo(pathname: string, h: string): boolean {
  return pathname === h || (h !== '/dashboard' && h !== '/admin' && pathname.startsWith(`${h}/`));
}

/** La pestaña encendida para la ruta abierta: la de la coincidencia MÁS LARGA entre su ruta y las que cuelgan de ella. */
export function pestanaActual(pathname: string, pestanas: readonly Pestana[]): Pestana | undefined {
  let mejor: { largo: number; p: Pestana } | undefined;
  for (const p of pestanas) for (const h of rutasQueEncienden(p)) {
    if (bajo(pathname, h) && (!mejor || h.length > mejor.largo)) mejor = { largo: h.length, p };
  }
  return mejor?.p;
}

/**
 * ¿Cuál entrada está activa? Devuelve el `href` de la entrada cuyo href o cuya pestaña es el prefijo MÁS LARGO de la ruta
 * (`/dashboard/carta-porte/documentos/abc` activa «Carta Porte» porque su pestaña la `enciende`).
 * `/dashboard` solo es activo en la raíz exacta.
 */
export function hrefActivo(pathname: string, menu: MenuV2): string | null {
  let mejor: { largo: number; href: string } | null = null;
  for (const it of todosLosItems(menu)) {
    for (const h of [it.href, ...(it.pestanas ?? []).flatMap(rutasQueEncienden)]) {
      if (bajo(pathname, h) && (mejor === null || h.length > mejor.largo)) mejor = { largo: h.length, href: it.href };
    }
  }
  // El detalle de una liquidación (`/dashboard/<uuid>`) pertenece a Liquidaciones (o a Operadores, para quien solo abre esa pestaña).
  if (mejor === null && /^\/dashboard\/[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(pathname)) {
    return todosLosItems(menu).find((it) => (it.pestanas ?? []).some((t) => t.href === HREF_LIQUIDACION || t.href === HREF_OPERADORES))?.href ?? null;
  }
  return mejor?.href ?? null;
}
