-- REVERSA (el código sigue funcionando con la variable LIKIDA_SUPERADMIN_ALTA_FACTOR; sin la tabla la vía por fila simplemente no autoriza):
--   drop function if exists public.otorgar_alta_factor_superadmin(uuid, integer, text);
--   drop function if exists public.alta_factor_superadmin_vigente(uuid);
--   drop function if exists public.consumir_alta_factor_superadmin(uuid);
--   drop table if exists public.superadmin_alta_factor;
-- ═══════════════════════════════════════════════════════════════════════════
-- 1031 — AUTORIZACIÓN DEL PRIMER FACTOR DEL SUPERADMIN POR FILA CON VENCIMIENTO (re-auditoría 1-dic-2026, R2).
--
-- C16 exigía que el dueño pusiera el id de la cuenta en la variable `LIKIDA_SUPERADMIN_ALTA_FACTOR`; una variable de Vercel solo surte
-- efecto con un despliegue nuevo, y vaciarla después es otro. Esta tabla es el mismo control FUERA DE BANDA, sin build:
--   · el dueño (service_role, SQL o RPC) llama `otorgar_alta_factor_superadmin(user_id, minutos, motivo)`: la autorización vale
--     `minutos` (1 a 120, por omisión 30) y solo para cuentas que hoy son superadmin activas;
--   · Mi perfil la acepta mientras esté vigente y sin usar (`alta_factor_superadmin_vigente`) y la CONSUME al dejar reconocido el
--     factor (`consumir_alta_factor_superadmin`): una sola inscripción por autorización. Si el registro del factor falla, la
--     autorización NO se consume y reintentar sigue valiendo hasta que venza;
--   · la variable de entorno sigue funcionando igual (la pila E2E de CI la usa); una base sin esta tabla o sin filas se comporta
--     como hoy.
-- Deny-all para anon y authenticated (RLS sin políticas, sin grants, funciones solo para service_role): quien tenga la sesión del
-- superadmin no puede autorizarse a sí mismo. Cada otorgamiento queda además en `bitacora_auditoria` (solo agregar, 1023).
-- Aditiva e idempotente. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.superadmin_alta_factor (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.app_user(id) on delete cascade,
  otorgada_por text not null default 'service_role',
  motivo      text,
  creada_en   timestamptz not null default now(),
  expira_en   timestamptz not null,
  usada_en    timestamptz,
  constraint superadmin_alta_factor_vigencia check (expira_en > creada_en and expira_en <= creada_en + interval '2 hours'),
  constraint superadmin_alta_factor_motivo_largo check (motivo is null or char_length(motivo) <= 300)
);
create index if not exists superadmin_alta_factor_user_idx on public.superadmin_alta_factor (user_id, expira_en desc);
alter table public.superadmin_alta_factor enable row level security;
revoke all on table public.superadmin_alta_factor from public, anon, authenticated;
grant select, insert, update, delete on table public.superadmin_alta_factor to service_role;
comment on table public.superadmin_alta_factor is
  '1031 (R2): autorización con vencimiento (máx. 2 h) para inscribir el primer factor de un superadmin. La da el dueño con service_role; Mi perfil la consume al reconocer el factor. Deny-all salvo service_role.';

create or replace function public.otorgar_alta_factor_superadmin(p_user uuid, p_minutos integer default 30, p_motivo text default null)
returns timestamptz
language plpgsql security definer
set search_path = ''
as $$
declare v_exp timestamptz;
begin
  if p_user is null then
    raise exception using errcode = '22023', message = 'otorgar_alta_factor_superadmin: falta la cuenta';
  end if;
  if p_minutos is null or p_minutos < 1 or p_minutos > 120 then
    raise exception using errcode = '22023', message = 'otorgar_alta_factor_superadmin: los minutos van de 1 a 120';
  end if;
  if not exists (select 1 from public.app_user u where u.id = p_user and u.rol = 'superadmin' and coalesce(u.activo, true)) then
    raise exception using errcode = '22023', message = 'otorgar_alta_factor_superadmin: la cuenta no es un superadmin activo';
  end if;
  v_exp := now() + make_interval(mins => p_minutos);
  insert into public.superadmin_alta_factor (user_id, motivo, expira_en) values (p_user, left(p_motivo, 300), v_exp);
  insert into public.bitacora_auditoria (tenant_id, actor_id, accion, entidad, entidad_id, detalle)
    values (null, null, 'superadmin.alta_factor.otorgada', 'app_user', p_user::text,
            jsonb_build_object('expira_en', v_exp, 'minutos', p_minutos));
  return v_exp;
end $$;

create or replace function public.alta_factor_superadmin_vigente(p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.superadmin_alta_factor a
     where a.user_id = p_user and a.usada_en is null and a.expira_en > now()
  );
$$;

create or replace function public.consumir_alta_factor_superadmin(p_user uuid)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  select a.id into v_id
    from public.superadmin_alta_factor a
   where a.user_id = p_user and a.usada_en is null and a.expira_en > now()
   order by a.expira_en
   limit 1
   for update skip locked;
  if v_id is null then return false; end if;
  update public.superadmin_alta_factor set usada_en = now() where id = v_id;
  return true;
end $$;

revoke all on function public.otorgar_alta_factor_superadmin(uuid, integer, text) from public, anon, authenticated;
revoke all on function public.alta_factor_superadmin_vigente(uuid) from public, anon, authenticated;
revoke all on function public.consumir_alta_factor_superadmin(uuid) from public, anon, authenticated;
grant execute on function public.otorgar_alta_factor_superadmin(uuid, integer, text) to service_role;
grant execute on function public.alta_factor_superadmin_vigente(uuid) to service_role;
grant execute on function public.consumir_alta_factor_superadmin(uuid) to service_role;
comment on function public.otorgar_alta_factor_superadmin(uuid, integer, text) is
  '1031 (R2): autoriza durante p_minutos (1-120) la inscripción del primer factor de un superadmin activo. Solo service_role; queda en bitacora_auditoria.';
comment on function public.alta_factor_superadmin_vigente(uuid) is
  '1031 (R2): ¿hay una autorización sin usar y no vencida para la cuenta? Solo service_role.';
comment on function public.consumir_alta_factor_superadmin(uuid) is
  '1031 (R2): consume (una vez) la autorización vigente más próxima a vencer; false si no hay. Solo service_role.';

commit;
