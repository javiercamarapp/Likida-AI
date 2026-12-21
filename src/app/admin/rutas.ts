import {
  LayoutGrid, Sparkles, Bot, BadgeCheck, Inbox, Truck, Cpu, Receipt, TrendingUp,
  ShieldCheck, Users, UsersRound, HeartPulse, LifeBuoy, Bell, UserRound, Eye, Brain, Landmark, Handshake, BadgeDollarSign, WalletCards, Workflow,
} from 'lucide-react';

/**
 * El mapa de navegación de /admin — plano, SIN 'use client', a propósito:
 * lo consumen tanto Client Components (`sidebar-nav.tsx`,
 * `command-palette.tsx`) como Server Components (`sidebar-nav-iconos.tsx`).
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
// una ruta propia (cuando no es entrada, es pestaña de una entrada) y todas siguen en ⌘K salvo las retiradas a propósito (`RETIRADAS_DEL_MENU`).
/** El Copiloto es entrada de PRIMER NIVEL: va justo debajo de «Resumen», fuera de las secciones (decisión del dueño, 11-nov-2026). Es la puerta que
 *  sustituye recorrer pantallas. Lo pintan el sidebar y la hoja «Más» del móvil tras el Resumen; ⌘K lo lista en `todasLasRutas`. */
export const COPILOTO: Item = { href: '/admin/copiloto', nombre: 'Copiloto', Icono: Sparkles };

/** Bandeja: lo que espera al dueño (primer nivel, tras el Copiloto). Su `href` es «Tu turno»; Aprobaciones lleva el conteo vivo (ver `conteos-pestanas.ts`).
 *  Las escalaciones de clientes pasaron a «Soporte y escalaciones» (Clientes). */
export const BANDEJA: Item = { href: '/admin/tu-turno', nombre: 'Bandeja', Icono: Inbox, pestanas: [
  { href: '/admin/tu-turno', nombre: 'Tu turno' },
  { href: '/admin/aprobaciones', nombre: 'Aprobaciones' },
] };

export const VENTAS: Item[] = [
  // Cerebro de ventas: entrada PROPIA y visible (15-nov-2026). El mapa de prospectos es la misma pantalla.
  { href: '/admin/mapa-prospectos', nombre: 'Cerebro de ventas', Icono: Brain },
  { href: '/admin/vendedores', nombre: 'Vendedores', Icono: UsersRound },
  { href: '/admin/back-office/comisiones', nombre: 'Comisiones', Icono: BadgeDollarSign },
];

export const CLIENTES: Item[] = [
  // Flotas: lista y ficha 360 (`/admin/flotas/[id]`); sin pestañas. «Nuevo acceso» vive en Equipo.
  { href: '/admin/flotas', nombre: 'Flotas', Icono: Truck },
  { href: '/admin/soporte', nombre: 'Soporte y escalaciones', Icono: LifeBuoy, pestanas: [
    { href: '/admin/soporte', nombre: 'Soporte' },
    { href: '/admin/escalaciones', nombre: 'Escalaciones' },
  ] },
  { href: '/admin/equipo', nombre: 'Equipo', Icono: Users, pestanas: [
    { href: '/admin/equipo', nombre: 'Personas' },
    // La URL no cambia (enlaces entrantes y correos ya enviados); solo cambia dónde cuelga.
    { href: '/admin/usuarios/nuevo', nombre: 'Nuevo acceso' },
  ] },
];

export const DINERO: Item[] = [
  { href: '/admin/cobranza', nombre: 'Facturación', Icono: Receipt, pestanas: [
    { href: '/admin/cobranza', nombre: 'Cobranza' },
    { href: '/admin/costos-facturacion', nombre: 'Planes y cobro' },
    { href: '/admin/facturas', nombre: 'Facturas' },
  ] },
  { href: '/admin/back-office/contabilidad', nombre: 'Contabilidad', Icono: Landmark },
  // Contratistas (nómina y honorarios) es el otro gasto de la compañía: pestaña de Gastos.
  { href: '/admin/back-office/gastos', nombre: 'Gastos', Icono: WalletCards, pestanas: [
    { href: '/admin/back-office/gastos', nombre: 'Gastos' },
    { href: '/admin/back-office/contratistas', nombre: 'Contratistas' },
  ] },
  { href: '/admin/back-office/contratos', nombre: 'Contratos', Icono: Handshake },
  // Reportes se construye uniendo el Tablero y el Cierre mensual del back-office con Crecimiento (adquisición y estudio).
  { href: '/admin/back-office', nombre: 'Reportes', Icono: TrendingUp, pestanas: [
    { href: '/admin/back-office', nombre: 'Tablero' },
    { href: '/admin/back-office/cierre', nombre: 'Cierre mensual' },
    { href: '/admin/crecimiento', nombre: 'Adquisición' },
    { href: '/admin/marketing', nombre: 'Estudio' },
  ] },
];

