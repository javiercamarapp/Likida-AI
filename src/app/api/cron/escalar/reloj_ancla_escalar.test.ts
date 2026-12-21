import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// ─────────────────────────────────────────────────────────────────────────────
// A80-AGE-01 (ALTO): el reloj de `escalar` tiene que partir de la ENTRADA del
// GET, no de después del prólogo.
//
// `reloj_ancla_entrada.test.ts` ya vigila esta clase de bug —su comentario lo
// dice con todas sus letras: «`venceEn` caía fuera del `maxDuration`: Vercel
// mataba la corrida a mitad de un barrido ya reclamado»— pero su lista de
// `CRONS` tiene OCHO rutas y `escalar` no es una de ellas. Es justo el único
// del grupo que manda WhatsApp a choferes.
//
// Por qué no basta con meter `escalar` en esa lista: su segunda aserción exige
// al menos una línea `venceEn = …`, y aquí los plazos se llaman
// `venceEscalacion`, `venceCobranza`, `venceBarridos` y `venceDuro`. Metido
// ahí, el guardia fallaría por el NOMBRE y no por el bug. Esta prueba vigila la
// misma propiedad con el vocabulario de esta ruta; generalizar el guardia común
// queda propuesto, no hecho aquí.
//
// El bug concreto que mata: con `inicioCorrida = Date.now()` DESPUÉS de
// `puertaCron` y de `leerInterruptorConReintento`, el prólogo puede costar
// ~11-16 s (`acotada` corta a TOPE_CONSULTA_MS 8,000 + GRACIA_TOPE_MS 1,500 =
// 9,500 ms, y el reintento duerme 1,500 ms más). Con el ancla tardía,
// `venceDuro = inicioCorrida + (120 - 10) * 1000` cae en t≈126 s de reloj de
// pared: SEIS SEGUNDOS DESPUÉS de que Vercel ya mató la invocación a los 120.
// El techo duro no llega a disparar nunca y la corrida muere por el hachazo,
// que es exactamente lo que `conRelojDuro` existe para evitar.
// ─────────────────────────────────────────────────────────────────────────────

const fuente = readFileSync(join(__dirname, 'route.ts'), 'utf8');

describe('A80-AGE-01: el reloj de escalar parte de la entrada del GET', () => {
  it('captura la entrada ANTES de la puerta y del interruptor', () => {
    const get = fuente.slice(fuente.indexOf('export async function GET'));
    const iEntrada = get.indexOf('const entrada = Date.now()');
    expect(iEntrada, 'el GET tiene que sellar la entrada antes de trabajar').toBeGreaterThan(-1);

    const cuerpo = fuente.slice(fuente.indexOf('async function correr'));
    const iPuerta = cuerpo.indexOf('await puertaCron(');
    const iInterruptor = cuerpo.indexOf('leerInterruptorConReintento(');
    expect(iPuerta).toBeGreaterThan(-1);
    expect(iInterruptor).toBeGreaterThan(-1);
  });

  it('inicioCorrida NO se calcula con un Date.now() suelto después del prólogo', () => {
    const lineas = fuente
      .split('\n')
      .filter((l) => /\binicioCorrida\s*=/.test(l) && !l.trim().startsWith('//'));
    expect(lineas.length, 'inicioCorrida tiene que existir').toBeGreaterThan(0);
    for (const l of lineas) {
      expect(l, 'inicioCorrida debe venir de la entrada del GET, no de Date.now()').not.toMatch(/Date\.now\(\)/);
    }
  });

  it('los cuatro plazos cuelgan de inicioCorrida, que cuelga de la entrada', () => {
    for (const plazo of ['venceEscalacion', 'venceCobranza', 'venceDuro']) {
      const linea = fuente.split('\n').find((l) => new RegExp(`const ${plazo}\\s*=`).test(l));
      expect(linea, `${plazo} tiene que estar declarado`).toBeTruthy();
      expect(linea!, `${plazo} no puede anclarse a un Date.now() propio`).not.toMatch(/Date\.now\(\)/);
    }
  });
});
