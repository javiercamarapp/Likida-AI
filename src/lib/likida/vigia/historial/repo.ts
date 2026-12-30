// ═══════════════════════════════════════════════════════════════════════════
// ACCESO A DATOS DE LOS GRUPOS E HISTÓRICO DEL VIGÍA (0484).
//
// Reglas: TODA consulta filtra por `tenant_id`; las consultas pasan por `acotada`; un error de la base LANZA, salvo la
// ausencia de las tablas (42P01, la 0484 aún no aplicada) que `leerGrupos`/`leerMensajesGrupo` devuelven como `null`
// para que la pantalla diga «falta aplicar la migración» en vez de un vacío que parezca «no hay grupos».
// ═══════════════════════════════════════════════════════════════════════════
import { traerTodo } from '@/lib/likida/pg';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../../presupuesto';
import type { MensajeHistorial } from './export_whatsapp';

type Fila = Record<string, unknown>;

export interface GrupoVigia {
  id: string;
  clienteId: string;
  clienteNombre: string | null;
  nombre: string;
  critico: boolean;
  importaciones: number;
  mensajes: number;
  ultimaImportacion: string | null;
}

const SIN_TABLA = new Set(['42P01', 'PGRST205']);
const esSinTabla = (e: { code?: string } | null): boolean => !!e && !!e.code && SIN_TABLA.has(e.code);

/** Los grupos de la flota con lo importado de cada uno; `null` = la base aún no tiene la 0484. */
export async function leerGrupos(tenantId: string): Promise<GrupoVigia[] | null> {
  const db = supabaseAdmin();
  const g = await acotada(db.from('vigia_grupo').select('id, cliente_id, nombre, critico').eq('tenant_id', tenantId).order('nombre').order('id').limit(500), 'vigia.grupos');
  if (esSinTabla(g.error)) return null;
  if (g.error) throw new Error(`vigia.grupos: ${g.error.message}`);
  const grupos = (g.data ?? []) as Fila[];
  if (grupos.length === 0) return [];
  const [c, imports] = await Promise.all([
    acotada(db.from('cliente').select('id, nombre').eq('tenant_id', tenantId).in('id', [...new Set(grupos.map((x) => String(x.cliente_id)))]).order('id').limit(500), 'vigia.grupos_clientes'),
    traerTodo<Fila>((d, h) => acotada(db.from('vigia_historial_import').select('grupo_id, mensajes, created_at', { count: 'exact' }).eq('tenant_id', tenantId).order('created_at', { ascending: false }).order('id').range(d, h), 'vigia.grupos_imports'), 'vigia.grupos_imports'),
  ]);
  if (c.error) throw new Error(`vigia.grupos_clientes: ${c.error.message}`);
  const nombres = new Map(((c.data ?? []) as Fila[]).map((x) => [String(x.id), String(x.nombre ?? '')]));
  return grupos.map((x) => {
    const mios = imports.filter((m) => String(m.grupo_id) === String(x.id));
    return {
      id: String(x.id), clienteId: String(x.cliente_id), clienteNombre: nombres.get(String(x.cliente_id)) ?? null, nombre: String(x.nombre), critico: x.critico === true,
      importaciones: mios.length, mensajes: mios.reduce((s, m) => s + (Number(m.mensajes) || 0), 0), ultimaImportacion: mios[0] ? String(mios[0].created_at) : null,
    };
  });
}

/** Los clientes de la flota (para elegir de quién es el grupo). */
export async function leerClientesParaGrupo(tenantId: string): Promise<Array<{ id: string; nombre: string }>> {
  const r = await acotada(supabaseAdmin().from('cliente').select('id, nombre').eq('tenant_id', tenantId).order('nombre').order('id').limit(500), 'vigia.clientes_para_grupo');
  if (r.error) throw new Error(`vigia.clientes_para_grupo: ${r.error.message}`);
  return ((r.data ?? []) as Fila[]).map((x) => ({ id: String(x.id), nombre: String(x.nombre ?? '') }));
}

export type ResultadoGrupo = { ok: true; id: string } | { ok: false; error: string };

