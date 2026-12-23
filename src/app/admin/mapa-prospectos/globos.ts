/** Un globo de ciudad en la pantalla: su centro en pixeles y su diámetro. */
export interface Globo { x: number; y: number; lado: number }

/**
 * Qué globos se pintan para que ninguno tape a otro. Entran en orden (el mayor primero): uno que choque con otro ya puesto se
 * oculta y vuelve a salir al acercar, cuando ya caben los dos.
 */
export function globosQueCaben(globos: readonly Globo[], aire = 2): boolean[] {
  const puestos: Globo[] = [];
  return globos.map((g) => {
    const cabe = puestos.every((p) => Math.hypot(p.x - g.x, p.y - g.y) >= (p.lado + g.lado) / 2 + aire);
    if (cabe) puestos.push(g);
    return cabe;
  });
}
