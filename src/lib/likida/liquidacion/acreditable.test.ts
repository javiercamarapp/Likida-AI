import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { filasAcreditables, BASE_ESTIMULO_PEAJE, CONDICIONES_ESTIMULO_PEAJE } from './acreditable';
import { cuadrarViaje } from '../cuadre/engine';

// ═══════════════════════════════════════════════════════════════════════════
// EL ESTÍMULO DE PEAJE SE IMPRIMÍA COMO UN DERECHO YA GANADO.
//
// Caseta timbrada de $1,160 (SubTotal $1,000 + IVA $160) → el motor devuelve
// `peajeAcreditable = 500` y el PDF imprimía, en VERDE y en negritas:
//
//     Estímulo de peaje 50% (LIF 2026 art. 20, ap. A)        $500.00
//
// con dos huecos que el papel no confesaba:
//
//  1. LA BASE. `normas/lif-2026-20-A.yaml` dice "50% del GASTO TOTAL EROGADO";
//     el motor usa el importe SIN IVA. Sobre $1,160 la ley SOLA admitía leerse
//     como $580, no $500 (hallazgo H4 de la ficha). La RMF 2026 regla 9.1.8
//     fr. IV lo cerró: "sin incluir el IVA, el factor de 0.5" — H4 RESUELTO el
//     14-ago-2026. Lo exigible al papel es decir cuál base usó y POR QUÉ no se
//     toma la otra. AUDITORÍA 18, A8: el pie invitaba a subir la base 13.8%
//     "si su contador toma el total con IVA" — contra la regla y con el
//     porcentaje invertido (es 16%). Eso ya no se imprime.
//  2. LA ELEGIBILIDAD. El motor dispara con `concepto === 'caseta'` a secas: no
//     conoce los ingresos de la flota, ni su relación de partes, ni si la
//     caseta es de la Red Nacional de Autopistas de Cuota (H5 y H6). Una flota
//     con ingresos ≥ $300M se llevaba el estímulo impreso con el artículo al
//     lado, y el criterio 1/LIF/PI alcanza a "quien preste servicios".
// ═══════════════════════════════════════════════════════════════════════════

const liq = (extra: Partial<Parameters<typeof filasAcreditables>[0]> = {}) => ({
  ivaAcreditable: 0, peajeAcreditable: 0, litrosDieselAcreditables: 0, ...extra,
});

