// ═══════════════════════════════════════════════════════════════════════════
// LA SECCIÓN "ACREDITABLE / RECUPERABLE", EN RENGLONES LISTOS PARA IMPRIMIR.
//
// Es la sección que vende, y por eso es la que más se puede sobrepromever. Vive
// aquí y no dentro del dibujado del PDF por la misma razón que
// `filasDeducibilidad`: lo que el contralor lee tiene que poder probarse sin
// abrir un PDF.
//
// LA REGLA DE ESTA SECCIÓN: una cifra en el papel con un artículo citado al
// lado es una AFIRMACIÓN. Si el motor no puede sostenerla entera, el renglón
// tiene que decir qué parte no sostiene — en el mismo papel, no en un YAML.
// ═══════════════════════════════════════════════════════════════════════════

import type { Liquidacion } from '@/types/likida';
// `litros` va con alias: este archivo tiene una VARIABLE con ese nombre (el
// número de litros) y el import la haría sombra dentro de la función.
import { mxn, litros as fmtLitros } from '@/lib/formato';
import { citaLif, topeIngresosPeajeMxn } from '../normas/lif';
import { avisoRmf918 } from '../normas/consulta';


/** `bueno` = cifra que el motor sostiene entera. `condicionado` = depende de
 *  algo que el motor NO verifica, y el pie dice de qué. */
export type TonoAcreditable = 'bueno' | 'condicionado';

export interface FilaAcreditable {
  label: string;
  /** Ya formateado: pesos o litros. Quien dibuja no decide la unidad. */
  valor: string;
  tono: TonoAcreditable;
  /** Notas al pie de ESTE renglón. Van pegadas a él, no juntas al final: un pie
   *  que se lee bajo otro renglón dice lo contrario de lo que quiere decir. */
  pies: string[];
}

/**
 * El estímulo de peaje se calcula sobre el importe SIN IVA de las casetas.
 *
 * `normas/lif-2026-20-A.yaml` dice "hasta en un 50 por ciento del GASTO TOTAL
 * EROGADO por este concepto", y durante semanas esa frase se trató como una
 * pregunta abierta (hallazgo H4 de la ficha). Ya no lo es: la regla que
 * instrumenta el estímulo, `normas/rmf-2026-9.1.8.yaml` fr. IV
 * (`verificado_fuente_primaria`), fija la base literalmente: "se aplicará al
 * importe pagado por concepto del uso de la infraestructura carretera de
 * cuota, SIN INCLUIR EL IVA, el factor de 0.5". H4 está RESUELTO desde el
 * 14-ago-2026 y la base del motor es la que la regla ordena.
 *
 * AUDITORÍA 18, A8: el pie anterior decía "si su contador toma el total con
 * IVA, la cifra sube alrededor de 13.8%". Dos fallas en una línea: invitaba a
 * sobreacreditar contra el texto de la regla (sobre $10,000 de casetas son $800
 * de más), y el porcentaje estaba invertido (de $5,000 a $5,800 la cifra sube
 * 16%; 13.8% es la relación inversa). Sugerirlo sería práctica de Likida, no
 * del cliente (criterio 1/LIF/PI del Anexo 3). El pie ahora dice cuál base se
 * usó, por qué no se toma la otra, y nada más.
 */
export function baseEstimuloPeaje(anioEjercicio: number): string {
  return (
  'Base usada: el importe SIN IVA de las casetas con CFDI verificado, por el factor 0.5. Así lo fija la RMF 2026 ' +
  'regla 9.1.8 fr. IV ("sin incluir el IVA"); la frase "50% del gasto total erogado" de la LIF no autoriza tomar el ' +
  'total con IVA como base.' + avisoRmf918(anioEjercicio));
}

/** La base del ejercicio 2026: el texto de los PDF ya archivados no cambia. */
export const BASE_ESTIMULO_PEAJE = baseEstimuloPeaje(2026);

/**
 * Las condiciones del estímulo de peaje que el papel tiene que nombrar.
 *
 * Las CUATRO de fondo vienen de `estimulo_peaje.condiciones` en
 * `normas/lif-2026-20-A.yaml` (`verificado_fuente_primaria`). El motor no
 * conoce NINGUNA: no sabe los ingresos de la flota, ni si es parte relacionada,
 * ni si la caseta pertenece a la Red Nacional de Autopistas de Cuota — dispara
 * con `concepto === 'caseta'` a secas (hallazgos H5 y H6 de la ficha). Imprimir
 * la cifra en verde y en negritas sin decirlo le entrega el estímulo, con el
 * artículo citado al lado, a una flota con ingresos ≥ $300M o que sea parte
 * relacionada. Y el criterio 1/LIF/PI del Anexo 3 alcanza a "quien preste
 * servicios": esa práctica sería de Likida, no del cliente.
 *
 * AUDITORÍA 18, A7: la frase decía "El estímulo exige las cuatro" y era
 * exhaustiva — omitía las TRES de forma de `normas/rmf-2026-9.1.8.yaml`
 * (`verificado_fuente_primaria`): el aviso de marzo con inventario de
 * vehículos (fr. I), la bitácora de viaje conciliada con el estado de cuenta
 * del TAG (fr. II) y el pago electrónico de cada caseta (fr. III). El contralor
 * que verificaba las cuatro concluía que el estímulo procedía. De las tres, el
 * motor solo cierra la del pago: las casetas en efectivo ya no entran a la
 * cifra (`MEDIOS_ELECTRONICOS_PEAJE`); las otras dos corren por cuenta de la
 * flota y el papel lo dice.
 */
