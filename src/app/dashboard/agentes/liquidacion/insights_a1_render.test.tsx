import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { calcularInsightsA1, entradaDesdeFichas } from '@/lib/likida/liquidacion_externa/insights_a1';
import { BloqueInsights, SeccionDesgloses, type FichasDesgloses, type LecturaDesgloses } from './desgloses';

// El bloque «qué pasó · qué significa · qué hacer» (T-A1-31), con datos sintéticos. Desde la Fase 4a del rediseño la pantalla de
// desgloses ya NO lo pinta bajo la tabla (la guía retira los textos explicativos largos y las tiras de «fuente»); el bloque sigue
// disponible como pieza y sus frases se prueban aquí directamente.

const FICHAS: FichasDesgloses = { recibidosHoy: 4, enviados: 2, entregados: 9, rebotados: 1, retenidos: 1, sinPoliza: 3 };

const pintarSeccion = async (lectura: LecturaDesgloses) =>
  renderToStaticMarkup(await SeccionDesgloses({ lectura: Promise.resolve(lectura), filtro: null, desde: null, hasta: null, contexto: [['tenant', 'flota-1']] }));

const ok = (o: Partial<Extract<LecturaDesgloses, { ok: true }>> = {}): LecturaDesgloses =>
  ({ ok: true, fichas: FICHAS, filas: [], sinPoliza: [], siguiente: null, ...o });

const pintarBloque = (f: FichasDesgloses) => renderToStaticMarkup(<BloqueInsights insights={calcularInsightsA1(entradaDesdeFichas(f))} />);

describe('bloque de insights de A1', () => {
  it('se pinta con las fichas, con la fuente de cada cifra y sin el otro canal', () => {
    const html = pintarBloque(FICHAS);
    expect(html).toContain('Qué pasó · qué significa · qué hacer');
    expect(html).toContain('1 correo rebotó');
    expect(html).toContain('Corrige el correo en la pantalla y reenvía');
    expect(html).toContain('3 bitácoras no se enviarán hasta tener póliza');
    expect(html).toContain('Revisa en el TMS');
    expect(html).toContain('Fuente: Likida: entregas por correo, últimos 30 días');
    expect(html).toContain('Ahorro de tiempo: sin línea base');
    expect(html).not.toMatch(/whatsapp/i);
  });

  it('sin nada que decir muestra «Aún sin desgloses este periodo»', () => {
    expect(pintarBloque({ recibidosHoy: 0, enviados: 0, entregados: 0, rebotados: 0, retenidos: 0, sinPoliza: 0 })).toContain('Aún sin desgloses este periodo');
  });

  it('usa los insights que se le pasan tal cual', () => {
    const html = renderToStaticMarkup(<BloqueInsights insights={[{ id: 'x', quePaso: 'Frase sintética', queSignifica: 'Significa algo', queHacer: 'Haz algo', fuente: 'Likida: prueba', tono: 'ok' }]} />);
    expect(html).toContain('Frase sintética');
    expect(html).not.toContain('Ahorro de tiempo');
  });

  it('Fase 4a: la pantalla de desgloses ya no pinta el bloque bajo la tabla, ni con la lista leída ni sin ella', async () => {
    expect(await pintarSeccion(ok())).not.toContain('Qué pasó · qué significa');
    expect(await pintarSeccion({ ok: false })).not.toContain('Qué pasó · qué significa');
  });
});
