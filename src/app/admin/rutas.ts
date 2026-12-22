import {
  type LayoutGrid, Sparkles, Inbox, Truck, Cpu, Receipt, TrendingUp, Users, UsersRound, HeartPulse, Bell, UserRound, Brain, Landmark, BadgeDollarSign,
  WalletCards, MapPinned,
} from 'lucide-react';

/**
 * El mapa de navegación de /admin — plano, SIN 'use client', a propósito:
 * lo consumen tanto Client Components (el buscador del marco)
 * como Server Components (`marco/menu-admin.ts`).
 * Importar una constante desde un archivo 'use client' hacia un Server
 * Component no funciona (`TODAS_LAS_RUTAS.map is not a function` —
 * Next.js la sustituye por una referencia de cliente, no el arreglo real);
 * un módulo plano no tiene ese problema, se ejecuta igual en ambos lados.
 */
export type Pestana = {
  href: string; nombre: string;
  /** Número a la derecha de la pestaña (`null` = sin dato, nunca 0 inventado). Lo llena `requiereAccion()` en fases siguientes. */
  conteo?: number | null;
  /** El conteo pide acción. */
  atencion?: boolean;
};
/** Una ENTRADA del sidebar. `pestanas`: las páginas hermanas del grupo (cada una conserva su ruta y sus enlaces); la barra de pestañas
 *  `PestanasHub` (vía `pestanas-admin.tsx`) las pinta bajo el encabezado de cualquiera de ellas y el sidebar marca la entrada como activa en todas. */
export type Item = { href: string; nombre: string; Icono: typeof LayoutGrid; pestanas?: readonly Pestana[] };

// MENÚ DE /admin (rediseño del 21-dic-2026, propuesta cerrada §3): Resumen, Copiloto y Bandeja a primer nivel y seis secciones por TAREA
// (Ventas, Clientes, Dinero, Compañía de agentes, Sistema; Resumen/Copiloto/Bandeja van sueltos). Nada se pierde: cada pantalla sigue siendo
// una ruta propia (cuando no es entrada, es pestaña de una entrada) y todas siguen en ⌘K. Desarrollo, Código y la infraestructura de WhatsApp
// (exponían el repositorio y a sus autores) se borraron el 21-dic-2026.
/** «Pregúntale» de la consola: vive en el ícono de la barra, en el riel y en el menú de la cuenta (el prototipo no lo pone en la píldora). */
export const COPILOTO: Item = { href: '/admin/copiloto', nombre: 'Pregúntale', Icono: Sparkles };

/** Lo que espera al dueño. Aprobaciones lleva el conteo vivo (ver `conteos-pestanas.ts`). */
export const BANDEJA: Item = { href: '/admin/aprobaciones', nombre: 'Aprobaciones', Icono: Inbox, pestanas: [
  { href: '/admin/aprobaciones', nombre: 'Aprobaciones' },
  { href: '/admin/escalaciones', nombre: 'Escalaciones' },
  { href: '/admin/soporte', nombre: 'Soporte' },
] };

export const NEGOCIO: Item[] = [
  { href: '/admin/flotas', nombre: 'Flotas', Icono: Truck },
  BANDEJA,
  { href: '/admin/facturas', nombre: 'Facturas', Icono: Receipt, pestanas: [
    { href: '/admin/facturas', nombre: 'Facturas' },
    { href: '/admin/cobranza', nombre: 'Cobranza' },
    { href: '/admin/costos-facturacion', nombre: 'Planes y cobro' },
  ] },
];

/** El mapa y el cerebro son la misma dirección con dos vistas (los correos a vendedores enlazan a ella): el mapa se abre con `?vista=mapa`. */
export const HREF_MAPA = '/admin/mapa-prospectos?vista=mapa';
export const VENTAS: Item[] = [
  { href: HREF_MAPA, nombre: 'Mapa de prospectos', Icono: MapPinned },
  { href: '/admin/mapa-prospectos', nombre: 'Cerebro de ventas', Icono: Brain },
  { href: '/admin/vendedores', nombre: 'Vendedores', Icono: UsersRound },
  { href: '/admin/back-office/comisiones', nombre: 'Comisiones', Icono: BadgeDollarSign },
];

export const FINANZAS: Item[] = [
  { href: '/admin/back-office/contabilidad', nombre: 'Contabilidad', Icono: Landmark, pestanas: [
    { href: '/admin/back-office/contabilidad', nombre: 'Contabilidad' },
    { href: '/admin/back-office/entidad', nombre: 'Datos fiscales' },
  ] },
  { href: '/admin/back-office/gastos', nombre: 'Gastos', Icono: WalletCards, pestanas: [
    { href: '/admin/back-office/gastos', nombre: 'Gastos' },
    { href: '/admin/back-office/contratistas', nombre: 'Contratistas' },
  ] },
  { href: '/admin/back-office', nombre: 'Reportes', Icono: TrendingUp, pestanas: [
    { href: '/admin/back-office/cierre', nombre: 'Cierre mensual' },
    { href: '/admin/back-office', nombre: 'Actualización a inversionistas' },
    { href: '/admin/crecimiento', nombre: 'Adquisición de clientes' },
  ] },
];

