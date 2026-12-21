import { describe, expect, it } from 'vitest';
import type { Conector } from '@/lib/likida/conexiones';
import { evaluarFuentes, type EntradaFuente } from '@/lib/likida/fuentes/estado';
import { armarTarjetas, contarTarjetas, type IdTarjeta } from './fuentes-tarjetas';

const AHORA = Date.UTC(2026, 11, 18, 20);
const f = (id: EntradaFuente['id'], x: Partial<EntradaFuente> = {}): EntradaFuente => ({ id, lectura: 'medida', configurada: false, ultimaSenalMs: null, ...x });
const c = (id: Conector['id'], estado: Conector['estado'], nombre: string = id): Conector => ({ id, nombre, estado, detalle: 'd', falta: [] });
const armar = (entradas: EntradaFuente[], conectores: Conector[] = [], registro: Parameters<typeof armarTarjetas>[0]['registro'] = { empujes: [], bitacoras: 0 }) =>
  armarTarjetas({ conectores, evaluaciones: evaluarFuentes(entradas, AHORA), registro, ahoraMs: AHORA });
const de = (ts: ReturnType<typeof armar>, id: IdTarjeta) => ts.find((t) => t.id === id)!;

describe('las tarjetas de Conexiones', () => {
  it('variables del canal presentes sin un solo mensaje NO es «conectada»', () => {
    expect(de(armar([f('whatsapp', { configurada: true })], [c('whatsapp', 'incompleto')]), 'whatsapp').estado).toBe('parcial');
  });
  it('una bitácora empujada conecta el TMS aunque no haya sincronización por lectura', () => {
    const t = de(armar([f('tms')], [], { empujes: [{ en: new Date(AHORA - 3_600_000).toISOString(), bitacoras: 4, retenidas: 0 }], bitacoras: 4 }), 'tms');
    expect(t).toMatchObject({ estado: 'conectada', ultimaMs: AHORA - 3_600_000 });
  });
  it('si el registro del webhook no se pudo leer no se afirma «sin conectar»', () => {
    expect(de(armar([f('tms')], [], null), 'tms').estado).toBe('sin_dato');
    expect(de(armar([f('tms')]), 'tms').estado).toBe('sin_conectar');
  });
  it('una lectura caída es «sin dato» y el timbrado en ensayo se marca como ensayo', () => {
    const ts = armar([f('correo', { lectura: 'caida' })], [c('timbrado', 'ensayo')]);
    expect(de(ts, 'correo').estado).toBe('sin_dato');
    expect(de(ts, 'timbrado')).toMatchObject({ estado: 'parcial', ensayo: true });
  });
  it('lo simulado de una cuenta de demostración queda rotulado', () => {
    expect(de(armar([f('gps')], [c('rastreo', 'listo', 'Rastreo GPS (simulado)')]), 'gps')).toMatchObject({ estado: 'conectada', simulada: true });
  });
  it('las cifras siempre suman las cinco fuentes', () => {
    const n = contarTarjetas(armar([f('gps', { configurada: true, ultimaSenalMs: AHORA })]));
    expect(n.conectada + n.parcial + n.sin_conectar + n.sin_dato).toBe(5);
  });
});
