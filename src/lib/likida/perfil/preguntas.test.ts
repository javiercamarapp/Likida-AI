import { describe, it, expect } from 'vitest';
import { calificaEstimuloPeaje, preguntaPendienteEstimuloPeaje, declararIngresosYParteRelacionada, declararUmbralPeaje, umbralPeajeDeclarado, PREGUNTA_ESTIMULO_PEAJE } from './preguntas';

const declarado = (ingresosAnualesMxn: number, parteRelacionada: boolean) => ({
  ingresosAnualesMxn: { valor: ingresosAnualesMxn, procedencia: 'declarado' },
  parteRelacionada: { valor: parteRelacionada, procedencia: 'declarado' },
});

describe('calificaEstimuloPeaje — FASE 3', () => {
  it('perfil vacío (nunca se preguntó) → elegible null, no se afirma nada', () => {
    expect(calificaEstimuloPeaje({}, 2026)).toEqual({ elegible: null });
  });

  it('perfil ausente (undefined/null crudo) → elegible null, no lanza', () => {
    expect(calificaEstimuloPeaje(undefined, 2026)).toEqual({ elegible: null });
    expect(calificaEstimuloPeaje(null, 2026)).toEqual({ elegible: null });
  });

  it('declarado: ingresos bajos y sin parte relacionada → elegible true', () => {
    expect(calificaEstimuloPeaje(declarado(50_000_000, false), 2026)).toEqual({ elegible: true });
  });

  it('declarado: ingresos ≥ $300M → elegible false, aunque no sea parte relacionada', () => {
    expect(calificaEstimuloPeaje(declarado(300_000_000, false), 2026)).toEqual({ elegible: false });
    expect(calificaEstimuloPeaje(declarado(500_000_000, false), 2026)).toEqual({ elegible: false });
  });

  it('declarado: parte relacionada → elegible false, aunque los ingresos sean bajos', () => {
    expect(calificaEstimuloPeaje(declarado(1_000_000, true), 2026)).toEqual({ elegible: false });
  });

  it('solo un campo declarado (falta el otro) → elegible null, no se adivina el que falta', () => {
    expect(calificaEstimuloPeaje({ ingresosAnualesMxn: { valor: 1_000_000, procedencia: 'declarado' } }, 2026)).toEqual({ elegible: null });
    expect(calificaEstimuloPeaje({ parteRelacionada: { valor: false, procedencia: 'declarado' } }, 2026)).toEqual({ elegible: null });
  });

  it('EL CANDADO: procedencia "inferido" NUNCA decide, aunque el valor exista', () => {
    const perfilInferido = {
      ingresosAnualesMxn: { valor: 50_000_000, procedencia: 'inferido' },
      parteRelacionada: { valor: false, procedencia: 'declarado' },
    };
    expect(calificaEstimuloPeaje(perfilInferido, 2026)).toEqual({ elegible: null });
  });

  it('procedencia "ausente" se trata igual que no contestado', () => {
    const perfil = {
      ingresosAnualesMxn: { valor: 0, procedencia: 'ausente' },
      parteRelacionada: { valor: false, procedencia: 'declarado' },
    };
    expect(calificaEstimuloPeaje(perfil, 2026)).toEqual({ elegible: null });
  });

  it('procedencia "default" (relleno de Likida) NUNCA decide — es el bug de getConfig()', () => {
    const perfil = {
      ingresosAnualesMxn: { valor: 1, procedencia: 'default' },
      parteRelacionada: { valor: false, procedencia: 'default' },
    };
    expect(calificaEstimuloPeaje(perfil, 2026)).toEqual({ elegible: null });
  });

  it('umbral binario declarado (la pregunta del plan, sin inventar un monto) → decide', () => {
    expect(calificaEstimuloPeaje(declararUmbralPeaje(true, false), 2026)).toEqual({ elegible: true });
    expect(calificaEstimuloPeaje(declararUmbralPeaje(false, false), 2026)).toEqual({ elegible: false });
    expect(calificaEstimuloPeaje(declararUmbralPeaje(true, true), 2026)).toEqual({ elegible: false });
  });
});

