// ═══════════════════════════════════════════════════════════════════════════
// LAS DOS LLAVES DEL AVISO DE VIAJE AUTOMÁTICO (mig. 1047).
//
//   1. armar  → los avisos se arman solos y quedan en la bandeja para que una persona los revise;
//   2. enviar → los que ganaron el modo autónomo (politica.ts) salen sin revisión. Exige la primera.
//
// Ambas nacen apagadas. `vigia_aviso_config.habilitado` y `modo` (0797) existen desde que el armado automático no estaba
// conectado: alguien pudo dejarlos encendidos «porque no hacían nada», así que NO son permiso. El permiso es la hora en que
// alguien encendió la llave, y esa hora es también el corte: lo anterior no se arma ni sale.
//
// Falla cerrado: sin fila = apagadas; sin la tabla (1047 sin aplicar) = apagadas y `disponible: false`; otro error LANZA.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '../../presupuesto';

const SIN_1047 = new Set(['42P01', 'PGRST205']);

export interface LlavesAviso {
  /** ISO de cuándo se encendió el armado a la bandeja; `null` = apagado. */
  armarDesde: string | null;
  /** ISO de cuándo se encendió el envío sin revisión; `null` = apagado. */
  enviarDesde: string | null;
  /** `false` = la base todavía no tiene la 1047: las llaves no se pueden encender. */
  disponible: boolean;
}

const APAGADAS: LlavesAviso = { armarDesde: null, enviarDesde: null, disponible: true };

const instante = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

export async function leerLlaves(tenantId: string): Promise<LlavesAviso> {
  const { data, error } = await acotada(supabaseAdmin().from('vigia_aviso_automatico')
    .select('armar_desde, enviar_desde').eq('tenant_id', tenantId).maybeSingle(), 'aviso.leer_llaves');
  if (error) {
    if (error.code && SIN_1047.has(error.code)) return { ...APAGADAS, disponible: false };
    throw new Error(`aviso.leer_llaves: ${error.message}`);
  }
  const armarDesde = instante((data as Record<string, unknown> | null)?.armar_desde);
  return {
    armarDesde,
    enviarDesde: armarDesde ? instante((data as Record<string, unknown> | null)?.enviar_desde) : null,
    disponible: true,
  };
}

/** Flotas con la llave de armado encendida, en orden estable. Sin la tabla: ninguna. */
export async function flotasConArmado(limite: number): Promise<string[]> {
  const { data, error } = await acotada(supabaseAdmin().from('vigia_aviso_automatico')
    .select('tenant_id').not('armar_desde', 'is', null).order('tenant_id').limit(limite), 'aviso.flotas_con_armado');
  if (error) {
    if (error.code && SIN_1047.has(error.code)) return [];
    throw new Error(`aviso.flotas_con_armado: ${error.message}`);
  }
  return ((data ?? []) as Array<{ tenant_id: unknown }>).map((f) => String(f.tenant_id));
}

/**
 * Deja las llaves como `quiere`. Una llave que ya estaba encendida conserva su hora (guardar otra cosa no mueve el corte) y su
 * autor; una que se vuelve a encender estrena hora. Apagar el armado apaga también el envío.
 */
export async function fijarLlaves(
  tenantId: string, userId: string, quiere: { armar: boolean; enviar: boolean }, ahora: Date = new Date(),
): Promise<void> {
  const db = supabaseAdmin();
  const previa = await acotada(db.from('vigia_aviso_automatico')
    .select('armar_desde, armar_por, enviar_desde, enviar_por').eq('tenant_id', tenantId).maybeSingle(), 'aviso.llaves_previas');
  if (previa.error) throw new Error(`aviso.llaves_previas: ${previa.error.message}`);
  const p = (previa.data ?? {}) as Record<string, unknown>;
  const iso = ahora.toISOString();
  const llave = (encendida: boolean, desde: unknown, por: unknown): [string | null, string | null] => {
    if (!encendida) return [null, null];
    const d = instante(desde);
    return d && typeof por === 'string' ? [d, por] : [iso, userId];
  };
  const [armarDesde, armarPor] = llave(quiere.armar, p.armar_desde, p.armar_por);
  const [enviarDesde, enviarPor] = llave(quiere.armar && quiere.enviar, p.enviar_desde, p.enviar_por);
  const { error } = await acotada(db.from('vigia_aviso_automatico').upsert({
    tenant_id: tenantId, armar_desde: armarDesde, armar_por: armarPor, enviar_desde: enviarDesde, enviar_por: enviarPor, actualizado_en: iso,
  }, { onConflict: 'tenant_id' }), 'aviso.fijar_llaves');
  if (error) throw new Error(`aviso.fijar_llaves: ${error.message}`);
}
