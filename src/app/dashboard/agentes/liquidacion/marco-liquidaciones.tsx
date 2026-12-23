import type { ReactNode } from 'react';
import { EncabezadoPagina, Pestanas, type ItemPestana } from '@/app/ui-proto/piezas';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta, type PerfilTenant } from '@/lib/auth/visibilidad';
import { contarAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { getT } from '@/lib/i18n/servidor';
import type { TAgentes } from '@/app/dashboard/agentes/i18n-agentes';

// ═══════════════════════════════════════════════════════════════════════════
// EL MARCO DE LIQUIDACIONES: encabezado del prototipo y SOLO cinco pestañas (Desgloses · Necesitan atención · Análisis · Operadores ·
// Configuración). Cada pestaña es una ruta que ya existía; aquí se filtran con `puedeVerRuta` (rol + perfil de la flota): lo que
// un rol no abre no se le ofrece (Nómina no ve Operadores; el encargado solo ve Operadores y entonces no hay pestañas).
// ═══════════════════════════════════════════════════════════════════════════

export const RUTA_LIQ = '/dashboard/agentes/liquidacion';
export type PestanaLiq = 'desgloses' | 'atencion' | 'analisis' | 'operadores' | 'configuracion';

const PESTANAS: ReadonlyArray<{ id: PestanaLiq; ruta: string; clave: Parameters<TAgentes>[0] }> = [
  { id: 'desgloses', ruta: RUTA_LIQ, clave: 'liqp.tab.desgloses' },
  { id: 'atencion', ruta: `${RUTA_LIQ}/atencion`, clave: 'liqp.tab.atencion' },
  { id: 'analisis', ruta: `${RUTA_LIQ}/analisis`, clave: 'liqp.tab.analisis' },
  { id: 'operadores', ruta: '/dashboard/operadores', clave: 'liqp.tab.operadores' },
  { id: 'configuracion', ruta: `${RUTA_LIQ}/configuracion`, clave: 'liqp.tab.configuracion' },
];

/** Las pestañas que ESTE rol puede abrir, con la vigente marcada. Pura. */
export function pestanasLiquidaciones({ activa, rol, perfil, sufijo, atencion, tx }: {
  activa: PestanaLiq; rol: string; perfil: PerfilTenant | null; sufijo: string; atencion: number | null; tx: TAgentes;
}): ItemPestana[] {
  return PESTANAS.filter((p) => p.id === activa || puedeVerRuta(rol, p.ruta, perfil)).map((p) => ({
    href: `${p.ruta}${sufijo}`, nombre: tx(p.clave), activo: p.id === activa,
    // `null` = no se pudo contar: la pestaña va sin contador, nunca con un 0 que parezca medición.
    ...(p.id === 'atencion' && atencion !== null && atencion > 0 ? { n: atencion } : {}),
  }));
}

export async function MarcoLiquidaciones({ activa, rol, tenantId, sufijo, sub, titulo, acciones, atencion, children }: {
  activa: PestanaLiq; rol: string; tenantId: string; sufijo: string; sub?: ReactNode; titulo?: ReactNode; acciones?: ReactNode;
  /** El conteo ya pedido por la página (una sola lectura); sin él, el marco lo cuenta si el rol abre «Necesitan atención». */
  atencion?: Promise<number | null>; children: ReactNode;
}) {
  const [{ t: tx }, perfil] = await Promise.all([getT('agentes'), perfilDeTenant(tenantId)]);
  const veAtencion = activa === 'atencion' || puedeVerRuta(rol, `${RUTA_LIQ}/atencion`, perfil);
  const n = veAtencion ? await (atencion ?? contarAtencion(tenantId)) : null;
  const items = pestanasLiquidaciones({ activa, rol, perfil, sufijo, atencion: n, tx });
  return (
    <div className="liqp anim">
      <EncabezadoPagina titulo={titulo ?? (items.length > 1 ? tx('liqp.titulo') : items[0]?.nombre)} sub={sub} acciones={acciones} />
      {items.length > 1 ? <Pestanas items={items} etiqueta={tx('liqp.titulo')} /> : null}
      {children}
    </div>
  );
}
