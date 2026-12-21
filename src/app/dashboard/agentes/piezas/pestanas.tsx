import { Pestanas } from '@/app/ui-proto/piezas';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { etiquetaNav } from '@/lib/i18n/nav';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../../sufijo';

// Las pestañas de cada ficha de agente. Cada una es una ruta propia (los enlaces de correos y WhatsApp ya enviados siguen vivos) y solo se
// pinta si el rol y el perfil de la flota la ven: la misma puerta (`puedeVerRuta`) que aplica la página.
const C = '/dashboard/agentes/conductores';
const V = '/dashboard/agentes/vigia';
export const PESTANAS_AGENTE = {
  vigia: [
    { id: 'bandeja', nombre: 'Bandeja', href: `${V}/bandeja` },
    { id: 'avisos', nombre: 'Avisos', href: `${V}/avisos` },
    { id: 'historial', nombre: 'Historial', href: `${V}/historial` },
  ],
  conductores: [
    { id: 'seguimiento', nombre: 'Seguimiento', href: C },
    { id: 'conversaciones', nombre: 'Conversaciones', href: `${C}/conversaciones` },
    { id: 'estadias', nombre: 'Estadías', href: `${C}/estadias` },
    { id: 'sitios', nombre: 'Sitios', href: `${C}/sitios` },
    { id: 'asistencia', nombre: 'Asistencia y emergencias', href: '/dashboard/asistencia' },
    { id: 'configuracion', nombre: 'Configuración', href: `${C}/configuracion` },
  ],
  comprobantes: [
    { id: 'facturas', nombre: 'Facturas', href: '/dashboard/agentes/facturas' },
    { id: 'cobranza', nombre: 'Cobranza', href: '/dashboard/agentes/cobranza' },
    { id: 'proveedores', nombre: 'Proveedores', href: '/dashboard/agentes/proveedores' },
    { id: 'sat', nombre: 'SAT', href: '/dashboard/descarga-sat' },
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
    .map((p) => ({ href: `${p.href}${sufijo}`, nombre: etiquetaNav(tr, p.nombre), n: conteos[p.id], activo: p.id === activa }));
  return items.length > 1 ? <Pestanas items={items} etiqueta={etiquetaNav(tr, 'Agentes')} /> : null;
}
