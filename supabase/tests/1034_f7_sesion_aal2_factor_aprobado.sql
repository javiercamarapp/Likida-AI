\set ON_ERROR_STOP on
-- 1034 — F7: `sesion_aal2()` exige que la sesión la haya subido un factor RECONOCIDO. Contra Postgres REAL, datos sintéticos, termina en ROLLBACK.
--   (a) aal2 + sesión (session_id en auth.sessions, de esa cuenta) subida por un factor de superadmin_factor_aprobado de esa misma cuenta:
--       sesion_aal2/is_superadmin/ve_finanzas/administra_flota/ve_operacion = true y SÍ ve la otra flota;
--   (b) aal2 con un TOTP propio (F7: factor que no está en la tabla), sesión sin factor, sesión de otra cuenta, factor reconocido de OTRA cuenta,
--       sesión inexistente, session_id ausente, vacío o mal formado: todo false, SIN error, y NO ve filas de otra flota;
--   (c) aal1, sin aal y sin claims: false, como la 1030;
--   (d) lo que no debe romperse: sin sesión reconocida su propia fila de app_user sigue legible (session.ts); un superadmin dado de baja sigue
--       cerrado; flota_admin conserva sus ramas con o sin aal2; service_role lee igual;
--   (e) privilegios: el helper es SECURITY DEFINER, STABLE, con search_path vacío, y solo service_role lo ejecuta (ni authenticated, ni anon, ni
--       PUBLIC); los cuatro wrappers siguen ejecutables por authenticated y no por anon, y siguen llamando al helper;
--   (f) una sesión cerrada en Auth y un factor retirado de la lista dejan de abrir la RLS; un fallo interno al consultar (columna renombrada) cierra
--       sin lanzar y la lectura de la propia fila de app_user sigue funcionando;
--   (g) sin auth.sessions (el andamio de CI no trae el esquema de Auth) queda el claim aal, como la 1030; reaplicar la migración dos veces no falla.
-- Los casos con Auth sintético se crean SOLO si la base no trae auth.sessions (en Supabase real ya existe y no se toca); todo se va con el rollback.
-- (g) reaplicar la migración tal cual, dos veces (trae su propio begin/commit, por eso va antes del begin de la prueba)
\i supabase/migrations/1034_f7_sesion_aal2_factor_aprobado.sql
\i supabase/migrations/1034_f7_sesion_aal2_factor_aprobado.sql

begin;

insert into public.tenant (id, nombre) values
  ('10340000-0000-4000-8000-0000000000a1', 'Flota A 1034'),
  ('10340000-0000-4000-8000-0000000000b1', 'Flota B 1034');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10340000-0000-4000-8000-000000000a01', null, 'super1-1034@test.invalid', 'superadmin', true),
  ('10340000-0000-4000-8000-000000000a02', null, 'super2-1034@test.invalid', 'superadmin', true),
  ('10340000-0000-4000-8000-000000000a03', '10340000-0000-4000-8000-0000000000a1', 'admin-1034@test.invalid', 'flota_admin', true);
insert into public.app_user (id, tenant_id, email, rol, activo, desactivado_en) values
  ('10340000-0000-4000-8000-000000000a05', null, 'super-baja-1034@test.invalid', 'superadmin', false, now());
-- Una fila de otra flota para que «ve la otra flota» no sea vacuo.
insert into public.app_user (id, tenant_id, email, rol) values
  ('10340000-0000-4000-8000-000000000b01', '10340000-0000-4000-8000-0000000000b1', 'otra-1034@test.invalid', 'flota_admin');

-- Factores RECONOCIDOS (los escribe Mi perfil o el respaldo de la 1021, siempre con service_role): f1 de super1, f3 de super2, f4 de la baja.
-- f2 NO está: es el TOTP propio que inscribe quien tiene una sesión AAL1 robada de super1 (el hueco F7).
insert into public.superadmin_factor_aprobado (factor_id, user_id, via) values
  ('10341111-0000-4000-8000-0000000000f1', '10340000-0000-4000-8000-000000000a01', 'mi_perfil'),
  ('10341111-0000-4000-8000-0000000000f3', '10340000-0000-4000-8000-000000000a02', 'respaldo_1021'),
  ('10341111-0000-4000-8000-0000000000f4', '10340000-0000-4000-8000-000000000a05', 'mi_perfil');

