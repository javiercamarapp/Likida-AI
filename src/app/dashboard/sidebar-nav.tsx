'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { LayoutGrid, MessageCircle, ChevronDown, ChevronRight } from 'lucide-react';
import { type Item, AUTOMATIZACIONES, OPERACION, DINERO_FISCAL, SISTEMA, ABAJO } from './rutas';
import { puedeVerRuta, moduloProximamenteDeRuta, rutaProximamente, type PerfilTenant } from '@/lib/auth/visibilidad';
import { esRetiradaParaCliente } from '@/lib/auth/retiradas_cliente';
import { SelectorTema } from '../selector-tema';
import { WidgetUso } from '../admin/ui/kit';
import { useT } from '@/lib/i18n/proveedor';
import { etiquetaNav } from '@/lib/i18n/nav';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { dashboard_a as dashboard_aEs } from '@/lib/i18n/es/dashboard_a';

const ITEM = 'flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] transition-colors sb-centrable';

/** Item activo = pill SÓLIDA en tinta (`--marca` de fondo, texto e ícono
 *  `--marca-fg`) — dirección 16-ago-2026 (ref. shadcn-dashboard, pedido de
 *  Javier); reemplaza a la pill suave `--g1` de la v3. `hover` solo aplica
 *  al item INACTIVO. El gemelo de /admin cambia IGUAL — es la misma pieza. */
function claseItem(activo: boolean): string {
  return activo
    ? `${ITEM} font-medium`
    : `${ITEM} hover:bg-[color-mix(in_srgb,var(--muted)_10%,transparent)]`;
}
function estiloItem(activo: boolean) {
  return activo ? { background: 'var(--marca)', color: 'var(--marca-fg)' } : undefined;
}
function estiloIcono(activo: boolean) {
  return { width: 16, height: 16, strokeWidth: 1.75, color: activo ? 'var(--marca-fg)' : 'var(--muted)' } as const;
}
function idSeccion(titulo: string): string {
  return `nav-seccion-${titulo.toLowerCase().split(' ').join('-')}`;
}

function Fila({ item, sufijo, pathname, perfil }: { item: Item; sufijo: string; pathname: string; perfil?: PerfilTenant | null }) {
  // «Próximamente» (fase 1 del perfil): el módulo se ve en el menú pero su link va a la pantalla única de anuncio, no a la función.
  const tr = useT('shell', shellEs);
  const { t } = useT('dashboard_a', dashboard_aEs);
  const nombre = etiquetaNav(tr, item.nombre);
  const modulo = perfil ? moduloProximamenteDeRuta(perfil, item.href) : null;
  const activo = modulo ? false : pathname === item.href;
  const destino = modulo ? rutaProximamente(modulo) : item.href;
  return (
    <Link href={`${destino}${sufijo}`} className={claseItem(activo)} style={estiloItem(activo)} title={modulo ? t('sbn.tituloProx', { nombre }) : nombre}
      aria-label={modulo ? t('sbn.ariaProx', { nombre }) : nombre}>
      <item.Icono {...estiloIcono(activo)} /> <span className="sb-texto truncate">{nombre}</span>
      {modulo && (
        <span className="sb-texto ml-auto shrink-0 text-[11px] font-medium px-1.5 py-0.5 rounded-full" style={{ background: 'var(--canvas)', color: 'var(--muted)' }}>
          {t('sbn.proximamente')}
        </span>
      )}
    </Link>
  );
}

function Seccion({ titulo, rotulo, items, sufijo, pathname, abierta, onAbrir, perfil }: {
  titulo: string; rotulo: string; items: Item[]; sufijo: string; pathname: string;
  abierta: string | null; onAbrir: (titulo: string) => void; perfil?: PerfilTenant | null;
}) {
  // ACORDEÓN (17-ago, misma regla que /admin): UNA sección abierta a la vez,
  // OPERACIÓN por default o la de la ruta activa; el estado vive en el padre
  // porque abrir una CIERRA la anterior.
  const plegada = abierta !== titulo;
  // Una sección sin items para este rol no se pinta: un encabezado con nada
  // debajo le anuncia al usuario justo lo que no puede ver.
  if (items.length === 0) return null;
  return (
    <div id={idSeccion(titulo)}>
      <button type="button" onClick={() => onAbrir(titulo)}
        aria-expanded={!plegada}
        aria-controls={`${idSeccion(titulo)}-items`}
        className="w-full flex items-center justify-between px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wide sb-texto transition-opacity hover:opacity-70"
        style={{ color: 'var(--muted)' }}>
        {rotulo}
        {plegada
          ? <ChevronRight width={13} height={13} strokeWidth={2} />
          : <ChevronDown width={13} height={13} strokeWidth={2} />}
      </button>
      <div id={`${idSeccion(titulo)}-items`}>
        {!plegada && items.map((it) => <Fila key={it.href} item={it} sufijo={sufijo} pathname={pathname} perfil={perfil} />)}
      </div>
    </div>
  );
}