export const SISTEMA: Item[] = [
  { href: '/admin/consumo', nombre: 'Costo de IA', Icono: Cpu },
  { href: '/admin/salud-sistema', nombre: 'Salud', Icono: HeartPulse, pestanas: [
    { href: '/admin/salud-sistema', nombre: 'Estado' },
    { href: '/admin/crons', nombre: 'Relojes' },
    { href: '/admin/agentes', nombre: 'Agentes' },
    { href: '/admin/corridas', nombre: 'Corridas' },
    { href: '/admin/integraciones', nombre: 'Conexiones' },
    { href: '/admin/compliance', nombre: 'Privacidad' },
    { href: '/admin/bitacora', nombre: 'Bitácora' },
  ] },
];

/** Los cuatro grupos del back-office en el prototipo (auditoría 22 (b)): doce pantallas. */
export const SECCIONES: Array<{ titulo: string; items: Item[] }> = [
  { titulo: 'Negocio', items: NEGOCIO },
  { titulo: 'Ventas', items: VENTAS },
  { titulo: 'Finanzas', items: FINANZAS },
  { titulo: 'Sistema', items: SISTEMA },
];

/** Pantallas que viven FUERA de los grupos, lista cerrada: la campana y el menú de la cuenta. */
export const FUERA_DEL_MENU: ReadonlyArray<{ href: string; nombre: string; Icono: typeof LayoutGrid; alias?: readonly string[] }> = [
  { href: '/admin/notificaciones', nombre: 'Avisos', Icono: Bell, alias: ['notificaciones', 'campana', 'pendientes'] },
  { href: '/admin/mi-perfil', nombre: 'Mi perfil', Icono: UserRound, alias: ['avatar', 'cuenta', 'contraseña'] },
  { href: '/admin/equipo', nombre: 'Equipo', Icono: Users },
];

/**
 * Pantallas RETIRADAS o fusionadas por el rediseño (auditoría 20 §2d y 22 (a), 21-dic-2026): su dirección se conserva y redirige, así que ni el
 * menú ni ⌘K las ofrecen. Lista cerrada.
 */
export const RETIRADAS_ADMIN: readonly string[] = [
  '/admin', '/admin/elegir-flota', '/admin/conversaciones', '/admin/marketing', '/admin/back-office/contratos', '/admin/evals', '/admin/qa',
  '/admin/trust-safety', '/admin/mcp-clientes',
];

/** Pantallas VIVAS solo por URL (auditoría 22, 21-dic-2026): abren y funcionan, pero ni el menú ni ⌘K las ofrecen. Lista cerrada. */
export const OCULTAS_ADMIN: readonly string[] = ['/admin/tu-turno'];

const ENTRADAS: Item[] = [COPILOTO, ...SECCIONES.flatMap((s) => s.items)];
const coincide = (pathname: string, href: string): boolean => pathname === href || pathname.startsWith(`${href}/`);
/** La entrada del sidebar a la que pertenece una ruta (por la ruta de la entrada o la de cualquiera de sus pestañas; las rutas con
 *  parámetro, p. ej. `/admin/flotas/<id>`, cuentan por prefijo). `null` si no es de ninguna (Inicio…); las de `FUERA_DEL_MENU` (Avisos, Mi perfil…) devuelven una entrada sin pestañas. */
export function entradaDeRuta(pathname: string): Item | null {
  // La entrada cuyo href (o el de una de sus pestañas) coincide con MÁS especificidad gana: `/admin/back-office/contratistas` es la entrada
  // «Contratistas» y no la de «Back-office», que también la cubre por prefijo.
  let mejor: Item | null = null;
  let largo = -1;
  for (const it of ENTRADAS) {
    for (const h of [it.href, ...(it.pestanas ?? []).map((p) => p.href)]) {
      if (coincide(pathname, h) && h.length > largo) { mejor = it; largo = h.length; }
    }
  }
  if (mejor) return mejor;
  // Las pantallas fuera del menú (Avisos, Mi perfil, Ver como…) también dan nombre a la cabecera; no son de ninguna sección ni llevan pestañas.
  const fuera = FUERA_DEL_MENU.find((f) => coincide(pathname, f.href));
  if (fuera) return { href: fuera.href, nombre: fuera.nombre, Icono: fuera.Icono };
  return null;
}

/** La pestaña activa de una entrada para una ruta: la de href más largo que coincide (así `/admin/qa/<id>` es «Pruebas reales»). */
export function pestanaActiva(item: Item, pathname: string): Pestana | null {
  const candidatas = (item.pestanas ?? []).filter((p) => coincide(pathname, p.href));
  return candidatas.sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}

