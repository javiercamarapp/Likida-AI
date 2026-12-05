// La lectura del último insumo de los agentes 2 a 5 (C14). El acceso a la base vive en la frontera (`repo.ts#ultimaFechaDeFlota`).
import { idsDeCuentasDemo, ultimaFechaDeFlota } from '../repo';
import type { AgenteConInsumo, UltimosInsumos } from './sin_insumos';

/** Dónde vive el insumo de cada agente: tabla, columna de fecha y filtro opcional. */
const FUENTE: Readonly<Record<AgenteConInsumo, { tabla: string; columna: string; filtro?: { columna: string; valor: string } }>> = {
  peajes: { tabla: 'peaje_ingesta_archivo', columna: 'recibida_en' },
  carta_porte: { tabla: 'cp_documento', columna: 'created_at' },
  vigia: { tabla: 'vigia_mensaje', columna: 'created_at', filtro: { columna: 'direccion', valor: 'entrante' } },
  conductor: { tabla: 'viaje_hito', columna: 'recibido_en' },
};

/** El último insumo de cada agente de la flota. Una lectura fallida queda `undefined` (no se reporta como «sin insumos»). */
export async function leerUltimosInsumos(tenantId: string): Promise<UltimosInsumos> {
  const claves = Object.keys(FUENTE) as AgenteConInsumo[];
  const valores = await Promise.all(claves.map((c) => ultimaFechaDeFlota(tenantId, FUENTE[c].tabla, FUENTE[c].columna, FUENTE[c].filtro).catch(() => undefined)));
  return Object.fromEntries(claves.map((c, i) => [c, valores[i]]));
}

/** Las flotas sin las cuentas de demostración: una demo sin insumos no es nada que perseguir. */
export async function sinCuentasDemo(tenants: Iterable<string>): Promise<string[]> {
  const demo = await idsDeCuentasDemo();
  return [...tenants].filter((t) => !demo.has(t));
}
