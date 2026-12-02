\set ON_ERROR_STOP on
-- 1021 (N1, re-auditoría 1-dic-2026) — factores reconocidos del superadmin. Postgres efímero, datos sintéticos, rollback completo.
-- Contrato:
--   · La tabla es deny-all para anon y authenticated (RLS activo, sin grants); service_role lee y escribe.
--   · `via` solo admite 'mi_perfil' y 'respaldo_1021'; al borrar la cuenta se van sus factores.
--   · `reconocer_factores_superadmin_vigentes()` sin las tablas de Auth no hace nada y lo dice (omitido).
--   · Con Auth: reconoce SOLO factores TOTP verificados de superadmins activos, no borrados y no baneados; ni flotas, ni factores a
--     medias, ni cuentas baneadas (la cuenta comprometida se banea antes de aplicar). Idempotente. Solo service_role la ejecuta.
begin;

do $prueba$
declare r jsonb; n int;
begin
  -- 1. Permisos y RLS.
  if not (select relrowsecurity from pg_class where oid = 'public.superadmin_factor_aprobado'::regclass) then
    raise exception '1021: la tabla debe tener RLS';
  end if;
  if has_table_privilege('authenticated', 'public.superadmin_factor_aprobado', 'select')
     or has_table_privilege('authenticated', 'public.superadmin_factor_aprobado', 'insert')
     or has_table_privilege('anon', 'public.superadmin_factor_aprobado', 'select')
     or has_table_privilege('anon', 'public.superadmin_factor_aprobado', 'insert') then
    raise exception '1021: anon/authenticated no deben leer ni escribir los factores reconocidos';
  end if;
  if not has_table_privilege('service_role', 'public.superadmin_factor_aprobado', 'select')
     or not has_table_privilege('service_role', 'public.superadmin_factor_aprobado', 'insert') then
    raise exception '1021: service_role debe leer y escribir los factores reconocidos';
  end if;
  if has_function_privilege('authenticated', 'public.reconocer_factores_superadmin_vigentes()', 'execute')
     or has_function_privilege('anon', 'public.reconocer_factores_superadmin_vigentes()', 'execute')
     or not has_function_privilege('service_role', 'public.reconocer_factores_superadmin_vigentes()', 'execute') then
    raise exception '1021: solo service_role ejecuta reconocer_factores_superadmin_vigentes';
  end if;

  -- 2. Sin las tablas de Auth (andamio de CI): omitido, sin error.
  if to_regclass('auth.mfa_factors') is null then
    r := public.reconocer_factores_superadmin_vigentes();
    if (r->>'omitido')::boolean is not true or (r->>'reconocidos')::int <> 0 then
      raise exception '1021: sin auth.mfa_factors debía omitir, dio %', r;
    end if;
  end if;
end $prueba$;

-- 3. Auth sintético (solo si la base no lo trae; en Supabase real ya existe y no se toca).
do $$
begin
  if to_regclass('auth.users') is null then
    create table auth.users (id uuid primary key, banned_until timestamptz, deleted_at timestamptz);
  end if;
  if to_regclass('auth.mfa_factors') is null then
    create table auth.mfa_factors (id uuid primary key, user_id uuid not null, status text not null, factor_type text not null);
  end if;
end $$;

insert into public.tenant (id, nombre) values ('10210000-0000-4000-8000-0000000000f1', 'Flota 1021');
insert into public.app_user (id, tenant_id, email, rol) values
  ('10210000-0000-4000-8000-000000000001', null, 'sa-legitimo-1021@example.invalid', 'superadmin'),
  ('10210000-0000-4000-8000-000000000002', null, 'sa-baneado-1021@example.invalid', 'superadmin'),
  ('10210000-0000-4000-8000-000000000003', '10210000-0000-4000-8000-0000000000f1', 'dueno-1021@example.invalid', 'flota_admin'),
  ('10210000-0000-4000-8000-000000000004', null, 'sa-inactivo-1021@example.invalid', 'superadmin');
-- app_user_activo_coherente: inactivo exige desactivado_en.
update public.app_user set activo = false, desactivado_en = now() where id = '10210000-0000-4000-8000-000000000004';
insert into auth.users (id, banned_until, deleted_at) values
  ('10210000-0000-4000-8000-000000000001', null, null),
  ('10210000-0000-4000-8000-000000000002', now() + interval '100 years', null),
  ('10210000-0000-4000-8000-000000000003', null, null),
  ('10210000-0000-4000-8000-000000000004', null, null);
insert into auth.mfa_factors (id, user_id, status, factor_type) values
  ('10211111-0000-4000-8000-000000000001', '10210000-0000-4000-8000-000000000001', 'verified', 'totp'),
  ('10211111-0000-4000-8000-000000000011', '10210000-0000-4000-8000-000000000001', 'unverified', 'totp'),
  ('10211111-0000-4000-8000-000000000002', '10210000-0000-4000-8000-000000000002', 'verified', 'totp'),
  ('10211111-0000-4000-8000-000000000003', '10210000-0000-4000-8000-000000000003', 'verified', 'totp'),
  ('10211111-0000-4000-8000-000000000004', '10210000-0000-4000-8000-000000000004', 'verified', 'totp');

do $prueba$
declare r jsonb; n int;
begin
  -- 4. Reconoce solo el factor verificado del superadmin activo y no baneado.
  r := public.reconocer_factores_superadmin_vigentes();
  select count(*) into n from public.superadmin_factor_aprobado where factor_id::text like '10211111-%';
  if n <> 1 or not exists (
    select 1 from public.superadmin_factor_aprobado
     where factor_id = '10211111-0000-4000-8000-000000000001' and user_id = '10210000-0000-4000-8000-000000000001' and via = 'respaldo_1021'
  ) then
    raise exception '1021: debía reconocer solo el factor verificado del superadmin legítimo; hay % (respuesta %)', n, r;
  end if;
  if (r->'factores') is null or jsonb_array_length(r->'factores') < 1 then
    raise exception '1021: la función debe devolver la lista de lo reconocido para revisarla, dio %', r;
  end if;

  -- 5. Idempotente: otra vuelta no reconoce nada nuevo.
  r := public.reconocer_factores_superadmin_vigentes();
  select count(*) into n from public.superadmin_factor_aprobado where factor_id::text like '10211111-%';
  if n <> 1 then raise exception '1021: la segunda vuelta duplicó o agregó factores (% filas)', n; end if;

  -- 6. `via` acotado.
  begin
    insert into public.superadmin_factor_aprobado (factor_id, user_id, via)
    values ('10211111-0000-4000-8000-0000000000aa', '10210000-0000-4000-8000-000000000001', 'a_mano');
    raise exception '1021: aceptó via = a_mano';
  exception when check_violation then null;
  end;

  -- 7. Al borrar la cuenta se van sus factores reconocidos.
  delete from public.app_user where id = '10210000-0000-4000-8000-000000000001';
  select count(*) into n from public.superadmin_factor_aprobado where user_id = '10210000-0000-4000-8000-000000000001';
  if n <> 0 then raise exception '1021: los factores reconocidos sobrevivieron al borrado de la cuenta'; end if;
end $prueba$;

rollback;
