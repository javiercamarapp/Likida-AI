import { after } from 'next/server';
import { registrarEventoSeguridad } from './eventos';
import { huellaCuenta, redDeCabeceras, type RedEvento } from './evento_red';

// ═══════════════════════════════════════════════════════════════════════════
// LOS REGISTROS DE ACCESO DE CT-SEG-11: login fallido, llave v1 inválida, ruta
// negada, exporte de dinero y cambio de rol. Un solo sitio donde se decide QUÉ
// se guarda de cada uno (nunca el correo, nunca la llave, nunca el query) para
// que los llamadores sean una línea y no puedan filtrar de más.
//
// REGLA: todas son best-effort total y se llaman con `void`: vigilar un camino
// jamás puede tumbarlo. Cada una atrapa todo, incluida la lectura de cabeceras.
// ═══════════════════════════════════════════════════════════════════════════

/** La red de la petición en curso (server action, route handler o componente de servidor); undefined si no hay petición. */
export async function redDeSolicitudActual(): Promise<RedEvento | undefined> {
  try {
    const { headers } = await import('next/headers');
    return redDeCabeceras(await headers());
  } catch {
    return undefined;
  }
}

/**
 * Corre el registro y, dentro de una petición, lo ata a `after()` de Next: en Vercel el trabajo que sigue a la respuesta se congela si
 * nadie lo espera, y un `void` pelón perdía justo los registros de los caminos que redirigen (login, callback). Fuera de una petición
 * (pruebas, scripts) `after` lanza y se sigue con la promesa suelta, como el resto de los escritores de eventos.
 */
function seguro(f: () => Promise<void>): Promise<void> {
  const p = (async () => { try { await f(); } catch { /* best-effort total */ } })();
  try { after(p); } catch { /* fuera de una petición */ }
  return p;
}

// Exportes que sacan dinero de la flota (liquidaciones, póliza, facturas de proveedor, conciliaciones, peajes) y, desde F47, las lecturas de
// dinero de /api/v1 con la cookie. Los de jornada, FAQs del vigía, convenios, carta porte y el PDF suelto no son «de dinero» y no se
// registran: el ruido no es cobertura. Única excepción (F38): el XML de carta porte TIMBRADO (`?timbrado=1`), que `registrarExporteDinero`
// sí registra por llevar flete, IVA y retención.
const EXPORTE_DINERO = /^\/api\/export\/(liquidaciones|liquidaciones-externas|decisiones-diferencias|poliza|facturas-proveedor|bitacora-conciliada|bitacora-peaje|peajes-[a-z]+)(\/|$)/;

// F47 (escaneo 2-dic-2026): el dinero que se lee por /api/v1 con la COOKIE del panel es el mismo de /api/export (`/api/v1/liquidaciones` espeja
// `/api/export/liquidaciones`, `/api/v1/peajes/exportacion` la bitácora conciliada...) y no dejaba huella. Son las rutas de /api/v1 que declaran
// el área `dinero`. LISTA CERRADA y no un prefijo: `…/acuses/confirmar` o `…/desgloses/[id]/anular` son de `administracion` y no leen dinero.
// `registro_acceso_v1_dinero.test.ts` lee las rutas de /api/v1 y falla si una declara `abrir(req, 'dinero')` sin estar aquí.
const LECTURA_DINERO_V1 = /^\/api\/v1\/(liquidaciones|liquidaciones-externas(\/(acuses|exportacion))?|peajes\/(exportacion|desgloses)|clientes|estadias|viajes\/[^/]+\/contribucion)\/?$/;

export function esExporteDeDinero(pathname: string): boolean {
  return EXPORTE_DINERO.test(pathname) || LECTURA_DINERO_V1.test(pathname);
}

