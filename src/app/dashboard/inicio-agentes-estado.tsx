import Link from 'next/link';
import { StatusChip, Tarjeta } from '@/app/ui-v2/componentes';
import { TRAZO_ICONO } from '@/app/ui-v2/componentes/icono';
import { agenteProximamenteDeRuta, moduloProximamenteDeRuta, puedeVerRuta, rutaProximamente, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { CorridaRegistrada } from '@/lib/likida/agentes/corridas';
import type { IdiomaFormato } from '@/lib/formato';
import type { TResto } from '@/lib/i18n/resto_tr';
import { fichasAgentesInicio, fichasCincoAgentes, type FichaInicio } from './inicio-cinco-fichas';
import { estadoDeAgente } from './inicio-cinco-modelo';
import { lineaSalud, type EstadoUltimaCorrida } from './inicio-frase';
import { conSufijo } from './resumen-modelo';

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

type Corridas = Record<string, CorridaRegistrada | null | undefined>;

/**
 * Los estados que cuentan para la línea de salud: solo agentes ACTIVOS (no «Próximamente») que registran corridas Y tienen al menos una.
 * `null` (falló la lectura) cuenta como «sin lectura», nunca como «bien».
 */
export function estadosParaSalud(
  fichas: readonly FichaInicio[], corridas: Corridas, perfil: PerfilTenant | null, proximos: readonly AgenteCliente[] = [],
): EstadoUltimaCorrida[] {
  const salida: EstadoUltimaCorrida[] = [];
  for (const f of fichas) {
    if (!f.corridas || proximamenteDeFicha(perfil, f.href, proximos)) continue;
    const c = corridas[f.clave];
    if (c === undefined) continue;
    salida.push(c === null ? 'sin_lectura' : c.estado);
  }
  return salida;
}

/**
 * La línea de salud de los agentes de esta flota (sus corridas, filtradas por `tenant_id` en la base). Cuenta los agentes del Inicio que el
 * perfil deja operar: con perfil, sus cinco; sin perfil, los seis.
 */
export function saludDeAgentes(
  corridas: Corridas, perfil: PerfilTenant | null, idioma: IdiomaFormato, t: TResto, proximos: readonly AgenteCliente[] = [],
): string | null {
  const fichas = perfil ? fichasCincoAgentes(t) : fichasAgentesInicio(t);
  return lineaSalud(estadosParaSalud(fichas, corridas, perfil, proximos), idioma, t);
}

const TONO = { ok: 'ok', warn: 'warn', bad: 'bad', muted: 'muted' } as const;

/**
 * Los agentes que este rol ve en el Inicio: los seis que el cliente opera (sin perfil) o los cinco de su perfil, cada uno si el rol lo abre
 * o si su perfil lo anuncia como «Próximamente».
 */
export function fichasVisiblesInicio(rol: string, perfil: PerfilTenant | null, t: TResto): readonly FichaInicio[] {
  return fichasAgentesInicio(t).filter((f) => puedeVerRuta(rol, f.href, perfil) || (perfil ? moduloProximamenteDeRuta(perfil, f.href) : null));
}

/**
 * «Tus agentes» del Inicio de una flota completa: cada agente que el rol ve, con su última corrida real o «Próximamente» si está apagado
 * para el perfil o para ESTA flota. Sin cifras inventadas: el estado sale de `agente_corrida` de ESTA flota. Va a todo lo ancho, en una
 * rejilla de tres columnas (una en móvil), para que las tarjetas de al lado no queden con huecos.
 */
export function TarjetaEstadoAgentes({ corridas, perfil, rol, sufijo, ahora, t, proximos = [] }: {
  corridas: Corridas; perfil: PerfilTenant | null; rol: string; sufijo: string; ahora: number; t: TResto;
  /** Los agentes «Próximamente» de esta flota (1038). */
  proximos?: readonly AgenteCliente[];
}) {
  const fichas = fichasVisiblesInicio(rol, perfil, t);
  if (fichas.length === 0) return null;
  return (
    <Tarjeta titulo={t('op.res.tus_agentes')} className="rv-ini__agentes">
      <ul className="rv-ini__lista-agentes">
        {fichas.map((f) => {
          const prox = proximamenteDeFicha(perfil, f.href, proximos);
          const e = estadoDeAgente(corridas[f.clave], ahora, { registraCorridas: f.corridas !== null, proximamente: prox !== null }, t);
          const href = prox ?? conSufijo(f.href, sufijo);
          return (
            <li key={f.clave}>
              <Link href={href} className="rv-ini__agente">
                <f.Icono width={16} height={16} strokeWidth={TRAZO_ICONO} aria-hidden className="rv-ini__agente-ico" />
                <span className="rv-ini__agente-nombre">{f.nombre}</span>
                <StatusChip tono={prox ? 'muted' : TONO[e.punto]}>{prox ? t('op.res.proximamente') : e.texto}</StatusChip>
              </Link>
            </li>
          );
        })}
      </ul>
    </Tarjeta>
  );
}
