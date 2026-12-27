import type { ResultadoCredenciales } from './revocacion';

/**
 * Qué pasó con las credenciales que dejó una cuenta (baja o degradación). `sinRevocar` = algo que se quiso cortar sigue vivo o no se pudo
 * confirmar: quien llama no puede presentarlo como éxito. Lo conservado por decisión no es una falla, pero se nombra: sigue valiendo.
 */
export function frasesDeCredenciales(r: Partial<ResultadoCredenciales>): { sinRevocar: boolean; frases: string[] } {
  const frases: string[] = [];
  if (r.llavesApiRevocadas?.length) {
    frases.push(`También se revocaron sus llaves de API: ${r.llavesApiRevocadas.join(', ')}. Quien las usaba en un sistema debe emitir otra.`);
  }
  if (r.integracionesCortadas?.length) {
    frases.push(`Se cortó: ${r.integracionesCortadas.join(', ')}. Hay que poner la credencial nueva en el sistema que la usaba.`);
  }
  if (r.integracionesConservadas?.length) {
    frases.push(`Siguen valiendo, por decisión tuya: ${r.integracionesConservadas.join(', ')}. Quien conozca esas credenciales puede seguir usándolas; cámbialas en cuanto puedas.`);
  }
  if (r.llavesApiSinRevocar) {
    frases.push('ATENCIÓN: NO se pudieron revocar sus llaves de API y siguen vivas. Revísalas y revócalas a mano en Ajustes > Llaves de API.');
  }
  if (r.mcpSinRevocar) {
    frases.push('ATENCIÓN: NO se pudo confirmar el corte de sus conexiones MCP (Claude, ChatGPT). Quedó registrado; avísale a Likida.');
  }
  if (r.integracionesSinCortar?.length) {
    frases.push(`ATENCIÓN: NO se pudo cortar: ${r.integracionesSinCortar.join(', ')}. Cámbialo a mano en Conexiones o en Peajes.`);
  }
  return { sinRevocar: !!(r.llavesApiSinRevocar || r.mcpSinRevocar || r.integracionesSinCortar?.length), frases };
}

/**
 * El aviso de una degradación además de sus llaves de API (esas ya tienen texto propio en cada pantalla). `falla` = algo quedó sin cortar.
 */
export function avisoDeDegradacion(r: Partial<ResultadoCredenciales>): { falla: boolean; extra: string } {
  const c = frasesDeCredenciales({ ...r, llavesApiRevocadas: [], llavesApiSinRevocar: false });
  if (r.sesionesSinCerrar) c.frases.push('ATENCIÓN: NO se pudieron cerrar sus sesiones abiertas; usa «Cerrar sus sesiones».');
  return {
    falla: c.sinRevocar || !!r.sesionesSinCerrar || !!r.llavesApiSinRevocar,
    extra: c.frases.length > 0 ? ` ${c.frases.join(' ')}` : '',
  };
}

/**
 * CT-SEG-23: el texto que la pantalla le muestra a quien da de baja una cuenta. Dice la verdad de cada revocación: si alguna falló, la baja
 * ya quedó pero el aviso es de ERROR (alguien debe revisar a mano), nunca un éxito con la mala noticia adentro.
 */
export function mensajeDeBaja(r: { sesionRevocada: boolean } & Partial<ResultadoCredenciales>): { ok: true; mensaje: string } | { ok: false; error: string } {
  const c = frasesDeCredenciales(r);
  const texto = [
    r.sesionRevocada
      ? 'Cuenta dada de baja: ya no entra al panel y su sesión quedó revocada.'
      : 'Cuenta dada de baja: ya no entra al panel. La revocación de su sesión en el servicio de autenticación NO se pudo confirmar — quedó registrado; avísale a Likida si se repite.',
    ...c.frases,
  ].join(' ');
  return r.sesionRevocada && !c.sinRevocar ? { ok: true, mensaje: texto } : { ok: false, error: texto };
}
