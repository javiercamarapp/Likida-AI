// ═══════════════════════════════════════════════════════════════════════════
// CAMBIO DEL CORREO DE UN OPERADOR PEDIDO CON LA LLAVE DE SOLO INGESTA.
//
// A ese correo le llega su nómina, y la llave de ingesta no administra contactos: puede poner el PRIMER correo de quien no tiene y
// corregir uno que ya rebotó (entra de inmediato, con auditoría y aviso en el panel), pero cambiar uno que funciona lo aprueba quien administra. El cambio queda retenido como `correccion_pendiente` en «Necesitan atención»
// (`detalle.motivo = cambio_de_correo`), con su evento de auditoría; la bitácora entra igual y sigue usando el correo registrado.
//
//   · Mientras haya uno abierto NO se sustituye por otro: se aprueba exactamente lo que se vio en pantalla.
//   · Uno descartado no se vuelve a abrir aunque el origen lo siga mandando (se reconoce por su huella).
//   · El correo propuesto se borra de la excepción al decidir; quedan la huella y quién decidió.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import { decisionesDeExcepcion, estadoDeDecisiones, esCambioDeCorreo, MOTIVO_CAMBIO_CORREO, MOTIVO_CORREO_REEMPLAZADO } from './atencion';
import type { Excepcion, Lectura, TipoExcepcion } from './repo_correo';

export const claveCambioCorreo = (operadorId: string): string => `CORREO:${operadorId}`;

/** Reconoce la misma propuesta sin conservar el correo. */
const huellaDe = (tenantId: string, operadorId: string, correo: string): string =>
  createHash('sha256').update(`${tenantId}|${operadorId}|${correo.trim().toLowerCase()}`).digest('hex').slice(0, 32);

export interface PeticionCambioCorreo { operadorId: string; numeroEmpleado: string; correo: string; bitacora: string; llaveId: string | null }

export interface DepsRetenerCambio {
  listar: (tenantId: string, clave: string) => Promise<Lectura<Excepcion[]>>;
  abrir: (tenantId: string, clave: string, tipo: TipoExcepcion, detalle: Record<string, unknown>, ahora: Date) => Promise<{ id: number; nueva: boolean }>;
  auditar: (tenantId: string, operadorId: string, accion: string, detalle: Record<string, unknown>) => Promise<unknown>;
  ahora: () => Date;
}

/** Lanza si no pudo leer o escribir: quien llama no guarda el correo y lo registra. */
export async function retenerCambioDeCorreo(tenantId: string, p: PeticionCambioCorreo, deps: DepsRetenerCambio): Promise<'retenido' | 'ya_pendiente' | 'descartado'> {
  const clave = claveCambioCorreo(p.operadorId);
  const huella = huellaDe(tenantId, p.operadorId, p.correo);
  const l = await deps.listar(tenantId, clave);
  if (!l.ok) throw new Error('liqcorreo.cambio_correo: no se pudo leer si ya hay un cambio pendiente');
  if (l.valor.some((x) => x.resueltaEn === null && esCambioDeCorreo(x))) return 'ya_pendiente';
  if (l.valor.some((x) => x.detalle.huella === huella && estadoDeDecisiones(decisionesDeExcepcion(x.detalle)) === 'descartada')) return 'descartado';
  const { id } = await deps.abrir(tenantId, clave, 'correccion_pendiente', {
    motivo: MOTIVO_CAMBIO_CORREO, operadorId: p.operadorId, numeroEmpleado: p.numeroEmpleado, bitacora: p.bitacora, correoPropuesto: p.correo, huella,
  }, deps.ahora());
  await deps.auditar(tenantId, p.operadorId, 'operador.cambio_correo_retenido', { excepcion: id, llave: p.llaveId });
  logger.warn('liqcorreo.cambio_correo_retenido', { tenantId, operadorId: p.operadorId, excepcion: id });
  return 'retenido';
}

/**
 * El registrado ya rebotó: el nuevo se guarda sin esperar. Deja auditoría y un aviso en «Necesitan atención» que alguien da por visto; con
 * la misma clave, el aviso ocupa el lugar de un cambio que estuviera pendiente (ya no aplica). `false` = entre tanto alguien puso otro.
 */
export async function reemplazarCorreoRebotado(
  tenantId: string, p: PeticionCambioCorreo,
  deps: Omit<DepsRetenerCambio, 'listar'> & { registrar: (tenantId: string, operadorId: string, correo: string) => Promise<boolean>; enmascarar: (c: string) => string },
): Promise<boolean> {
  if (!(await deps.registrar(tenantId, p.operadorId, p.correo))) return false;
  await deps.auditar(tenantId, p.operadorId, 'operador.correo_rebotado_reemplazado', { llave: p.llaveId });
  await deps.abrir(tenantId, claveCambioCorreo(p.operadorId), 'correccion_pendiente', {
    motivo: MOTIVO_CORREO_REEMPLAZADO, operadorId: p.operadorId, numeroEmpleado: p.numeroEmpleado, bitacora: p.bitacora, correo: deps.enmascarar(p.correo),
  }, deps.ahora());
  logger.info('liqcorreo.correo_rebotado_reemplazado', { tenantId, operadorId: p.operadorId });
  return true;
}

/** Lo que queda en la excepción ya decidida: todo menos el correo. */
export function sinCorreoPropuesto(x: Excepcion): Excepcion {
  const { correoPropuesto: _c, ...detalle } = x.detalle;
  return { ...x, detalle };
}