-- (g) Sin el esquema de sesiones de Auth (andamio de CI) no se sabe qué factor subió la sesión: queda el claim aal, como la 1030.
do $$
begin
  if to_regclass('auth.sessions') is null then
    perform set_config('request.jwt.claims', '{"sub":"10340000-0000-4000-8000-000000000a01","role":"authenticated","aal":"aal2"}', true);
    if public.sesion_aal2() is not true then raise exception '1034(g): sin auth.sessions debía quedar el claim aal (aal2 → true)'; end if;
    perform set_config('request.jwt.claims', '{"sub":"10340000-0000-4000-8000-000000000a01","role":"authenticated","aal":"aal1"}', true);
    if public.sesion_aal2() is not false then raise exception '1034(g): sin auth.sessions, aal1 debe seguir cerrado'; end if;
    perform set_config('request.jwt.claims', '', true);
    if public.sesion_aal2() is not false then raise exception '1034(g): sin auth.sessions, sin claims debe seguir cerrado'; end if;
  end if;
end $$;

-- Auth sintético (solo si la base no lo trae): lo mínimo que lee la función.
do $$
begin
  if to_regclass('auth.sessions') is null then
    create table auth.sessions (id uuid primary key, user_id uuid not null, factor_id uuid);
    comment on table auth.sessions is '1034: andamio sintético de la prueba (se va con el rollback)';
  end if;
end $$;
insert into auth.sessions (id, user_id, factor_id) values
  ('10342222-0000-4000-8000-0000000000c1', '10340000-0000-4000-8000-000000000a01', '10341111-0000-4000-8000-0000000000f1'),  -- super1 con su factor reconocido
  ('10342222-0000-4000-8000-0000000000c2', '10340000-0000-4000-8000-000000000a01', '10341111-0000-4000-8000-0000000000f2'),  -- super1 con el TOTP propio del atacante
  ('10342222-0000-4000-8000-0000000000c3', '10340000-0000-4000-8000-000000000a01', null),                                       -- sesión sin factor
  ('10342222-0000-4000-8000-0000000000c4', '10340000-0000-4000-8000-000000000a02', '10341111-0000-4000-8000-0000000000f3'),  -- super2 con su factor reconocido
  ('10342222-0000-4000-8000-0000000000c5', '10340000-0000-4000-8000-000000000a02', '10341111-0000-4000-8000-0000000000f1'),  -- super2 con el factor reconocido de super1
  ('10342222-0000-4000-8000-0000000000c6', '10340000-0000-4000-8000-000000000a05', '10341111-0000-4000-8000-0000000000f4'),  -- la baja con su factor reconocido
  ('10342222-0000-4000-8000-0000000000c7', '10340000-0000-4000-8000-000000000a03', null);                                       -- flota_admin

create function pg_temp.jwt(p_sub text, p_aal text, p_sesion text) returns text language sql as $$
  select jsonb_strip_nulls(jsonb_build_object('sub', p_sub, 'role', 'authenticated', 'aal', p_aal, 'session_id', p_sesion))::text
$$;
grant execute on function pg_temp.jwt(text, text, text) to authenticated;