describe('filasAcreditables — el peaje deja de afirmarse solo', () => {
  it('sin nada que acreditar no hay sección', () => {
    expect(filasAcreditables(liq())).toBe(null);
  });

  it('el renglón de peaje dice CUÁL BASE usó', () => {
    const r = filasAcreditables(liq({ peajeAcreditable: 500 }))!;
    const peaje = r.filas.find((f) => f.label.includes('peaje'))!;
    expect(peaje.valor).toBe('$500.00');
    expect(peaje.pies).toContain(BASE_ESTIMULO_PEAJE);
    expect(BASE_ESTIMULO_PEAJE).toContain('SIN IVA');
    // Con la norma que la fija, citada en el papel (RMF 2026 9.1.8 fr. IV).
    expect(BASE_ESTIMULO_PEAJE).toContain('9.1.8');
    expect(BASE_ESTIMULO_PEAJE).toContain('sin incluir el IVA');
    // Y dice que la frase de la LEY no autoriza la otra base, en vez de
    // invitar a usarla.
    expect(BASE_ESTIMULO_PEAJE).toContain('gasto total erogado');
    expect(BASE_ESTIMULO_PEAJE).toContain('no autoriza');
  });

  it('A8: el pie NO invita a sobreacreditar con el total con IVA ni trae el 13.8% invertido', () => {
    // Sobre $10,000 de casetas la invitación valía $800 de acreditamiento
    // inexistente, y el porcentaje impreso era la relación inversa.
    expect(BASE_ESTIMULO_PEAJE).not.toContain('13.8');
    expect(BASE_ESTIMULO_PEAJE).not.toMatch(/sube/i);
    expect(BASE_ESTIMULO_PEAJE).not.toMatch(/si su contador toma/i);
  });

  it('el renglón de peaje enumera las CUATRO condiciones de elegibilidad', () => {
    const r = filasAcreditables(liq({ peajeAcreditable: 500 }))!;
    const peaje = r.filas.find((f) => f.label.includes('peaje'))!;
    expect(peaje.pies).toContain(CONDICIONES_ESTIMULO_PEAJE);
    for (const condicion of ['EXCLUSIVAMENTE', 'Red Nacional de Autopistas de Cuota', '$300 millones', 'parte relacionada']) {
      expect(CONDICIONES_ESTIMULO_PEAJE).toContain(condicion);
    }
    // Y dice quién NO las verificó, que es lo que evita que el papel se lea como
    // un dictamen de elegibilidad.
    expect(CONDICIONES_ESTIMULO_PEAJE).toContain('Likida NO verifica');
  });

  it('A7: el pie también nombra los tres requisitos de forma de la RMF 2026 9.1.8', () => {
    // "El estímulo exige las cuatro" era exhaustivo y omitía la regla que lo
    // instrumenta: el contralor que verificaba las cuatro daba por procedente
    // un estímulo que la fr. III mata en cada caseta pagada en ventanilla.
    expect(CONDICIONES_ESTIMULO_PEAJE).toContain('9.1.8');
    for (const requisito of ['aviso', 'bitácora', 'medio electrónico']) {
      expect(CONDICIONES_ESTIMULO_PEAJE).toContain(requisito);
    }
    // Y dice cuál de las tres SÍ cerró el motor, para que la cifra no se lea
    // como si incluyera casetas en efectivo.
    expect(CONDICIONES_ESTIMULO_PEAJE).toContain('solo incluye casetas cuyo CFDI declara pago electrónico');
    expect(CONDICIONES_ESTIMULO_PEAJE).not.toMatch(/exige las cuatro\./);
  });

  it('el peaje NO se pinta como cifra sostenida entera', () => {
    const r = filasAcreditables(liq({ peajeAcreditable: 500 }))!;
    const peaje = r.filas.find((f) => f.label.includes('peaje'))!;
    expect(peaje.tono).toBe('condicionado');
    // La condición también en el label: es el renglón lo que se skimmea.
    expect(peaje.label).toContain('sujeto a elegibilidad');
  });

  it('el IVA sí se sostiene entero: es la única cifra en verde', () => {
    const r = filasAcreditables(liq({ ivaAcreditable: 689.66, peajeAcreditable: 500, litrosDieselAcreditables: 200 }))!;
    const buenas = r.filas.filter((f) => f.tono === 'bueno').map((f) => f.label);
    expect(buenas).toEqual(['IVA acreditable (LIVA art. 5)']);
  });

  it('los litros de diésel siguen entregándose en LITROS, no en pesos', () => {
    const r = filasAcreditables(liq({ litrosDieselAcreditables: 200 }))!;
    expect(r.filas[0].valor).toBe('200 L');
    expect(r.filas[0].pies.join(' ')).toContain('cuota SEMANAL');
  });

  // AUDITORÍA 8 · CRÍTICO de pruebas (superviviente de la ronda 6): `litros > 0`
  // mutado a `litros !== 0` seguía verde en 1299/1300 pruebas — nada probaba un
  // valor negativo, que las dos condiciones tratan distinto.
  it('litros negativos NO arman el renglón del estímulo (litros > 0, no !== 0)', () => {
    expect(filasAcreditables(liq({ litrosDieselAcreditables: -5 }))).toBe(null);
  });

  it('el aviso de ingreso acumulable sigue debajo de todo el bloque', () => {
    const r = filasAcreditables(liq({ ivaAcreditable: 100 }))!;
    expect(r.piesGenerales.join(' ')).toContain('ingreso acumulable');
  });

  it('cuadra con la cifra que produce el motor real sobre una caseta timbrada', () => {
    // El escenario del hallazgo, corrido de punta a punta.
    const cuadre = cuadrarViaje({
      viajeId: 'v-peaje', anticipo: 1160, politica: [{ concepto: 'caseta' }],
      estimulos: { peajeFactor: 0.5, viaticosTopeFiscalDiarioMxn: 750, efectivoTopeMxn: 2000 },
      // El motor es fail-closed: este escenario dorado representa una flota
      // que sí presentó la declaración de elegibilidad, no una inferencia.
      elegiblePeaje: true,
      gastos: [{
        id: 'g1', concepto: 'caseta', monto: 1160, fecha: '2026-07-20', cfdiUuid: 'u-caseta',
        // AUDITORÍA 8: CFDI ya verificado — receptor presente a propósito.
        rfcReceptor: 'REC010101AA1',
        xmlVerificado: true, subTotal: 1000, ivaTraslado: 160, formaPago: '03',
      }],
    });
    expect(cuadre.peajeAcreditable).toBe(500);
    const r = filasAcreditables(cuadre)!;
    const peaje = r.filas.find((f) => f.label.includes('peaje'))!;
    expect(peaje.valor).toBe('$500.00');
    expect(peaje.pies.length).toBe(2);
  });

  it('el PDF ya no arma la sección por su cuenta', () => {
    // La sección vivía dibujada a mano dentro de pdf.ts, que es donde no se
    // puede probar lo que dice. Si alguien la reconstruye ahí, esto avisa.
    const src = readFileSync(new URL('./pdf.ts', import.meta.url), 'utf8');
    expect(src).toContain('filasAcreditables');
    expect(src).not.toContain("acred('Estímulo de peaje");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// A83-FIS-01 (auditoría 83) — EL PAPEL DE 2027 CITABA LA RMF 2026 COMO VIGENTE.
//
// `b5e0c9680` («cada papel cita la ley de su ejercicio») hizo año-consciente la
// LIF y el tope de ingresos, y dejó intactos los DOS literales de «RMF 2026
// regla 9.1.8» que viven en los mismos pies: uno en `BASE_ESTIMULO_PEAJE` y
// otro dentro de `condicionesEstimuloPeaje`, dos líneas más abajo del tope que
// sí se arregló. La RMF es ANUAL: la de 2026 dejó de regir el 2026-12-31.
//
// El contralor que archiva la liquidación de un viaje de enero de 2027 lee la
// ley correcta (LIF 2027, tope $250 millones) y, al lado, una regla que ya no
// existe presentada en PRESENTE como la que fija su base y sus requisitos.
// Mismo defecto y mismo remedio que A71-FIS-01: fallar cerrado y DECIRLO.
// ═══════════════════════════════════════════════════════════════════════════
describe('A83-FIS-01 — la RMF 2026 no se afirma vigente fuera de su ejercicio', () => {
  const piesPeaje = (anio: number) => {
    const r = filasAcreditables(liq({ peajeAcreditable: 5000 }), anio)!;
    return r.filas.find((f) => f.label.includes('peaje'))!.pies!.join('\n');
  };

  it('ejercicio 2026: la cita va en presente, sin aviso (no es un falso aviso)', () => {
    const pies = piesPeaje(2026);
    expect(pies).toContain('RMF 2026');
    expect(pies).toContain('9.1.8');
    expect(pies).not.toMatch(/VENCIDA/);
  });

  it('ejercicio 2027: AMBOS literales dicen que la RMF 2026 ya no rige', () => {
    const pies = piesPeaje(2027);
    // Se sigue citando —es la norma que se aplicó al calcular— pero ya no
    // puede leerse como vigente.
    expect(pies).toContain('9.1.8');
    // Las DOS apariciones tienen que venir marcadas, no solo una: son pies
    // distintos del mismo renglón y el contralor los lee seguidos.
    const marcas = pies.match(/VENCIDA el 2026-12-31/g) ?? [];
    expect(
      marcas.length,
      `se esperaban 2 avisos de vigencia (base y condiciones), hubo ${marcas.length}:\n${pies}`,
    ).toBe(2);
    expect(pies).toContain('ejercicio 2027');
  });

  it('la ficha de la RMF 2026 declara su fecha de muerte (sin ella el aviso no puede existir)', () => {
    const ficha = readFileSync('normas/rmf-2026-9.1.8.yaml', 'utf8');
    expect(ficha).toMatch(/^fecha_vigencia_hasta:\s*2026-12-31\s*$/m);
  });
});