/** «Compañía de agentes»: el catálogo con su estado real, sus corridas y su calidad (los interruptores viven en el panel de Agentes). */
export const COMPANIA: Item[] = [
  { href: '/admin/agentes', nombre: 'Agentes', Icono: Bot, pestanas: [
    { href: '/admin/agentes', nombre: 'Panel' },
    { href: '/admin/agente-ocr', nombre: 'OCR' },
    { href: '/admin/agente-cuadre', nombre: 'Cuadre' },
    { href: '/admin/agente-whatsapp', nombre: 'WhatsApp' },
    { href: '/admin/conversaciones', nombre: 'Conversaciones' },
    { href: '/admin/model-ops', nombre: 'Modelos' },
  ] },
  { href: '/admin/corridas', nombre: 'Corridas', Icono: Workflow },
  { href: '/admin/evals', nombre: 'Calidad', Icono: BadgeCheck, pestanas: [
    { href: '/admin/evals', nombre: 'Exámenes' },
    { href: '/admin/qa', nombre: 'Pruebas reales' },
    { href: '/admin/calidad-evals', nombre: 'Resumen' },
  ] },
];

export const SISTEMA: Item[] = [
  { href: '/admin/consumo', nombre: 'Consumo de IA', Icono: Cpu, pestanas: [
    { href: '/admin/consumo', nombre: 'Consumo' },
    { href: '/admin/techo-ia', nombre: 'Techos' },
  ] },
  // Los correos de alerta aterrizan en `/admin/salud-sistema` (Estado): esa URL no cambia. `/admin/corridas/<id>` cuelga de «Corridas» (Compañía de agentes).
  { href: '/admin/salud-sistema', nombre: 'Salud', Icono: HeartPulse, pestanas: [
    { href: '/admin/salud-sistema', nombre: 'Estado' },
    { href: '/admin/crons', nombre: 'Relojes' },
    { href: '/admin/observabilidad', nombre: 'Observabilidad' },
    { href: '/admin/capacidad-forecast', nombre: 'Capacidad' },
    { href: '/admin/integraciones', nombre: 'Integraciones' },
  ] },
  { href: '/admin/compliance', nombre: 'Seguridad y datos', Icono: ShieldCheck, pestanas: [
    { href: '/admin/compliance', nombre: 'Compliance y datos' },
    { href: '/admin/trust-safety', nombre: 'Trust & Safety' },
    { href: '/admin/mcp-clientes', nombre: 'Clientes MCP' },
    { href: '/admin/bitacora', nombre: 'Bitácora' },
  ] },
];

/** Las secciones CON su rótulo — el MISMO agrupamiento y los MISMOS títulos que pintan la barra superior y la hoja «Más», exportados
 *  para que el grid de accesos del Inicio y el rótulo de área de cada pantalla (`areaDeRutaAdmin`) se generen DESDE este mapa. */
export const SECCIONES: Array<{ titulo: string; items: Item[] }> = [
  { titulo: 'Ventas', items: VENTAS },
  { titulo: 'Clientes', items: CLIENTES },
  { titulo: 'Dinero', items: DINERO },
  { titulo: 'Compañía de agentes', items: COMPANIA },
  { titulo: 'Sistema', items: SISTEMA },
];

/** Retiradas del producto visible (propuesta cerrada §4): exponen el repo y a sus autores o son infraestructura interna. Las páginas siguen vivas
 *  por URL (solo las abre el superadmin) hasta que se borren en su propia ronda; NO están en el menú ni en ⌘K. */
export const RETIRADAS_DEL_MENU: readonly string[] = ['/admin/dev', '/admin/actividad-codigo', '/admin/whatsapp-infra'];

/** Pantallas que viven FUERA del menú, lista cerrada: la campana, el avatar y el «ver como». Todo `page.tsx` bajo `/admin` está en
 *  `SECCIONES`, aquí, o es un stub 308 (guarda `admin_paginas_en_menu`). Aparecen en ⌘K. */