describe('preguntaPendienteEstimuloPeaje', () => {
  it('perfil vacío → devuelve la pregunta', () => {
    expect(preguntaPendienteEstimuloPeaje({})).toBe(PREGUNTA_ESTIMULO_PEAJE);
  });

  it('perfil completo y declarado → null, ya no hay nada que preguntar', () => {
    expect(preguntaPendienteEstimuloPeaje(declarado(50_000_000, false))).toBeNull();
  });

  it('con un valor INFERIDO, sigue devolviendo la pregunta (es sugerencia, no respuesta)', () => {
    const perfil = { ingresosAnualesMxn: { valor: 50_000_000, procedencia: 'inferido' } };
    expect(preguntaPendienteEstimuloPeaje(perfil)).toBe(PREGUNTA_ESTIMULO_PEAJE);
  });

  it('umbral binario declarado → ya no hay pregunta', () => {
    expect(preguntaPendienteEstimuloPeaje(declararUmbralPeaje(true, false))).toBeNull();
  });
});

describe('declararIngresosYParteRelacionada', () => {
  it('arma el patch con procedencia "declarado" en los dos campos', () => {
    const patch = declararIngresosYParteRelacionada(120_000_000, true);
    expect(patch).toEqual({
      ingresosAnualesMxn: { valor: 120_000_000, procedencia: 'declarado' },
      parteRelacionada: { valor: true, procedencia: 'declarado' },
    });
  });

  it('el patch, aplicado, hace que calificaEstimuloPeaje ya pueda decidir', () => {
    const patch = declararIngresosYParteRelacionada(120_000_000, false);
    expect(calificaEstimuloPeaje(patch, 2026)).toEqual({ elegible: true });
  });
});

describe('umbralPeajeDeclarado', () => {
  it('vacío → null/null, no se afirma', () => {
    expect(umbralPeajeDeclarado({})).toEqual({ ingresosMenoresA300M: null, ingresosMenoresA250M: null, parteRelacionada: null });
  });

  it('un default no se enseña como respuesta del cliente', () => {
    expect(umbralPeajeDeclarado({
      ingresosMenoresA300M: { valor: true, procedencia: 'default' },
      parteRelacionada: { valor: false, procedencia: 'default' },
    })).toEqual({ ingresosMenoresA300M: null, ingresosMenoresA250M: null, parteRelacionada: null });
  });
});

describe('declararUmbralPeaje', () => {
  it('arma el patch binario con procedencia "declarado", sin un peso inventado', () => {
    const patch = declararUmbralPeaje(true, false);
    expect(patch).toEqual({
      ingresosMenoresA300M: { valor: true, procedencia: 'declarado' },
      parteRelacionada: { valor: false, procedencia: 'declarado' },
    });
    expect(patch).not.toHaveProperty('ingresosAnualesMxn');
  });
});

describe('onboardingPospuesto (W2): «lo confirmo con mi contador» NO es declarar', () => {
  it('lee la fecha que dejó la decisión; cualquier otra cosa no cuenta', async () => {
    const { onboardingPospuesto, onboardingFiscalListo, LLAVE_ONBOARDING_POSPUESTO } = await import('./preguntas');
    expect(onboardingPospuesto({ [LLAVE_ONBOARDING_POSPUESTO]: '2026-10-01T18:00:00.000Z' })).toBe(true);
    for (const v of [{}, null, undefined, 'x', { [LLAVE_ONBOARDING_POSPUESTO]: 'no es fecha' }, { [LLAVE_ONBOARDING_POSPUESTO]: true }, { [LLAVE_ONBOARDING_POSPUESTO]: 123 }]) {
      expect(onboardingPospuesto(v as never)).toBe(false);
    }
    // Y posponer NO vuelve «listo» el perfil: el motor sigue fail-closed (estímulo en $0).
    expect(onboardingFiscalListo({ [LLAVE_ONBOARDING_POSPUESTO]: '2026-10-01T18:00:00.000Z' })).toBe(false);
  });
});
