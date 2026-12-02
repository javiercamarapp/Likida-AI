\set ON_ERROR_STOP on
-- 1030 — R1: la RLS de superadmin exige AAL2. Contra Postgres REAL, datos sintéticos, termina en ROLLBACK.
--   (a) superadmin AAL1 y sin claim aal: is_superadmin/ve_finanzas/administra_flota/ve_operacion = false, y NO ve filas de otra flota;
--   (b) superadmin AAL2: las cuatro = true y SÍ ve las flotas;
--   (c) caminos que no deben romperse: el superadmin AAL1 sigue leyendo SU fila de app_user; flota_admin/contador/encargado sin AAL2
--       conservan su acceso; un superadmin inactivo con aal2 sigue en false; sin claims (service_role/worker) las funciones dan false
--       y el rol de servicio (bypass de RLS) lee todo igual;
--   (d) reaplicar la migración dos veces no falla.
-- (d) reaplicar la migración tal cual, dos veces (trae su propio begin/commit, por eso va antes del begin de la prueba)
\i supabase/migrations/1030_r1_superadmin_exige_aal2.sql
\i supabase/migrations/1030_r1_superadmin_exige_aal2.sql

begin;

insert into public.tenant (id, nombre) values
  ('10300000-0000-4000-8000-0000000000a1', 'Flota A 1030'),
  ('10300000-0000-4000-8000-0000000000b1', 'Flota B 1030');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10300000-0000-4000-8000-000000000a01', null, 'super-1030@test.invalid', 'superadmin', true),
  ('10300000-0000-4000-8000-000000000a02', '10300000-0000-4000-8000-0000000000a1', 'admin-1030@test.invalid', 'flota_admin', true),
  ('10300000-0000-4000-8000-000000000a03', '10300000-0000-4000-8000-0000000000a1', 'conta-1030@test.invalid', 'contador', true),
  ('10300000-0000-4000-8000-000000000a04', '10300000-0000-4000-8000-0000000000a1', 'enc-1030@test.invalid', 'encargado', true);
insert into public.app_user (id, tenant_id, email, rol, activo, desactivado_en) values
  ('10300000-0000-4000-8000-000000000a05', null, 'super-baja-1030@test.invalid', 'superadmin', false, now());

create temp table resultado (caso text, super boolean, fin boolean, adm boolean, op boolean, ve_otra_flota int, mi_fila int);
grant all on resultado to authenticated;

create function pg_temp.medir(p_caso text) returns void language plpgsql as $$
declare v_otra int; v_mia int;
begin
  begin select count(*) into v_otra from public.app_user where tenant_id = '10300000-0000-4000-8000-0000000000b1'; exception when insufficient_privilege then v_otra := -1; end;
  begin select count(*) into v_mia from public.app_user where id::text = (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'); exception when insufficient_privilege then v_mia := -1; end;
  insert into resultado values (p_caso, public.is_superadmin(), public.ve_finanzas(), public.administra_flota(), public.ve_operacion(), v_otra, v_mia);
end $$;
grant execute on function pg_temp.medir(text) to authenticated;

-- Una fila de otra flota para que «ve_otra_flota» no sea vacuo (como superusuario).
insert into public.app_user (id, tenant_id, email, rol) values ('10300000-0000-4000-8000-000000000b01', '10300000-0000-4000-8000-0000000000b1', 'otra-1030@test.invalid', 'flota_admin');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a01","role":"authenticated","aal":"aal1"}', true);
select pg_temp.medir('super_aal1');
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a01","role":"authenticated"}', true);
select pg_temp.medir('super_sin_aal');
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a01","role":"authenticated","aal":"aal2"}', true);
select pg_temp.medir('super_aal2');
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a05","role":"authenticated","aal":"aal2"}', true);
select pg_temp.medir('super_baja_aal2');
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a02","role":"authenticated","aal":"aal1"}', true);
select pg_temp.medir('flota_admin_aal1');
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a03","role":"authenticated","aal":"aal1"}', true);
select pg_temp.medir('contador_aal1');
select set_config('request.jwt.claims', '{"sub":"10300000-0000-4000-8000-000000000a04","role":"authenticated","aal":"aal1"}', true);
select pg_temp.medir('encargado_aal1');
select set_config('request.jwt.claims', '', true);
select pg_temp.medir('sin_claims');
reset role;

do $$
declare r record; n int;
  procedure_ok boolean;
begin
  -- (a) AAL1 y sin aal: todo cerrado y sin datos de otra flota; pero su propia fila sí se lee (camino de session.ts)
  for r in select * from resultado where caso in ('super_aal1', 'super_sin_aal') loop
    if r.super or r.fin or r.adm or r.op then raise exception '1030(a): % abre RLS sin AAL2 (%/%/%/%)', r.caso, r.super, r.fin, r.adm, r.op; end if;
    if r.ve_otra_flota > 0 then raise exception '1030(a): % ve filas de otra flota', r.caso; end if;
    if r.mi_fila <> 1 then raise exception '1030(c): % ya no lee su propia fila de app_user (%)', r.caso, r.mi_fila; end if;
  end loop;
  -- (b) AAL2: las cuatro abiertas y ve otras flotas
  select * into r from resultado where caso = 'super_aal2';
  if not (r.super and r.fin and r.adm and r.op) then raise exception '1030(b): superadmin AAL2 perdió acceso (%/%/%/%)', r.super, r.fin, r.adm, r.op; end if;
  if r.ve_otra_flota < 1 then raise exception '1030(b): superadmin AAL2 no ve otras flotas'; end if;
  -- (c) inactivo sigue cerrado aun con aal2
  select * into r from resultado where caso = 'super_baja_aal2';
  if r.super or r.fin or r.adm or r.op then raise exception '1030(c): superadmin dado de baja abre RLS'; end if;
  -- (c) roles de flota sin MFA conservan lo suyo (no se les exige AAL2) y no ganan superadmin
  select * into r from resultado where caso = 'flota_admin_aal1';
  if r.super or not (r.fin and r.adm and r.op) then raise exception '1030(c): flota_admin cambió (%/%/%/%)', r.super, r.fin, r.adm, r.op; end if;
  select * into r from resultado where caso = 'contador_aal1';
  if r.super or not r.fin or r.adm or r.op then raise exception '1030(c): contador cambió'; end if;
  select * into r from resultado where caso = 'encargado_aal1';
  if r.super or r.fin or r.adm or not r.op then raise exception '1030(c): encargado cambió'; end if;
  -- (c) sin claims (worker / service_role): false, como antes
  select * into r from resultado where caso = 'sin_claims';
  if r.super or r.fin or r.adm or r.op then raise exception '1030(c): sin claims abre RLS'; end if;
  -- (c) el rol de servicio (bypass de RLS) lee todo igual
  set local role service_role;
  select count(*) into n from public.app_user where tenant_id = '10300000-0000-4000-8000-0000000000b1';
  reset role;
  if n < 1 then raise exception '1030(c): service_role dejó de leer'; end if;
end $$;

rollback;
\echo '1030: OK'
