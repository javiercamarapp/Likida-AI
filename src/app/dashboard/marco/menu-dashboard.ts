import { ENTRADAS_DASHBOARD, type Entrada, type Item } from '../rutas';
import { entradaParaRol, rutasDePestana, rutasQueEncienden, TITULO_OPERACION } from '../shell/menu-por-perfil';
import { paletaDelDashboard } from '../shell/paleta-datos';
import { esRolDeAgente, moduloProximamenteDeRuta, rutaProximamente, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { RUTA_DETALLE, type Buscable, type DestinoMarco, type GrupoMarco } from '@/app/ui-proto/marco/tipos';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ DEL PROTOTIPO PARA /dashboard (datos puros). Toma las MISMAS entradas que gatean las páginas (`entradaParaRol`, que aplica
// `puedeVerRuta` por pestaña y el «Próximamente» por flota) y las acomoda en los grupos del prototipo:
//   Inicio (Resumen, Agentes) · Operación (Liquidaciones, Peajes, Carta Porte, Viajes, Viajes en vivo) · Cuenta (Conexiones, Equipo).
// Servicio al cliente, Apoyo a conductores y Comprobantes se abren desde «Agentes» (y con el buscador). Un rol de agente no abre «Agentes»:
// su agente va directo en Operación. Lo personal vive en el menú de la cuenta. Mismo sufijo `?tenant/?vista/?rol` en cada enlace.
// ═══════════════════════════════════════════════════════════════════════════

const ICONO: Record<string, NombreIcono> = {
  resumen: 'home', agentes: 'agent', chat: 'chat', liquidacion: 'receipt', peajes: 'toll', 'carta-porte': 'doc', viajes: 'truck', 'viajes-en-vivo': 'live',
  'servicio-cliente': 'phone', comunicacion: 'wa', comprobantes: 'invoice', conexiones: 'plug', usuarios: 'users', 'mi-perfil': 'shield', ayuda: 'help',
};

export const HREF_VIVO = '/dashboard/viajes-en-vivo';
/** La pantalla «Agentes». */
export const HREF_AGENTES = '/dashboard/agentes';
/** Ancla de la tarjeta «Tus agentes» del Inicio. */
export const ANCLA_AGENTES = 'tus-agentes';
/** El ícono de cada agente (por su clave de ficha), igual en el menú, el Inicio y la pantalla Agentes. */
export const ICONO_AGENTE: Record<string, NombreIcono> = {
  liquidacion: 'receipt', peajes: 'toll', carta_porte: 'doc', vigia: 'phone', conductor: 'wa', comprobantes: 'invoice',
};

/** Los cinco agentes del riel, en el orden en que se trabaja. El que la flota tiene en «Próximamente» se ve apagado y sin enlace. */
const AGENTES_DEL_RIEL = ['liquidacion', 'peajes', 'carta-porte', 'servicio-cliente', 'comunicacion'] as const;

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

/** El menú del prototipo para un rol (el que FILTRA: el previsualizado si el real es superadmin) y un perfil de flota. */
export function menuDashboardProto({ rol, perfil = null, proximos = [], sufijo = '', insignias }: {
  rol: string; perfil?: PerfilTenant | null; proximos?: readonly AgenteCliente[]; sufijo?: string; insignias?: Record<string, string>;
}): MenuDashboardProto {
  const visibles = new Map<string, { e: Entrada; it: Item }>();
  for (const e of ENTRADAS_DASHBOARD) {
    const it = entradaParaRol(e, rol, perfil, proximos);
    if (it) visibles.set(e.clave, { e, it });
  }
  const rutasDe = (clave: string) => (visibles.get(clave)?.it.pestanas ?? []).flatMap(rutasQueEncienden);

  const destino = (clave: string, opciones: { nombre?: string; sub?: DestinoMarco['sub'] } = {}): DestinoMarco | null => {
    const v = visibles.get(clave);
    if (!v) return null;
    const modulo = perfil ? moduloProximamenteDeRuta(perfil, v.it.href) : null;
    return {
      href: conSufijo(modulo ? rutaProximamente(modulo) : v.it.href, sufijo),
      nombre: opciones.nombre ?? v.e.nombre,
      icono: ICONO[clave] ?? 'box',
      rutas: rutasDe(clave),
      ...(opciones.sub ? { sub: opciones.sub } : {}),
      contador: contadorDe(insignias, v.it.href),
      ...(v.it.proximamente ? { proximamente: true } : {}),
      ancla: v.it.href.replace(/^\/dashboard\/?/, '').replace(/\//g, '-') || 'resumen',
    };
  };
  const limpia = (xs: Array<DestinoMarco | null>) => xs.filter((x): x is DestinoMarco => x !== null);

  const resumen = destino('resumen', { sub: 'm.sub_inicio' });
  const agentes = destino('agentes', { sub: 'm.sub_agentes' });
  const fichas = ENTRADAS_DASHBOARD.filter((e) => e.grupo === 'agentes').map((e) => e.clave);
  // Lo que cuelga de una ficha de agente enciende «Agentes»: es de donde se abre.
  if (agentes) agentes.rutas = [HREF_AGENTES, ...fichas.flatMap(rutasDe)];
  const liquidaciones = destino('liquidacion');
  if (liquidaciones) liquidaciones.rutas = [...(liquidaciones.rutas ?? []), RUTA_DETALLE];
  const vivo = destino('viajes-en-vivo');
  const conexiones = destino('conexiones');
  const grupos: GrupoMarco[] = [
    { id: 'inicio', titulo: 'Inicio', items: limpia([resumen, agentes]) },
    {
      id: 'operacion', titulo: TITULO_OPERACION,
      items: limpia([...(esRolDeAgente(rol) ? fichas.map((c) => destino(c)) : []), liquidaciones, destino('peajes'), destino('carta-porte'), destino('viajes'), vivo]),
    },
    { id: 'cuenta', titulo: 'Cuenta', items: limpia([conexiones, destino('usuarios')]) },
  ];

  const chat = destino('chat');
  const menuCuenta = limpia([destino('mi-perfil', { nombre: 'Mi perfil y seguridad' }), destino('usuarios'), destino('ayuda'), chat]);

  // El buscador: la MISMA lista que vigilan las pruebas de rol y perfil (`paletaDelDashboard`: cada pantalla que el rol abre, como
  // «Entrada · Pestaña», con sus alias), menos lo que esta flota tiene en «Próximamente». El ícono es el de su entrada.
  const claveDe = new Map<string, string>();
  const enEspera = new Set<string>();
  for (const e of ENTRADAS_DASHBOARD) {
    const espera = Boolean(visibles.get(e.clave)?.it.proximamente);
    for (const h of e.pestanas.flatMap(rutasDePestana)) { claveDe.set(h, e.clave); if (espera) enEspera.add(h); }
  }
  const buscables: Buscable[] = paletaDelDashboard(rol, perfil)
    .filter((d) => !enEspera.has(d.href))
    .map((d) => ({ href: conSufijo(d.href, sufijo), nombre: d.etiqueta, tipo: 'Pantalla', icono: ICONO[claveDe.get(d.href) ?? ''] ?? 'box', busca: d.busca }));

  const abre = (d: DestinoMarco) => !d.proximamente;
  const primero = grupos.flatMap((g) => g.items).find(abre);
  // El dock lleva lo diario; a un rol de agente (sin Resumen ni Agentes) le queda la pantalla de su agente y lo suyo.
  const accesos = resumen ? limpia([resumen, agentes, liquidaciones, vivo, conexiones]) : grupos.flatMap((g) => g.items);
  return {
    inicio: resumen?.href ?? primero?.href ?? menuCuenta[0]?.href ?? conSufijo('/dashboard', sufijo),
    grupos: grupos.filter((g) => g.items.length > 0),
    rail: resumen ? limpia(AGENTES_DEL_RIEL.map((c) => destino(c))) : accesos.filter(abre),
    dock: accesos.filter((d) => abre(d) && d !== conexiones).slice(0, 4),
    menuCuenta,
    preguntale: chat && abre(chat) ? chat.href : null,
    buscables,
  };
}
