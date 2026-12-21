// ═══════════════════════════════════════════════════════════════════════════
// EL PUERTO REAL DE LA REFERENCIA DEL CLIENTE (T-A3-65, migración 0832).
//
// Siempre filtra por el tenant que se le pasa (quien llama lo saca de la SESIÓN). Sin la 0832 aplicada, leer devuelve
// «sin reglas / sin referencias» (el tablero queda vacío: comportamiento seguro) y escribir avisa con un mensaje llano.
// «Carga hecha» = el hito salida_carga del viaje recibido o validado (viaje_hito, 0380); su hora es recibido_en.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { conteo, exigir, IDS_POR_TANDA } from '@/lib/likida/pg';
import { leerConTope } from './lectura_paginada';
import { logger } from '@/lib/logger';
import { hoyMx } from '@/lib/formato';
import { tablaAusente } from './repo';
import { leerReferencia, type ClienteRef, type ReglaReferencia, type ViajeReferencia } from './referencia_cliente';

const TOPE_VIAJES = 5000;
/**
 * Ids por lote al filtrar con `.in(...)`. Un `.in()` tiene DOS techos y los dos
 * son mudos: PostgREST corta cada respuesta en 1,000 filas (`max_rows`), y la
 * lista entera viaja EN LA URL, así que puede rebotar en el proxy antes de
 * llegar. Se reusa `IDS_POR_TANDA` (200) de `pg.ts`, que es la medida que ya
 * respeta los dos: 200 UUIDs son ~7.5 KB, debajo del techo típico de 8 KB.
 * Ver A67-REN-01 (el recorte) y A68-BAC-01 (la URL) en `cargarInsumosReferencia`.
 */
const IDS_POR_LOTE = IDS_POR_TANDA;

/** Corre `leer` por lotes de `IDS_POR_LOTE` ids y concatena. Lista vacía: cero consultas. */
async function enLotesDeIds<T>(ids: readonly string[], leer: (lote: string[]) => Promise<T[]>): Promise<T[]> {
  const filas: T[] = [];
  for (let i = 0; i < ids.length; i += IDS_POR_LOTE) filas.push(...await leer(ids.slice(i, i + IDS_POR_LOTE)));
  return filas;
}
const TABLA_REGLA = 'cp_cliente_referencia';
const TABLA_REFERENCIA = 'cp_viaje_referencia';

export interface InsumosReferencia { viajes: ViajeReferencia[]; reglas: ReglaReferencia[]; clientes: ClienteRef[]; /** A37-S32-06: hay más cargas que el tope: faltan las más viejas. */ truncado?: boolean }

