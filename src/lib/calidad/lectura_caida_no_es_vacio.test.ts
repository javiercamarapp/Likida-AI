import { describe, expect, it } from 'vitest';
import { archivosFuente, leer, rel } from './escanear-fuentes';

// A78-FRO-01 [ALTO]: una cifra tiene tres estados (`ui-v2/graficas/cifra.tsx:31`)
// y sólo `'error'` pinta el bloque con `role="alert"` y el botón Reintentar
// (`:115-120`); `'vacio'` deja el mensaje como una nota muda (`:126`). El VALOR
// se renderiza igual en los dos (`sinValor`, `:100`), así que la regla «fallar
// cerrado y decirlo» se cumplía en el dato y se rompía en la capa que el
// contralor mira: siete tiras anunciaban «no se pudo leer» con el estado de
// «vacío», sin alerta y sin salida.
//
// La guarda es de CLASE, no de sitio: lo que prohíbe es la CONTRADICCIÓN entre
// un mensaje que dice «no se pudo leer/contar» y un estado que dice «vacío».
// Un `'vacio'` con un mensaje de ausencia real («sin cargas registradas») es
// correcto y no cae aquí.
const PATRON_ESTADO = /estado:\s*'vacio'/;
const PATRON_MENSAJE = /no.?[sS]e.?[pP]udo|noSePudo/;
const PATRON_ERROR = /estado:\s*'error'/;

function sinComentarios(t: string): string {
  return t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Renglones que afirman un fallo de lectura y lo pintan como vacío. */
export function renglonesContradictorios(fuente: string): string[] {
  return sinComentarios(fuente)
    .split('\n')
    .filter((l) => PATRON_ESTADO.test(l) && PATRON_MENSAJE.test(l) && !PATRON_ERROR.test(l));
}

describe('una lectura caída no se pinta como «vacío» (A78-FRO-01)', () => {
  const infractores = [...archivosFuente()]
    .flatMap((p) => renglonesContradictorios(leer(p)).map(() => rel(p)));

  it('ninguna cifra anuncia «no se pudo leer» con el estado de «vacío»', () => {
    expect(
      [...new Set(infractores)].sort(),
      'usa `estado: \'error\'` (role="alert" + Reintentar) cuando el mensaje dice que la lectura falló',
    ).toEqual([]);
  });

  it('detecta la forma prohibida y respeta la legítima (mutación)', () => {
    // La forma prohibida: mensaje de fallo, estado de vacío.
    expect(renglonesContradictorios(
      "{ estado: 'vacio' as const, mensaje: tr('x.noSePudoLeer') }",
    )).toHaveLength(1);
    // Legítima: vacío con mensaje de ausencia real.
    expect(renglonesContradictorios(
      "{ estado: 'vacio' as const, mensaje: tr('x.sinCargasRegistradas') }",
    )).toHaveLength(0);
    // Legítima: el fallo YA va como error (el patrón de `back-office/contabilidad`).
    expect(renglonesContradictorios(
      "l.estado === 'error' ? { estado: 'error', mensaje: t('c.no_se_pudo_leer') } : { estado: 'vacio', mensaje: t('bo.no_disponible') }",
    )).toHaveLength(0);
    // Un comentario no cuenta.
    expect(renglonesContradictorios(
      "// { estado: 'vacio', mensaje: 'no se pudo leer' }",
    )).toHaveLength(0);
  });
});