// Segunda lista (R7-A2), SOLO para ROTULAR el rechazo del segundo factor como `exporte_dinero` (stepup.ts); la bitácora de arriba sigue
// con la suya, así que ampliar una no ensucia la otra. Son los exportes de dinero MÁS los que, sin estar en la bitácora, también entregan cifras:
//   · /api/export/pdf/[id]: el PDF de la liquidación (lo que se le paga a cada operador).
//   · /api/export/convenios?tipo=completo: tarifas y requisitos de cobro. Los tipos `instrucciones`, `texto` y `plantilla` no traen
//     dinero (la ruta ni lo lee de la base).
//   · /api/export/carta-porte-xml?timbrado=1 (F38): el CFDI timbrado, con flete, IVA y retención. El borrador (sin `timbrado=1`) no.
// ESTA LISTA YA NO DECIDE SI SE PIDE EL PASO (F5/F32/F38): `resolverTenantApi` lo pide a TODA petición por cookie de dueño o contador, y
// la lista solo escoge el texto (`exporte_dinero` aquí; `acceso_api` para el resto: jornada, convenios sin dinero, /api/v1...). Antes lo
// que no estaba aquí —/api/v1 por cookie, la jornada, el XML timbrado— quedaba sin el paso mientras el panel sí lo exigía.
const EXPORTE_PDF_LIQUIDACION = /^\/api\/export\/pdf\/[^/]+\/?$/;
const EXPORTE_CONVENIOS = /^\/api\/export\/convenios\/?$/;
const EXPORTE_CARTA_PORTE_XML = /^\/api\/export\/carta-porte-xml\/?$/;

/** ¿Esta descarga es de dinero para el rótulo del segundo factor? Recibe la URL completa porque `convenios` y `carta-porte-xml` dependen del query. */
export function exporteExigeStepUp(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (esExporteDeDinero(u.pathname) || EXPORTE_PDF_LIQUIDACION.test(u.pathname)) return true;
  if (EXPORTE_CONVENIOS.test(u.pathname)) return (u.searchParams.get('tipo')?.trim() ?? '') === 'completo';
  // Igual de literal que la ruta (`=== '1'`): lo que ella trata como timbrado, aquí es dinero.
  if (EXPORTE_CARTA_PORTE_XML.test(u.pathname)) return u.searchParams.get('timbrado') === '1';
  return false;
}

/**
 * Se registra cuando la puerta común AUTORIZA la descarga (no cuando termina: una descarga autorizada que luego da 409 también
 * quedó intentada). Solo la ruta, nunca el query (que trae los filtros pedidos y a veces el `?tenant=` de un superadmin).
 * `metodo` (F47): las rutas de /api/v1 comparten ruta entre lectura y escritura (`GET` y `POST /api/v1/liquidaciones-externas`); una
 * ESCRITURA no es un exporte y no se anota como tal. Sin `metodo` (los exportes de /api/export, todos GET) se anota como siempre.
 */
export async function registrarExporteDinero(a: { url: string; tenantId: string; rol: string; userId?: string | null; metodo?: string }): Promise<void> {
  return seguro(async () => {
    if (a.metodo && !['GET', 'HEAD'].includes(a.metodo.toUpperCase())) return;
    const u = new URL(a.url);
    const ruta = u.pathname;
    // F38: el XML TIMBRADO (flete, IVA, retención) también es una salida de dinero y no dejaba huella; el borrador sigue sin registrarse.
    const xmlTimbrado = EXPORTE_CARTA_PORTE_XML.test(ruta) && u.searchParams.get('timbrado') === '1';
    if (!esExporteDeDinero(ruta) && !xmlTimbrado) return;
    await registrarEventoSeguridad({
      origen: 'export', tipo: 'exporte_dinero', severidad: 'info',
      tenantId: a.tenantId, actor: a.userId ?? null,
      detalle: { ruta, rol: a.rol },
      red: await redDeSolicitudActual(),
    });
  });
}

/** Un intento de entrada que no terminó en sesión. El actor es una huella de la cuenta, jamás el correo. */
export async function registrarLoginFallido(a: { motivo: string; email?: string | null }): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'auth', tipo: 'login_fallido', severidad: 'media',
      actor: a.email ? huellaCuenta(a.email) : null,
      detalle: { motivo: a.motivo },
      red: await redDeSolicitudActual(),
    });
  });
}

/** Una llave de API que no abre. La red sale de la propia petición; ni la llave ni el query se guardan. */
export async function registrarLlaveInvalida(req: Request, motivo: string): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'api_v1', tipo: 'llave_invalida', severidad: 'media',
      detalle: { ruta: new URL(req.url).pathname, motivo },
      red: redDeCabeceras(req.headers),
    });
  });
}