export async function crearGrupo(tenantId: string, a: { clienteId: string; nombre: string; critico: boolean }): Promise<ResultadoGrupo> {
  const db = supabaseAdmin();
  // El cliente tiene que ser DE ESTA flota (la FK compuesta lo exige en la base; aquí el mensaje es legible).
  const cli = await acotada(db.from('cliente').select('id').eq('tenant_id', tenantId).eq('id', a.clienteId).maybeSingle(), 'vigia.crear_grupo_cliente');
  if (cli.error) throw new Error(`vigia.crear_grupo_cliente: ${cli.error.message}`);
  if (!cli.data) return { ok: false, error: 'Ese cliente no es de tu flota.' };
  const r = await acotada(db.from('vigia_grupo').insert({ tenant_id: tenantId, cliente_id: a.clienteId, nombre: a.nombre, critico: a.critico }).select('id').single(), 'vigia.crear_grupo');
  if (r.error) {
    if (r.error.code === '23505') return { ok: false, error: 'Ese cliente ya tiene un grupo con ese nombre.' };
    throw new Error(`vigia.crear_grupo: ${r.error.message}`);
  }
  return { ok: true, id: String((r.data as Fila).id) };
}

/** Marca o desmarca un grupo como crítico. `false` = el grupo no existe en esta flota. */
export async function marcarGrupoCritico(tenantId: string, grupoId: string, critico: boolean): Promise<boolean> {
  const r = await acotada(supabaseAdmin().from('vigia_grupo').update({ critico, updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', grupoId).select('id'), 'vigia.marcar_critico');
  if (r.error) throw new Error(`vigia.marcar_critico: ${r.error.message}`);
  return ((r.data ?? []) as Fila[]).length > 0;
}

export async function grupoDeFlota(tenantId: string, grupoId: string): Promise<{ id: string; nombre: string } | null> {
  const r = await acotada(supabaseAdmin().from('vigia_grupo').select('id, nombre').eq('tenant_id', tenantId).eq('id', grupoId).maybeSingle(), 'vigia.grupo_de_flota');
  if (r.error) throw new Error(`vigia.grupo_de_flota: ${r.error.message}`);
  return r.data ? { id: String((r.data as Fila).id), nombre: String((r.data as Fila).nombre) } : null;
}

export interface EntradaImportacion {
  grupoId: string;
  sha256: string;
  usuarioId: string | null;
  mensajes: readonly MensajeHistorial[];
}

const LOTE = 500;

/** Una importación a medias más reciente que esto puede ser una subida en curso de otra persona: no se toca. */
const MIN_PARA_DAR_POR_ABANDONADA = 15;

/** Borra una importación (los mensajes caen en cascada). Reintenta una vez; devuelve el error si no pudo. */
async function borrarImportacion(db: ReturnType<typeof supabaseAdmin>, tenantId: string, id: string): Promise<string | null> {
  let ultimo = 'desconocido';
  for (let intento = 0; intento < 2; intento++) {
    try {
      const r = await acotada(db.from('vigia_historial_import').delete().eq('tenant_id', tenantId).eq('id', id), 'vigia.import_deshacer');
      if (!r.error) return null;
      ultimo = r.error.message;
    } catch (e) { ultimo = e instanceof Error ? e.message : String(e); }
  }
  return ultimo;
}

/**
 * Guarda una exportación. La huella sha256 (única por grupo) hace que subir DOS veces el mismo archivo no duplique nada.
 * Si falla a la mitad, se borra la importación (los mensajes caen en cascada): nunca queda un histórico a medias.
 *
 * A37-S58-03: el borrado del rollback se COMPRUEBA (supabase-js reporta el error por valor; antes un `.catch(() => {})` lo
 * dejaba pasar). Si tampoco se pudo deshacer, se grita con el id y el fallo lo dice. Y como la huella dejaría la importación a
 * medias marcada como «ya subida» para siempre, al resubir el mismo archivo se compara lo declarado contra lo realmente guardado:
 * si faltan mensajes (y no es una subida en curso) se rehace.
 */
export async function guardarImportacion(tenantId: string, e: EntradaImportacion, yaReintentada = false): Promise<{ ok: true; id: string } | { ok: false; duplicada: true }> {
  const db = supabaseAdmin();
  const ordenados = [...e.mensajes].sort((a, b) => (a.enviadoEn < b.enviadoEn ? -1 : 1));
  const imp = await acotada(db.from('vigia_historial_import').insert({
    tenant_id: tenantId, grupo_id: e.grupoId, sha256: e.sha256, mensajes: ordenados.length,
    desde: ordenados[0]?.enviadoEn ?? null, hasta: ordenados[ordenados.length - 1]?.enviadoEn ?? null, creado_por: e.usuarioId,
  }).select('id').single(), 'vigia.import_insert');
  if (imp.error) {
    if (imp.error.code !== '23505') throw new Error(`vigia.import_insert: ${imp.error.message}`);
    if (yaReintentada) return { ok: false, duplicada: true };
    const previa = await acotada(db.from('vigia_historial_import').select('id, mensajes, created_at')
      .eq('tenant_id', tenantId).eq('grupo_id', e.grupoId).eq('sha256', e.sha256).maybeSingle(), 'vigia.import_previa');
    if (previa.error) throw new Error(`vigia.import_previa: ${previa.error.message}`);
    const p = previa.data as Fila | null;
    if (!p) return { ok: false, duplicada: true };
    const guardados = await acotada(db.from('vigia_historial_mensaje').select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId).eq('import_id', String(p.id)), 'vigia.import_conteo');
    if (guardados.error) throw new Error(`vigia.import_conteo: ${guardados.error.message}`);
    const declarados = Number(p.mensajes ?? 0);
    const edadMin = (Date.now() - Date.parse(String(p.created_at))) / 60_000;
    if ((guardados.count ?? 0) >= declarados || !(edadMin >= MIN_PARA_DAR_POR_ABANDONADA)) return { ok: false, duplicada: true };
    logger.warn('vigia.import_a_medias_rehecha', { import: String(p.id), declarados, guardados: guardados.count ?? 0 });
    const fallo = await borrarImportacion(db, tenantId, String(p.id));
    if (fallo) throw new Error(`vigia.import_a_medias: no se pudo limpiar la importación anterior (${String(p.id)}): ${fallo}`);
    return guardarImportacion(tenantId, e, true);
  }
  const id = String((imp.data as Fila).id);
  try {
    for (let i = 0; i < ordenados.length; i += LOTE) {
      const r = await acotada(db.from('vigia_historial_mensaje').insert(ordenados.slice(i, i + LOTE).map((m) => ({
        tenant_id: tenantId, import_id: id, grupo_id: e.grupoId, enviado_en: m.enviadoEn, rol: m.rol, autor_hash: m.autorHash, texto: m.texto,
      }))), 'vigia.import_mensajes');
      if (r.error) throw new Error(`vigia.import_mensajes: ${r.error.message}`);
    }
  } catch (err) {
    const fallo = await borrarImportacion(db, tenantId, id);
    if (fallo) {
      logger.error('vigia.import_deshacer_fallo', { import: id, err: fallo });
      throw new Error(`${err instanceof Error ? err.message : String(err)} (la importación ${id} quedó a medias y no se pudo deshacer: al resubir el mismo archivo se rehará)`);
    }
    throw err;
  }
  return { ok: true, id };
}

const TOPE_ANALISIS = 50_000;

/** Los mensajes importados de un grupo (o de todos), en orden cronológico, hasta el tope del análisis. Si el histórico
 *  lo rebasa (A37-S15-07) se conservan los MÁS RECIENTES —el reporte habla de «últimas 4 semanas»— y se avisa con `truncado`.
 *  `null` = base sin la 0484. */
export async function leerMensajesHistorial(tenantId: string, grupoId: string | null): Promise<{ mensajes: MensajeHistorial[]; truncado: boolean } | null> {
  const db = supabaseAdmin();
  const salida: MensajeHistorial[] = [];
  const PAGINA = 1000;
  for (let desde = 0; desde < TOPE_ANALISIS; desde += PAGINA) {
    let q = db.from('vigia_historial_mensaje').select('enviado_en, rol, autor_hash, texto').eq('tenant_id', tenantId);
    if (grupoId) q = q.eq('grupo_id', grupoId);
    const r = await acotada(q.order('enviado_en', { ascending: false }).order('id', { ascending: false }).range(desde, desde + PAGINA - 1), 'vigia.leer_historial');
    if (esSinTabla(r.error)) return null;
    if (r.error) throw new Error(`vigia.leer_historial: ${r.error.message}`);
    const filas = (r.data ?? []) as Fila[];
    for (const f of filas) {
      salida.push({ enviadoEn: String(f.enviado_en), rol: f.rol === 'equipo' ? 'equipo' : 'cliente', autorHash: String(f.autor_hash), texto: String(f.texto) });
    }
    if (filas.length < PAGINA) return { mensajes: salida.reverse(), truncado: false };
  }
  return { mensajes: salida.reverse(), truncado: true };
}

/** Borra un grupo con todo su histórico (cascada). `false` = no existía en esta flota. */
export async function borrarGrupo(tenantId: string, grupoId: string): Promise<boolean> {
  const r = await acotada(supabaseAdmin().from('vigia_grupo').delete().eq('tenant_id', tenantId).eq('id', grupoId).select('id'), 'vigia.borrar_grupo');
  if (r.error) throw new Error(`vigia.borrar_grupo: ${r.error.message}`);
  return ((r.data ?? []) as Fila[]).length > 0;
}

// ═══════════════════════════════════════════════════════════════════════════
// RESPUESTAS RÁPIDAS APROBADAS (0647) — lo que ve y hace el gerente en la pantalla del histórico.
// El Vigía las LEE por `crearRepoVigia().respuestasRapidas`; aquí se listan con su uso, se aprueban (alta o corrección atómica,
// con tope de 200 por flota) y se retiran. Sin la 0647 en la base, la lectura devuelve `null` y la pantalla lo dice.
// ═══════════════════════════════════════════════════════════════════════════

export interface RespuestaRapidaFila {
  id: string;
  tema: string;
  pregunta: string;
  texto: string;
  usos: number;
  ultimoUsoEn: string | null;
  aprobadaEn: string;
}

const SIN_FUNCION = new Set(['42883', 'PGRST202']);

export async function leerRespuestasRapidas(tenantId: string): Promise<RespuestaRapidaFila[] | null> {
  const r = await acotada(supabaseAdmin().from('vigia_respuesta_rapida')
    .select('id, tema, pregunta, texto, usos, ultimo_uso_en, aprobada_en').eq('tenant_id', tenantId).eq('estado', 'aprobada')
    .order('aprobada_en', { ascending: false }).order('id').limit(200), 'vigia.leer_respuestas_rapidas');
  if (esSinTabla(r.error)) return null;
  if (r.error) throw new Error(`vigia.leer_respuestas_rapidas: ${r.error.message}`);
  return ((r.data ?? []) as Fila[]).map((f) => ({
    id: String(f.id), tema: String(f.tema), pregunta: String(f.pregunta), texto: String(f.texto), usos: Number(f.usos) || 0,
    ultimoUsoEn: f.ultimo_uso_en ? String(f.ultimo_uso_en) : null, aprobadaEn: String(f.aprobada_en),
  }));
}

export type ResultadoAprobarRapida = { ok: true; id: string } | { ok: false; error: string };

/** Alta o corrección atómica de la respuesta aprobada de una pregunta. `{ ok: false }` con el motivo legible si la base no la acepta. */
export async function aprobarRespuestaRapida(tenantId: string, a: { tema: string; pregunta: string; texto: string; usuarioId: string | null }): Promise<ResultadoAprobarRapida> {
  const r = await acotada(supabaseAdmin().rpc('vigia_respuesta_rapida_aprobar', {
    p_tenant: tenantId, p_tema: a.tema, p_pregunta: a.pregunta, p_texto: a.texto, p_usuario: a.usuarioId,
  }), 'vigia.aprobar_respuesta_rapida');
  if (r.error) {
    if (r.error.code === '54000') return { ok: false, error: 'Ya tienes 200 respuestas rápidas aprobadas: retira alguna antes de agregar otra.' };
    if (r.error.code && (SIN_FUNCION.has(r.error.code) || SIN_TABLA.has(r.error.code))) return { ok: false, error: 'Falta aplicar la migración 0647 en la base de datos para guardar respuestas rápidas.' };
    throw new Error(`vigia.aprobar_respuesta_rapida: ${r.error.message}`);
  }
  return { ok: true, id: String(r.data) };
}

/** Retira una respuesta aprobada (no se borra: queda el rastro de quién la aprobó). `false` = no existe en esta flota o ya estaba retirada. */
export async function retirarRespuestaRapida(tenantId: string, id: string): Promise<boolean> {
  const r = await acotada(supabaseAdmin().from('vigia_respuesta_rapida')
    .update({ estado: 'retirada', updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', id).eq('estado', 'aprobada').select('id'), 'vigia.retirar_respuesta_rapida');
  if (r.error) throw new Error(`vigia.retirar_respuesta_rapida: ${r.error.message}`);
  return ((r.data ?? []) as Fila[]).length > 0;
}

// ═══════════════════════════════════════════════════════════════════════════
// RONDA 5 — «SIN ATENDER»: los chats importados, UNO POR GRUPO, listos para el detector.
// A diferencia de `leerMensajesHistorial` (que mezcla grupos), aquí cada mensaje conserva su grupo: la respuesta del equipo en un
// chat no puede tapar el pendiente de otro. Filtra por `tenant_id`, acotada, `null` = la base aún no tiene las tablas.
// El texto NO se registra en ningún log.
// ═══════════════════════════════════════════════════════════════════════════

/** Mensajes recientes que se leen por grupo (suficiente para ver el final del chat; el resto es historia). */
/** El tope REAL de filas por petición del proyecto es `max_rows = 1000` (supabase/config.toml): pedir más se recortaría en silencio. */
export const MENSAJES_POR_GRUPO_SIN_ATENDER = 1000;
/** Grupos que se revisan en una pasada; los demás se cuentan en `gruposOmitidos`. */
export const MAX_GRUPOS_SIN_ATENDER = 50;

export interface ChatLeido {
  chat: ChatEntradaSinAtender;
  clienteId: string;
}
export type ChatEntradaSinAtender = import('../sin_atender/tipos').ChatEntrada;

export async function leerChatsParaSinAtender(tenantId: string): Promise<{ chats: ChatLeido[]; gruposOmitidos: number } | null> {
  const db = supabaseAdmin();
  const g = await acotada(db.from('vigia_grupo').select('id, cliente_id, nombre, critico').eq('tenant_id', tenantId).order('nombre').order('id').limit(500), 'vigia.sin_atender_grupos');
  if (esSinTabla(g.error)) return null;
  if (g.error) throw new Error(`vigia.sin_atender_grupos: ${g.error.message}`);
  const todos = (g.data ?? []) as Fila[];
  const grupos = todos.slice(0, MAX_GRUPOS_SIN_ATENDER);
  if (grupos.length === 0) return { chats: [], gruposOmitidos: 0 };
  const chats: ChatLeido[] = [];
  const LOTE_GRUPOS = 5;
  for (let i = 0; i < grupos.length; i += LOTE_GRUPOS) {
    const lote = grupos.slice(i, i + LOTE_GRUPOS);
    const leidos = await Promise.all(lote.map(async (x) => {
      // La subida más reciente de ESTE grupo (una fila): con todas las subidas de la flota en una sola petición, el tope de filas
      // (max_rows = 1000) dejaba grupos sin su «foto» y la antigüedad se medía contra el último mensaje.
      const sub = await acotada(db.from('vigia_historial_import').select('created_at').eq('tenant_id', tenantId).eq('grupo_id', String(x.id))
        .order('created_at', { ascending: false }).order('id').limit(1), 'vigia.sin_atender_imports');
      if (esSinTabla(sub.error)) return null;
      if (sub.error) throw new Error(`vigia.sin_atender_imports: ${sub.error.message}`);
      const r = await acotada(db.from('vigia_historial_mensaje').select('enviado_en, rol, autor_hash, texto').eq('tenant_id', tenantId).eq('grupo_id', String(x.id))
        .order('enviado_en', { ascending: false }).order('id', { ascending: false }).limit(MENSAJES_POR_GRUPO_SIN_ATENDER), 'vigia.sin_atender_mensajes');
      if (esSinTabla(r.error)) return null;
      if (r.error) throw new Error(`vigia.sin_atender_mensajes: ${r.error.message}`);
      return { x, filas: (r.data ?? []) as Fila[], subida: Date.parse(String(((sub.data ?? []) as Fila[])[0]?.created_at ?? '')) };
    }));
    for (const l of leidos) {
      if (l === null) return null;
      const mensajes = l.filas.map((f) => ({ enviadoEn: String(f.enviado_en), rol: f.rol === 'equipo' ? ('equipo' as const) : ('cliente' as const), autorHash: String(f.autor_hash), texto: String(f.texto) })).reverse();
      const ultimoMensaje = mensajes.reduce((m, f) => Math.max(m, Date.parse(f.enviadoEn) || 0), 0);
      const foto = Math.max(ultimoMensaje, Number.isFinite(l.subida) ? l.subida : 0);
      chats.push({
        clienteId: String(l.x.cliente_id),
        chat: { chatId: String(l.x.id), nombre: String(l.x.nombre), critico: l.x.critico === true, mensajes, ...(foto > 0 ? { fotoMs: foto } : {}) },
      });
    }
  }
  return { chats, gruposOmitidos: todos.length - grupos.length };
}
