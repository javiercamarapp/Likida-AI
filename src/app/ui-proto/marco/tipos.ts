import type { NombreIcono } from '../iconos';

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
  /** Línea secundaria en el encabezado móvil (p. ej. «Lo que pasa hoy en tu flota»). */
  sub?: string;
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
  tipo: string;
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

/** ¿La ruta abierta es esta ruta o una pantalla bajo ella? `/dashboard` y `/admin` solo en la raíz exacta. */
export function bajoRuta(pathname: string, h: string): boolean {
  return pathname === h || (h !== '/dashboard' && h !== '/admin' && pathname.startsWith(`${h}/`));
}

/** El destino activo: el de la coincidencia MÁS LARGA entre sus rutas (así una pestaña enciende su entrada y no la de al lado). */
export function destinoActivo(pathname: string, destinos: readonly DestinoMarco[]): string | null {
  let mejor: { largo: number; href: string } | null = null;
  for (const d of destinos) {
    if (d.proximamente) continue;
    for (const h of [sinQuery(d.href), ...(d.rutas ?? [])]) {
      if (bajoRuta(pathname, h) && (mejor === null || h.length > mejor.largo)) mejor = { largo: h.length, href: d.href };
    }
  }
  return mejor?.href ?? null;
}

export function sinQuery(href: string): string {
  const i = href.indexOf('?');
  return i < 0 ? href : href.slice(0, i);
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
