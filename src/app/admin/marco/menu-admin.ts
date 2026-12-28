import type { NombreIcono } from '@/app/ui-proto/iconos';
import { normalizar, type Buscable, type DestinoMarco, type GrupoMarco } from '@/app/ui-proto/marco/tipos';
import type { MenuDashboardProto } from '@/app/dashboard/marco/menu-dashboard';
import { ALIAS_BUSQUEDA, COPILOTO, FUERA_DEL_MENU, HREF_MAPA, SECCIONES, type Item, type Pestana } from '../rutas';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ DEL BACK-OFFICE (superadmin) en el formato del marco del prototipo. Puro y sin 'use client': se arma DESDE `rutas.ts`, la única
// fuente del mapa de /admin. Cuatro grupos y doce pantallas (Negocio, Ventas, Finanzas, Sistema). Con una flota elegida, los grupos de esa
// flota (Inicio, Operación, Cuenta) van antes, como en la imagen aprobada; el panel de la flota agrega estos mismos grupos al suyo.
// ═══════════════════════════════════════════════════════════════════════════

/** El ícono del prototipo de cada entrada (por `href`; lo que no esté cae en `box`). */
const ICONO: Record<string, NombreIcono> = {
  '/admin/copiloto': 'chat',
  '/admin/flotas': 'building',
  '/admin/aprobaciones': 'checkc',
  '/admin/facturas': 'invoice',
  [HREF_MAPA]: 'map',
  '/admin/mapa-prospectos': 'brain',
  '/admin/vendedores': 'users',
  '/admin/back-office/comisiones': 'percent',
  '/admin/back-office/contabilidad': 'book',
  '/admin/back-office/gastos': 'wallet',
  '/admin/back-office': 'chartbar',
  '/admin/consumo': 'cube',
  '/admin/salud-sistema': 'pulse',
  '/admin/notificaciones': 'bell',
  '/admin/mi-perfil': 'shield',
  '/admin/equipo': 'users',
};
const icono = (href: string): NombreIcono => ICONO[href] ?? 'box';

function destino(it: Item, contadores: Record<string, number | null | undefined>): DestinoMarco {
  const rutas = it.href.includes('?') ? [] : [it.href, ...(it.pestanas ?? []).map((p: Pestana) => p.href)];
  const n = rutas.map((r) => contadores[r]).find((x) => typeof x === 'number' && x > 0);
  return { href: it.href, nombre: it.nombre, icono: icono(it.href), rutas, ...(typeof n === 'number' ? { contador: n } : {}) };
}

export interface MenuAdmin {
  inicio: string;
  grupos: GrupoMarco[];
  rail: DestinoMarco[];
  dock: DestinoMarco[];
  menuCuenta: DestinoMarco[];
  preguntale: string;
  buscables: Buscable[];
}

/** Los cuatro grupos del back-office. `contadores`: pendientes por ruta; solo un número positivo llega a insignia (ni `null` ni 0). */
export function gruposBackOffice(contadores: Record<string, number | null | undefined> = {}): GrupoMarco[] {
  return SECCIONES.map((s) => ({ id: normalizar(s.titulo), titulo: s.titulo, items: s.items.map((it) => destino(it, contadores)) }));
}

/** El buscador del back-office: cada entrada, cada pestaña («Entrada · Pestaña») y lo del menú de la cuenta, con sus alias. */
export function buscablesBackOffice(): Buscable[] {
  const buscables: Buscable[] = [];
  const vistos = new Set<string>();
  const agregar = (href: string, nombre: string, ic: NombreIcono, alias: readonly string[] = []) => {
    if (vistos.has(href)) return;
    vistos.add(href);
    buscables.push({ href, nombre, tipo: 'Pantalla', icono: ic, busca: normalizar([nombre, ...alias, ...(ALIAS_BUSQUEDA[href] ?? [])].join(' ')) });
  };
  for (const it of [...SECCIONES.flatMap((s) => s.items), COPILOTO]) {
    agregar(it.href, it.nombre, icono(it.href), (it.pestanas ?? []).filter((p) => p.href === it.href).map((p) => p.nombre));
    for (const p of it.pestanas ?? []) agregar(p.href, `${it.nombre} · ${p.nombre}`, icono(it.href));
  }
  for (const f of FUERA_DEL_MENU) agregar(f.href, f.nombre, icono(f.href), f.alias ?? []);
  return buscables;
}

/** El menú de /admin. `flota` = el menú de la flota que el superadmin tiene elegida (`null` = ninguna: la casa es Flotas). */
export function menuAdminProto(contadores: Record<string, number | null | undefined> = {}, flota: MenuDashboardProto | null = null): MenuAdmin {
  const grupos = gruposBackOffice(contadores);
  const porHref = new Map(grupos.flatMap((g) => g.items).map((d) => [d.href, d] as const));
  const de = (href: string): DestinoMarco[] => { const d = porHref.get(href); return d ? [d] : []; };
  // Sin flota no hay Resumen ni agentes que abrir: el riel y el dock llevan lo diario del back-office.
  const propios = [...de('/admin/flotas'), ...de('/admin/aprobaciones'), ...de('/admin/mapa-prospectos'), ...de('/admin/salud-sistema')];
  const menuCuenta: DestinoMarco[] = [
    { href: '/admin/mi-perfil', nombre: 'Mi perfil y seguridad', icono: 'shield', rutas: ['/admin/mi-perfil'] },
    { href: '/admin/equipo', nombre: 'Equipo', icono: 'users', rutas: ['/admin/equipo'] },
    destino(COPILOTO, contadores),
  ];
  return {
    inicio: flota ? flota.inicio : '/admin/flotas',
    grupos: [...(flota ? flota.grupos : []), ...grupos],
    rail: flota ? flota.rail : propios.filter((d) => d.href !== '/admin/flotas'), // el logo ya lleva a Flotas
    dock: flota ? flota.dock : propios,
    menuCuenta, preguntale: COPILOTO.href,
    buscables: [...buscablesBackOffice(), ...(flota ? flota.buscables : [])],
  };
}
