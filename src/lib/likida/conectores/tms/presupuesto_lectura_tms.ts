// ═══════════════════════════════════════════════════════════════════════════
// F14 (escaneo de seguridad del 2-dic-2026): EL PRESUPUESTO DE LO QUE UN LECTOR DEL TMS PUEDE LEER.
//
// El pull del TMS lee un servidor que la FLOTA configura (`base_url`): para Likida es un tercero. `httpsPublico` ya acota CADA respuesta a
// 8 MiB, pero el lector sumaba páginas sin tope propio: hasta `maxPaginas` (50; 200 en `muestra-tms`) páginas de 8 MiB y, si el servidor
// ignora el tamaño de página, cientos de miles de objetos pequeños por página. Todo eso se interpreta de forma SÍNCRONA (JSON.parse,
// `aEntrada`/`convertirBitacoraMuestra` por fila, dos `JSON.stringify` por fila en `construir`) dentro de la misma función serverless que
// manda las entregas de las demás flotas, y ni un temporizador ni `conRelojDuro` pueden dispararse en medio de un trabajo síncrono.
//
// Dos presupuestos, los dos por LECTOR (= una flota en una pasada del cron: `lectoresDesglosesTms` crea lectores nuevos cada vez):
//   · VENTANA — lo que pesa y cuántas filas trae UNA lectura completa de `[desde, hasta]`, sumando todas sus páginas.
//   · PASADA  — lo mismo sumado sobre TODAS las lecturas REALES del lector (las que de verdad piden al TMS). `crearLectorDeVentana` guarda
//               la lectura de la pasada y contesta de memoria las llamadas siguientes a `listar` (el pull hace ~16 por pasada: relectura
//               ampliada de 14 días + páginas de 100), así que esas NO cuentan otra vez. Antes cada llamada volvía a pedir la ventana
//               entera y cada relectura contaba como lectura nueva: con R > ~3 250 filas en 14 días el tope de la pasada se agotaba EN
//               CADA PASADA (R4-T1) y la flota no recibía nada nuevo hasta el aviso de atasco.
// Es por flota y NO global a propósito: un presupuesto compartido dejaría que una flota hostil agotara el de las demás.
//
// Al excederse se LANZA `TmsNoDisponible` con frase propia (nunca el cuerpo del proveedor): el pull deja el cursor intacto, no se
// devuelve NI UNA fila de la lectura y el motivo queda en `ultimo_error` de la flota. «Falla cerrado y lo dice».
//
// POR QUÉ ESTOS NÚMEROS: salen de constantes que ya existen en este directorio, no de una cifra nueva. `MAX_FILAS` (10 000) es el tope de
// filas por lectura que ya aplica `aplicarMapeo` al camino por API del mismo conector; `MAX_BYTES_EXPORTACION` (25 MiB) es el tope del plan
// B (lo que pesa una exportación completa del cliente). Los volúmenes reales del piloto —18 a 48 bitácoras por pasada, unos cuantos KB cada
// una, y un pico único de 447— quedan decenas de veces por debajo. La pasada admite 4 ventanas llenas: una pasada legítima hace UNA lectura real
// (a lo sumo otra, si una relectura arranca antes de la guardada o la guardada ya venció) y el tope sigue acotando lo que de verdad se
// descarga y se interpreta.
// ═══════════════════════════════════════════════════════════════════════════
import { TmsNoDisponible } from '../../liquidacion_externa/desglose_puerto';
import { MAX_BYTES_EXPORTACION } from './archivo';
import { MAX_FILAS } from './mapeo';

export interface TopesDeLectura {
  /** Filas que puede traer UNA lectura completa (todas sus páginas). */
  filasVentana: number;
  /** Bytes de respuesta que puede pesar UNA lectura completa (todas sus páginas). */
  bytesVentana: number;
  /** Filas que puede leer el lector en TOTAL durante una pasada (todas sus lecturas REALES al TMS). */
  filasPasada: number;
  /** Bytes de respuesta que puede leer el lector en TOTAL durante una pasada (todas sus lecturas REALES al TMS). */
  bytesPasada: number;
}

/** La ventana admite lo que el camino por API del conector ya admite por lectura; la pasada, 4 ventanas llenas. */
export const TOPES_DE_LECTURA: Readonly<TopesDeLectura> = {
  filasVentana: MAX_FILAS,
  bytesVentana: MAX_BYTES_EXPORTACION,
  filasPasada: MAX_FILAS * 4,
  bytesPasada: MAX_BYTES_EXPORTACION * 4,
};

/** Una lectura completa en curso: se le cuenta cada página ANTES de interpretarla o guardarla. */
export interface VentanaDeLectura {
  /** Cuenta el peso de una respuesta ANTES de interpretarla (JSON.parse es síncrono). Lanza si la ventana o la pasada se pasan. */
  pesar(cuerpo: string): void;
  /** Cuenta las filas de una página ya interpretada ANTES de guardarlas. Lanza si la ventana o la pasada se pasan. */
  contar(filas: number): void;
}

export interface PresupuestoDeLectura {
  /** Abre el conteo de UNA lectura completa de ventana; la pasada se acumula entre todas las que abra este presupuesto. */
  abrirVentana(): VentanaDeLectura;
}

const MIB = 1024 * 1024;
const comoBytes = (n: number): string => (n >= MIB ? `${Math.ceil(n / MIB)} MiB` : `${n} bytes`);

function excedido(alcance: 'ventana' | 'pasada', magnitud: 'bytes' | 'filas', tope: number): TmsNoDisponible {
  const cuanto = magnitud === 'bytes' ? comoBytes(tope) : `${tope} filas`;
  const donde = alcance === 'ventana' ? 'una lectura' : 'esta pasada';
  return new TmsNoDisponible(
    `El sistema de transporte devolvió más datos de los permitidos en ${donde} (tope de ${cuanto}). Se rechazó la lectura completa y el cursor no avanzó.`,
  );
}

/**
 * Un presupuesto por lector (una flota en una pasada). `topes` solo se pasa en pruebas: cada tope ausente cae al de `TOPES_DE_LECTURA`
 * (se resuelve campo por campo; un `undefined` explícito NO apaga un tope).
 */
export function crearPresupuestoDeLectura(topes: Partial<TopesDeLectura> = {}): PresupuestoDeLectura {
  const t: TopesDeLectura = {
    filasVentana: topes.filasVentana ?? TOPES_DE_LECTURA.filasVentana,
    bytesVentana: topes.bytesVentana ?? TOPES_DE_LECTURA.bytesVentana,
    filasPasada: topes.filasPasada ?? TOPES_DE_LECTURA.filasPasada,
    bytesPasada: topes.bytesPasada ?? TOPES_DE_LECTURA.bytesPasada,
  };
  let bytesPasada = 0;
  let filasPasada = 0;
  return {
    abrirVentana(): VentanaDeLectura {
      let bytes = 0;
      let filas = 0;
      return {
        pesar(cuerpo: string): void {
          const n = Buffer.byteLength(cuerpo, 'utf8');
          bytes += n;
          bytesPasada += n;
          if (bytes > t.bytesVentana) throw excedido('ventana', 'bytes', t.bytesVentana);
          if (bytesPasada > t.bytesPasada) throw excedido('pasada', 'bytes', t.bytesPasada);
        },
        contar(n: number): void {
          filas += n;
          filasPasada += n;
          if (filas > t.filasVentana) throw excedido('ventana', 'filas', t.filasVentana);
          if (filasPasada > t.filasPasada) throw excedido('pasada', 'filas', t.filasPasada);
        },
      };
    },
  };
}
