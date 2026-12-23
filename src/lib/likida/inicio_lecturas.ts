import { unstable_cache } from 'next/cache';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { conteo, traerTodo } from '@/lib/likida/pg';
import { hoyMx, inicioDiaMx, round2 } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { MARCA_RETENIDA_OMITIDA } from '@/lib/likida/liquidacion_externa/desglose_reglas';
import type { DiaDeSerie } from '@/lib/likida/periodos_grafica';
import { clasificarVerificacion, type EstadoConciliado } from '@/lib/likida/peajes/verificacion';

// ═══════════════════════════════════════════════════════════════════════════
// LECTURAS DEL INICIO que ninguna otra pantalla tenía sueltas: liquidado por semana, casetas del mes por estado de conciliación y viajes
// por día de salida. Solo leen. Todo va filtrado por la flota en la base, completo (`traerTodo` demuestra que llegó entero o lanza) y una
// falla es `null` («sin dato»), nunca 0.
// ═══════════════════════════════════════════════════════════════════════════

const DIA_MS = 86_400_000;
const masDias = (dia: string, n: number): string => new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
/** El lunes de la semana de un día simple (AAAA-MM-DD). */
export const lunesDe = (dia: string): string => masDias(dia, -((new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7));

/** Número de semana ISO de un día simple: el jueves de la semana decide el año. */
export function numeroSemanaIso(dia: string): number {
  const jueves = new Date(Date.parse(`${lunesDe(dia)}T00:00:00Z`) + 3 * DIA_MS);
  return Math.floor((jueves.getTime() - Date.UTC(jueves.getUTCFullYear(), 0, 1)) / DIA_MS / 7) + 1;
}

async function seguro<T>(nombre: string, tenantId: string, f: () => Promise<T>): Promise<T | null> {
  if (!tenantId) return null;
  try { return await f(); } catch (e) {
    // Sin el mensaje de la base: puede traer TAG, unidad o importe.
    logger.warn(nombre, { tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return null;
  }
}

// ── Liquidado por semana ────────────────────────────────────────────────────

export interface FilaEnviada { total: number; moneda: string; enviadaEn: string; estado: string }

export interface SemanaLiquidada {
  lunes: string;
  semana: number;
  /** Suma de los totales en MXN. */
  monto: number;
  /** Liquidaciones enviadas al operador (cualquier moneda). */
  enviadas: number;
  /** De esas, las que el operador ya acusó. */
  acusadas: number;
  /** Enviadas en otra moneda: cuentan en `enviadas` y NO se suman en `monto`. */
  otraMoneda: number;
}

/** Agrupa por semana (lunes a domingo, día de México) las `semanas` que terminan en la de `hoy`. Pura. */
export function agruparSemanas(filas: readonly FilaEnviada[], hoy: string, semanas = 3): SemanaLiquidada[] {
  const actual = lunesDe(hoy);
  const salida: SemanaLiquidada[] = [];
  for (let i = semanas - 1; i >= 0; i--) {
    const lunes = masDias(actual, -7 * i);
    salida.push({ lunes, semana: numeroSemanaIso(lunes), monto: 0, enviadas: 0, acusadas: 0, otraMoneda: 0 });
  }
  const porLunes = new Map(salida.map((s) => [s.lunes, s]));
  for (const f of filas) {
    const s = porLunes.get(lunesDe(hoyMx(new Date(f.enviadaEn))));
    if (!s) continue;
    s.enviadas += 1;
    if (f.estado === 'acusada') s.acusadas += 1;
    if (f.moneda === 'MXN') s.monto = round2(s.monto + f.total); else s.otraMoneda += 1;
  }
  return salida;
}

/** Liquidaciones ENVIADAS a los operadores por semana de envío. `null` = no se pudo leer. */
export async function leerSemanasLiquidadas(tenantId: string, hoy: string, semanas = 3): Promise<SemanaLiquidada[] | null> {
  return seguro('inicio.semanas_liquidadas', tenantId, async () => {
    const desde = inicioDiaMx(masDias(lunesDe(hoy), -7 * (semanas - 1)));
    const filas = await traerTodo<{ total: unknown; moneda: unknown; enviada_en: unknown; estado: unknown }>(
      (d, h) => acotada(supabaseAdmin().from('liquidacion_externa')
        .select('id, total, moneda, enviada_en, estado', conteo(d))
        .eq('tenant_id', tenantId).in('estado', ['enviada', 'acusada']).gte('enviada_en', desde)
        .order('enviada_en').order('id').range(d, h), 'inicio.semanas_liquidadas'),
      'inicio.semanas_liquidadas',
    );
    return agruparSemanas(filas.map((f) => ({ total: Number(f.total), moneda: String(f.moneda), enviadaEn: String(f.enviada_en), estado: String(f.estado) })), hoy, semanas);
  });
}

// Los totales por día de este año y el anterior: la gráfica con filtros (días, semanas, meses, años) se arma de aquí.
async function serieLiquidada(tenantId: string, hoy: string): Promise<DiaDeSerie[]> {
  const desde = inicioDiaMx(`${Number(hoy.slice(0, 4)) - 1}-01-01`);
  const filas = await traerTodo<{ total: unknown; moneda: unknown; enviada_en: unknown; estado: unknown }>(
    (d, h) => acotada(supabaseAdmin().from('liquidacion_externa')
      .select('id, total, moneda, enviada_en, estado', conteo(d))
      .eq('tenant_id', tenantId).in('estado', ['enviada', 'acusada']).gte('enviada_en', desde)
      .order('enviada_en').order('id').range(d, h), 'inicio.serie_liquidada'),
    'inicio.serie_liquidada',
  );
  const por = new Map<string, DiaDeSerie>();
  for (const f of filas) {
    const dia = hoyMx(new Date(String(f.enviada_en)));
    const s = por.get(dia) ?? { dia, monto: 0, enviadas: 0, acusadas: 0, otraMoneda: 0 };
    s.enviadas += 1;
    if (f.estado === 'acusada') s.acusadas += 1;
    if (f.moneda === 'MXN' && f.total != null && Number.isFinite(Number(f.total))) s.monto = round2(s.monto + Number(f.total)); else s.otraMoneda += 1;
    por.set(dia, s);
  }
  return [...por.values()];
}
const serieConCache = process.env.NEXT_RUNTIME === 'nodejs' ? unstable_cache(serieLiquidada, ['inicio-serie-liquidada'], { revalidate: 120 }) : serieLiquidada;

/** Lo enviado a los operadores por día, de este año y el anterior (solo días con envíos). `null` = no se pudo leer. */
export async function leerSerieLiquidada(tenantId: string, hoy: string): Promise<DiaDeSerie[] | null> {
  return seguro('inicio.serie_liquidada', tenantId, () => serieConCache(tenantId, hoy));
}

/** Cuántas liquidaciones están RETENIDAS ahora (no salen hasta que alguien decida). `null` = no se pudo contar. */
export async function contarRetenidas(tenantId: string): Promise<number | null> {
  return seguro('inicio.retenidas', tenantId, async () => {
    const { count, error } = await acotada(supabaseAdmin().from('liquidacion_desglose')
      .select('liquidacion_externa_id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).not('retenida_motivo', 'is', null).not('retenida_motivo', 'like', `${MARCA_RETENIDA_OMITIDA}%`), 'inicio.retenidas');
    if (error) throw new Error(`inicio.retenidas: ${error.message}`);
    return count ?? null;
  });
}

// ── Casetas del mes ─────────────────────────────────────────────────────────

export interface CasetasMes {
  /** Primer día del mes que cubre (AAAA-MM-DD). */
  desde: string;
  cruces: number;
  conciliadas: number;
  sinRespaldo: number;
  porVerificar: number;
  /** Importe cobrado de los cruces que aún no concilian (sin respaldo + por verificar). */
  montoSinConciliar: number;
}

/** Suma por estado con la MISMA clasificación de la bitácora conciliada de Peajes. Pura. */
export function sumarCasetas(filas: ReadonlyArray<{ estado: EstadoConciliado; monto: number }>, desde: string): CasetasMes {
  const r: CasetasMes = { desde, cruces: filas.length, conciliadas: 0, sinRespaldo: 0, porVerificar: 0, montoSinConciliar: 0 };
  for (const f of filas) {
    if (f.estado === 'cuadra') { r.conciliadas += 1; continue; }
    if (f.estado === 'sin_respaldo') r.sinRespaldo += 1; else r.porVerificar += 1;
    r.montoSinConciliar = round2(r.montoSinConciliar + f.monto);
  }
  return r;
}

async function casetasDelMes(tenantId: string, hoy: string): Promise<CasetasMes> {
  const desde = `${hoy.slice(0, 7)}-01`;
  const filas = await traerTodo<Record<string, unknown>>(
    (d, h) => acotada(supabaseAdmin().from('desglose_peaje_linea')
      .select('id, monto, estatus, detalle, gps_veredicto, gps_detalle, desglose_peaje!desglose_peaje_linea_desglose_tenant_fkey!inner(anulado_en)', conteo(d))
      .eq('tenant_id', tenantId).is('desglose_peaje.anulado_en', null).gte('fecha', desde).lte('fecha', hoy)
      .order('id').range(d, h), 'inicio.casetas_mes'),
    'inicio.casetas_mes',
  );
  return sumarCasetas(filas.map((l) => {
    const gps = (l.gps_detalle as Record<string, unknown> | null) ?? null;
    return {
      monto: Number(l.monto),
      estado: clasificarVerificacion({
        estatus: String(l.estatus) as 'cuadra' | 'no_cuadra' | 'sin_contraparte', detalle: (l.detalle as Record<string, unknown> | null) ?? null,
        gpsVeredicto: (l.gps_veredicto as 'confirma' | 'no_coincide' | 'sin_datos' | null) ?? null,
        gpsMotivo: typeof gps?.motivo === 'string' ? gps.motivo : null,
      }).estado,
    };
  }), desde);
}

// Un mes de cruces son miles de renglones: cache corto por flota y día. Un fallo lanza y por eso nunca se cachea. Fuera de Next lanza.
const casetasConCache = process.env.NEXT_RUNTIME === 'nodejs' ? unstable_cache(casetasDelMes, ['inicio-casetas-mes'], { revalidate: 120 }) : casetasDelMes;

/** Los cruces de caseta del mes en curso (por fecha del cruce, sin archivos anulados). `null` = no se pudo leer. */
export async function leerCasetasMes(tenantId: string, hoy: string): Promise<CasetasMes | null> {
  return seguro('inicio.casetas_mes', tenantId, () => casetasConCache(tenantId, hoy));
}

// ── Viajes por día ──────────────────────────────────────────────────────────

/** Viajes por fecha de salida en los últimos `dias` días (un día sin viajes es 0 medido). `null` = no se pudo leer. */
export async function leerViajesPorDia(tenantId: string, hoy: string, dias = 14): Promise<Array<{ dia: string; valor: number }> | null> {
  return seguro('inicio.viajes_por_dia', tenantId, async () => {
    const desde = masDias(hoy, -(dias - 1));
    const filas = await traerTodo<{ fecha_inicio: unknown }>(
      (d, h) => acotada(supabaseAdmin().from('viaje').select('id, fecha_inicio', conteo(d))
        .eq('tenant_id', tenantId).gte('fecha_inicio', desde).lte('fecha_inicio', hoy)
        .order('fecha_inicio').order('id').range(d, h), 'inicio.viajes_por_dia'),
      'inicio.viajes_por_dia',
    );
    const porDia = new Map<string, number>();
    for (const f of filas) { const k = String(f.fecha_inicio).slice(0, 10); porDia.set(k, (porDia.get(k) ?? 0) + 1); }
    const serie: Array<{ dia: string; valor: number }> = [];
    for (let i = 0; i < dias; i++) { const dia = masDias(desde, i); serie.push({ dia, valor: porDia.get(dia) ?? 0 }); }
    return serie;
  });
}

const viajesDelAnio = async (tenantId: string, hoy: string): Promise<Array<{ dia: string; valor: number }>> => {
  const v = await leerViajesPorDia(tenantId, hoy, 366);
  if (v === null) throw new Error('inicio.serie_viajes'); // un fallo no se cachea
  return v.filter((x) => x.valor > 0);
};
const viajesConCache = process.env.NEXT_RUNTIME === 'nodejs' ? unstable_cache(viajesDelAnio, ['inicio-serie-viajes'], { revalidate: 120 }) : viajesDelAnio;

/** Los días con viajes del último año, para la gráfica con filtros de tiempo. `null` = no se pudo leer. */
export async function leerSerieViajes(tenantId: string, hoy: string): Promise<Array<{ dia: string; valor: number }> | null> {
  return seguro('inicio.serie_viajes', tenantId, () => viajesConCache(tenantId, hoy));
}
