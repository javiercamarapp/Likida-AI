import { BotonEnlace } from '@/app/ui-v2/componentes';
import { numero } from '@/lib/formato';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

// «N necesitan atención» en la cabecera de Liquidaciones (30-nov-2026): el enlace a la bandeja, visible para el dueño, el contador y
// Nómina y RH, con cualquier canal. `n === null` = no se pudo contar: el enlace sigue, sin cifra (jamás un cero sin medir).

export const HREF_ATENCION = '/dashboard/agentes/liquidacion/atencion';

export function EnlaceAtencion({ n, contexto, tr = TR_ES }: { n: number | null; contexto: Array<[string, string]>; tr?: TrAgentes }) {
  const { t: tx } = tr;
  // Fase 4a: con cero no se pinta nada. «Nada necesita atención» junto a «1 por revisar» (otra cuenta: la del cuadre por WhatsApp) se
  // leía como una contradicción; la pestaña «Atención» sigue ahí para entrar a la bandeja.
  if (n === 0) return null;
  const href = `${HREF_ATENCION}${contexto.length ? `?${new URLSearchParams(contexto).toString()}` : ''}`;
  const texto = n === null ? tx('atn.enlace.sin_cifra')
    : n === 1 ? tx('atn.enlace.uno', { n: numero(n) }) : tx('atn.enlace.otros', { n: numero(n) });
  return (
    <BotonEnlace href={href} tamano="sm" variante={n !== null && n > 0 ? 'primary' : 'secondary'} data-testid="enlace-atencion">
      {texto}
    </BotonEnlace>
  );
}

/** La versión que se lee sola (Server Component): cuenta y pinta. Va en su propio `Suspense` de quien la use. */
export async function EnlaceAtencionContado({ tenantId, contexto, tr }: { tenantId: string; contexto: Array<[string, string]>; tr?: TrAgentes }) {
  const { contarAtencion } = await import('@/lib/likida/liquidacion_externa/atencion_lectura');
  return <EnlaceAtencion n={await contarAtencion(tenantId)} contexto={contexto} tr={tr} />;
}
