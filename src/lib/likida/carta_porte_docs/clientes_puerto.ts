// El puerto real de los clientes que se capturan desde el catálogo de Carta Porte. Todo va anclado al tenant que recibe (el de la SESIÓN).
// Cada escritura revisa cuántas filas tocó: un id de otra flota no afecta ninguna y eso se dice, no se da por guardado.

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { exigir } from '@/lib/likida/pg';
import { TAMANO_LOTE, enLotes } from './catalogo_import';
import { puertoSupabase } from './catalogo_puerto';
import type { ClienteActual, DatosCliente, PuertoClientes } from './clientes_import';

const PAGINA = 1000;
const TOPE_CLIENTES = 20_000;
/** Cuántos clientes se actualizan a la vez (cada uno es una sentencia). */
const EN_PARALELO = 10;

type Fila = Record<string, unknown>;
const s = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

/** Cambia SOLO los datos que se le pasan de un cliente de esta flota. */
export async function actualizarDatosCliente(tenantId: string, id: string, datos: Partial<DatosCliente>): Promise<void> {
  if (Object.keys(datos).length === 0) return;
  const r = await acotada(supabaseAdmin().from('cliente').update(datos).eq('tenant_id', tenantId).eq('id', id).select('id'), 'cpcli.actualizar');
  if (r.error) throw Object.assign(new Error(`cpcli.actualizar: ${r.error.message}`), { code: (r.error as { code?: string }).code });
  if (((r.data ?? []) as unknown[]).length === 0) throw new Error('cpcli.actualizar: ese cliente no es de la flota');
}

const guardarNumeros = async (tenantId: string, filas: Array<{ cliente_id: string; numero_interno: string }>, actorId: string): Promise<void> => {
  for (const lote of enLotes(filas, TAMANO_LOTE)) await puertoSupabase().aplicarLote(tenantId, 'cliente_numero', lote, actorId);
};

export function puertoClientesSupabase(): PuertoClientes {
  return {
    async actuales(tenantId) {
      const clientes: Fila[] = [];
      for (let desde = 0; ; desde += PAGINA) {
        // Con más clientes que esto la comparación quedaría incompleta y se crearían repetidos: se detiene en vez de adivinar.
        if (desde >= TOPE_CLIENTES) throw new Error('cpcli.actuales: demasiados clientes para comparar');
        const r = await acotada(supabaseAdmin().from('cliente').select('id, nombre, rfc, correo').eq('tenant_id', tenantId).order('id').range(desde, desde + PAGINA - 1), 'cpcli.actuales');
        const filas = (exigir(r, 'cpcli.actuales') ?? []) as unknown as Fila[];
        clientes.push(...filas);
        if (filas.length < PAGINA) break;
      }
      const numeros = new Map<string, string>();
      for (const ids of enLotes(clientes.map((c) => String(c.id)), 100)) {
        for (const n of await puertoSupabase().existentes(tenantId, 'cliente_numero', ids)) numeros.set(String(n.cliente_id), String(n.numero_interno));
      }
      return clientes.map((c): ClienteActual => ({ id: String(c.id), nombre: String(c.nombre), rfc: s(c.rfc), correo: s(c.correo), numeroInterno: numeros.get(String(c.id)) ?? null }));
    },
    async crear(tenantId, altas, actorId) {
      for (const lote of enLotes(altas, TAMANO_LOTE)) {
        const r = await acotada(supabaseAdmin().from('cliente').insert(lote.map((a) => ({ tenant_id: tenantId, ...a.datos }))).select('id, nombre'), 'cpcli.crear');
        const ids = new Map(((exigir(r, 'cpcli.crear') ?? []) as unknown as Fila[]).map((f) => [String(f.nombre), String(f.id)]));
        const numeros = lote.flatMap((a) => { const id = ids.get(a.datos.nombre); return a.numeroInterno && id ? [{ cliente_id: id, numero_interno: a.numeroInterno }] : []; });
        await guardarNumeros(tenantId, numeros, actorId);
      }
    },
    async cambiar(tenantId, cambios, actorId) {
      for (const lote of enLotes(cambios, EN_PARALELO)) await Promise.all(lote.map((c) => actualizarDatosCliente(tenantId, c.id, c.datos)));
      await guardarNumeros(tenantId, cambios.flatMap((c) => (c.numeroInterno ? [{ cliente_id: c.id, numero_interno: c.numeroInterno }] : [])), actorId);
    },
  };
}