export function condicionesEstimuloPeaje(anioEjercicio: number): string {
  const tope = topeIngresosPeajeMxn(anioEjercicio);
  return (
  'Likida NO verifica la elegibilidad. El estímulo exige las cuatro condiciones de la LIF: dedicarse EXCLUSIVAMENTE al ' +
  'transporte terrestre de carga, pasaje o turismo; que las casetas sean de la Red Nacional de Autopistas de Cuota; ' +
  (tope === null ? `ingresos anuales menores al tope de la ley del ejercicio ${anioEjercicio}` : `ingresos anuales menores a $${tope / 1_000_000} millones`) +
  '; y no ser parte relacionada (LISR art. 179). Y los tres requisitos de la ' +
  'RMF 2026 regla 9.1.8: presentar en marzo el aviso con el inventario de vehículos (fr. I), llevar la bitácora de ' +
  'viaje conciliada con el estado de cuenta del TAG (fr. II) y pagar cada caseta por medio electrónico (fr. III). ' +
  'La cifra de arriba solo incluye casetas cuyo CFDI declara pago electrónico; lo demás, confírmelo con su contador.' +
  avisoRmf918(anioEjercicio));
}

/** Las condiciones del ejercicio 2026: el texto de los PDF ya archivados no cambia. */
export const CONDICIONES_ESTIMULO_PEAJE = condicionesEstimuloPeaje(2026);

/** El estímulo del art. 20 ap. A es ingreso acumulable: el neto es menor. */
export const NOTA_INGRESO_ACUMULABLE =
  'Los estímulos del art. 20 ap. A son ingreso acumulable para ISR: el beneficio neto es menor.';

/**
 * El IEPS de diésel se entrega en LITROS, no en pesos: el estímulo es cuota
 * SEMANAL disminuida × litros y sin el acuerdo del DOF no se puede calcular
 * aquí. Decisión D2 del roadmap.
 */
export const NOTA_LITROS_DIESEL =
  'El estímulo de diésel se calcula con la cuota SEMANAL vigente al momento de cada compra; se entregan los litros ' +
  'para que su contador aplique la cuota fechada.';

/**
 * Devuelve los renglones de la sección, o `null` si no hay nada que acreditar.
 *
 * `piesGenerales` va debajo del bloque entero (aplica a todos los renglones);
 * lo específico de un renglón va en su propio `pies`.
 */
export function filasAcreditables(
  liq: Pick<Liquidacion, 'ivaAcreditable' | 'peajeAcreditable' | 'litrosDieselAcreditables'>,
  /** Ejercicio de los comprobantes: decide qué LIF se cita y qué tope se imprime. */
  anioEjercicio = 2026,
): { filas: FilaAcreditable[]; piesGenerales: string[] } | null {
  const litros = liq.litrosDieselAcreditables ?? 0;
  const filas: FilaAcreditable[] = [];

  if (litros > 0) {
    filas.push({
      label: `Diésel elegible para el estímulo de IEPS (${citaLif(anioEjercicio)} art. 20, ap. A)`,
      valor: fmtLitros(litros),
      tono: 'condicionado',
      pies: [NOTA_LITROS_DIESEL],
    });
  }
  if (liq.ivaAcreditable > 0) {
    filas.push({
      label: 'IVA acreditable (LIVA art. 5)',
      valor: mxn(liq.ivaAcreditable),
      tono: 'bueno',
      pies: [],
    });
  }
  if (liq.peajeAcreditable > 0) {
    filas.push({
      // La condición va en el LABEL y no solo en el pie: el renglón es lo que se
      // skimmea, y "Estímulo de peaje 50%" a secas se lee como un derecho ya
      // ganado.
      label: `Estímulo de peaje 50% (${citaLif(anioEjercicio)} art. 20, ap. A) — sujeto a elegibilidad`,
      valor: mxn(liq.peajeAcreditable),
      tono: 'condicionado',
      pies: [baseEstimuloPeaje(anioEjercicio), condicionesEstimuloPeaje(anioEjercicio)],
    });
  }

  if (!filas.length) return null;
  return { filas, piesGenerales: [NOTA_INGRESO_ACUMULABLE] };
}
