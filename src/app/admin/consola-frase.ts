import { numero, type IdiomaFormato } from '@/lib/formato';
import { trAdminInicioEs } from '@/lib/i18n/tr_admin';
import type { TrDe } from '@/lib/i18n/tr_tipos';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE LA CONSOLA (/admin, rediseño estilo Skipper, fase 2). Pura, mismas reglas que la del cliente
// (`dashboard/inicio-frase.ts`): `null` = no se pudo leer y se dice; sin flotas la parte de las flotas se omite (nunca «0 flotas»);
// con 0 pendientes la bandeja está al día porque se midió.
// ═══════════════════════════════════════════════════════════════════════════

export interface EntradaFraseConsola {
  /** Flotas con cuenta en la plataforma (`resumenNegocio().tenants`). `null` = no se pudo leer. */
  flotas: number | null;
  /** Lo que espera en la bandeja, sumado por las fuentes que SÍ se leyeron. `null` = no se leyó ninguna. */
  pendientes: number | null;
}

export function fraseConsola({ flotas, pendientes }: EntradaFraseConsola, idioma: IdiomaFormato = 'es', t: TrDe<'admin_inicio'> = trAdminInicioEs): string {
  const f = flotas !== null && flotas > 0 ? t(flotas === 1 ? 'consola.frase.flotas_1' : 'consola.frase.flotas_n', { n: numero(flotas, idioma) }) : null;
  if (pendientes === null) return f ? t('consola.frase.ciega_flotas', { f }) : t('consola.frase.ciega');
  if (pendientes === 0) return f ? t('consola.frase.nada_flotas', { f }) : t('consola.frase.nada');
  const p = t(pendientes === 1 ? 'consola.frase.pend_1' : 'consola.frase.pend_n', { n: numero(pendientes, idioma) });
  return t('consola.frase.hoy', { s: f ? t('consola.frase.y', { a: f, b: p }) : p });
}
