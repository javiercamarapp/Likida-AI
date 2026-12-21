'use server';

import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { exigirFlotaPintada } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { buscarViajesTexto } from '@/lib/mcp/herramientas/viajes';
import { buscarCatalogo } from '@/lib/likida/repo';
import { normalizar, type Buscable } from '@/app/ui-proto/marco/tipos';

// ═══════════════════════════════════════════════════════════════════════════
// EL BUSCADOR CTRL K EN LOS DATOS DE LA FLOTA (viajes por folio/origen/destino, operadores por nombre). Reusa lectores existentes
// (`buscarViajesTexto`, `buscarCatalogo`), filtrados por tenant en la base. La flota y el rol salen de `resolverTenantEfectivo` (la
// misma puerta de las páginas: `?tenant=`/`?vista=` solo para el superadmin) y cada tipo solo se busca si el rol abre su pantalla.
// Si algo falla, lanza: el buscador dice «no se pudo buscar» en vez de «sin resultados».
// ═══════════════════════════════════════════════════════════════════════════

const TOPE = 5;

/** `tenantPintado`: la flota que la pantalla está mostrando (la de la URL o la de la barra). Si la sesión ya apunta a otra, no se busca. */
export async function buscarEnFlota(
  consulta: string, sp: { tenant?: string; vista?: string; rol?: string }, sufijo: string, tenantPintado: string | null,
): Promise<Buscable[]> {
  const q = String(consulta ?? '').trim().slice(0, 80);
  if (q.length < 2) return [];
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard', {
    ...(sp.tenant ? { tenant: String(sp.tenant) } : {}), ...(sp.vista ? { vista: String(sp.vista) } : {}), ...(sp.rol ? { rol: String(sp.rol) } : {}),
  });
  // MX-002: la búsqueda es de la flota que se ve en pantalla; si la sesión cambió de flota en otra pestaña, se niega (lanza).
  if (!exigirFlotaPintada(tenantId, tenantPintado ?? '')) throw new Error('La flota cambió: recarga la página para buscar.');
  const perfil = await perfilDeTenant(tenantId);
  const suf = (href: string) => {
    if (!sufijo) return href;
    return href.includes('?') ? `${href}&${sufijo.replace(/^\?/, '')}` : `${href}${sufijo}`;
  };
  const [viajes, operadores] = await Promise.all([
    puedeVerRuta(rol, '/dashboard/viajes', perfil) ? buscarViajesTexto(tenantId, q) : Promise.resolve([]),
    puedeVerRuta(rol, '/dashboard/operadores', perfil) ? buscarCatalogo(tenantId, 'operador', q, TOPE) : Promise.resolve([]),
  ]);
  return [
    ...viajes.slice(0, TOPE).map((v): Buscable => ({
      href: suf(`/dashboard/viajes?q=${encodeURIComponent(v.folio)}`), nombre: [v.folio, v.ruta].filter(Boolean).join(' · '),
      tipo: 'Viaje', icono: 'truck', busca: normalizar(`${v.folio} ${v.ruta ?? ''}`),
    })),
    ...operadores.slice(0, TOPE).map((o): Buscable => ({
      href: suf(`/dashboard/operadores?q=${encodeURIComponent(o.etiqueta)}`), nombre: o.etiqueta, tipo: 'Operador', icono: 'user', busca: normalizar(o.etiqueta),
    })),
  ];
}
