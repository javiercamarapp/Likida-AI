\set ON_ERROR_STOP on
-- 1037 — un rol por agente contra Postgres REAL (datos sintéticos, termina en rollback).
-- Lo que solo la base garantiza:
--   (a) el dominio de app_user.rol acepta los once roles (los seis de la 0949 y los cinco nuevos) y rechaza basura y `operador`;
--   (b) una sesión de cada rol nuevo da false en is_superadmin(), ve_finanzas(), administra_flota(), ve_operacion() y
--       ve_atencion_cliente(), y su flota es solo la suya;
--   (c) AISLAMIENTO: un usuario `finanzas` de la flota A no ve filas de la flota B ni el dinero de su propia flota que gatea
--       ve_finanzas() (cotizacion);
--   (d) ninguna política RLS nombra a los roles nuevos ni decide por lista negativa de rol;
--   (e) reaplicar la migración dos veces no falla y deja una sola constraint con la lista completa.
begin;

insert into public.tenant (id, nombre) values
  ('10370000-0000-4000-8000-0000000000a1', 'Flota A 1037'),
  ('10370000-0000-4000-8000-0000000000b1', 'Flota B 1037');

-- (e) reaplicar la migración tal cual (ruta relativa a la raíz del repo, como el resto de los pasos de CI)
\i supabase/migrations/1037_roles_por_agente.sql
\i supabase/migrations/1037_roles_por_agente.sql

do $$
declare
  A constant uuid := '10370000-0000-4000-8000-0000000000a1';
  rol_ok text;
  n int;
begin
  select count(*) into n from pg_constraint where conname = 'app_user_rol_dominio' and conrelid = 'public.app_user'::regclass;
  if n <> 1 then raise exception '1037(e): reaplicar dejó % constraints app_user_rol_dominio', n; end if;

  -- (a) los roles de flota entran (vendedor y superadmin sin flota)
  foreach rol_ok in array array['flota_admin', 'contador', 'encargado', 'nomina', 'finanzas', 'captura_cp', 'servicio_cliente', 'monitoreo', 'comprobantes'] loop
    insert into public.app_user (id, tenant_id, email, rol)
    values (gen_random_uuid(), A, 'rol-' || rol_ok || '-1037@test.invalid', rol_ok);
  end loop;
  insert into public.app_user (id, tenant_id, email, rol) values (gen_random_uuid(), null, 'vendedor-1037@test.invalid', 'vendedor');
  insert into public.app_user (id, tenant_id, email, rol) values (gen_random_uuid(), null, 'super-1037@test.invalid', 'superadmin');

  -- (a) basura y operador rebotan con 23514
  begin
    insert into public.app_user (id, tenant_id, email, rol) values (gen_random_uuid(), A, 'basura-1037@test.invalid', 'peajes');
    raise exception '1037(a): el dominio aceptó un rol inventado';
  exception when check_violation then null;
  end;
  begin
    insert into public.app_user (id, tenant_id, email, rol) values (gen_random_uuid(), A, 'operador-1037@test.invalid', 'operador');
    raise exception '1037(a): el dominio volvió a aceptar operador';
  exception when check_violation then null;
  end;
end $$;

-- Usuarios con id conocido para impersonar: uno por rol nuevo en la flota A.
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10370000-0000-4000-8000-000000000a01', '10370000-0000-4000-8000-0000000000a1', 'finanzas-a-1037@test.invalid', 'finanzas', true),
  ('10370000-0000-4000-8000-000000000a02', '10370000-0000-4000-8000-0000000000a1', 'captura-a-1037@test.invalid', 'captura_cp', true),
  ('10370000-0000-4000-8000-000000000a03', '10370000-0000-4000-8000-0000000000a1', 'servicio-a-1037@test.invalid', 'servicio_cliente', true),
  ('10370000-0000-4000-8000-000000000a04', '10370000-0000-4000-8000-0000000000a1', 'monitoreo-a-1037@test.invalid', 'monitoreo', true),
  ('10370000-0000-4000-8000-000000000a05', '10370000-0000-4000-8000-0000000000a1', 'comprobantes-a-1037@test.invalid', 'comprobantes', true);

insert into public.cotizacion (tenant_id, origen, destino, precio) values ('10370000-0000-4000-8000-0000000000a1', 'Origen 1037', 'Destino 1037', 1234.00);

-- (b) y (c) como sesión de cada rol nuevo (lo que hace PostgREST: SET ROLE + claims).
create temporary table _ids_1037 (id uuid) on commit drop;
insert into _ids_1037 values
  ('10370000-0000-4000-8000-000000000a01'), ('10370000-0000-4000-8000-000000000a02'), ('10370000-0000-4000-8000-000000000a03'),
  ('10370000-0000-4000-8000-000000000a04'), ('10370000-0000-4000-8000-000000000a05');
grant select on _ids_1037 to authenticated;

set local role authenticated;
do $$
declare
  A constant uuid := '10370000-0000-4000-8000-0000000000a1';
  B constant uuid := '10370000-0000-4000-8000-0000000000b1';
  u uuid;
  n int;
begin
  for u in select id from _ids_1037 loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    if public.is_superadmin() then raise exception '1037(b): % es superadmin', u; end if;
    if public.ve_finanzas() then raise exception '1037(b): % ve finanzas', u; end if;
    if public.administra_flota() then raise exception '1037(b): % administra la flota', u; end if;
    if public.ve_operacion() then raise exception '1037(b): % ve operación', u; end if;
    if public.ve_atencion_cliente() then raise exception '1037(b): % ve atención a cliente', u; end if;
    if public.get_user_tenant_ids() <> array[A] then raise exception '1037(b): get_user_tenant_ids de % no es solo su flota', u; end if;

    -- (c) la flota B no existe para él (si el grant está cerrado por la 0947, tampoco se lee: igual de bien)
    begin
      select count(*) into n from public.app_user where tenant_id = B;
      if n <> 0 then raise exception '1037(c): % ve % filas de app_user de la flota B', u, n; end if;
    exception when insufficient_privilege then null;
    end;
    -- (c) el dinero gateado por ve_finanzas() tampoco, aunque exista una fila de SU flota
    begin
      select count(*) into n from public.cotizacion;
      if n <> 0 then raise exception '1037(c): % ve % cotizaciones', u, n; end if;
    exception when insufficient_privilege then null;
    end;
  end loop;
end $$;
reset role;

-- (d) estructura de las políticas RLS: ningún rol nuevo abre nada por su cuenta.
do $$
declare
  n int;
begin
  select count(*) into n from pg_policies
   where schemaname in ('public', 'storage')
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~* '(finanzas''|captura_cp|servicio_cliente|monitoreo|comprobantes'')';
  if n <> 0 then raise exception '1037(d): % políticas nombran a un rol de agente', n; end if;

  select count(*) into n from pg_policies
   where schemaname = 'public'
     and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~* 'rol\s*(<>|!=|not in)';
  if n <> 0 then raise exception '1037(d): % políticas usan una lista negativa de rol', n; end if;
end $$;

rollback;
