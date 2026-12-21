import { describe, it, expect } from 'vitest';
import { corpusContador } from './contador';

// ═══════════════════════════════════════════════════════════════════════════
// A70-AGE-01 (ALTO, heredado de A69-FIS-03) — LA TABLA DE CUOTAS QUE SE QUEDÓ
// CORTA Y VIAJABA SIN MARCA AL PROMPT DEL CONTADOR.
//
// `normas/datos/cuota-ieps-diesel.yaml` termina en la semana
// 2026-09-05 a 2026-09-11 y NO declara `fecha_vigencia_hasta` (sus fechas van
// indentadas bajo `semanas:`). El marcador de vencimiento de `corpusContador`
// sólo miraba `^fecha_vigencia_hasta:`, así que la tabla viajaba ÍNTEGRA y SIN
// MARCA: el agente que le habla al comprador afirmaba $0.6787/litro con
// «CERTEZA: AFIRMABLE» 87 días después de que esa semana terminó. La cuota se
// movió 3.8× en las 7 semanas capturadas, así que no es un redondeo.
//
// La calculadora pública SÍ tenía candado (`cuotaDieselVigente` devuelve null
// fuera de rango, nunca cae al último valor). El agente, no.
//
// Los relojes se pasan EXPLÍCITOS: sin congelar `hoy`, esta prueba cambia de
// veredicto con el calendario y dejaría de medir en cuanto alguien capture
// una semana nueva.
// ═══════════════════════════════════════════════════════════════════════════

const DIESEL = 'datos/cuota-ieps-diesel.yaml';
const ULTIMA_SEMANA = '2026-09-11';

// Dentro de la última semana capturada: la tabla alcanza, no hay nada que avisar.
const DENTRO = new Date('2026-09-10T18:00:00Z');
// Después: la tabla ya no cubre "hoy".
const DESPUES = new Date('2026-12-07T18:00:00Z');
// Un día después del corte: el límite exacto, no sólo "mucho después".
const UN_DIA_DESPUES = new Date('2026-09-12T18:00:00Z');

const encabezadoDe = (corpus: string, archivo: string): string =>
  corpus.split('\n').find((l) => l.includes(`FICHA ${archivo}`)) ?? '';

describe('A70-AGE-01 · la ficha de DATOS avisa que se quedó corta', () => {
  it('después del corte, el encabezado dice hasta dónde llegan los datos', () => {
    const enc = encabezadoDe(corpusContador(DESPUES), DIESEL);

    expect(enc).toContain(`DATOS SOLO HASTA EL ${ULTIMA_SEMANA}`);
    // Lo que el agente tiene que hacer, dicho en el propio encabezado.
    expect(enc).toContain('NO afirmes una cuota de una semana posterior');
    expect(enc).toContain('falta capturarla');
  });

  it('el aviso aparece desde el día siguiente al corte, no sólo meses después', () => {
    expect(encabezadoDe(corpusContador(UN_DIA_DESPUES), DIESEL))
      .toContain(`DATOS SOLO HASTA EL ${ULTIMA_SEMANA}`);
  });

  it('dentro de la última semana capturada NO se avisa nada', () => {
    expect(encabezadoDe(corpusContador(DENTRO), DIESEL)).not.toContain('DATOS SOLO HASTA');
  });

  it('la cifra de la última semana sigue viajando: el aviso no censura la tabla', () => {
    // El agente debe poder decir «la del 5-11 de septiembre fue 0.6787», lo que
    // no puede es presentarla como la de hoy.
    expect(corpusContador(DESPUES)).toContain('0.6787');
  });

  it('a una ficha NORMATIVA no se le cuelga el aviso de datos', () => {
    const c = corpusContador(DESPUES);
    expect(encabezadoDe(c, 'lisr-27-III.yaml')).not.toContain('DATOS SOLO HASTA');
    expect(encabezadoDe(c, 'lif-2026-20-A.yaml')).not.toContain('DATOS SOLO HASTA');
  });

  it('no se reusa la palabra VENCIDA: una tabla corta no es una norma derogada', () => {
    // Es además el contrato que fija `vigencia_a39.test.ts` («antes del 2027
    // ninguna ficha va marcada como vencida»): este arreglo no lo rompe.
    const enc = encabezadoDe(corpusContador(DESPUES), DIESEL);
    expect(enc).not.toContain('VENCIDA');
    expect(corpusContador(DESPUES)).not.toContain('VENCIDA');
  });
});
