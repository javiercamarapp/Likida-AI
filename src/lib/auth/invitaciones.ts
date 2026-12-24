// ═══════════════════════════════════════════════════════════════════════════
// LA INVITACIÓN COMO RENGLÓN DEL EQUIPO (F80, migración 1050).
//
// La lista salía solo de `app_user`, y a un correo que ya tiene cuenta en Likida no se le crea una: el renglón que aparecía o faltaba
// contestaba si ese correo ya era cliente. Ahora TODA invitación se anota y se enseña igual, y la cuenta propia que nació de ella no
// aparece como persona hasta que su dueño entra. Nada de lo que devuelve este módulo distingue los dos casos.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '@/lib/likida/presupuesto';
import type { AccesoPersona } from '@/lib/perfil/acceso_equipo';

const DIAS_VIGENCIA = 90;
const DIA_MS = 86_400_000;

export interface Invitacion {
  id: string;
  /** En minúsculas. */
  email: string;
  nombre: string | null;
  rol: string;
  creadaEn: string;
  revocada: boolean;
}

/** La más reciente sin aceptar de cada correo, viva o cancelada. Lanza si la base no contesta: sin esto la lista contaría la diferencia. */
export async function leerInvitaciones(tenantId: string): Promise<Invitacion[]> {
  const { data, error } = await acotada(
    supabaseAdmin().from('invitacion').select('id, email, nombre, rol, creada_en, revocada_en').eq('tenant_id', tenantId)
      .is('aceptada_en', null).order('creada_en', { ascending: false }).order('id').limit(1000),
    'invitaciones.leer',
  );
  if (error) throw new Error(`leerInvitaciones: ${error.message}`);
  const porCorreo = new Map<string, Invitacion>();
  for (const f of (data ?? []) as Array<Record<string, unknown>>) {
    const email = String(f.email ?? '').toLowerCase();
    if (!email || porCorreo.has(email)) continue;
    porCorreo.set(email, {
      id: String(f.id), email, nombre: (f.nombre as string | null) || null, rol: String(f.rol), creadaEn: String(f.creada_en), revocada: f.revocada_en != null,
    });
  }
  return [...porCorreo.values()];
}

/** PURA. ¿Entró después de que la invitaron? Sin lectura de Auth no se afirma: sigue como pendiente. */
export function yaEntro(creadaEn: string, acceso: AccesoPersona | undefined): boolean {
  const entro = Date.parse(acceso?.ultimoAcceso ?? '');
  return Number.isFinite(entro) && entro >= Date.parse(creadaEn);
}

export interface EquipoCompuesto<U> {
  /** Las cuentas que se enseñan como personas del equipo. */
  personas: U[];
  /** Las invitaciones vivas, una por correo, exista o no una cuenta propia detrás. */
  pendientes: Invitacion[];
  /** Invitaciones cuya persona ya entró: hay que marcarlas como aceptadas. */
  aceptadas: string[];
}

/** PURA. Separa a las personas del equipo de las invitaciones que siguen pendientes. */
export function componerEquipo<U extends { id: string; email: string }>(
  usuarios: readonly U[], invitaciones: readonly Invitacion[], accesos: ReadonlyMap<string, AccesoPersona>,
): EquipoCompuesto<U> {
  const porCorreo = new Map(invitaciones.map((i) => [i.email, i]));
  const personas: U[] = [];
  const aceptadas = new Set<string>();
  for (const u of usuarios) {
    const inv = porCorreo.get(u.email.toLowerCase());
    if (inv && !yaEntro(inv.creadaEn, accesos.get(u.id))) continue;
    if (inv) aceptadas.add(inv.id);
    personas.push(u);
  }
  return { personas, pendientes: invitaciones.filter((i) => !i.revocada && !aceptadas.has(i.id)), aceptadas: [...aceptadas] };
}

