'use client';

import type { ReactNode } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Las pantallas que todavía usan las piezas ui-v2 (`rv-*`) necesitan sus tokens, que cuelgan de `[data-ui="v2"]`. Las que ya se
 * rehicieron con el sistema del prototipo NO deben quedar dentro: ui-v2 estiliza `.card`, `.chip` y define `--bg`, `--ink`… con
 * otros valores. Esta envoltura decide por ruta (la misma en servidor y cliente: sin desajuste de hidratación).
 * Cuando una pantalla se porta, su ruta entra en `rutasProto` y su contenido sale de la envoltura. Al portar la última, se borra.
 */
export default function EnvolturaLegada({ rutasProto, children }: { rutasProto: readonly string[]; children: ReactNode }) {
  const ruta = (usePathname() ?? '').replace(/\/+$/, '') || '/';
  if (rutasProto.includes(ruta)) return <>{children}</>;
  return <div data-ui="v2" className="tema-neutro sk-legado">{children}</div>;
}
