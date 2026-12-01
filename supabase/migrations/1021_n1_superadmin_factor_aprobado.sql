-- REVERSA (deja la consola sin la exigencia N1 SOLO si el código también se revierte; con el código nuevo y sin la tabla, la consola
-- del superadmin responde «no se pudo verificar» y no abre):
--   drop function if exists public.reconocer_factores_superadmin_vigentes();
--   drop table if exists public.superadmin_factor_aprobado;
-- ═══════════════════════════════════════════════════════════════════════════
-- 1021 — FACTORES RECONOCIDOS DEL SUPERADMIN (re-auditoría 1-dic-2026, N1).
--
-- C16 exigía autorización fuera de banda (`LIKIDA_SUPERADMIN_ALTA_FACTOR`) para el primer factor de un superadmin, pero solo en Mi
-- perfil: con una sesión AAL1 se podía inscribir y verificar un TOTP directo contra la API de Auth y la guarda de la consola lo
-- aceptaba. Ahora la consola solo abre si TODOS los factores TOTP verificados del superadmin están en esta tabla:
--   · `mi_perfil`: Mi perfil lo anota al verificarlo mientras la cuenta está autorizada (src/lib/auth/superadmin_factor.ts).
--   · `respaldo_1021`: los factores que YA existían al aplicar esta migración, para no dejar fuera al superadmin legítimo. Los
--     reconoce `reconocer_factores_superadmin_vigentes()`: factores TOTP verificados de cuentas con `app_user.rol = 'superadmin'`,
--     activas, no borradas y NO baneadas en Auth. Por eso el baneo de una cuenta comprometida va ANTES de aplicar la 1021 (lo que se
--     reconoce aquí se acepta). La función devuelve la lista para revisarla y el dueño puede volver a correrla (solo service_role)
--     como vía documentada para reconocer los factores vigentes después de revisar la cuenta.
--
-- Deny-all para anon y authenticated (RLS sin políticas, sin grants): quien tenga la sesión del superadmin no puede reconocerse un
-- factor. Solo service_role lee y escribe. Sin la tabla de Auth (ci-postgres usa un andamio sin `auth.mfa_factors`) el respaldo
-- se omite con un aviso. Aditiva e idempotente.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.superadmin_factor_aprobado (
  factor_id   uuid primary key,
  user_id     uuid not null references public.app_user(id) on delete cascade,
  via         text not null,
  aprobado_en timestamptz not null default now(),
  constraint superadmin_factor_aprobado_via_dominio check (via in ('mi_perfil', 'respaldo_1021'))
);
create index if not exists superadmin_factor_aprobado_user_idx on public.superadmin_factor_aprobado (user_id);
alter table public.superadmin_factor_aprobado enable row level security;
revoke all on table public.superadmin_factor_aprobado from public, anon, authenticated;
grant select, insert, update, delete on table public.superadmin_factor_aprobado to service_role;
comment on table public.superadmin_factor_aprobado is
  '1021 (N1): factores TOTP de superadmin reconocidos (dados de alta por Mi perfil con autorización, o vigentes al aplicar la 1021). La consola solo abre si todos los factores verificados del superadmin están aquí. Deny-all salvo service_role.';

create or replace function public.reconocer_factores_superadmin_vigentes()
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v jsonb;
begin
  if to_regclass('auth.mfa_factors') is null or to_regclass('auth.users') is null then
    raise notice '1021: sin auth.mfa_factors/auth.users en esta base; no hay factores que reconocer';
    return jsonb_build_object('reconocidos', 0, 'factores', '[]'::jsonb, 'omitido', true);
  end if;
  execute $q$
    with nuevos as (
      insert into public.superadmin_factor_aprobado (factor_id, user_id, via)
      select f.id, f.user_id, 'respaldo_1021'
        from auth.mfa_factors f
        join public.app_user u on u.id = f.user_id
        join auth.users au on au.id = f.user_id
       where u.rol = 'superadmin'
         and coalesce(u.activo, true)
         and f.status::text = 'verified'
         and f.factor_type::text = 'totp'
         and (au.banned_until is null or au.banned_until <= now())
         and au.deleted_at is null
      on conflict (factor_id) do nothing
      returning factor_id, user_id
    )
    select jsonb_build_object(
      'reconocidos', count(*),
      'factores', coalesce(jsonb_agg(jsonb_build_object('factor_id', factor_id, 'user_id', user_id) order by user_id, factor_id), '[]'::jsonb),
      'omitido', false)
      from nuevos
  $q$ into v;
  raise notice '1021: factores de superadmin reconocidos: %', v;
  return v;
end $$;
revoke all on function public.reconocer_factores_superadmin_vigentes() from public, anon, authenticated;
grant execute on function public.reconocer_factores_superadmin_vigentes() to service_role;
comment on function public.reconocer_factores_superadmin_vigentes() is
  '1021 (N1): reconoce los factores TOTP verificados de superadmins activos, no borrados y no baneados en Auth (respaldo_1021). Devuelve la lista para revisarla. Banear antes las cuentas comprometidas. Solo service_role.';

-- El respaldo: los factores vigentes al aplicar la migración.
select public.reconocer_factores_superadmin_vigentes();
