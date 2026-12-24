import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));

import { PanelDiferencias } from './diferencias-panel';
import { cruzarDecisiones } from '@/lib/likida/diferencia_decision';

const H = (c: string) => c.repeat(64);
const DIFS = [{ nota: 'Alimentación sobre el tope', monto: 120 }, { nota: 'Caseta sin factura', monto: 0 }, { nota: 'Copia del ticket', monto: 90 }];
const crudo = (decisiones: object[] = [], decidible = true) => ({
  decidible,
  diferencias: [
    { indice: 0, huella: H('a'), monto: 120, descuento: 'posible' }, { indice: 1, huella: H('b'), monto: 0, descuento: 'sin_monto' },
    { indice: 2, huella: H('c'), monto: 90, descuento: 'ya_excluido' },
  ],
  decisiones,
});
const dec = (id: string, huella: string, accion: string) => ({
  id, huella: H(huella), accion, motivo: `motivo ${id}`, tipo: 'x', monto: 75, nota: `nota ${id}`, previa: null, quien: 'Contadora', en: '2026-12-02T18:00:00Z',
});
const accion = async () => null;
const EXPORTAR = { ocultos: [['tenant', 'f-1']] as const, desde: '2026-12-01', hasta: '2026-12-24' };
const pintar = (p: Partial<Parameters<typeof PanelDiferencias>[0]> = {}) => renderToStaticMarkup(
  <PanelDiferencias diferencias={DIFS} decisiones={cruzarDecisiones(crudo())} accion={accion} exportar={null} {...p} />);

describe('diferencias del cuadre: decidir', () => {
  it('ofrece aprobar en todas y proponer descuento solo donde procede, diciendo por qué no en las demás', () => {
    const h = pintar();
    expect(h.match(/value="aprobar"/g)).toHaveLength(3);
    expect(h.match(/value="descuento"/g)).toHaveLength(1);
    expect(h).toContain('Sin monto: solo se puede aprobar o dejar pendiente.');
    expect(h).toContain('esa copia ya está fuera del total comprobado');
    expect(h).not.toMatch(/value="(aprobar|descuento)"[^>]*checked=""/);
    expect(h.match(/<textarea[^>]*required/g)).toHaveLength(3);
  });

  it('dice que no descuenta nada y cita el límite de la LFT 110-I', () => {
    const h = pintar();
    expect(h).toContain('Proponer un descuento no descuenta nada');
    expect(h).toMatch(/30 % del excedente del salario mínimo \(LFT art\. 110, fr\. I\)/);
  });

  it('una decisión en pie muestra quién y por qué, y solo se puede revertir', () => {
    const h = pintar({ decisiones: cruzarDecisiones(crudo([dec('1', 'a', 'descuento')])) });
    expect(h).toContain('Propuesta para descuento');
    expect(h).toContain('Contadora');
    expect(h).toContain('motivo 1');
    expect(h).toMatch(/name="accion" value="revertir"/);
    expect(h).toContain('name="previa" value="1"');
    expect(h.match(/value="aprobar"/g)).toHaveLength(2);
  });

  it('una decisión sobre otro cálculo se muestra aparte y la diferencia sigue pendiente', () => {
    const h = pintar({ decisiones: cruzarDecisiones(crudo([dec('9', 'f', 'descuento')])) });
    expect(h).toContain('Decisiones sobre un cálculo anterior');
    expect(h).toContain('nota 9');
    expect(h).not.toContain('value="revertir"');
    // Aun sin diferencias hoy, lo decidido antes no desaparece.
    const vacio = pintar({ diferencias: [], decisiones: cruzarDecisiones({ decidible: true, diferencias: [], decisiones: [dec('9', 'f', 'descuento')] }) });
    expect(vacio).toContain('nota 9');
  });

  it('sin permiso, rechazada o ilegible: se ve, no se decide', () => {
    const sinRol = pintar({ accion: null });
    expect(sinRol).toContain('Tu rol ve estas decisiones');
    const rechazada = pintar({ decisiones: cruzarDecisiones(crudo([], false)) });
    expect(rechazada).toContain('se vuelva a cuadrar');
    // Las diferencias de una lectura y las decisiones de otra no se pegan entre sí.
    const cambiada = pintar({ diferencias: [{ nota: 'Otra', monto: 1 }, ...DIFS.slice(1)] });
    const ilegible = pintar({ decisiones: null, exportar: EXPORTAR });
    for (const h of [sinRol, rechazada, cambiada, ilegible]) expect(h).not.toContain('<form');
    for (const h of [cambiada, ilegible]) expect(h).toContain('No se pudieron leer las decisiones');
  });

  it('el archivo del contador sale con la flota y el periodo', () => {
    const h = pintar({ exportar: EXPORTAR });
    expect(h).toContain('action="/api/export/decisiones-diferencias"');
    expect(h).toContain('name="tenant" value="f-1"');
    expect(h).toContain('value="2026-12-01"');
  });
});
