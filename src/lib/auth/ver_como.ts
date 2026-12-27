// ═══════════════════════════════════════════════════════════════════════════
// «VER COMO» SOLO LECTURA — F9, CT-ENT-01.
//
// Un superadmin que mira la flota de un cliente (`?tenant=`, o la flota elegida en /admin/elegir-flota) hoy puede ESCRIBIR en ella
// por las mismas server actions del dueño. Mirar y operar son cosas distintas: para un cliente enterprise, «soporte de Likida vio mi
// panel» y «soporte de Likida cambió mi panel» no son lo mismo, y la segunda tiene que ser una decisión visible, no un efecto lateral.
//
// DECISIÓN DE JAVIER PENDIENTE: apagado por omisión (soporte hoy opera dentro de flotas). Se enciende con
// `LIKIDA_VER_COMO_SOLO_LECTURA=activo`. Encendido, toda acción de escritura atada a la flota (`resolverTenantAtadoAccion`,
// `resolverTenantAtadoOLanza`, `resolverTenantAtadoFirmado`, `resolverTenantAtado` y el detalle de liquidación) rechaza una sesión REAL de superadmin sobre una flota real. La flota demo
// (`tenantNombre === null`) no cuenta: probar en la demo no es tocar a un cliente.
// ═══════════════════════════════════════════════════════════════════════════

import { tenantDemo } from './tenant-demo';
import { DIGEST_VER_COMO_SOLO_LECTURA } from './ver_como_digest';

export { DIGEST_VER_COMO_SOLO_LECTURA };

export const MENSAJE_VER_COMO_SOLO_LECTURA =
  'Estás viendo esta flota como superadmin de Likida: el modo «ver como» es de solo lectura. No se guardó nada.';

export function verComoSoloLecturaActivo(env: Record<string, string | undefined> = process.env): boolean {
  return (env.LIKIDA_VER_COMO_SOLO_LECTURA ?? '').trim().toLowerCase() === 'activo';
}

/**
 * ¿Esta sesión resuelta es un superadmin mirando una flota real? (`rolReal` lo pone `resolverTenantEfectivo`). Además del nombre se mira
 * el id: si el nombre no se pudo leer, la flota sigue sin ser la demo y la negativa no puede depender de esa lectura.
 */
export function esVerComoDeFlotaReal(s: { rolReal?: string; tenantNombre?: string | null; tenantId?: string }): boolean {
  return s.rolReal === 'superadmin' && (!!s.tenantNombre || (!!s.tenantId && s.tenantId !== tenantDemo()));
}

export class VerComoSoloLecturaError extends Error {
  readonly digest = DIGEST_VER_COMO_SOLO_LECTURA;
  constructor() {
    super(MENSAJE_VER_COMO_SOLO_LECTURA);
    this.name = 'VerComoSoloLecturaError';
  }
}

/**
 * F139/F187. Para lo que resuelve la flota por su cuenta y no tiene un `TenantEfectivo` (`/dashboard/[id]` y las rutas de API por
 * cookie): ¿esta sesión real no puede escribir en esta flota? `true` = negarse con `MENSAJE_VER_COMO_SOLO_LECTURA`.
 */
export function escrituraVedadaEnVerComo(
  rolReal: string,
  tenantId: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return verComoSoloLecturaActivo(env) && esVerComoDeFlotaReal({ rolReal, tenantId });
}

/** Lanza `VerComoSoloLecturaError` si la palanca está encendida y la sesión es «ver como» de una flota real. */
export function exigirEscrituraPermitida(
  s: { rolReal?: string; tenantNombre?: string | null; tenantId?: string },
  env: Record<string, string | undefined> = process.env,
): void {
  if (verComoSoloLecturaActivo(env) && esVerComoDeFlotaReal(s)) throw new VerComoSoloLecturaError();
}