export const FUERA_DEL_MENU: ReadonlyArray<{ href: string; nombre: string; Icono: typeof LayoutGrid; alias?: readonly string[] }> = [
  { href: '/admin/notificaciones', nombre: 'Avisos', Icono: Bell, alias: ['notificaciones', 'campana', 'pendientes'] },
  { href: '/admin/mi-perfil', nombre: 'Mi perfil', Icono: UserRound, alias: ['avatar', 'cuenta', 'contraseña'] },
  { href: '/admin/elegir-flota', nombre: 'Ver como una flota', Icono: Eye, alias: ['elegir flota', 'ver como'] },
];

const ENTRADAS: Item[] = [COPILOTO, BANDEJA, ...SECCIONES.flatMap((s) => s.items)];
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
  '/admin/agentes': ['kill switch', 'apagar', 'encender', 'interruptor', 'palanca'],
  '/admin/compliance': ['arco', 'privacidad', 'datos personales'],
  '/admin/bitacora': ['auditoría', 'auditoria', 'registro', 'quién hizo', 'historial'],
  '/admin/techo-ia': ['techo', 'tope', 'presupuesto de ia'],
  '/admin/usuarios/nuevo': ['invitar', 'invitación', 'alta de usuario', 'nuevo usuario'],
  '/admin/corridas': ['traza', 'trazas', 'corrida'],
  '/admin/salud-sistema': ['latidos', 'alertas', 'estado del sistema'],
  '/admin/mapa-prospectos': ['cerebro', 'prospectos', 'mapa', 'mapa de prospectos'],
  '/admin/tu-turno': ['turno', 'pendientes'],
  '/admin/flotas': ['flotas', 'clientes', 'alta de flota'],
  '/admin/back-office': ['back office', 'backoffice', 'administracion', 'finanzas'],
  '/admin/back-office/cierre': ['cierre', 'cierre de mes', 'update a inversionistas', 'reporte mensual'],
  '/admin/back-office/contabilidad': ['sat', 'diot', 'iva', 'impuestos', 'calendario fiscal', 'poliza', 'balanza'],
  '/admin/back-office/gastos': ['proveedores', 'gastos de likida', 'comprobantes'],
  '/admin/back-office/comisiones': ['comision', 'clawback', 'pago a vendedores', 'honorarios'],
  '/admin/back-office/contratos': ['vencimientos', 'renovaciones', 'dominios', 'suscripciones', 'legal'],
  '/admin/back-office/contratistas': ['nomina', 'honorarios', 'contratistas'],
};

/** Una ruta de la lista plana: lo que busca ⌘K. `alias` = otras palabras que la encuentran. */
export type RutaPlana = { href: string; nombre: string; Icono: typeof LayoutGrid; alias?: readonly string[] };

/** Lista plana de todas las rutas (no cites el conteo) — la usa `command-palette.tsx` (⌘K). Una ENTRADA aparece con su nombre; cada
 *  pestaña con el de «Entrada · Pestaña» (así «Agentes · OCR» se encuentra por «ocr»). La primera pestaña comparte `href` con su entrada,
 *  así que no se repite: su nombre pasa a ser alias de la entrada («Bandeja» se encuentra por «tu turno»). Las tres pantallas fuera del
 *  menú también están. Una `href` aparece UNA sola vez (es la llave de la lista del buscador). */
export function todasLasRutas(traducir?: (nombre: string) => string): RutaPlana[] {
  // Con `traducir` (otro idioma) los nombres salen traducidos y los nombres en español pasan a alias: «bandeja» sigue encontrando Inbox.
  const nom = (n: string) => (traducir ? traducir(n) : n);
  const conEspanol = (n: string): string[] => (traducir && traducir(n) !== n ? [n] : []);
  return [
    { href: '/admin', nombre: nom('Inicio'), Icono: LayoutGrid, alias: [...conEspanol('Inicio'), 'resumen', 'centro de mando'] },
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
    ...FUERA_DEL_MENU.map((f): RutaPlana => ({ href: f.href, nombre: nom(f.nombre), Icono: f.Icono, alias: [...conEspanol(f.nombre), ...(f.alias ?? [])] })),
  ];
}
export const TODAS_LAS_RUTAS: RutaPlana[] = todasLasRutas();

/** Minúsculas y sin acentos, para que «bitacora» encuentre «Bitácora» en ⌘K. */
export const planoBusqueda = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** ¿La consulta (ya en `planoBusqueda`) encuentra esta fila de ⌘K por su nombre o por alguno de sus alias? */
export function coincideBusqueda(etiqueta: string, alias: readonly string[] | undefined, consultaPlana: string): boolean {
  return planoBusqueda(etiqueta).includes(consultaPlana) || (alias ?? []).some((a) => planoBusqueda(a).includes(consultaPlana));
}
