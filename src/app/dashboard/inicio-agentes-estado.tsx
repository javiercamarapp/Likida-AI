import { agenteProximamenteDeRuta, moduloProximamenteDeRuta, puedeVerRuta, rutaProximamente, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { TResto } from '@/lib/i18n/resto_tr';
import { fichasAgentesInicio, type FichaInicio } from './inicio-cinco-fichas';

/**
 * El «Próximamente» de una ficha: el del perfil (global, en código) o el de ESTA flota (`tenant_agente_proximamente`, 1038, que la página
 * lee con `agentesProximamenteDeTenant`). Lo que devuelve es la pantalla única del anuncio; `null` = el agente opera.
 */
export function proximamenteDeFicha(perfil: PerfilTenant | null, href: string, proximos: readonly AgenteCliente[] = []): string | null {
  const m = perfil ? moduloProximamenteDeRuta(perfil, href) : null;
  if (m) return rutaProximamente(m);
  const a = agenteProximamenteDeRuta(href, proximos);
  return a ? rutaProximamente(a) : null;
}

/**
 * Los agentes que este rol ve en el Inicio: los seis que el cliente opera (sin perfil) o los cinco de su perfil, cada uno si el rol lo abre
 * o si su perfil lo anuncia como «Próximamente».
 */
export function fichasVisiblesInicio(rol: string, perfil: PerfilTenant | null, t: TResto): readonly FichaInicio[] {
  return fichasAgentesInicio(t).filter((f) => puedeVerRuta(rol, f.href, perfil) || (perfil ? moduloProximamenteDeRuta(perfil, f.href) : null));
}
