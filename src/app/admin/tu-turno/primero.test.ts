import { expect, it } from 'vitest';
import { colaDeTurno, yaVencio } from './primero';

const AHORA = Date.parse('2026-12-27T18:00:00Z'); // mediodía en México
const esc = (titulo: string, vence: string | null, href: string | null = '/x') => ({ fuente: 'arco', titulo, detalle: null, tenantNombre: 'ACME', desde: '2026-12-01T00:00:00Z', vence, href }) as never;
const env = (id: string, prioridad: string) => ({ id, titulo: id, prioridad, agente: 'ventas', prospectoEmpresa: null, creadoEn: '2026-12-20T00:00:00Z' }) as never;

it('ordena: plazo vencido, urgente, pieza y después lo que espera; dentro de cada grupo respeta la lectura', () => {
  const cola = colaDeTurno({
    escalaciones: [esc('sin plazo', null), esc('vencida', '2026-12-20')], envios: [env('normal', 'normal'), env('urgente', 'urgente')],
    piezas: [{ id: 'p', titulo: 'pieza', rutina: 'r', creadoEn: '2026-12-26T00:00:00Z' } as never], cambios: [{ numero: 7, titulo: 'cambio', url: 'https://x', rama: 'r', creadoEn: '2026-12-26T00:00:00Z' }], ahora: AHORA,
  });
  expect(cola.map((x) => x.titulo)).toEqual(['vencida', 'urgente', 'pieza', 'sin plazo', 'normal', '#7 · cambio']);
});

it('un plazo de solo fecha no está vencido el mismo día; con hora, se compara la hora', () => {
  expect(yaVencio('2026-12-27', AHORA)).toBe(false);
  expect(yaVencio('2026-12-26', AHORA)).toBe(true);
  expect(yaVencio('2026-12-27T17:00:00Z', AHORA)).toBe(true);
  expect(yaVencio(null, AHORA)).toBe(false);
});

it('una escalación sin pantalla propia lleva a la cola, no a un enlace roto', () => {
  expect(colaDeTurno({ escalaciones: [esc('a', null, null)], envios: [], piezas: [], cambios: [], ahora: AHORA })[0].href).toBe('/admin/escalaciones');
});
