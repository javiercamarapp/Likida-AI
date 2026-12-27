/**
 * Quita los espacios y tabuladores que quedan antes de cada salto de línea, en tiempo LINEAL. La expresión `/[ \t]+\n/g` hace lo mismo,
 * pero ante una corrida larga de espacios sin salto la recorre una vez por cada espacio (cuadrático): un archivo de 1 MB la detenía minutos.
 */
export function sinEspaciosAntesDeSalto(texto: string): string {
  const partes: string[] = [];
  let desde = 0;
  for (let salto = texto.indexOf('\n'); salto >= 0; salto = texto.indexOf('\n', desde)) {
    let fin = salto;
    while (fin > desde && (texto.charCodeAt(fin - 1) === 32 || texto.charCodeAt(fin - 1) === 9)) fin -= 1;
    partes.push(texto.slice(desde, fin));
    desde = salto + 1;
  }
  partes.push(texto.slice(desde));
  return partes.join('\n');
}
