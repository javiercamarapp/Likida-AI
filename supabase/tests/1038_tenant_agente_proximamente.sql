\set ON_ERROR_STOP on
-- 1038 — «Próximamente» por flota contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) el dominio de `agente` acepta los seis agentes y rechaza basura; la llave (flota, agente) no se repite;
--   (b) sin GRANT a anon/authenticated (capa0 A): una sesión con JWT no lee la tabla;
--   (c) RLS: con la lectura concedida (solo dentro de esta prueba), una sesión de la flota A ve SOLO las filas de A;
--   (d) cada alta y baja deja fila en bitacora_auditoria; borrar la flota limpia sus filas sin romper;
--   (e) reaplicar la migración dos veces no falla.
begin;

\i supabase/migrations/1038_tenant_agente_proximamente.sql
\i supabase/migrations/1038_tenant_agente_proximamente.sql

insert into public.tenant (id, nombre) values
  ('10380000-0000-4000-8000-0000000000a1', 'Flota A 1038'),
  ('10380000-0000-4000-8000-0000000000b1', 'Flota B 1038'),
  ('10380000-0000-4000-8000-0000000000c1', 'Flota C 1038');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10380000-0000-4000-8000-000000000a01', '10380000-0000-4000-8000-0000000000a1', 'duena-a-1038@test.invalid', 'flota_admin', true);

do $$
declare
  A constant uuid := '10380000-0000-4000-8000-0000000000a1';
  B constant uuid := '10380000-0000-4000-8000-0000000000b1';
  n int;
begin
  -- (a) los seis entran
  insert into public.tenant_agente_proximamente (tenant_id, agente)
  select A, x from unnest(array['liquidacion', 'peajes', 'carta_porte', 'vigia', 'conductor', 'comprobantes']) x;
  delete from public.tenant_agente_proximamente where tenant_id = A and agente not in ('vigia', 'conductor');
  insert into public.tenant_agente_proximamente (tenant_id, agente) values (B, 'peajes');

  begin
    insert into public.tenant_agente_proximamente (tenant_id, agente) values (A, 'servicio_cliente');
    raise exception '1038(a): el dominio aceptó un agente inventado';
  exception when check_violation then null;
  end;
  begin
    insert into public.tenant_agente_proximamente (tenant_id, agente) values (A, 'vigia');
    raise exception '1038(a): la misma flota quedó dos veces con el mismo agente';
  exception when unique_violation then null;
  end;

  -- (d) bitácora: 6 altas + 1 de B, 4 bajas
  select count(*) into n from public.bitacora_auditoria where tenant_id = A and accion = 'agente_proximamente.marcar';
  if n <> 6 then raise exception '1038(d): % altas en bitácora para A (se esperaban 6)', n; end if;
  select count(*) into n from public.bitacora_auditoria where tenant_id = A and accion = 'agente_proximamente.quitar';
  if n <> 4 then raise exception '1038(d): % bajas en bitácora para A (se esperaban 4)', n; end if;

  -- (b) capa0: ni anon ni authenticated tienen privilegio alguno
  if has_table_privilege('authenticated', 'public.tenant_agente_proximamente', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('anon', 'public.tenant_agente_proximamente', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception '1038(b): anon/authenticated tienen privilegios sobre la tabla';
  end if;
  if has_function_privilege('authenticated', 'public.tenant_agente_proximamente_bitacora()', 'EXECUTE') then
    raise exception '1038(b): authenticated ejecuta la función de bitácora';
  end if;
end $$;

-- (b) sin grant, una sesión con JWT no lee.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10380000-0000-4000-8000-000000000a01","role":"authenticated"}', true);
do $$
declare n int;
begin
  begin
    select count(*) into n from public.tenant_agente_proximamente;
    raise exception '1038(b): authenticated leyó la tabla sin grant';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- (c) con la lectura concedida SOLO aquí, la política deja ver únicamente la flota propia.
grant select on public.tenant_agente_proximamente to authenticated;
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"10380000-0000-4000-8000-000000000a01","role":"authenticated"}', true);
do $$
declare
  n int;
  ajenas int;
begin
  select count(*), count(*) filter (where tenant_id <> '10380000-0000-4000-8000-0000000000a1') into n, ajenas
    from public.tenant_agente_proximamente;
  if ajenas <> 0 then raise exception '1038(c): la flota A ve % filas de otra flota', ajenas; end if;
  if n <> 2 then raise exception '1038(c): la flota A ve % filas propias (se esperaban 2: vigia y conductor)', n; end if;
  begin
    insert into public.tenant_agente_proximamente (tenant_id, agente) values ('10380000-0000-4000-8000-0000000000a1', 'peajes');
    raise exception '1038(c): authenticated escribió en la tabla';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
revoke select on public.tenant_agente_proximamente from authenticated;

-- (d) borrar una flota con marcas no rompe (cascade sin fila de bitácora huérfana).
insert into public.tenant_agente_proximamente (tenant_id, agente) values ('10380000-0000-4000-8000-0000000000c1', 'vigia');
delete from public.tenant where id = '10380000-0000-4000-8000-0000000000c1';
do $$
declare n int;
begin
  select count(*) into n from public.tenant_agente_proximamente where tenant_id = '10380000-0000-4000-8000-0000000000c1';
  if n <> 0 then raise exception '1038(d): quedaron % marcas de una flota borrada', n; end if;
end $$;

rollback;
