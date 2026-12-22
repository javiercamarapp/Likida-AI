import { Suspense, type ReactNode } from 'react';
import { LimiteError } from './limite-error';
import { textoUi } from '@/app/ui-proto/logica/texto-ui';

// ═══════════════════════════════════════════════════════════════════════════
// FE-14 — STREAMING POR TARJETA.
//
// Hasta hoy no había UN solo `<Suspense>` en /dashboard ni en /admin: todas
// las páginas son `force-dynamic` y abrían con un `Promise.all` gigante (16
// consultas en el Resumen, 13 en el agente de Liquidación, 8 en el Panel del
// contador). Next no manda un byte hasta que la función de la página regresa,
// así que el usuario miraba el logo respirando (`loading.tsx`) durante lo que
// tardara la consulta MÁS LENTA — el saludo, la barra y los KPIs baratos
// esperaban a la gráfica de 12 semanas.
//
// El patrón que sustituye a eso, y que estas piezas hacen barato de escribir:
//
//   1. La página LANZA todas las promesas de una (sin `await`) — mismo
//      paralelismo que daba `Promise.all`. Pasar la PROMESA, nunca el valor
//      ya esperado: un `await` en el padre re-serializa lo que se acaba de
//      paralelizar, que es la trampa clásica de esta migración.
//   2. Cada tarjeta se envuelve en `<Bloque>` con un esqueleto de SU forma y
//      SU altura, y adentro un componente `async` que solo espera SUS
//      promesas. Lo barato sale con el primer flush; lo caro llega después
//      por el mismo stream, sin recargar.
//   3. El manejo de error por bloque se conserva entero: las secciones que ya
//      usaban `safe()` siguen resolviendo a `null` y pintando su leyenda
//      honesta ("no se pudo leer" ≠ "cero"), y `LimiteError` cubre a las que
//      lanzan de verdad — la tarjeta rota enseña `EstadoError` y sus hermanas
//      ni se enteran.
//
// LA REGLA DEL ESQUELETO: misma altura aproximada que el contenido real. Un
// esqueleto de 40px donde luego caen 300 produce el salto de layout que el
// streaming venía a evitar; por eso `EsqTabla` pide cuántas filas van a caer.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Una sección que llega por streaming: límite de error POR FUERA (Suspense no
 * atrapa errores, solo espera) y el esqueleto como fallback mientras su
 * consulta viaja.
 */
export function Bloque({ mensaje, esqueleto, children }: {
  /** Qué se le dice al usuario si ESTE bloque revienta (no la página). */
  mensaje: string;
  /** El esqueleto de la forma y la altura del contenido real. */
  esqueleto: ReactNode;
  children: ReactNode;
}) {
  return (
    <LimiteError mensaje={mensaje}>
      <Suspense fallback={esqueleto}>{children}</Suspense>
    </LimiteError>
  );
}

/**
 * Marca una promesa como YA OBSERVADA sin cambiarla ni tragarse su error.
 *
 * Una promesa que se lanza aquí arriba y se espera dentro de un `<Suspense>`
 * pasa un rato sin nadie escuchándola. Si revienta en ese hueco, Node la
 * cuenta como `unhandledRejection` — que en producción puede tumbar el
 * proceso entero por una consulta caída. El `.catch` vacío ADJUNTA un
 * observador (y devuelve otra promesa que nadie usa); la original sigue
 * rechazando igual, y el bloque que la espera sigue viendo el error y
 * pintando su `EstadoError`.
 *
 * Las envueltas en `safe()` no lo necesitan —resuelven a `null` y jamás
 * rechazan—; esto es para las que fallan CERRADO a propósito.
 */
export function vigilar<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

/** Una tabla con su encabezado y N filas parejas (la `.tbl` del prototipo) mientras llega la lista. */
export function EsqTabla({ filas = 6 }: { filas?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label={textoUi()('comun.cargando')} className="tbl-w">
      <table className="tbl" aria-label="Cargando" aria-hidden="true">
        <thead><tr>{COLUMNAS_ESQ.map((a) => <th scope="col" key={a}><span className="sk-esq" data-a="s" /></th>)}</tr></thead>
        <tbody>{Array.from({ length: filas }, (_, i) => <tr key={i}>{COLUMNAS_ESQ.map((a) => <td key={a}><span className="sk-esq" data-a={a} /></td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}
const COLUMNAS_ESQ = ['l', 'm', 's', 'xs'] as const;
