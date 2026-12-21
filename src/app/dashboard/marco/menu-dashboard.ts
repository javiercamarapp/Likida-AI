import { ENTRADAS_DASHBOARD, type Entrada, type Item } from '../rutas';
import { entradaParaRol, rutasDePestana } from '../shell/menu-por-perfil';
import { paletaDelDashboard } from '../shell/paleta-datos';
import { moduloProximamenteDeRuta, rutaProximamente, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import type { Buscable, DestinoMarco, GrupoMarco } from '@/app/ui-proto/marco/tipos';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ DEL PROTOTIPO PARA /dashboard (datos puros). Toma las MISMAS entradas que gatean las páginas (`entradaParaRol`, que aplica
// `puedeVerRuta` por pestaña y el «Próximamente» por flota) y las acomoda en los grupos del prototipo:
//   Inicio (Resumen, Agentes) · Operación (Liquidaciones, Peajes, Carta Porte, Viajes, Viajes en vivo) · Cuenta (Conexiones, Equipo).
// Lo que el rol ve y el prototipo no dibuja (Servicio al cliente, Apoyo a conductores, Facturación, SAT…) se agrega al final de su
// grupo, como hace el prototipo con las pantallas nuevas («para que nunca falte nada»), hasta que la fusión de páginas lo absorba
// (auditoría 20). Mismo sufijo `?tenant/?vista/?rol` en cada enlace.
// «Agentes» todavía no tiene pantalla propia (abrirla pide tocar `visibilidad.ts`): lleva a la tarjeta «Tus agentes» del Inicio.
// ═══════════════════════════════════════════════════════════════════════════

const ICONO: Record<string, NombreIcono> = {
  resumen: 'home', contador: 'home', chat: 'chat', liquidacion: 'receipt', peajes: 'toll', 'carta-porte': 'doc', viajes: 'truck',
  'servicio-cliente': 'phone', comunicacion: 'wa', comprobantes: 'invoice', equipo: 'user', clientes: 'building', facturacion: 'invoice',
  margen: 'chartbar', sat: 'coins', 'puesta-en-marcha': 'list', configuracion: 'settings', conexiones: 'plug', usuarios: 'users',
  legal: 'shield', notificaciones: 'bell', 'mi-perfil': 'shield', plan: 'wallet', ayuda: 'help',
};

/** Nombre corto del prototipo para la entrada (el resto conserva el suyo). */
const NOMBRE_PROTO: Record<string, string> = {
  liquidacion: 'Liquidaciones', peajes: 'Peajes', 'carta-porte': 'Carta Porte', usuarios: 'Equipo y usuarios', conexiones: 'Conexiones',
};

export const HREF_VIVO = '/dashboard/viajes-en-vivo';
export const HREF_REGISTRO = '/dashboard/viajes';
/** Mientras no exista /dashboard/agentes: la tarjeta «Tus agentes» del Inicio. */
export const ANCLA_AGENTES = 'tus-agentes';
const CLAVES_AGENTE = ['liquidacion', 'peajes', 'carta-porte', 'servicio-cliente', 'comunicacion', 'comprobantes'];

export interface MenuDashboardProto {
  inicio: string;
  grupos: GrupoMarco[];
  rail: DestinoMarco[];
  dock: DestinoMarco[];
  menuCuenta: DestinoMarco[];
  preguntale: string | null;
  buscables: Buscable[];
}

const conSufijo = (href: string, sufijo: string) => {
  if (!sufijo) return href;
  const [ruta, hash] = href.split('#');
  return `${ruta}${sufijo}${hash ? `#${hash}` : ''}`;
};

function contadorDe(insignias: Record<string, string> | undefined, href: string): number | null {
  const v = insignias?.[href];
  return v && /^\d+$/.test(v) ? Number(v) : null;
}

/**
 * El menú del prototipo para un rol (el que FILTRA: el previsualizado si el real es superadmin) y un perfil de flota.
 * `superadmin` (el rol REAL) agrega el grupo «Likida» con el back-office.
 */
export function menuDashboardProto({ rol, perfil = null, proximos = [], sufijo = '', insignias, superadmin = false }: {
  rol: string; perfil?: PerfilTenant | null; proximos?: readonly AgenteCliente[]; sufijo?: string;
  insignias?: Record<string, string>; superadmin?: boolean;
}): MenuDashboardProto {
  const visibles = new Map<string, { e: Entrada; it: Item }>();
  for (const e of ENTRADAS_DASHBOARD) {
    const it = entradaParaRol(e, rol, perfil, proximos);
    if (it) visibles.set(e.clave, { e, it });
  }

  const destino = (clave: string, opciones: { nombre?: string; href?: string; sub?: string; icono?: NombreIcono } = {}): DestinoMarco | null => {
    const v = visibles.get(clave);
    if (!v) return null;
    const base = opciones.href ?? v.it.href;
    const modulo = perfil ? moduloProximamenteDeRuta(perfil, base) : null;
    const rutas = (v.it.pestanas ?? []).flatMap(rutasDePestana);
    return {
      href: conSufijo(modulo ? rutaProximamente(modulo) : base, sufijo),
      nombre: opciones.nombre ?? NOMBRE_PROTO[clave] ?? v.e.nombre,
      icono: opciones.icono ?? ICONO[clave] ?? 'box',
      rutas: opciones.href ? [opciones.href] : rutas,
      ...(opciones.sub ? { sub: opciones.sub } : {}),
      contador: contadorDe(insignias, v.it.href),
      ...(v.it.proximamente ? { proximamente: true } : {}),
      ancla: v.it.href.replace(/^\/dashboard\/?/, '').replace(/\//g, '-') || 'resumen',
    };
  };
  const pestanaVisible = (clave: string, href: string) => (visibles.get(clave)?.it.pestanas ?? []).some((t) => t.href === href);

  // Inicio: el Resumen de cada quien (el contador aterriza en su panel, que para él ES el Resumen).
  const resumen = destino('resumen', { nombre: 'Resumen', sub: 'Lo que pasa hoy en tu flota' }) ?? destino('contador', { nombre: 'Resumen', icono: 'home', sub: 'Lo que pasa hoy en tu flota' });
  const hayAgentes = CLAVES_AGENTE.some((c) => visibles.has(c));
  const agentes: DestinoMarco | null = resumen && hayAgentes && visibles.has('resumen')
    ? { href: conSufijo(`/dashboard#${ANCLA_AGENTES}`, sufijo), nombre: 'Agentes', icono: 'agent', rutas: [], ancla: 'agentes' }
    : null;

  const viajes = pestanaVisible('viajes', HREF_REGISTRO) ? destino('viajes', { href: HREF_REGISTRO, nombre: 'Viajes' }) : destino('viajes', { nombre: 'Viajes' });
  // Viajes: el registro; la ruta de entrada (Despacho, Sin viaje) también la enciende.
  if (viajes) viajes.rutas = (visibles.get('viajes')?.it.pestanas ?? []).flatMap(rutasDePestana).filter((h) => h !== HREF_VIVO);
  const vivo = pestanaVisible('viajes', HREF_VIVO) ? destino('viajes', { href: HREF_VIVO, nombre: 'Viajes en vivo', icono: 'live' }) : null;

  const limpia = (xs: Array<DestinoMarco | null>) => xs.filter((x): x is DestinoMarco => x !== null);
  const liquidaciones = destino('liquidacion');
  const conexiones = destino('conexiones');
  const grupos: GrupoMarco[] = [
    { id: 'inicio', titulo: 'Inicio', items: limpia([resumen, agentes]) },
    {
      id: 'operacion', titulo: 'Operación', items: limpia([
        liquidaciones, destino('peajes'), destino('carta-porte'), viajes, vivo,
        destino('servicio-cliente'), destino('comunicacion'), destino('comprobantes'), destino('equipo'), destino('clientes'),
        destino('facturacion'), destino('margen'), destino('sat'),
      ]),
    },
    { id: 'cuenta', titulo: 'Cuenta', items: limpia([conexiones, destino('usuarios'), destino('puesta-en-marcha'), destino('configuracion'), destino('legal')]) },
  ];
  if (superadmin) {
    grupos.push({
      id: 'likida', titulo: 'Likida', items: [
        { href: '/admin', nombre: 'Back-office', icono: 'building', rutas: [] },
        { href: '/admin/flotas', nombre: 'Flotas', icono: 'truck', rutas: [] },
        { href: '/admin/mapa-prospectos', nombre: 'Cerebro de ventas', icono: 'brain', rutas: [] },
        { href: '/admin/elegir-flota', nombre: 'Ver otra flota', icono: 'eye', rutas: [] },
      ],
    });
  }

  const chat = destino('chat', { nombre: 'Pregúntale', icono: 'chat' });
  const menuCuenta = limpia([
    destino('mi-perfil', { nombre: 'Mi perfil y seguridad' }), destino('usuarios', { nombre: 'Equipo y usuarios' }),
    destino('ayuda', { nombre: 'Soporte' }), chat, destino('plan'),
  ]);

  // El buscador: la MISMA lista que vigilan las pruebas de rol y perfil (`paletaDelDashboard`: cada pantalla que el rol abre, como
  // «Entrada · Pestaña», con sus alias), menos lo que esta flota tiene en «Próximamente». El ícono es el de su entrada.
  const claveDe = new Map<string, string>();
  const enEspera = new Set<string>();
  for (const { e, it } of visibles.values()) {
    for (const t of it.pestanas ?? []) for (const s of [t, ...(t.incluye ?? [])]) {
      if (!claveDe.has(s.href)) claveDe.set(s.href, e.clave);
      if (it.proximamente) enEspera.add(s.href);
    }
  }
  const buscables: Buscable[] = paletaDelDashboard(rol, perfil)
    .filter((d) => !enEspera.has(d.href))
    .map((d) => ({ href: conSufijo(d.href, sufijo), nombre: d.etiqueta, tipo: 'Pantalla', icono: ICONO[claveDe.get(d.href) ?? ''] ?? 'box', busca: d.busca }));

  return {
    inicio: resumen?.href ?? conSufijo('/dashboard', sufijo),
    grupos: grupos.filter((g) => g.items.length > 0),
    rail: limpia([resumen, agentes, liquidaciones, vivo, conexiones]).filter((d) => !d.proximamente),
    dock: limpia([resumen, agentes, liquidaciones, vivo]).filter((d) => !d.proximamente),
    menuCuenta,
    preguntale: chat && !chat.proximamente ? chat.href : null,
    buscables,
  };
}
