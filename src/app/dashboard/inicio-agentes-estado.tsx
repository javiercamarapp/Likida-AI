import Link from 'next/link';
import { StatusChip, Tarjeta } from '@/app/ui-v2/componentes';
import { TRAZO_ICONO } from '@/app/ui-v2/componentes/icono';
import { moduloProximamenteDeRuta, puedeVerRuta, rutaProximamente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { CorridaRegistrada } from '@/lib/likida/agentes/corridas';
import type { IdiomaFormato } from '@/lib/formato';
import type { TResto } from '@/lib/i18n/resto_tr';
import { fichasCincoAgentes, type FichaAgente } from './inicio-cinco-fichas';
import { estadoDeAgente } from './inicio-cinco-modelo';
import { lineaSalud, type EstadoUltimaCorrida } from './inicio-frase';
import { conSufijo } from './resumen-modelo';

const proxDe = (perfil: PerfilTenant | null, href: string) => (perfil ? moduloProximamenteDeRuta(perfil, href) : null);

type Corridas = Record<string, CorridaRegistrada | null | undefined>;

/**
 * Los estados que cuentan para la línea de salud: solo agentes ACTIVOS (no «Próximamente») que registran corridas Y tienen al menos una.
 * `null` (falló la lectura) cuenta como «sin lectura», nunca como «bien».
 */
export function estadosParaSalud(fichas: readonly FichaAgente[], corridas: Corridas, perfil: PerfilTenant | null): EstadoUltimaCorrida[] {
  const salida: EstadoUltimaCorrida[] = [];
  for (const f of fichas) {
    if (!f.corridas || proxDe(perfil, f.href)) continue;
    const c = corridas[f.clave];
    if (c === undefined) continue;
    salida.push(c === null ? 'sin_lectura' : c.estado);
  }
  return salida;
}

/** La línea de salud de los agentes de esta flota (sus corridas, filtradas por `tenant_id` en la base). */
export function saludDeAgentes(corridas: Corridas, perfil: PerfilTenant | null, idioma: IdiomaFormato, t: TResto): string | null {
  return lineaSalud(estadosParaSalud(fichasCincoAgentes(t), corridas, perfil), idioma, t);
}

const TONO = { ok: 'ok', warn: 'warn', bad: 'bad', muted: 'muted' } as const;

/**
 * «Tus agentes» del Inicio de una flota completa: cada agente que el rol ve, con su última corrida real o «Próximamente» si está apagado
 * para el perfil. Sin cifras inventadas: el estado sale de `agente_corrida` de ESTA flota.
 */
/** Los agentes que este rol ve en el Inicio: los que abre, más los «Próximamente» de su perfil. */
export function fichasVisiblesInicio(rol: string, perfil: PerfilTenant | null, t: TResto): readonly FichaAgente[] {
  return fichasCincoAgentes(t).filter((f) => puedeVerRuta(rol, f.href, perfil) || proxDe(perfil, f.href));
}

export function TarjetaEstadoAgentes({ corridas, perfil, rol, sufijo, ahora, t }: {
  corridas: Corridas; perfil: PerfilTenant | null; rol: string; sufijo: string; ahora: number; t: TResto;
}) {
  const fichas = fichasVisiblesInicio(rol, perfil, t);
  if (fichas.length === 0) return null;
  return (
    <Tarjeta titulo={t('op.res.tus_agentes')} className="rv-ini__agentes">
      <ul className="rv-ini__lista-agentes">
        {fichas.map((f) => {
          const prox = proxDe(perfil, f.href);
          const e = estadoDeAgente(corridas[f.clave], ahora, { registraCorridas: f.corridas !== null, proximamente: prox !== null }, t);
          const href = prox ? rutaProximamente(prox) : conSufijo(f.href, sufijo);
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
