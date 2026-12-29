// Escritura de la regla del tramo mexicano y de los sitios de un cliente (1041). Siempre con el tenant de la SESIÓN; la llave foránea
// compuesta impide además colgar una fila de un cliente de otra flota. Leer vive en `repo.ts` (`cargarTramoCliente`).

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { exigir } from '@/lib/likida/pg';
import type { Registro } from './catalogo_import';
import type { ReglaTramoCliente } from './perfiles';
import { tablaAusente } from './repo';

export type TipoSitio = 'patio_propio' | 'frontera';
export const TIPOS_SITIO: readonly TipoSitio[] = ['patio_propio', 'frontera'];

const SIN_1041 = 'La regla del tramo mexicano todavía no está habilitada en la base (falta aplicar la migración 1041).';

/** Guarda la regla; sin ninguna de las dos decisiones la borra (el documento vuelve a tratarse como venía). */
export async function guardarReglaTramo(tenantId: string, clienteId: string, regla: ReglaTramoCliente, actorId: string): Promise<void> {
  const vacia = !regla.destinoExportacion && !regla.origenImportacion;
  const r = vacia
    ? await acotada(supabaseAdmin().from('cp_tramo_regla').delete().eq('tenant_id', tenantId).eq('cliente_id', clienteId), 'cptramo.regla_borrar')
    : await acotada(supabaseAdmin().from('cp_tramo_regla').upsert({
      tenant_id: tenantId, cliente_id: clienteId, destino_exportacion: regla.destinoExportacion ?? null, origen_importacion: regla.origenImportacion ?? null,
      updated_by: actorId, updated_at: new Date().toISOString(),
    }, { onConflict: 'tenant_id,cliente_id' }), 'cptramo.regla');
  if (tablaAusente(r.error)) throw new Error(SIN_1041);
  exigir(r as never, 'cptramo.regla');
}

/** Guarda el domicilio de un sitio: uno de cada tipo por cliente (guardar otra vez lo reemplaza). */
export async function guardarSitioTramo(tenantId: string, clienteId: string, tipo: TipoSitio, domicilio: Registro, actorId: string): Promise<void> {
  const r = await acotada(supabaseAdmin().from('cp_tramo_sitio').upsert(
    { ...domicilio, tenant_id: tenantId, cliente_id: clienteId, tipo, updated_by: actorId, updated_at: new Date().toISOString() },
    { onConflict: 'tenant_id,cliente_id,tipo' },
  ), 'cptramo.sitio');
  if (tablaAusente(r.error)) throw new Error(SIN_1041);
  exigir(r as never, 'cptramo.sitio');
}
