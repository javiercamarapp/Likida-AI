import type { PropsCifra } from '@/app/ui-v2/graficas';

/** Antes ponía el sello de clase de dato de Rovaq («● Observado») en cada cifra leída de la base. Desde la fase 6b (21-dic-2026) las cifras
 *  de /admin van en rótulo, cifra y una línea: una lectura directa es lo normal y no se rotula. Solo se marca lo que NO es observado
 *  (Estimado, Inferido), y eso lo declara cada cifra con su `tipo`. Se conserva la firma para no tocar las ~30 pantallas que la llaman. */
export function observadas(cifras: readonly PropsCifra[], _rotulo?: string): PropsCifra[] {
  return [...cifras];
}
