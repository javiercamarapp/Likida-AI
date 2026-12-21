import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { inicioDe, puedeVerRuta } from '@/lib/auth/visibilidad';
import type { Rol } from '@/lib/auth/session';
import { sufijoTenant } from './sufijo';

export type ParametrosRetirada = Record<string, string | undefined>;

/**
 * A dónde manda una pantalla RETIRADA, ya pasada su propia puerta (`resolverTenantEfectivo` con la ruta vieja, en su `page.tsx`): UN solo salto
 * a donde hoy vive lo suyo, conservando `?tenant/?vista/?rol`. Si este rol no abre el destino (el contador no ve Viajes) va a su inicio: nunca
 * una página en blanco ni un rebote encadenado.
 */
export async function destinoDeRetirada(sesion: { tenantId: string; rol: Rol }, ruta: string, destino: string, sp: ParametrosRetirada): Promise<string> {
  const { tenantId, rol } = sesion;
  const perfil = await perfilDeTenant(tenantId);
  return `${puedeVerRuta(rol, ruta, perfil) && puedeVerRuta(rol, destino, perfil) ? destino : inicioDe(rol, perfil)}${sufijoTenant(sp)}`;
}