/** Anota la invitación (o renueva la que sigue viva para ese correo). Lanza si no se pudo: sin renglón no se invita. */
export async function anotarInvitacion(
  tenantId: string, invitadoPor: string, v: { email: string; nombre?: string; rol: string }, ahora: Date = new Date(),
): Promise<string> {
  const email = v.email.trim().toLowerCase();
  const datos = {
    email, nombre: v.nombre?.trim() || null, rol: v.rol, invitado_por: invitadoPor,
    creada_en: ahora.toISOString(), expira_en: new Date(ahora.getTime() + DIAS_VIGENCIA * DIA_MS).toISOString(),
  };
  const renovar = async (): Promise<string | null> => {
    const { data, error } = await acotada(
      supabaseAdmin().from('invitacion').update(datos).eq('tenant_id', tenantId).eq('email', email)
        .is('aceptada_en', null).is('revocada_en', null).select('id'),
      'invitaciones.renovar',
    );
    if (error) throw new Error(`anotarInvitacion: ${error.message}`);
    const id = ((data ?? []) as Array<{ id: unknown }>)[0]?.id;
    return id == null ? null : String(id);
  };
  const viva = await renovar();
  if (viva) return viva;
  const { data, error } = await acotada(
    supabaseAdmin().from('invitacion').insert({ tenant_id: tenantId, ...datos }).select('id').single(),
    'invitaciones.anotar',
  );
  if (!error) return String((data as { id: unknown }).id);
  // Dos invitaciones a la vez al mismo correo: la segunda renueva la primera.
  const otra = error.code === '23505' ? await renovar() : null;
  if (!otra) throw new Error(`anotarInvitacion: ${error.message}`);
  return otra;
}

/** La invitación viva por su id, anclada a la flota. */
export async function invitacionViva(tenantId: string, id: string): Promise<{ id: string; email: string; creadaEn: string } | null> {
  const { data, error } = await acotada(
    supabaseAdmin().from('invitacion').select('id, email, creada_en').eq('tenant_id', tenantId).eq('id', id)
      .is('aceptada_en', null).is('revocada_en', null).maybeSingle(),
    'invitaciones.viva',
  );
  if (error) throw new Error(`invitacionViva: ${error.message}`);
  const f = data as Record<string, unknown> | null;
  return f ? { id: String(f.id), email: String(f.email).toLowerCase(), creadaEn: String(f.creada_en) } : null;
}

/** Cierra una invitación. `aceptada` = la persona ya entró; `revocada` = se canceló o el alta no se completó. */
export async function cerrarInvitacion(tenantId: string, id: string, como: 'aceptada' | 'revocada'): Promise<void> {
  const { error } = await acotada(
    supabaseAdmin().from('invitacion').update({ [`${como}_en`]: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', id)
      .is('aceptada_en', null).is('revocada_en', null).select('id'),
    'invitaciones.cerrar',
  );
  if (error) throw new Error(`cerrarInvitacion: ${error.message}`);
}

/** Marca las ya usadas. Solo ahorra trabajo a la siguiente lectura: si falla, se vuelve a intentar. */
export async function marcarAceptadas(tenantId: string, ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    try { await cerrarInvitacion(tenantId, id, 'aceptada'); } catch (e) {
      logger.warn('invitaciones.aceptada_sin_marcar', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return;
    }
  }
}

/** La cuenta de ESTA flota con ese correo; las de otras no se miran. */
export async function cuentaPropia(tenantId: string, email: string): Promise<{ id: string; rol: string; activo: boolean } | null> {
  const { data, error } = await acotada(
    supabaseAdmin().from('app_user').select('id, rol, activo').eq('tenant_id', tenantId).eq('email', email.trim().toLowerCase()).maybeSingle(),
    'invitaciones.cuenta_propia',
  );
  if (error) throw new Error(`cuentaPropia: ${error.message}`);
  const f = data as Record<string, unknown> | null;
  return f ? { id: String(f.id), rol: String(f.rol), activo: f.activo !== false } : null;
}