/** Palabras con las que la gente busca una pantalla y que NO están en su nombre (⌘K las encuentra: «kill switch» → Agentes). Por `href`. */
export const ALIAS_BUSQUEDA: Readonly<Record<string, readonly string[]>> = {
  '/admin/copiloto': ['copiloto', 'preguntar'],
  '/admin/agentes': ['kill switch', 'apagar', 'encender', 'interruptor', 'palanca'],
  '/admin/compliance': ['arco', 'privacidad', 'datos personales'],
  '/admin/bitacora': ['auditoría', 'auditoria', 'registro', 'quién hizo', 'historial'],
  '/admin/consumo': ['techo', 'tope', 'presupuesto de ia', 'gasto de ia', 'modelos', 'ocr', 'cuadre'],
  '/admin/equipo': ['invitar', 'invitación', 'alta de usuario', 'nuevo usuario', 'nuevo acceso'],
  '/admin/corridas': ['traza', 'trazas', 'corrida'],
  '/admin/salud-sistema': ['latidos', 'alertas', 'estado del sistema'],
  '/admin/mapa-prospectos': ['cerebro', 'prospectos'],
  '/admin/flotas': ['flotas', 'clientes', 'alta de flota', 'elegir flota', 'ver como', 'inicio'],
  '/admin/back-office': ['back office', 'backoffice', 'administracion', 'finanzas', 'tablero', 'inversionistas'],
  '/admin/back-office/cierre': ['cierre', 'cierre de mes', 'update a inversionistas', 'reporte mensual'],
  '/admin/back-office/contabilidad': ['sat', 'diot', 'iva', 'impuestos', 'calendario fiscal', 'poliza', 'balanza'],
  '/admin/back-office/gastos': ['proveedores', 'gastos de likida', 'comprobantes'],
  '/admin/back-office/comisiones': ['comision', 'clawback', 'pago a vendedores', 'honorarios'],
  '/admin/back-office/contratistas': ['nomina', 'honorarios', 'contratistas'],
};

/** Una ruta de la lista plana: lo que busca ⌘K. `alias` = otras palabras que la encuentran. */
export type RutaPlana = { href: string; nombre: string; Icono: typeof LayoutGrid; alias?: readonly string[] };

/** Lista plana de todas las rutas (no cites el conteo) — la usa `command-palette.tsx` (⌘K). Una ENTRADA aparece con su nombre; cada
 *  pestaña con el de «Entrada · Pestaña» (así «Agentes · OCR» se encuentra por «ocr»). La primera pestaña comparte `href` con su entrada,
 *  así que no se repite: su nombre pasa a ser alias de la entrada («Reportes» se encuentra por «inversionistas»). Las tres pantallas fuera del
 *  menú también están. Una `href` aparece UNA sola vez (es la llave de la lista del buscador). */
export function todasLasRutas(traducir?: (nombre: string) => string): RutaPlana[] {
  // Con `traducir` (otro idioma) los nombres salen traducidos y los nombres en español pasan a alias: «bandeja» sigue encontrando Inbox.
  const nom = (n: string) => (traducir ? traducir(n) : n);
  const conEspanol = (n: string): string[] => (traducir && traducir(n) !== n ? [n] : []);
  return [
    ...ENTRADAS.flatMap((it): RutaPlana[] => {
      const primera = (it.pestanas ?? []).find((p) => p.href === it.href);
      const entrada: RutaPlana = {
        href: it.href, nombre: nom(it.nombre), Icono: it.Icono,
        alias: [
          ...conEspanol(it.nombre),
          ...(primera && primera.nombre !== it.nombre ? [nom(primera.nombre), ...conEspanol(primera.nombre)] : []),
          ...(ALIAS_BUSQUEDA[it.href] ?? []),
        ],
      };
      const resto = (it.pestanas ?? []).filter((p) => p.href !== it.href)
        .map((p): RutaPlana => ({
          href: p.href, nombre: `${nom(it.nombre)} · ${nom(p.nombre)}`, Icono: it.Icono,
          alias: [...(traducir ? [`${it.nombre} · ${p.nombre}`] : []), ...(ALIAS_BUSQUEDA[p.href] ?? [])],
        }));
      return [entrada, ...resto];
    }),
    ...FUERA_DEL_MENU.map((f): RutaPlana => ({ href: f.href, nombre: nom(f.nombre), Icono: f.Icono, alias: [...conEspanol(f.nombre), ...(f.alias ?? []), ...(ALIAS_BUSQUEDA[f.href] ?? [])] })),
  ];
}
export const TODAS_LAS_RUTAS: RutaPlana[] = todasLasRutas();

/** Minúsculas y sin acentos, para que «bitacora» encuentre «Bitácora» en ⌘K. */
export const planoBusqueda = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** ¿La consulta (ya en `planoBusqueda`) encuentra esta fila de ⌘K por su nombre o por alguno de sus alias? */
export function coincideBusqueda(etiqueta: string, alias: readonly string[] | undefined, consultaPlana: string): boolean {
  return planoBusqueda(etiqueta).includes(consultaPlana) || (alias ?? []).some((a) => planoBusqueda(a).includes(consultaPlana));
}
