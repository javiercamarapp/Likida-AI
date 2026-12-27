import { describe, expect, it } from 'vitest';
import { mensajeDeBaja } from './mensaje_baja';

describe('CT-SEG-23 · el aviso de baja no esconde llaves de API vivas', () => {
  it('con revocacion fallida de llaves lo dice con ATENCION, aunque la sesion si se haya revocado', () => {
    const r = mensajeDeBaja({ sesionRevocada: true, llavesApiRevocadas: [], llavesApiSinRevocar: true });
    // Sale como ERROR, no como un éxito con la mala noticia adentro (escaneo 24-dic-2026).
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/NO se pudieron revocar sus llaves de API/) });
  });
  it('nombra las llaves revocadas', () => {
    const r = mensajeDeBaja({ sesionRevocada: true, llavesApiRevocadas: ['TMS propio', 'Tablero'], llavesApiSinRevocar: false });
    expect(r).toEqual({ ok: true, mensaje: expect.stringMatching(/TMS propio, Tablero/) });
    expect(JSON.stringify(r)).not.toMatch(/ATENCI/);
  });
  it('sin llaves y sesion revocada queda el mensaje de siempre', () => {
    const r = mensajeDeBaja({ sesionRevocada: true, llavesApiRevocadas: [], llavesApiSinRevocar: false });
    expect(r).toEqual({ ok: true, mensaje: 'Cuenta dada de baja: ya no entra al panel y su sesión quedó revocada.' });
  });
  it('sesion sin confirmar sigue avisando', () => {
    expect(mensajeDeBaja({ sesionRevocada: false, llavesApiRevocadas: [], llavesApiSinRevocar: false }))
      .toEqual({ ok: false, error: expect.stringMatching(/NO se pudo confirmar/) });
  });
  it('MCP o una integración sin cortar es error; lo conservado por decisión se nombra pero no es falla', () => {
    const base = { sesionRevocada: true, llavesApiRevocadas: [], llavesApiSinRevocar: false };
    expect(mensajeDeBaja({ ...base, mcpSinRevocar: true })).toEqual({ ok: false, error: expect.stringMatching(/conexiones MCP/) });
    expect(mensajeDeBaja({ ...base, integracionesSinCortar: ['secreto del GPS'] })).toEqual({ ok: false, error: expect.stringMatching(/NO se pudo cortar: secreto del GPS/) });
    expect(mensajeDeBaja({ ...base, integracionesConservadas: ['llave «TMS»'] })).toEqual({ ok: true, mensaje: expect.stringMatching(/Siguen valiendo.*llave «TMS»/) });
  });
});
