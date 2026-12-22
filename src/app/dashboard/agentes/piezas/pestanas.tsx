import { Pestanas } from '@/app/ui-proto/piezas';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../../sufijo';

// Las pestañas de cada ficha de agente. Cada una es una ruta propia (los enlaces de correos y WhatsApp ya enviados siguen vivos) y solo se
// pinta si el rol y el perfil de la flota la ven: la misma puerta (`puedeVerRuta`) que aplica la página.
const C = '/dashboard/agentes/conductores';
const V = '/dashboard/agentes/vigia';
export const PESTANAS_AGENTE = {
  vigia: [
    { id: 'bandeja', clave: 'nav.n.bandeja', href: `${V}/bandeja` },
    { id: 'avisos', clave: 'nav.n.avisos', href: `${V}/avisos` },
    { id: 'historial', clave: 'nav.n.historial', href: `${V}/historial` },
  ],
  conductores: [
    { id: 'seguimiento', clave: 'nav.n.seguimiento', href: C },
    { id: 'conversaciones', clave: 'nav.n.conversaciones', href: `${C}/conversaciones` },
    { id: 'estadias', clave: 'nav.n.estadias', href: `${C}/estadias` },
    { id: 'sitios', clave: 'nav.n.sitios', href: `${C}/sitios` },
    { id: 'asistencia', clave: 'nav.n.asistencia-y-emergencias', href: '/dashboard/asistencia' },
    { id: 'configuracion', clave: 'nav.n.configuracion', href: `${C}/configuracion` },
  ],
  comprobantes: [
    { id: 'facturas', clave: 'nav.n.facturas', href: '/dashboard/agentes/facturas' },
    { id: 'cobranza', clave: 'nav.n.cobranza', href: '/dashboard/agentes/cobranza' },
    { id: 'proveedores', clave: 'nav.n.proveedores', href: '/dashboard/agentes/proveedores' },
    { id: 'sat', clave: 'nav.n.sat', href: '/dashboard/descarga-sat' },
  ],
} as const;
export type Ficha = keyof typeof PESTANAS_AGENTE;

export async function PestanasAgente({ ficha, activa, sp, rol, tenantId, conteos = {} }: {
  ficha: Ficha; activa: string; sp: { tenant?: string; vista?: string; rol?: string }; rol: string; tenantId: string;
  /** Conteo por pestaña; `null` o ausente = no se pinta número (nunca un cero por falta de lectura). */
  conteos?: Readonly<Record<string, number | null | undefined>>;
}) {
  const [perfil, tr] = await Promise.all([perfilDeTenant(tenantId), getT('shell')]);
  const sufijo = sufijoTenant(sp);
  const items = PESTANAS_AGENTE[ficha].filter((p) => puedeVerRuta(rol, p.href, perfil))
    .map((p) => ({ href: `${p.href}${sufijo}`, nombre: tr.t(p.clave), n: conteos[p.id], activo: p.id === activa }));
  return items.length > 1 ? <Pestanas items={items} etiqueta={tr.t('nav.n.agentes')} /> : null;
}
