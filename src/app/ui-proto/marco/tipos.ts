import type { NombreIcono } from '../iconos';
import type { proto } from '@/lib/i18n/es/proto';

// ═══════════════════════════════════════════════════════════════════════════
// EL CONTRATO DEL MARCO (datos puros, serializables): lo arman `menu-dashboard.ts` y `menu-admin.ts` y lo dibuja `marco.tsx`.
// ═══════════════════════════════════════════════════════════════════════════

/** Un destino del menú, del riel, del dock o del menú de cuenta. */
export interface DestinoMarco {
  href: string;
  nombre: string;
  icono: NombreIcono;
  /** Rutas que encienden este destino (su `href` y las de sus pestañas); por prefijo, salvo las raíces `/dashboard` y `/admin`. */
  rutas?: readonly string[];
  /** Línea secundaria del encabezado móvil: su clave en el diccionario `proto`. */
  sub?: keyof typeof proto;
  /** Pendientes que piden acción (insignia burdeos). `null`/ausente = sin insignia; nunca se pinta un 0. */
  contador?: number | null;
  /** «Próximamente» para esta flota: se ve, sin enlace. */
  proximamente?: boolean;
  /** Ancla estable del recorrido guiado (`data-tour`). */
  ancla?: string;
}

export interface GrupoMarco {
  id: string;
  titulo: string;
  items: DestinoMarco[];
}

/** Un resultado del buscador Ctrl K. */
export interface Buscable {
  href: string;
  nombre: string;
  /** «Pantalla», «Viaje», «Operador», «Flota»… */
  tipo: 'Pantalla' | 'Viaje' | 'Operador' | 'Flota';
  icono: NombreIcono;
  /** Texto normalizado (minúsculas, sin acentos) con el nombre y sus alias. */
  busca: string;
}

/** Un aviso del popover de la campana. */
export interface AvisoMarco {
  href: string;
  titulo: string;
  sub?: string;
  icono: NombreIcono;
}

export interface UsuarioMarco {
  nombre: string;
  iniciales: string;
  rolEtiqueta: string;
  /** La flota que se está viendo (nombre); `null` = no aplica o no se pudo leer. */
  flota: string | null;
}

export interface CampanaMarco {
  /** No leídos. `null` = no se pudo leer (sin insignia, y el popover lo dice). */
  n: number | null;
  /** «Ver todos los avisos». */
  href: string | null;
  items: AvisoMarco[];
}

/** Minúsculas y sin acentos: «grúa» encuentra «grua». */
export function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** El detalle de una liquidación (`/dashboard/<uuid>`), que pertenece a Liquidaciones. */
export const RUTA_DETALLE = '/dashboard/[id]';

/** ¿La ruta abierta es esta ruta o una pantalla bajo ella? `/dashboard` y `/admin` solo en la raíz exacta. */
export function bajoRuta(pathname: string, h: string): boolean {
  if (h === RUTA_DETALLE) return /^\/dashboard\/[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(pathname);
  return pathname === h || (h !== '/dashboard' && h !== '/admin' && pathname.startsWith(`${h}/`));
}

/**
 * El destino activo: el de la coincidencia MÁS LARGA entre sus rutas (así una pestaña enciende su entrada y no la de al lado). Dos destinos
 * con la misma ruta se distinguen por `?vista=` (Mapa de prospectos y Cerebro de ventas): el que la pide gana solo con ella en la dirección.
 */
export function destinoActivo(pathname: string, destinos: readonly DestinoMarco[], vista: string | null = null): string | null {
  let mejor: { largo: number; href: string } | null = null;
  for (const d of destinos) {
    if (d.proximamente) continue;
    const suya = VISTA_DEL_MENU.exec(d.href)?.[1] ?? null;
    if (suya !== null && suya !== vista) continue;
    for (const h of [sinQuery(d.href), ...(d.rutas ?? [])]) {
      const largo = h.length + (suya !== null ? 0.5 : 0);
      if (bajoRuta(pathname, h) && (mejor === null || largo > mejor.largo)) mejor = { largo, href: d.href };
    }
  }
  return mejor?.href ?? null;
}
/** Solo `?vista=mapa`: `?vista=demo` es la flota de demostración y viaja en TODOS los enlaces. */
const VISTA_DEL_MENU = /[?&]vista=(mapa)(?:&|$)/;

export function sinQuery(href: string): string {
  const i = href.indexOf('?');
  return i < 0 ? href : href.slice(0, i);
}

/** Palabras que solas no dicen a dónde lleva el botón («Mis prospectos» se cortaba en «Mis»). */
const SIN_SENTIDO_SOLAS = new Set(['mi', 'mis', 'tu', 'tus', 'el', 'la', 'los', 'las', 'my', 'your', 'the']);

/** Nombre de una palabra para el dock del teléfono: la primera que sí nombra el destino, con mayúscula inicial. */
export function nombreCorto(nombre: string): string {
  const palabras = nombre.trim().split(/\s+/);
  const p = palabras.find((x) => !SIN_SENTIDO_SOLAS.has(x.toLowerCase())) ?? palabras[0];
  return p.charAt(0).toUpperCase() + p.slice(1);
}

/** Iniciales para el avatar: primera letra del primer y del último nombre. */
export function inicialesDe(nombre: string | null | undefined): string {
  const partes = (nombre ?? '').trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return 'L';
  const dos = partes.length > 1 ? partes[0][0] + partes[partes.length - 1][0] : partes[0].slice(0, 2);
  return dos.toUpperCase();
}

/** Filtra el buscador: primero lo que EMPIEZA con la consulta, luego lo que la contiene. Vacía = todo en su orden. */
export function filtrarBuscables(lista: readonly Buscable[], consulta: string, tope = 8): Buscable[] {
  const q = normalizar(consulta);
  if (!q) return lista.slice(0, tope);
  const empieza: Buscable[] = [];
  const contiene: Buscable[] = [];
  for (const b of lista) {
    const n = normalizar(b.nombre);
    if (n.startsWith(q)) empieza.push(b);
    else if (n.includes(q) || b.busca.includes(q)) contiene.push(b);
  }
  return [...empieza, ...contiene].slice(0, tope);
}
