import { tenantDemo } from '@/lib/auth/tenant-demo';
import { logger } from '@/lib/logger';
import { esCuentaDemo } from '@/lib/saas/cuenta_demo';
import { getNombreTenant } from '../repo';

// ═══════════════════════════════════════════════════════════════════════════
// ¿ESTÁ ENCENDIDO ESTE AGENTE PARA LA FLOTA? Una sola respuesta para el Inicio, la pantalla «Agentes» y la página del agente: el mismo
// interruptor que lee cada página (`vigia_config.habilitado` y `agente_conductor_config.activo`). Los demás agentes no tienen interruptor
// por flota. «Próximamente» se decide antes, en otro lado. Solo lee.
// ═══════════════════════════════════════════════════════════════════════════

/** `sin_lectura` = no se pudo preguntar: no se afirma ni «Activo» ni «Apagado». */
export type Encendido = 'activo' | 'apagado' | 'sin_lectura';

/** Una cuenta de demostración enseña sus agentes activos aunque nada se envíe (decisión del dueño); la página lo aclara. */
export async function esFlotaDemo(tenantId: string, nombre?: string | null): Promise<boolean> {
  if (tenantId === tenantDemo()) return true;
  try { return esCuentaDemo(nombre ?? await getNombreTenant(tenantId)); } catch { return false; }
}

const INTERRUPTOR: Record<string, (tenantId: string) => Promise<boolean>> = {
  vigia: async (t) => (await (await import('../vigia/repo')).crearRepoVigia().config(t)).habilitado,
  conductor: async (t) => (await (await import('../conductor/repo')).leerConfigConductor(t)).activo,
};

/** El estado de cada agente pedido (claves de las fichas). Un agente sin interruptor por flota es «activo». Nunca lanza. */
export async function leerEncendidos(tenantId: string, claves: readonly string[], nombre?: string | null): Promise<Record<string, Encendido>> {
  const conInterruptor = claves.filter((c) => c in INTERRUPTOR);
  const base = Object.fromEntries(claves.map((c) => [c, 'activo' as Encendido]));
  if (conInterruptor.length === 0 || await esFlotaDemo(tenantId, nombre)) return base;
  const leidos = await Promise.all(conInterruptor.map(async (c): Promise<[string, Encendido]> => {
    try { return [c, (await INTERRUPTOR[c](tenantId)) ? 'activo' : 'apagado']; } catch (e) {
      logger.warn('agentes.encendido', { tenantId, agente: c, err: e instanceof Error ? e.name : 'desconocido' });
      return [c, 'sin_lectura'];
    }
  }));
  return { ...base, ...Object.fromEntries(leidos) };
}