/** Una ruta de API negada por el perfil de la flota o por el área de la llave/rol. Informativa: no es un ataque, es cobertura. */
export async function registrarApiNegada(a: { tenantId: string | null | undefined; pathname: string; causa: 'perfil' | 'area_llave' | 'area_rol' }): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'api_v1', tipo: 'api_negada', severidad: 'info',
      tenantId: a.tenantId ?? null,
      detalle: { ruta: a.pathname, causa: a.causa },
      red: await redDeSolicitudActual(),
    });
  });
}

/** Un cambio de rol hecho desde el panel. Subir a dueño es escalada de privilegio: severidad alta (avisa). */
export async function registrarCambioRol(a: { tenantId: string; actorId: string; usuarioId: string; de: string; a: string }): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'auth', tipo: 'cambio_rol', severidad: a.a === 'flota_admin' ? 'alta' : 'media',
      tenantId: a.tenantId, actor: a.actorId,
      detalle: { usuario: a.usuarioId, de: a.de, a: a.a },
      red: await redDeSolicitudActual(),
    });
  });
}

/**
 * Un límite de tasa que BLOQUEÓ (CT-SEG-11, F2). Solo la categoría de la llave (`lead`, `mcp`, `peajes`…): la llave completa trae IPs,
 * correos o teléfonos. La emite `rateLimit()` con sus propios frenos (uno por categoría por minuto y por instancia). Informativa.
 */
export async function registrarRateLimit(categoria: string): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'ratelimit', tipo: 'rate_limit', severidad: 'info',
      detalle: { categoria },
      red: await redDeSolicitudActual(),
    });
  });
}

/**
 * Un correo entrante cuya firma (Svix/Resend) no verificó. Se guarda el MOTIVO corto, nunca la firma ni el cuerpo. Media y no alta: el
 * endpoint es público y cualquier escáner lo toca; avisar por correo cada sondeo sería ruido, no cobertura.
 */
export async function registrarFirmaCorreoInvalida(req: Request, motivo: string): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'correo_webhook', tipo: 'firma_invalida', severidad: 'media',
      detalle: { motivo },
      red: redDeCabeceras(req.headers),
    });
  });
}

/** Una página del panel negada por rol o por perfil (redirige sin más). Informativa: es cobertura de quién toca lo que no le toca. */
export async function registrarPaginaNegada(a: { ruta: string; rol: string; causa: 'rol' | 'perfil' | 'superadmin' | 'vendedor'; tenantId?: string | null; userId?: string | null }): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'auth', tipo: 'pagina_negada', severidad: 'info',
      tenantId: a.tenantId ?? null, actor: a.userId ?? null,
      detalle: { ruta: a.ruta.split('?')[0], rol: a.rol, causa: a.causa },
      red: await redDeSolicitudActual(),
    });
  });
}

/** El segundo factor de un superadmin no está al día (sin factor, sin verificar, o no se pudo preguntar). El veredicto dice cuál. */
export async function registrarMfaFallido(a: { veredicto: string; destino: string; via: 'pagina' | 'api'; userId?: string | null }): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'auth', tipo: 'mfa_fallido', severidad: 'media',
      actor: a.userId ?? null,
      detalle: { veredicto: a.veredicto, destino: a.destino.split('?')[0], via: a.via },
      red: await redDeSolicitudActual(),
    });
  });
}

/**
 * Un rechazo o fallo del webhook de liquidaciones de entrada (400 validación, 403, 409, 429, 5xx). Lo cuenta la guardia
 * (`alertas_webhook.ts`). Los 401 NO entran: la puerta común ya los registra como `llave_invalida`. Solo status y código, nunca el cuerpo.
 */
export async function registrarRechazoWebhookLiq(a: { status: number; codigo?: string | null }): Promise<void> {
  return seguro(async () => {
    await registrarEventoSeguridad({
      origen: 'api_v1', tipo: 'otro', severidad: a.status >= 500 ? 'media' : 'info',
      actor: `status:${a.status}`,
      detalle: { recurso: 'webhook_liquidaciones', ruta: '/api/v1/liquidaciones-externas/desgloses', status: a.status, ...(a.codigo ? { codigo: a.codigo } : {}) },
    });
  });
}
