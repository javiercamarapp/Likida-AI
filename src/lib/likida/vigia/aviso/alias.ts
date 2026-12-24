// ═══════════════════════════════════════════════════════════════════════════
// LIGA «NOMBRE DEL PROGRAMA → CLIENTE» (`vigia_cliente_alias`, mig. 1047): lo que la pantalla lee y escribe.
//
// El programa trae el cliente como texto libre. Una persona dice UNA vez qué cliente es cada nombre; nada se liga por parecido
// (equivalencias.ts). Toda consulta lleva `tenant_id`, pasa por `acotada` y un error de la base LANZA. Los nombres no van a logs.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '../../presupuesto';
import { normalizarAlias } from './equivalencias';

const SIN_TABLA = new Set(['42P01', 'PGRST205']);
/** Cuántos días de programa se miran hacia adelante para buscar nombres sin ligar. */
export const DIAS_PROGRAMA_ALIAS = 7;
export const TOPE_FILAS_ALIAS = 1_000;
export const TOPE_ALIAS = 500;
export const TOPE_CLIENTES_ALIAS = 500;
export const TOPE_SIN_LIGAR = 100;

/** La base todavía no tiene la 1047. */
export class AliasSinMigrar extends Error {
  constructor() { super('Falta aplicar la migración 1047.'); this.name = 'AliasSinMigrar'; }
}

type ErrorBase = { message: string; code?: string } | null | undefined;
function exigir(op: string, error: ErrorBase): void {
  if (!error) return;
  if (error.code && SIN_TABLA.has(error.code)) throw new AliasSinMigrar();
  throw new Error(`aviso.alias.${op}: ${error.message}`);
}

export interface NombreSinLigar { texto: string; servicios: number }
export interface AliasLigado { id: string; texto: string; cliente: string }
export interface DatosAlias { sinLigar: NombreSinLigar[]; ligados: AliasLigado[]; clientes: Array<{ id: string; nombre: string }> }

/** Los nombres del programa que no están en `ligados`, por número de servicios. PURA. */
export function nombresSinLigar(textos: readonly (string | null)[], ligados: ReadonlySet<string>): NombreSinLigar[] {
  const n = new Map<string, number>();
  for (const t of textos) {
    const clave = normalizarAlias(t);
    if (clave !== '' && !ligados.has(clave)) n.set(clave, (n.get(clave) ?? 0) + 1);
  }
  return [...n].map(([texto, servicios]) => ({ texto, servicios }))
    .sort((a, b) => b.servicios - a.servicios || a.texto.localeCompare(b.texto, 'es')).slice(0, TOPE_SIN_LIGAR);
}

/** `desde`/`hasta`: AAAA-MM-DD del programa que se revisa. */
export async function leerAlias(tenantId: string, desde: string, hasta: string): Promise<DatosAlias> {
  const db = supabaseAdmin();
  const [alias, filas, clientes] = await Promise.all([
    acotada(db.from('vigia_cliente_alias').select('id, texto_normalizado, cliente_id').eq('tenant_id', tenantId).eq('campo', 'cliente')
      .order('texto_normalizado').order('id').limit(TOPE_ALIAS), 'aviso.alias.listar'),
    acotada(db.from('programa_despacho_fila').select('cliente').eq('tenant_id', tenantId).eq('visible', true)
      .gte('fecha', desde).lte('fecha', hasta).order('fecha').order('id').limit(TOPE_FILAS_ALIAS), 'aviso.alias.programa'),
    acotada(db.from('cliente').select('id, nombre').eq('tenant_id', tenantId).order('nombre').order('id').limit(TOPE_CLIENTES_ALIAS), 'aviso.alias.clientes'),
  ]);
  exigir('listar', alias.error);
  exigir('programa', filas.error);
  exigir('clientes', clientes.error);
  const cs = ((clientes.data ?? []) as Array<{ id: unknown; nombre: unknown }>).map((c) => ({ id: String(c.id), nombre: String(c.nombre ?? '') }));
  const nombre = new Map(cs.map((c) => [c.id, c.nombre]));
  const as = (alias.data ?? []) as Array<{ id: unknown; texto_normalizado: unknown; cliente_id: unknown }>;
  return {
    clientes: cs,
    ligados: as.map((a) => ({ id: String(a.id), texto: String(a.texto_normalizado), cliente: nombre.get(String(a.cliente_id)) ?? '—' })),
    sinLigar: nombresSinLigar(((filas.data ?? []) as Array<{ cliente: unknown }>).map((f) => (typeof f.cliente === 'string' ? f.cliente : null)),
      new Set(as.map((a) => String(a.texto_normalizado)))),
  };
}

/** Liga un nombre a un cliente DE ESTA flota. `ya_ligado` = ese nombre ya tiene cliente (primero hay que quitarlo). */
export async function ligarAlias(
  tenantId: string, userId: string, textoCrudo: string, clienteId: string,
): Promise<'ligado' | 'ya_ligado' | 'cliente_ajeno' | 'texto_vacio'> {
  const texto = normalizarAlias(textoCrudo);
  if (texto === '') return 'texto_vacio';
  const db = supabaseAdmin();
  const c = await acotada(db.from('cliente').select('id').eq('tenant_id', tenantId).eq('id', clienteId).maybeSingle(), 'aviso.alias.cliente');
  exigir('cliente', c.error);
  if (!c.data) return 'cliente_ajeno';
  const { error } = await acotada(db.from('vigia_cliente_alias').insert({
    tenant_id: tenantId, cliente_id: clienteId, campo: 'cliente', texto_normalizado: texto, creado_por: userId,
  }), 'aviso.alias.ligar');
  if (error?.code === '23505') return 'ya_ligado';
  exigir('ligar', error);
  return 'ligado';
}

/** `false` = ya no estaba (o no es de esta flota). */
export async function quitarAlias(tenantId: string, id: string): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin().from('vigia_cliente_alias')
    .delete().eq('tenant_id', tenantId).eq('id', id).select('id'), 'aviso.alias.quitar');
  exigir('quitar', error);
  return Array.isArray(data) && data.length > 0;
}
