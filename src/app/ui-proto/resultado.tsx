import type { Idioma } from '@/lib/i18n/idioma';
import { leerResultado, type ResultadoUI } from './logica/resultado';
import { idiomaUi } from './logica/texto-ui';

/**
 * El resultado de UN formulario, junto a sus campos: el error se lee donde se corrige y sale tal cual lo escribió el servidor. Para lo que no
 * tiene campos al lado (una acción de fila) está `useNotificar`. El tono va con su marca (✓ o ▲, `.badge` de `proto.css`): nunca solo color.
 * Sin 'use client': lo pintan también las páginas de servidor que leen `?ok=`/`?error=`.
 */
export function AvisoResultado({ estado, compacto = false, idioma }: {
  estado: ResultadoUI;
  /** Bajo un renglón: con aire arriba. */
  compacto?: boolean;
  /** Idioma del mensaje por omisión, en un árbol de servidor sin proveedor. */
  idioma?: Idioma;
}) {
  const r = leerResultado(estado, idiomaUi(idioma));
  if (!r) return null;
  const ok = r.tono === 'ok';
  return <p className={`badge ${ok ? 'b-ok' : 'b-critico'} badge-texto${compacto ? ' mt-s' : ''}`} role={ok ? 'status' : 'alert'}>{r.texto}</p>;
}
