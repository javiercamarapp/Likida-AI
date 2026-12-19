import { describe, expect, it } from 'vitest';
import { INFO_OPERACION } from './info-textos/operacion';
import { INFO_OPERACION_EN } from './info-textos/en/operacion';

/**
 * A75-FE-01. `/dashboard/rentabilidad` tiene selector de periodo (todo / 30 d /
 * 90 d / 12 m). El periodo llega a la base como `p_desde` de la RPC
 * `rentabilidad_tenant` (`rentabilidad/periodo.ts:13-16` →
 * `page.tsx:50` → `comercial.ts:259-263`) y acota los viajes por `created_at`,
 * así que mueve el ingreso, el costo comprobado y la contribución.
 *
 * El cajón ⓘ es lo ÚNICO que le explica el método al contralor. Si su `fuente`
 * jura «sin límite de fechas» mientras el selector está en 90 d, el rótulo
 * miente sobre la cifra que el contralor va a cruzar contra su contador.
 *
 * `rentabilidad.por_cobrar` NO entra: la cartera es el saldo vigente de todas
 * las facturas, no un flujo del periodo (`page.tsx:46-47`, `getCobranza` no
 * recibe `desde`). Su «sin límite de fechas» es verdad y esta prueba lo fija,
 * para que nadie lo "corrija" de paso.
 */
const FILTRADAS_POR_PERIODO = ['rentabilidad.ingreso', 'rentabilidad.costo', 'rentabilidad.contribucion'] as const;

describe('A75-FE-01: la ⓘ de Rentabilidad no jura "sin límite de fechas" sobre cifras que el periodo filtra', () => {
  it('es: las tres cifras del periodo declaran su ventana', () => {
    for (const k of FILTRADAS_POR_PERIODO) {
      const fuente = INFO_OPERACION[k].fuente;
      expect(fuente, k).not.toMatch(/sin límite de fechas/i);
      expect(fuente, k).toMatch(/periodo/i);
    }
  });

  it('en: idem', () => {
    for (const k of FILTRADAS_POR_PERIODO) {
      const fuente = INFO_OPERACION_EN[k].fuente;
      expect(fuente, k).not.toMatch(/no date limit/i);
      expect(fuente, k).toMatch(/period/i);
    }
  });

  it('la cartera por cobrar SÍ es de todo el histórico y lo sigue diciendo', () => {
    expect(INFO_OPERACION['rentabilidad.por_cobrar'].fuente).toMatch(/sin límite de fechas/i);
    expect(INFO_OPERACION_EN['rentabilidad.por_cobrar'].fuente).toMatch(/no date limit/i);
  });
});
