'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { AgenteCliente } from '@/lib/auth/roles';

// ═══════════════════════════════════════════════════════════════════════════
// «PRÓXIMAMENTE» POR FLOTA (1038) EN EL MENÚ — el dato llega del layout (servidor) una vez por carga y lo leen todas las
// navegaciones a través de `useMenuV2`, sin pasar la lista prop por prop por cada pieza del shell. Sin proveedor: ninguno
// (el menú se comporta como siempre). La puerta real es la página (`exigirRutaDePerfil`); esto solo decide cómo se pinta.
// ═══════════════════════════════════════════════════════════════════════════

const ContextoProximos = createContext<readonly AgenteCliente[]>([]);

export function ProveedorProximos({ agentes, children }: { agentes: readonly AgenteCliente[]; children: ReactNode }) {
  return <ContextoProximos.Provider value={agentes}>{children}</ContextoProximos.Provider>;
}

export function useAgentesProximamente(): readonly AgenteCliente[] {
  return useContext(ContextoProximos);
}
