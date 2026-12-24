// Las reglas que dependen de lo que contestó el SAT o de un estado de cuenta (un folio fiscal que nadie comprobó, uno emitido
// en el portal, el ticket de un monedero) no se reabren sobre una liquidación ya cerrada: su PDF salió con unas cifras y al
// consultarla, ajustarla o reintentar su papel tienen que ser ésas.
//
// El sello son sus propias `diferencias` guardadas, que dicen qué se observó de CADA gasto al cerrar. No depende de cuándo se
// publicó una regla ni de `created_at` (que un segundo cierre del mismo viaje no reescribe), y vale igual para lo que cierre la
// versión anterior del código mientras se despliega ésta.

/** gastoId → tipos de observación con que se cerró. */
export type HallazgosFirmados = ReadonlyMap<string, ReadonlySet<string>>;

/** `undefined` = no hay liquidación: rigen las reglas de hoy. Cerrada y sin una lista legible = se cerró sin observaciones. */
export function hallazgosFirmados(diferencias: unknown): HallazgosFirmados | undefined {
  if (diferencias === undefined) return undefined;
  const m = new Map<string, Set<string>>();
  for (const d of Array.isArray(diferencias) ? (diferencias as Array<{ tipo?: unknown; gastoId?: unknown } | null>) : []) {
    if (typeof d?.tipo !== 'string' || typeof d.gastoId !== 'string') continue;
    const suyos = m.get(d.gastoId);
    if (suyos) suyos.add(d.tipo); else m.set(d.gastoId, new Set([d.tipo]));
  }
  return m;
}
