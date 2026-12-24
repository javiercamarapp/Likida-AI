import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AtipicoGuardado } from '@/lib/likida/peajes/repo';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
const { InusualesDelAviso } = await import('./inusuales-aviso');
const { AcusePasos } = await import('./conciliar-desglose');

const f = (o: Partial<AtipicoGuardado> = {}): AtipicoGuardado => ({
  id: '22222222-2222-4222-8222-222222222222', regla: 'repeticion_caseta', unidad: 'ECO-101', monto: 400, estado: 'nuevo', desde: null, hasta: null, nCruces: 4,
  quePaso: 'Pasó cuatro veces.', queHacer: 'Pregunta al operador.', avisoEstado: null, nota: null, revisadoEn: null, ...o,
});
const accion = async () => {};
const pintar = (filas: AtipicoGuardado[] | null, marcar?: typeof accion) => renderToStaticMarkup(<InusualesDelAviso filas={filas} desglose="d1" marcar={marcar} />);

describe('B7: los cruces inusuales del aviso', () => {
  it('pendiente: ofrece revisar y justificar; el motivo es obligatorio', () => {
    const html = pintar([f()], accion);
    expect(html).toContain('Marcar revisado');
    expect(html).toContain('value="justificado"');
    expect(html).toMatch(/name="motivo"[^>]*required|required[^>]*name="motivo"/);
    expect(html).toContain('decidir un cobro de la lista de abajo no los cierra');
  });
  it('revisado solo se puede justificar; justificado ya no tiene acciones', () => {
    const rev = pintar([f({ estado: 'revisado' })], accion);
    expect(rev).not.toContain('Marcar revisado');
    expect(rev).toContain('value="justificado"');
    expect(pintar([f({ estado: 'justificado', nota: 'Ruta corta' })], accion)).not.toContain('<form');
  });
  it('sin permiso es de solo lectura; sin lectura lo dice; sin casos no ocupa lugar', () => {
    expect(pintar([f({ avisoEstado: 'sin_destinatario' })])).not.toContain('<form');
    expect(pintar([f({ avisoEstado: 'sin_destinatario' })])).toContain('Sin destinatario');
    expect(pintar(null)).toContain('No se pudieron leer');
    expect(pintar([])).toBe('');
  });
});

describe('B3: el acuse dice qué pasó con cada paso', () => {
  it('corrió, apagado, falló o sin tiempo', () => {
    const html = renderToStaticMarkup(<AcusePasos atipicos={{ estado: 'ok', hallazgos: 2, nuevos: 1 }} vinculos={{ estado: 'apagado' }} />);
    expect(html).toContain('2 (1 nuevos)');
    expect(html).toContain('El cruce con viajes está apagado');
    const mal = renderToStaticMarkup(<AcusePasos atipicos={{ estado: 'fallo' }} vinculos={{ estado: 'sin_tiempo' }} />);
    expect(mal.match(/rv-pj-malo/g)).toHaveLength(2);
  });
});