/** El MISMO contrato de sufijo en cada link: `?tenant=`/`?vista=`/`?rol=`
 *  del superadmin viajan siempre — perder uno te saca del panel que ves.
 *
 *  H1 (auditoría 24): aquí se INVENTABA `?vista=demo` para un superadmin sin
 *  parámetros. El supuesto («un superadmin sin sufijo está en la demo») dejó
 *  de ser cierto el 16-ago-2026, cuando nació /admin/elegir-flota: quien
 *  eligiera el cliente de demo y aterrizara en `/dashboard` a secas veía SU panel,
 *  y el primer clic del menú lo mandaba —con un parámetro que nadie
 *  escribió— al panel de la demo, sin cinta que lo dijera. Sin sufijo, el
 *  link va pelón y la cookie firmada decide: exactamente lo que hace el
 *  servidor (`guard.ts`). */
export function useSufijoYRol(rol: string): { sufijo: string; rolMenu: string } {
  const sp = useSearchParams();
  const tenant = sp.get('tenant');
  const vista = sp.get('vista');
  const base = tenant ? `?tenant=${tenant}` : vista ? `?vista=${vista}` : '';
  const rolVista = sp.get('rol');
  const sufijo = rolVista ? `${base}${base ? '&' : '?'}rol=${rolVista}` : base;
  // El rol con el que se FILTRA el menú es el previsualizado (solo si el
  // real es superadmin) — misma regla que `rolEfectivo` del servidor,
  // duplicada aquí a propósito: este componente es cliente.
  const rolMenu = rol === 'superadmin' && rolVista ? rolVista : rol;
  return { sufijo, rolMenu };
}

/**
 * Navegación principal — estructura
 * (13-ago-2026): Resumen + categorías AGENTES / OPERACIÓN / DINERO Y
 * FISCAL / SISTEMA. Se filtra con la MISMA función que gatea la página
 * (`visibilidad.ts`): dos listas separadas se desincronizan y el modo de
 * falla es el peor — el link existe, el clic rebota.
 */
// El ORDEN es el modelo mental del cliente (auditoría 5, 17-ago-2026):
// primero SU operación, luego SU dinero, luego lo que Likida le automatiza,
// y el sistema al final. "Agentes" dejó de ser la sección estelar del
// cliente — esa palabra es nuestra arquitectura, no su trabajo.
const TITULOS_DASHBOARD: Array<[string, Item[]]> = [
  ['Operación', OPERACION], ['Dinero y fiscal', DINERO_FISCAL],
  ['Automatizaciones', AUTOMATIZACIONES], ['Sistema', SISTEMA],
];

const CLAVE_SECCION = {
  'Operación': 'sbn.seccion.operacion', 'Dinero y fiscal': 'sbn.seccion.dineroFiscal',
  'Automatizaciones': 'sbn.seccion.automatizaciones', 'Sistema': 'sbn.seccion.sistema',
} as const;

export default function SidebarNav({ rol, perfil }: {
  rol: string;
  /** Perfil de la flota (0770): recorta el menú a la lista cerrada del perfil. Sin perfil, el menú de siempre. */
  perfil?: PerfilTenant | null;
}) {
  const pathname = usePathname();
  const { t } = useT('dashboard_a', dashboard_aEs);
  const tr = useT('shell', shellEs);
  const { sufijo, rolMenu } = useSufijoYRol(rol);
  // Las pantallas retiradas del cliente (Fase 4d) solo redirigen: el menú v1 no las ofrece salvo al superadmin con sus propios ojos.
  const visibles = (items: Item[]) => items.filter((it) => puedeVerRuta(rolMenu, it.href, perfil) && !esRetiradaParaCliente(it.href, rolMenu));
  // El acordeón (17-ago): default OPERACIÓN (el trabajo del cliente), o la
  // sección de la ruta activa. Toggle sobre la abierta la cierra (todas
  // plegadas también es válido). /admin sí abre Agentes: allá es la consola
  // nuestra y los agentes SÍ son el modelo mental.
  const [abierta, setAbierta] = useState<string | null>(() => {
    for (const [titulo, items] of TITULOS_DASHBOARD) {
      if (items.some((it) => pathname === it.href || pathname.startsWith(it.href + '/'))) return titulo;
    }
    return 'Operación';
  });
  const alternar = (titulo: string) => setAbierta((a) => (a === titulo ? null : titulo));
  // El Resumen de CADA QUIEN, un solo link. `/dashboard` es de `operacion`,
  // así que el contador no lo ve — su casa es `/dashboard/contador` (dinero,
  // reconstruida el 14-ago-2026) y sin esta rama se quedaba sin link de
  // Resumen, con su panel alcanzable solo tecleando la URL. El orden importa:
  // el dueño y el superadmin ven las dos rutas, y su Resumen sigue siendo
  // `/dashboard` — nunca se pintan los dos links.
  const hrefResumen = puedeVerRuta(rolMenu, '/dashboard', perfil)
    ? '/dashboard'
    : puedeVerRuta(rolMenu, '/dashboard/contador', perfil) ? '/dashboard/contador' : null;
  const resumenActivo = pathname === hrefResumen;

  return (
    <>
      {hrefResumen && (
        <div>
          <Link href={`${hrefResumen}${sufijo}`} className={claseItem(resumenActivo)} style={estiloItem(resumenActivo)} title={etiquetaNav(tr, 'Resumen')} aria-label={etiquetaNav(tr, 'Resumen')}>
            <LayoutGrid {...estiloIcono(resumenActivo)} /> <span className="sb-texto truncate">{etiquetaNav(tr, 'Resumen')}</span>
          </Link>
          {/* El chat a PRIMER NIVEL (17-ago-2026): es el mismo cerebro que
              atiende por WhatsApp — el panel es el espejo del canal, y la
              segunda casa del cliente es preguntar, no navegar menús. */}
          {puedeVerRuta(rolMenu, '/dashboard/chat', perfil) && (
            <Link href={`/dashboard/chat${sufijo}`} className={claseItem(pathname === '/dashboard/chat')} style={estiloItem(pathname === '/dashboard/chat')} title={etiquetaNav(tr, 'Pregunta a tus datos')} aria-label={etiquetaNav(tr, 'Pregunta a tus datos')}>
              <MessageCircle {...estiloIcono(pathname === '/dashboard/chat')} /> <span className="sb-texto truncate">{etiquetaNav(tr, 'Pregunta a tus datos')}</span>
            </Link>
          )}
        </div>
      )}
      {TITULOS_DASHBOARD.map(([titulo, items]) => (
        <Seccion key={titulo} titulo={titulo} rotulo={t(CLAVE_SECCION[titulo as keyof typeof CLAVE_SECCION])} items={visibles(items)} sufijo={sufijo}
          pathname={pathname} abierta={abierta} onAbrir={alternar} perfil={perfil} />
      ))}
    </>
  );
}

