// ═══════════════════════════════════════════════════════════════════════════
// LAS PANTALLAS YA REHECHAS con el sistema del prototipo (fuera de la envoltura ui-v2). Una ruta por línea, en orden alfabético: varias
// personas agregan aquí a la vez. `*` es un segmento de identificador (uuid, folio, teléfono): solo empata con segmentos que traen un dígito,
// así `/dashboard/*` es la ficha de una liquidación y nunca `/dashboard/viajes`. Al portar la última, esto y la envoltura se borran.
// ═══════════════════════════════════════════════════════════════════════════
export const RUTAS_PROTO: readonly string[] = [
  '/dashboard',
];

/** ¿Esta ruta ya usa el sistema del prototipo? */
export function esRutaProto(ruta: string, rutas: readonly string[] = RUTAS_PROTO): boolean {
  const limpia = ruta.replace(/\/+$/, '') || '/';
  const segmentos = limpia.split('/');
  return rutas.some((r) => {
    if (r === limpia) return true;
    if (!r.includes('*')) return false;
    const patron = r.split('/');
    return patron.length === segmentos.length && patron.every((p, i) => (p === '*' ? /\d/.test(segmentos[i]) : p === segmentos[i]));
  });
}
