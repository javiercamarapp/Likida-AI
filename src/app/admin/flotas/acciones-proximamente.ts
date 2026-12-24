'use server';

import { revalidatePath } from 'next/cache';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fijarAgenteProximamente } from '@/lib/auth/perfil_tenant';
import { AGENTES_CLIENTE, NOMBRE_AGENTE, type AgenteCliente } from '@/lib/auth/roles';
import { getT } from '@/lib/i18n/servidor';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { mensajeDeFalla } from '../mensaje-falla';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Poner o quitar «Próximamente» a un agente de UNA flota (1038, 1042). Solo superadmin; la bitácora la escribe la base con el actor. */
export async function accionAgenteProximamente(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
  const { userId } = await requireSuperadmin();
  const { t } = await getT('admin_flotas');
  const tenantId = String(fd.get('tenantId') ?? '');
  const agente = String(fd.get('agente') ?? '') as AgenteCliente;
  const operacion = String(fd.get('operacion') ?? '');
  if (!UUID.test(tenantId) || !AGENTES_CLIENTE.includes(agente) || (operacion !== 'poner' && operacion !== 'quitar')) {
    return { error: t('flotas.operacion_desconocida') };
  }
  const poner = operacion === 'poner';
  try {
    const cambio = await fijarAgenteProximamente(tenantId, agente, poner, userId);
    revalidatePath(`/admin/flotas/${tenantId}`);
    revalidatePath('/dashboard', 'layout');
    if (!cambio) return { ok: t('prox.sin_cambios') };
    return { ok: t(poner ? 'prox.puesto' : 'prox.quitado', { agente: NOMBRE_AGENTE[agente] }) };
  } catch (e) {
    return { error: await mensajeDeFalla(e, 'verbo.agente_proximamente') };
  }
}