create temp table casos (caso text primary key, claims text);
insert into casos values
  ('u1_ok',                       pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000c1')),
  ('u1_ok_session_id_mayusculas', pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', upper('10342222-0000-4000-8000-0000000000c1'))),
  ('u2_ok',                       pg_temp.jwt('10340000-0000-4000-8000-000000000a02', 'aal2', '10342222-0000-4000-8000-0000000000c4')),
  ('u1_factor_ajeno',             pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000c2')),
  ('u1_sesion_sin_factor',        pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000c3')),
  ('u1_sesion_de_otra_cuenta',    pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000c4')),
  ('u1_sesion_inexistente',       pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000ff')),
  ('u1_sin_session_id',           pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', null)),
  ('u1_session_id_vacio',         pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '')),
  ('u1_session_id_basura',        pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', 'no-es-un-uuid')),
  ('u2_factor_de_otra_cuenta',    pg_temp.jwt('10340000-0000-4000-8000-000000000a02', 'aal2', '10342222-0000-4000-8000-0000000000c5')),
  ('u1_aal1',                     pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal1', '10342222-0000-4000-8000-0000000000c1')),
  ('u1_sin_aal',                  pg_temp.jwt('10340000-0000-4000-8000-000000000a01', null,   '10342222-0000-4000-8000-0000000000c1')),
  ('sin_claims',                  ''),
  ('baja_aal2',                   pg_temp.jwt('10340000-0000-4000-8000-000000000a05', 'aal2', '10342222-0000-4000-8000-0000000000c6')),
  ('flota_aal2',                  pg_temp.jwt('10340000-0000-4000-8000-000000000a03', 'aal2', '10342222-0000-4000-8000-0000000000c7')),
  ('flota_aal1',                  pg_temp.jwt('10340000-0000-4000-8000-000000000a03', 'aal1', null));

-- Lo esperado por caso: (helper, is_superadmin, ve_finanzas, administra_flota, ve_operacion, ve filas de la otra flota, filas propias legibles).
-- null = no se evalúa. «Filas propias» es lo que lee session.ts con el JWT del usuario: no debe depender de la sesión reconocida.
create temp table esperado (caso text primary key, sesion boolean, super boolean, fin boolean, adm boolean, op boolean, otra_flota boolean, mi_fila int);
insert into esperado values
  ('u1_ok',                       true,  true,  true,  true,  true,  true,  1),
  ('u1_ok_session_id_mayusculas', true,  true,  true,  true,  true,  true,  1),
  ('u2_ok',                       true,  true,  true,  true,  true,  true,  1),
  ('u1_factor_ajeno',             false, false, false, false, false, false, 1),
  ('u1_sesion_sin_factor',        false, false, false, false, false, false, 1),
  ('u1_sesion_de_otra_cuenta',    false, false, false, false, false, false, 1),
  ('u1_sesion_inexistente',       false, false, false, false, false, false, 1),
  ('u1_sin_session_id',           false, false, false, false, false, false, 1),
  ('u1_session_id_vacio',         false, false, false, false, false, false, 1),
  ('u1_session_id_basura',        false, false, false, false, false, false, 1),
  ('u2_factor_de_otra_cuenta',    false, false, false, false, false, false, 1),
  ('u1_aal1',                     false, false, false, false, false, false, 1),
  ('u1_sin_aal',                  false, false, false, false, false, false, 1),
  ('sin_claims',                  false, false, false, false, false, false, 0),
  ('baja_aal2',                   true,  false, false, false, false, false, null),
  ('flota_aal2',                  false, false, true,  true,  true,  false, 1),
  ('flota_aal1',                  false, false, true,  true,  true,  false, 1);

create temp table resultado (caso text primary key, sesion boolean, super boolean, fin boolean, adm boolean, op boolean, ve_otra_flota int, mi_fila int);
grant select on casos to authenticated;
grant all on resultado to authenticated;

-- Fase 1, como el dueño: el helper SOLO lo ejecutan los wrappers (que son DEFINER) y service_role.
do $$
declare c record;
begin
  for c in select * from casos loop
    perform set_config('request.jwt.claims', c.claims, true);
    insert into resultado (caso, sesion) values (c.caso, public.sesion_aal2());
  end loop;
end $$;

-- Fase 2, como lo hace PostgREST: rol authenticated + claims. Los wrappers y la política app_user_self (que cuelga de is_superadmin).
set local role authenticated;
do $$
declare c record; v_otra int; v_mia int;
begin
  for c in select * from casos loop
    perform set_config('request.jwt.claims', c.claims, true);
    begin select count(*) into v_otra from public.app_user where tenant_id = '10340000-0000-4000-8000-0000000000b1'; exception when insufficient_privilege then v_otra := -1; end;
    begin select count(*) into v_mia from public.app_user where id::text = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'); exception when insufficient_privilege then v_mia := -1; end;
    update resultado
       set super = public.is_superadmin(), fin = public.ve_finanzas(), adm = public.administra_flota(), op = public.ve_operacion(),
           ve_otra_flota = v_otra, mi_fila = v_mia
     where caso = c.caso;
  end loop;
end $$;
reset role;

do $$
declare lista text; n int;
begin
  select count(*) into n from esperado e where not exists (select 1 from resultado r where r.caso = e.caso and r.super is not null and r.sesion is not null);
  if n > 0 then raise exception '1034: % caso(s) sin medir', n; end if;

  select string_agg(format('%s: obtuvo %s, esperaba %s', r.caso,
                           (r.sesion, r.super, r.fin, r.adm, r.op, r.ve_otra_flota > 0, r.mi_fila)::text,
                           (e.sesion, e.super, e.fin, e.adm, e.op, e.otra_flota, e.mi_fila)::text), E'\n  ' order by r.caso)
    into lista
    from resultado r join esperado e using (caso)
   where (r.sesion, r.super, r.fin, r.adm, r.op, r.ve_otra_flota > 0) is distinct from (e.sesion, e.super, e.fin, e.adm, e.op, e.otra_flota)
      or (e.mi_fila is not null and r.mi_fila is distinct from e.mi_fila);
  if lista is not null then
    raise exception E'1034(a-d): casos que no dieron lo esperado (helper, super, finanzas, flota, operación, otra flota, filas propias):\n  %', lista;
  end if;
end $$;

-- (e) Atributos y privilegios.
do $$
declare p pg_proc%rowtype; f text;
begin
  select * into p from pg_proc where oid = 'public.sesion_aal2()'::regprocedure;
  if not p.prosecdef then raise exception '1034(e): sesion_aal2 debe ser SECURITY DEFINER (lee tablas que authenticated no lee)'; end if;
  if p.provolatile <> 's' then raise exception '1034(e): sesion_aal2 debe ser STABLE'; end if;
  if coalesce(array_to_string(p.proconfig, ','), '') not like '%search_path=""%' then
    raise exception '1034(e): sesion_aal2 debe fijar search_path vacío (proconfig = %)', p.proconfig;
  end if;
  if has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') then
    raise exception '1034(e): authenticated/anon no deben ejecutar sesion_aal2';
  end if;
  if exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) then
    raise exception '1034(e): PUBLIC no debe ejecutar sesion_aal2';
  end if;
  if not has_function_privilege('service_role', p.oid, 'execute') then raise exception '1034(e): service_role debe poder ejecutar sesion_aal2'; end if;

  foreach f in array array['is_superadmin', 've_finanzas', 'administra_flota', 've_operacion'] loop
    select * into p from pg_proc where oid = format('public.%I()', f)::regprocedure;
    if not p.prosecdef then raise exception '1034(e): % dejó de ser SECURITY DEFINER', f; end if;
    if not has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') then
      raise exception '1034(e): % debe seguir ejecutable por authenticated y no por anon', f;
    end if;
    if position('sesion_aal2' in pg_get_functiondef(p.oid)) = 0 then raise exception '1034(e): % dejó de llamar a sesion_aal2', f; end if;
  end loop;
end $$;

-- (e) authenticated no puede sondear el helper por RPC (solo lo llaman los wrappers, que corren con los privilegios de su dueño).
set local role authenticated;
do $$
begin
  begin
    perform public.sesion_aal2();
    raise exception '1034(e): authenticated pudo ejecutar sesion_aal2 directo';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- (d) service_role (bypass de RLS) lee igual.
set local role service_role;
do $$
declare n int;
begin
  select count(*) into n from public.app_user where tenant_id = '10340000-0000-4000-8000-0000000000b1';
  if n < 1 then raise exception '1034(d): service_role dejó de leer'; end if;
end $$;
reset role;

-- (f) Cambios en vivo: una sesión cerrada en Auth o un factor retirado de la lista cierran la RLS. Solo con Auth sintético (en Supabase real no se toca).
do $$
declare sintetica boolean := coalesce(obj_description('auth.sessions'::regclass, 'pg_class') like '1034:%', false);
        c text := pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000c1');
begin
  if not sintetica then return; end if;
  perform set_config('request.jwt.claims', c, true);
  if not (public.sesion_aal2() and public.is_superadmin()) then raise exception '1034(f): punto de partida: super1 con su sesión debía abrir'; end if;

  delete from auth.sessions where id = '10342222-0000-4000-8000-0000000000c1';
  if public.sesion_aal2() or public.is_superadmin() then raise exception '1034(f): una sesión cerrada en Auth siguió abriendo la RLS'; end if;
  insert into auth.sessions (id, user_id, factor_id) values ('10342222-0000-4000-8000-0000000000c1', '10340000-0000-4000-8000-000000000a01', '10341111-0000-4000-8000-0000000000f1');
  if not public.sesion_aal2() then raise exception '1034(f): la sesión restituida debía abrir'; end if;

  delete from public.superadmin_factor_aprobado where factor_id = '10341111-0000-4000-8000-0000000000f1';
  if public.sesion_aal2() or public.is_superadmin() then raise exception '1034(f): un factor retirado de la lista siguió abriendo la RLS'; end if;
  insert into public.superadmin_factor_aprobado (factor_id, user_id, via) values ('10341111-0000-4000-8000-0000000000f1', '10340000-0000-4000-8000-000000000a01', 'mi_perfil');
  if not public.sesion_aal2() then raise exception '1034(f): el factor restituido debía abrir'; end if;
end $$;

-- (f) Un fallo interno al consultar (aquí: columna renombrada) cierra SIN lanzar; lo que cuelga de la propia fila (session.ts) sigue funcionando.
do $$
begin
  if coalesce(obj_description('auth.sessions'::regclass, 'pg_class') like '1034:%', false) then
    alter table auth.sessions rename column factor_id to factor_id_roto;
  end if;
end $$;
set local role authenticated;
do $$
declare v boolean; propia int; otra int;
begin
  if coalesce(obj_description('auth.sessions'::regclass, 'pg_class') like '1034:%', false) then
    perform set_config('request.jwt.claims', pg_temp.jwt('10340000-0000-4000-8000-000000000a01', 'aal2', '10342222-0000-4000-8000-0000000000c1'), true);
    v := public.is_superadmin();
    if v is not false then raise exception '1034(f): con un fallo interno is_superadmin debía cerrar (false), dio %', v; end if;
    select count(*) into propia from public.app_user where id = '10340000-0000-4000-8000-000000000a01';
    select count(*) into otra from public.app_user where tenant_id = '10340000-0000-4000-8000-0000000000b1';
    if propia <> 1 or otra <> 0 then
      raise exception '1034(f): con un fallo interno debía leer su propia fila y ninguna de otra flota (propia=%, otra=%)', propia, otra;
    end if;
  end if;
end $$;
reset role;

rollback;
\echo '1034: OK'