/** El bloque INFERIOR fijo (Soporte / Configuración),
 *  montado por chrome.tsx en su zona con fondo propio — separado del nav
 *  principal para poder anclarlo abajo. El 13-ago llegaron dos piezas más:
 *  "Centro de ayuda" como botón pill y el
 *  selector de tema claro / sistema / oscuro. */
export function SidebarAbajo({ rol, usoIa, perfil }: {
  rol: string;
  /** Perfil de la flota (0770): sin chat no hay widget de uso de IA ni «Plan y facturación». */
  perfil?: PerfilTenant | null;
  /** El % usado del presupuesto diario de análisis con IA (16-ago-2026, ref.
   *  shadcn-dashboard "plan usage") — % real gastado/tope, sin dólares: el
   *  costo interno va en USD y esa unidad no es del cliente. `undefined` no
   *  se pinta; `null` = no se pudo leer, y se dice. */
  usoIa?: { pct: number } | null;
}) {
  const pathname = usePathname();
  const { t } = useT('dashboard_a', dashboard_aEs);
  const tr = useT('shell', shellEs);
  const { sufijo, rolMenu } = useSufijoYRol(rol);
  const items = ABAJO.filter((it) => puedeVerRuta(rolMenu, it.href, perfil));
  if (items.length === 0) return null;
  const ayuda = items.find((it) => it.href === '/dashboard/soporte');
  const filas = items.filter((it) => it.href !== '/dashboard/soporte');
  return (
    <>
      {usoIa !== undefined && !perfil && (
        <WidgetUso
          etiqueta={t('sbn.usoIa')}
          valor={usoIa ? `${usoIa.pct}%` : null}
          detalle={usoIa ? t('sbn.usoIaDetalle') : undefined}
          tope={usoIa ? { usado: usoIa.pct, limite: 100 } : null}
          href={`/dashboard/chat${sufijo}`} hrefTexto={t('sbn.preguntar')}
        />
      )}
      {ayuda && (
        <Link href={`${ayuda.href}${sufijo}`} title={etiquetaNav(tr, ayuda.nombre)}
          className="hairline flex items-center gap-2 px-3 py-1.5 mb-1 rounded-full text-[12px] font-medium transition-colors hover:bg-[var(--canvas)] sb-centrable"
          style={{ background: 'var(--surface)', color: 'var(--ink2)' }}>
          <ayuda.Icono width={14} height={14} strokeWidth={1.75} style={{ color: 'var(--muted)' }} />
          <span className="sb-texto truncate">{etiquetaNav(tr, ayuda.nombre)}</span>
        </Link>
      )}
      {filas.map((it) => <Fila key={it.href} item={it} sufijo={sufijo} pathname={pathname} perfil={perfil} />)}
      {/* El selector se esconde entero al colapsar (sb-texto): a 72px no
          caben tres botones, y el tema no es algo que se cambie a diario. */}
      <div className="sb-texto px-2.5 pt-1.5 flex justify-center">
        <SelectorTema />
      </div>
    </>
  );
}
