import type { ReactNode } from 'react';
import { EncabezadoPagina, Insignia, Pestanas, type ItemPestana, type TonoInsignia } from '@/app/ui-proto/piezas';
import type { TonoEstado } from '@/app/ui-v2/componentes';
import { puedeVerRuta, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { TrOperacion } from '@/lib/i18n/operacion_tr';
import './viajes.css';

// ═══════════════════════════════════════════════════════════════════════════
// EL MARCO DE VIAJES: el encabezado del prototipo y las pantallas hermanas (Viajes · Despacho · Unidades · Patios) como pestañas en
// píldora. Cada pestaña es la ruta de siempre y solo se ofrece si el rol y el perfil de la flota la abren (`puedeVerRuta`).
// ═══════════════════════════════════════════════════════════════════════════

export type PestanaViajes = 'viajes' | 'despacho' | 'unidades' | 'patios';

const PESTANAS = [
  { id: 'viajes', ruta: '/dashboard/viajes', clave: 'vj.tab.viajes' },
  { id: 'despacho', ruta: '/dashboard/despacho', clave: 'vj.tab.despacho' },
  { id: 'unidades', ruta: '/dashboard/unidades', clave: 'vj.tab.unidades' },
  { id: 'patios', ruta: '/dashboard/patios', clave: 'vj.tab.patios' },
] as const;

/** Las pestañas que ESTE rol puede abrir, con la vigente marcada. Pura. */
export function pestanasViajes({ activa, rol, perfil, sufijo, tr }: {
  activa: PestanaViajes; rol: string; perfil: PerfilTenant | null; sufijo: string; tr: TrOperacion;
}): ItemPestana[] {
  return PESTANAS.filter((p) => p.id === activa || puedeVerRuta(rol, p.ruta, perfil))
    .map((p) => ({ href: `${p.ruta}${sufijo}`, nombre: tr.t(p.clave), activo: p.id === activa }));
}

export function MarcoViajes({ titulo, sub, acciones, pestanas, tr, children }: {
  titulo: string; sub?: ReactNode; acciones?: ReactNode; pestanas?: ItemPestana[]; tr: TrOperacion; children: ReactNode;
}) {
  return (
    <div className="vj anim">
      <div data-onboarding="pantalla.titulo"><EncabezadoPagina titulo={titulo} sub={sub} acciones={acciones} /></div>
      {pestanas && pestanas.length > 1 ? <Pestanas items={pestanas} etiqueta={tr.t('vj.tabs')} /> : null}
      {children}
    </div>
  );
}

const TONO: Record<TonoEstado, TonoInsignia> = { ok: 'ok', warn: 'alerta', bad: 'critico', info: 'acc', neutral: 'gris', muted: 'gris' };

/** La insignia del prototipo para los tonos de estado del panel (siempre con texto). */
export function InsigniaEstado({ tono, children }: { tono: TonoEstado; children: ReactNode }) {
  return <Insignia tono={TONO[tono] ?? 'gris'}>{children}</Insignia>;
}

/** Búsqueda por GET (la URL dice qué se está viendo). El sufijo y el filtro viajan ocultos para no perderse al enviar. */
export function Buscador({ accion, nombre = 'q', valor, etiqueta, placeholder, ocultos }: {
  accion: string; nombre?: string; valor: string; etiqueta: string; placeholder: string; ocultos: Array<[string, string]>;
}) {
  return (
    <form action={accion} method="get" role="search">
      {ocultos.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <input className="inp" type="search" name={nombre} defaultValue={valor} placeholder={placeholder} aria-label={etiqueta} />
    </form>
  );
}

/** Los pares de `?tenant=…&vista=…` como campos ocultos de un formulario GET. */
export function ocultosDe(sufijo: string, extra: Array<[string, string]> = []): Array<[string, string]> {
  return [...new URLSearchParams(sufijo.startsWith('?') ? sufijo.slice(1) : sufijo).entries(), ...extra];
}