/** Lo que el tablero y la comparación necesitan, de UNA flota. Sin la 0832 aplicada devuelve todo vacío y lo registra. */
export async function cargarInsumosReferencia(tenantId: string, opciones: { viajesDelTms?: boolean } = {}): Promise<InsumosReferencia> {
  const vacio: InsumosReferencia = { viajes: [], reglas: [], clientes: [] };
  const rReglas = await acotada(supabaseAdmin().from(TABLA_REGLA).select('cliente_id, exige_referencia').eq('tenant_id', tenantId).limit(5000), 'cpref.reglas');
  if (tablaAusente(rReglas.error)) {
    logger.warn('cartaporte_docs.referencia_sin_migracion', { tenantId });
    return vacio;
  }
  const reglas = ((exigir(rReglas, 'cpref.reglas') ?? []) as unknown as Array<{ cliente_id: string; exige_referencia: boolean }>)
    .map((f): ReglaReferencia => ({ clienteId: String(f.cliente_id), exige: f.exige_referencia === true }));

  const rCli = await acotada(supabaseAdmin().from('cliente').select('id, nombre').eq('tenant_id', tenantId).order('nombre').order('id').limit(5000), 'cpref.clientes');
  const clientes = ((exigir(rCli, 'cpref.clientes') ?? []) as unknown as Array<{ id: string; nombre: string }>).map((f) => ({ id: String(f.id), nombre: String(f.nombre) }));

  // A37-S32-06: paginado con range() (PostgREST corta a 1,000 y `.limit(5000)` recortaba los más viejos sin decirlo).
  const rHito = await leerConTope<{ viaje_id: string; recibido_en: string | null }>((d, h, primera) => acotada(
    supabaseAdmin().from('viaje_hito').select('viaje_id, recibido_en', conteo(primera ? 0 : 1)).eq('tenant_id', tenantId).eq('tipo', 'salida_carga').in('estado', ['recibido', 'validado'])
      .order('recibido_en', { ascending: false }).order('id').range(d, h),
    'cpref.hitos',
  ) as never, TOPE_VIAJES);
  const hitos = (exigir(rHito, 'cpref.hitos') ?? []) as unknown as Array<{ viaje_id: string; recibido_en: string | null }>;
  let truncado = rHito.truncado;
  if (opciones.viajesDelTms) {
    // OLA1-A3: bajo `cinco_agentes` no hay hito de carga (A5 apagado): la carga es el inicio del viaje en el TMS (día en hora de México).
    const desde = hoyMx(new Date(Date.now() - 45 * 86_400_000));
    const rv = await leerConTope<{ id: string; fecha_inicio: string | null }>((d, h, primera) => acotada(
      supabaseAdmin().from('viaje').select('id, fecha_inicio', conteo(primera ? 0 : 1)).eq('tenant_id', tenantId).gte('fecha_inicio', desde)
        .order('fecha_inicio', { ascending: false }).order('id').range(d, h),
      'cpref.viajes_tms',
    ) as never, TOPE_VIAJES);
    const conHito = new Set(hitos.map((h) => String(h.viaje_id)));
    for (const v of (exigir(rv, 'cpref.viajes_tms') ?? []) as unknown as Array<{ id: string; fecha_inicio: string | null }>) {
      if (conHito.has(String(v.id)) || !v.fecha_inicio) continue;
      const t = new Date(`${String(v.fecha_inicio).slice(0, 10)}T00:00:00-06:00`);
      if (Number.isFinite(t.getTime())) hitos.push({ viaje_id: String(v.id), recibido_en: t.toISOString() });
    }
    truncado = truncado || rv.truncado;
  }
  if (hitos.length === 0) return { viajes: [], reglas, clientes };
  if (truncado) logger.warn('cartaporte_docs.referencia_truncado', { tenantId, filas: hitos.length });
  const ids = hitos.map((h) => String(h.viaje_id));

  // A67-REN-01 (auditoría 67, CRÍTICO): estas dos lecturas filtran por una LISTA
  // de hasta `TOPE_VIAJES` (5,000) ids, y PostgREST corta cada respuesta en 1,000
  // filas EN SILENCIO (`supabase/config.toml`, la misma trampa que `:41` ya
  // resuelve con `leerConTope`). Con 1,200 viajes/mes —el primer mes de una flota
  // de 40 unidades— los viajes a partir del 1,001 volvían con `cliente_id`
  // ausente del mapa, salían con `clienteId: null` y `referencia_cliente.ts:81`
  // los DESCARTABA: el tablero subcontaba sin una sola señal, y `truncado` no se
  // encendía porque el recorte no es un error.
  //
  // Se piden en lotes de `IDS_POR_LOTE` ids. Filtrando por llave (`id` / `viaje_id`)
  // cada lote devuelve a lo más una fila por id, así que ningún lote llega al
  // recorte de 1,000 y no hace falta paginar dentro de él; y con 200 por lote la
  // lista tampoco desborda la URL (A68-BAC-01).
  const filasViaje = await enLotesDeIds(ids, async (lote) => {
    const r = await acotada(supabaseAdmin().from('viaje').select('id, cliente_id').eq('tenant_id', tenantId).in('id', lote), 'cpref.viajes');
    return (exigir(r, 'cpref.viajes') ?? []) as unknown as Array<{ id: string; cliente_id: string | null }>;
  });
  const cliente = new Map(filasViaje.map((v) => [String(v.id), v.cliente_id ? String(v.cliente_id) : null]));
  const filasRef = await enLotesDeIds(ids, async (lote) => {
    const r = await acotada(supabaseAdmin().from(TABLA_REFERENCIA).select('viaje_id, referencia, capturada_en').eq('tenant_id', tenantId).in('viaje_id', lote), 'cpref.referencias');
    return (exigir(r, 'cpref.referencias') ?? []) as unknown as Array<{ viaje_id: string; referencia: string; capturada_en: string }>;
  });
  const refs = new Map(filasRef.map((r) => [String(r.viaje_id), r]));

  const viajes = hitos.map((h): ViajeReferencia => {
    const id = String(h.viaje_id);
    const r = refs.get(id);
    return { viajeId: id, clienteId: cliente.get(id) ?? null, cargaHechaEn: h.recibido_en, referencia: r?.referencia ?? null, referenciaCapturadaEn: r?.capturada_en ?? null };
  });
  return { viajes, reglas, clientes, ...(truncado ? { truncado: true } : {}) };
}

/** Guarda (o borra, si viene vacía) la referencia de UN viaje de la flota. La referencia no entra al CCP ni bloquea nada. */
export async function guardarReferenciaViaje(tenantId: string, viajeId: string, crudo: string | null, actorId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const lectura = leerReferencia(crudo);
  if (!lectura.ok) return { ok: false, error: lectura.motivo === 'larga' ? 'La referencia es muy larga (máximo 60 caracteres).' : 'La referencia trae caracteres no válidos.' };
  const db = supabaseAdmin();
  const r = lectura.referencia === null
    ? await acotada(db.from(TABLA_REFERENCIA).delete().eq('tenant_id', tenantId).eq('viaje_id', viajeId), 'cpref.borrar')
    : await acotada(db.from(TABLA_REFERENCIA).upsert({ tenant_id: tenantId, viaje_id: viajeId, referencia: lectura.referencia, capturada_en: new Date().toISOString(), capturada_por: actorId }, { onConflict: 'tenant_id,viaje_id' }), 'cpref.guardar');
  if (tablaAusente(r.error)) return { ok: false, error: 'La referencia del cliente todavía no está habilitada en la base (falta aplicar la migración 0832).' };
  exigir(r as never, 'cpref.guardar');
  return { ok: true };
}

/** Enciende o apaga «exige referencia» de UN cliente de la flota (default: no). */
export async function fijarExigeReferencia(tenantId: string, clienteId: string, exige: boolean, actorId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await acotada(
    supabaseAdmin().from(TABLA_REGLA).upsert({ tenant_id: tenantId, cliente_id: clienteId, exige_referencia: exige, updated_by: actorId, updated_at: new Date().toISOString() }, { onConflict: 'tenant_id,cliente_id' }),
    'cpref.regla',
  );
  if (tablaAusente(r.error)) return { ok: false, error: 'La referencia del cliente todavía no está habilitada en la base (falta aplicar la migración 0832).' };
  exigir(r as never, 'cpref.regla');
  return { ok: true };
}
