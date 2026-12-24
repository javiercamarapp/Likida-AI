// ═══════════════════════════════════════════════════════════════════════════
// LA LEY DE INGRESOS CAMBIA CADA AÑO: qué ley se cita y qué tope rige en cada
// ejercicio, en un solo lugar.
//
// La LIF 2027 (DOF 13-nov-2026) deja igual el estímulo del diésel (art. 20,
// ap. A, fr. IV) y BAJA el tope de ingresos del estímulo de peaje (fr. V) de
// $300 a $250 millones. Fichas: normas/lif-2026-20-A.yaml y lif-2027-20-A.yaml.
//
// Un ejercicio posterior al último cargado NO hereda el tope: devuelve `null` y
// el estímulo no se acredita hasta cargar su ley.
// ═══════════════════════════════════════════════════════════════════════════

const PRIMER_ANIO = 2026;
const ULTIMO_ANIO = 2027;

/** «LIF 2026» o «LIF 2027» según el ejercicio; después del último cargado, lo dice. */
export function citaLif(anio: number): string {
  if (anio > ULTIMO_ANIO) return `LIF ${ULTIMO_ANIO} (confirma la ley del ejercicio ${anio})`;
  return `LIF ${Math.max(anio, PRIMER_ANIO)}`;
}

/** Tope de ingresos anuales del estímulo de peaje (fr. V), estricto: el tope exacto ya no califica. */
export function topeIngresosPeajeMxn(anio: number): 300_000_000 | 250_000_000 | null {
  if (anio > ULTIMO_ANIO) return null;
  return anio >= 2027 ? 250_000_000 : 300_000_000;
}
