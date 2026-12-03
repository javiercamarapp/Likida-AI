// ═══════════════════════════════════════════════════════════════════════════
// QUIÉN FIRMA UNA ESCRITURA HECHA POR /v1 (escaneo 2-dic-2026, F22 / F63).
//
// `bitacora_auditoria.actor_id` es `uuid references app_user(id)` (mig. 0053): solo admite el id de una PERSONA de la flota. Las
// rutas de alta masiva firmaban con `{ id: \`llave:${acceso.rol}\` }` — y `abrir()` ya había armado `rol` como `llave:<area>`, así
// que el «id» era `llave:llave:administracion`. La base rechazaba el insert (uuid inválido), `anotarBitacora` se tragaba el error
// (best-effort, devuelve `false`) y `operador.importados` / `unidad.importadas` NUNCA quedaban en la bitácora: lo hecho con una
// llave —robada o abusada— no dejaba más rastro que una línea de log. Y para la sesión del panel el «id» era `llave:flota_admin`.
//
// Aquí vive UNA forma, la misma que ya usan `conductor/config` y la validación de hitos:
//   · con llave: `{ email: 'llave-api:' + 8 primeros caracteres del id de la llave }` — sin `actor_id`, que no puede ser una llave;
//   · con sesión del panel: `{ id: <userId> }`, la persona que escribió.
// Nunca se lee la cookie cuando entró una llave: la llave manda sobre la cookie (`abrir`), y un navegador con sesión abierta no
// debe firmar lo que hizo la llave.
// ═══════════════════════════════════════════════════════════════════════════

import { getSessionTenant } from '@/lib/auth/session';

/** Lo que `abrir()` devuelve y esta firma necesita: `llaveId` solo viene con llave; el rol de una llave es `llave:<area>`. */
export interface AccesoParaFirma {
  rol: string;
  llaveId?: string;
}

/** La firma que entienden `importarOperadores`, `importarUnidades` y `crearUnidad` (`{ id?, email? }`; `anotarBitacora` la guarda tal cual). */
export interface FirmaDeAcceso {
  id?: string;
  email?: string;
}

/** Prefijo de `actor_email` para una llave de API. Se reconoce al leer la bitácora: no es un correo de nadie. */
export const PREFIJO_FIRMA_LLAVE = 'llave-api:';

export async function actorDeAcceso(acceso: AccesoParaFirma): Promise<FirmaDeAcceso> {
  if (acceso.llaveId !== undefined || acceso.rol.startsWith('llave:')) {
    // Una llave siempre trae su id; el respaldo existe para no caer JAMÁS a la cookie ni a un `actor_id` que no sea uuid.
    return { email: `${PREFIJO_FIRMA_LLAVE}${acceso.llaveId ? acceso.llaveId.slice(0, 8) : 'sin-id'}` };
  }
  const s = await getSessionTenant().catch(() => null);
  return s?.userId ? { id: s.userId } : {};
}
