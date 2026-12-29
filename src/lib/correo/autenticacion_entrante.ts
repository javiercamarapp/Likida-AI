// Autenticación del remitente de un correo ENTRANTE. Pura y sin regex con retroceso. Dos fuentes:
//
//   · `evaluarRemitente` (la que decide a quién se le cree): el campo `authentication` = { spf, dkim, dmarc } que CALCULA el servidor
//     receptor del proveedor. No viaja en el webhook `email.received`: sale de GET /emails/receiving/{id} (`lectorCuerpoResend`).
//     Solo `dmarc: 'pass'` prueba al From: SPF o DKIM a secas pueden haber pasado para el dominio de otro.
//   · `autenticacionDeRemitente`: la cabecera `Authentication-Results` (RFC 8601). Es más débil: una cabecera la puede escribir el remitente.
//
// Tres resultados, a propósito:
//   · 'verificado'   — hay información y SPF o DKIM pasaron para un dominio alineado con el From.
//   · 'rechazado'    — hay información y NINGUNO pasó (fail, softfail, none, o pasó para otro dominio): falla cerrado.
//   · 'sin_informacion' — el proveedor no mandó nada utilizable: el llamador conserva su comportamiento y lo registra.

import { direccionDeRemitente, remitenteReconocido } from './remitente';

export type AutenticacionRemitente = 'verificado' | 'rechazado' | 'sin_informacion';

/**
 * El resultado que calculó el proveedor. 'gray', 'unknown', 'processing_failed', un dominio sin DMARC o un campo ausente no prueban
 * nada: 'sin_informacion', nunca «verificado».
 */
export function autenticacionDelProveedor(authentication: unknown): AutenticacionRemitente {
  if (typeof authentication !== 'object' || authentication === null || Array.isArray(authentication)) return 'sin_informacion';
  const { dmarc } = authentication as { dmarc?: unknown };
  return dmarc === 'pass' ? 'verificado' : dmarc === 'fail' ? 'rechazado' : 'sin_informacion';
}

export interface VeredictoRemitente {
  /** La dirección real del From (nunca el nombre visible); `null` si no hay una inequívoca. */
  direccion: string | null;
  autenticacion: AutenticacionRemitente;
  /** ¿La dirección declarada está en la lista de la flota? `null` = la flota no declaró lista. */
  enLista: boolean | null;
  /** Está en la lista Y el proveedor comprobó que el correo salió de ahí. Es lo ÚNICO que autoriza a actuar en nombre de ese remitente. */
  reconocido: boolean;
}

/**
 * ¿Se le cree a este remitente? Común a los buzones por token (carta porte, peajes). `reconocido: false` no significa tirar el correo:
 * cada buzón decide si lo deja para revisión (marcado «remitente sin verificar») o no lo aplica.
 */
export function evaluarRemitente(from: string | null | undefined, authentication: unknown, permitidos: readonly string[]): VeredictoRemitente {
  const direccion = direccionDeRemitente(from);
  const autenticacion = direccion ? autenticacionDelProveedor(authentication) : 'sin_informacion';
  const enLista = remitenteReconocido(from, permitidos);
  return { direccion, autenticacion, enLista, reconocido: enLista === true && autenticacion === 'verificado' };
}

export type CabecerasEntrantes = Record<string, unknown> | Array<{ name?: unknown; value?: unknown }> | null | undefined;

/** Valores de las cabeceras `Authentication-Results` (y `ARC-Authentication-Results` NO: la firma la puede poner cualquiera). */
export function resultadosDeAutenticacion(cabeceras: CabecerasEntrantes): string[] {
  if (!cabeceras || typeof cabeceras !== 'object') return [];
  const pares: Array<[string, unknown]> = Array.isArray(cabeceras)
    ? cabeceras.map((h) => [String(h?.name ?? ''), h?.value])
    : Object.entries(cabeceras);
  const salida: string[] = [];
  for (const [nombre, valor] of pares) {
    if (nombre.trim().toLowerCase() !== 'authentication-results') continue;
    if (typeof valor === 'string') salida.push(valor);
    else if (Array.isArray(valor)) for (const v of valor) if (typeof v === 'string') salida.push(v);
  }
  return salida;
}

interface Metodo { metodo: 'spf' | 'dkim'; resultado: string; dominio: string | null }

/** Extrae los métodos spf/dkim de UN valor de Authentication-Results. */
function metodosDe(valor: string): Metodo[] {
  const salida: Metodo[] = [];
  // Cada cláusula va separada por `;`. La primera es el id del servidor que autenticó.
  for (const clausula of valor.split(';').slice(1)) {
    const fichas = clausula.trim().split(/\s+/).filter(Boolean);
    const [primera, ...resto] = fichas;
    if (!primera) continue;
    const igual = primera.indexOf('=');
    if (igual <= 0) continue;
    const metodo = primera.slice(0, igual).toLowerCase();
    if (metodo !== 'spf' && metodo !== 'dkim') continue;
    const resultado = primera.slice(igual + 1).toLowerCase();
    let dominio: string | null = null;
    for (const f of resto) {
      const i = f.indexOf('=');
      if (i <= 0) continue;
      const clave = f.slice(0, i).toLowerCase();
      // A48-SEG-01: `envelope-from` es la misma cosa que `smtp.mailfrom` escrita
      // como la escriben varios MTA (y como la escribe `Received-SPF`). Sin
      // leerla, el método se quedaba sin dominio y `alineado(null)` lo daba por
      // alineado: la MISMA suplantación se rechazaba con formato Google y se
      // daba por verificada con el otro. La política de alineación no puede
      // depender de cómo escriba la clave el proveedor.
      if (clave === 'smtp.mailfrom' || clave === 'envelope-from' || clave === 'header.d' || clave === 'header.i' || clave === 'header.from') {
        const v = f.slice(i + 1).replace(/[;"]/g, '').toLowerCase();
        dominio = v.includes('@') ? v.slice(v.lastIndexOf('@') + 1) : v.replace(/^@/, '');
        break;
      }
    }
    salida.push({ metodo, resultado, dominio });
  }
  return salida;
}

function alineado(dominioFirma: string | null, dominioFrom: string): boolean {
  // Sin dominio declarado en el resultado no hay con qué comparar: se acepta lo que el proveedor dio por pasado.
  if (!dominioFirma) return true;
  return dominioFirma === dominioFrom || dominioFrom.endsWith(`.${dominioFirma}`) || dominioFirma.endsWith(`.${dominioFrom}`);
}

/**
 * @param dominioFrom dominio de la dirección From ya normalizada (minúsculas), o null si no hay dirección inequívoca.
 */
export function autenticacionDeRemitente(cabeceras: CabecerasEntrantes, dominioFrom: string | null): AutenticacionRemitente {
  const metodos = resultadosDeAutenticacion(cabeceras).flatMap(metodosDe);
  if (metodos.length === 0) return 'sin_informacion';
  if (!dominioFrom) return 'rechazado';
  const paso = metodos.some((m) => m.resultado === 'pass' && alineado(m.dominio, dominioFrom));
  return paso ? 'verificado' : 'rechazado';
}
