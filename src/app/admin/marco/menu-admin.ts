import type { NombreIcono } from '@/app/ui-proto/iconos';
import { normalizar, type Buscable, type DestinoMarco, type GrupoMarco } from '@/app/ui-proto/marco/tipos';
import { ALIAS_BUSQUEDA, BANDEJA, COPILOTO, FUERA_DEL_MENU, SECCIONES, type Item, type Pestana } from '../rutas';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ DEL BACK-OFFICE (superadmin) en el formato del marco del prototipo. Puro y sin 'use client': se arma DESDE `rutas.ts`
// (la única fuente del mapa de /admin), así que ninguna pantalla se pierde ni aparece dos veces. Solo cambia el dibujo: grupos
// en píldora arriba, riel oscuro con lo diario y un dock de cuatro en el móvil.
// ═══════════════════════════════════════════════════════════════════════════

/** El ícono del prototipo de cada entrada (por `href`; lo que no esté cae en `box`). */
const ICONO: Record<string, NombreIcono> = {
  '/admin': 'home',
  '/admin/copiloto': 'agent',
  '/admin/tu-turno': 'checkc',
  '/admin/aprobaciones': 'checkc',
  '/admin/mapa-prospectos': 'brain',
  '/admin/vendedores': 'users',
  '/admin/back-office/comisiones': 'percent',
  '/admin/flotas': 'truck',
  '/admin/soporte': 'help',
  '/admin/equipo': 'userplus',
  '/admin/cobranza': 'invoice',
  '/admin/back-office/contabilidad': 'book',
  '/admin/back-office/gastos': 'wallet',
  '/admin/back-office/contratos': 'doc',
  '/admin/back-office': 'chartbar',
  '/admin/agentes': 'agent',
  '/admin/corridas': 'layers',
  '/admin/evals': 'award',
  '/admin/marketing': 'star',
  '/admin/consumo': 'cube',
  '/admin/salud-sistema': 'pulse',
  '/admin/compliance': 'shield',
  '/admin/notificaciones': 'bell',
  '/admin/mi-perfil': 'user',
  '/admin/elegir-flota': 'eye',
};
const icono = (href: string): NombreIcono => ICONO[href] ?? 'box';

/** Los grupos de la barra: el título de cada sección de `rutas.ts`, salvo «Compañía de agentes», que en la píldora se lee «Agentes». */
const TITULO_CORTO: Record<string, string> = { 'Compañía de agentes': 'Agentes' };

function destino(it: Item, contadores: Record<string, number | null | undefined>): DestinoMarco {
  const rutas = [it.href, ...(it.pestanas ?? []).map((p: Pestana) => p.href)];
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

/**
 * `contadores`: pendientes por ruta (p. ej. Aprobaciones), ya leídos por el layout. Solo números positivos llegan a insignia: un
 * conteo caído (`null`) o cero no se pinta.
 */
export function menuAdminProto(contadores: Record<string, number | null | undefined> = {}): MenuAdmin {
  const resumen: DestinoMarco = { href: '/admin', nombre: 'Resumen', icono: 'home', rutas: ['/admin'], sub: 'El negocio de Likida hoy' };
  const copiloto = destino(COPILOTO, contadores);
  const bandeja = destino(BANDEJA, contadores);
  const grupos: GrupoMarco[] = [
    { id: 'inicio', titulo: 'Inicio', items: [resumen, copiloto, bandeja] },
    ...SECCIONES.map((s) => ({ id: normalizar(s.titulo).replace(/\s+/g, '-'), titulo: TITULO_CORTO[s.titulo] ?? s.titulo, items: s.items.map((it) => destino(it, contadores)) })),
  ];
  const porHref = new Map(grupos.flatMap((g) => g.items).map((d) => [d.href, d] as const));
  const de = (href: string): DestinoMarco[] => { const d = porHref.get(href); return d ? [d] : []; };
  // Lo de todos los días: el riel (escritorio) y el dock (móvil, cuatro + «Más»).
  const rail = [resumen, ...de('/admin/tu-turno'), ...de('/admin/flotas'), ...de('/admin/mapa-prospectos'), ...de('/admin/salud-sistema')];
  const dock = [resumen, ...de('/admin/tu-turno'), ...de('/admin/flotas'), ...de('/admin/mapa-prospectos')];
  const menuCuenta: DestinoMarco[] = FUERA_DEL_MENU.map((f) => ({ href: f.href, nombre: f.nombre, icono: icono(f.href), rutas: [f.href] }));

  // El buscador: cada entrada, cada pestaña («Entrada · Pestaña») y las pantallas fuera del menú, con sus alias.
  const buscables: Buscable[] = [];
  const vistos = new Set<string>();
  const agregar = (href: string, nombre: string, ic: NombreIcono, alias: readonly string[] = []) => {
    if (vistos.has(href)) return;
    vistos.add(href);
    buscables.push({ href, nombre, tipo: 'Pantalla', icono: ic, busca: normalizar([nombre, ...alias, ...(ALIAS_BUSQUEDA[href] ?? [])].join(' ')) });
  };
  agregar('/admin', 'Resumen', 'home', ['inicio', 'centro de mando']);
  for (const it of [COPILOTO, BANDEJA, ...SECCIONES.flatMap((s) => s.items)]) {
    agregar(it.href, it.nombre, icono(it.href), (it.pestanas ?? []).filter((p) => p.href === it.href).map((p) => p.nombre));
    for (const p of it.pestanas ?? []) agregar(p.href, `${it.nombre} · ${p.nombre}`, icono(it.href));
  }
  for (const f of FUERA_DEL_MENU) agregar(f.href, f.nombre, icono(f.href), f.alias ?? []);

  return { inicio: '/admin', grupos, rail, dock, menuCuenta, preguntale: COPILOTO.href, buscables };
}
