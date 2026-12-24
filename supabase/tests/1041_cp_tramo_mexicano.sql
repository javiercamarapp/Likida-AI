\set ON_ERROR_STOP on
-- 1041 — tramo mexicano por cliente contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) nacen vacías; (b) una regla por cliente y un sitio de cada tipo; (c) un cliente de otra flota no cuelga;
--   (d) dominios, regla vacía, alias vacío y RFC sin forma rechazados; (e) borrar el cliente se lleva sus filas;
--   (f) RLS encendida y sin acceso para anon/authenticated; (g) reaplicar no falla ni cambia lo guardado.
begin;

\i supabase/migrations/1041_cp_tramo_mexicano.sql

insert into public.tenant (id, nombre) values
  ('10410000-0000-4000-8000-0000000000a1', 'Flota A 1041'),
  ('10410000-0000-4000-8000-0000000000b1', 'Flota B 1041');
insert into public.cliente (id, tenant_id, nombre) values
  ('10410000-0000-4000-8000-0000000000d1', '10410000-0000-4000-8000-0000000000a1', 'Cliente Sintetico 1'),
  ('10410000-0000-4000-8000-0000000000d2', '10410000-0000-4000-8000-0000000000a1', 'Cliente Sintetico 2'),
  ('10410000-0000-4000-8000-0000000000e1', '10410000-0000-4000-8000-0000000000b1', 'Cliente Sintetico B');

do $$
begin
  if exists (select 1 from public.cp_tramo_regla where tenant_id::text like '10410000%') or exists (select 1 from public.cp_tramo_sitio where tenant_id::text like '10410000%') then
    raise exception '1041(a): una flota nueva no nace sin regla ni sitios';
  end if;
end $$;

set local role service_role;
do $$
declare
  ta constant uuid := '10410000-0000-4000-8000-0000000000a1';
  c1 constant uuid := '10410000-0000-4000-8000-0000000000d1';
  c2 constant uuid := '10410000-0000-4000-8000-0000000000d2';
  cb constant uuid := '10410000-0000-4000-8000-0000000000e1';
  malos int := 0;
begin
  insert into cp_tramo_regla (tenant_id, cliente_id, destino_exportacion, origen_importacion) values (ta, c1, 'frontera', 'patio_propio');
  insert into cp_tramo_sitio (tenant_id, cliente_id, tipo, alias, cp) values (ta, c1, 'patio_propio', 'Patio Ejemplo', '00000'), (ta, c1, 'frontera', 'Cruce Ejemplo', '00001');
  insert into cp_tramo_regla (tenant_id, cliente_id, destino_exportacion) values (ta, c2, 'documento');

  begin insert into cp_tramo_regla (tenant_id, cliente_id, destino_exportacion) values (ta, c1, 'documento'); raise exception '1041(b): dos reglas para un cliente';
  exception when unique_violation then null; end;
  begin insert into cp_tramo_sitio (tenant_id, cliente_id, tipo, alias) values (ta, c1, 'frontera', 'Otro cruce'); raise exception '1041(b): dos fronteras para un cliente';
  exception when unique_violation then null; end;

  begin insert into cp_tramo_regla (tenant_id, cliente_id, destino_exportacion) values (ta, cb, 'documento'); raise exception '1041(c): colgó una regla de un cliente ajeno';
  exception when foreign_key_violation then null; end;
  begin insert into cp_tramo_sitio (tenant_id, cliente_id, tipo, alias) values (ta, cb, 'frontera', 'Cruce'); raise exception '1041(c): colgó un sitio de un cliente ajeno';
  exception when foreign_key_violation then null; end;

  begin update cp_tramo_regla set destino_exportacion = 'otro' where cliente_id = c2; exception when check_violation then malos := malos + 1; end;
  begin update cp_tramo_regla set origen_importacion = 'frontera' where cliente_id = c2; exception when check_violation then malos := malos + 1; end;
  begin update cp_tramo_regla set destino_exportacion = null where cliente_id = c2; exception when check_violation then malos := malos + 1; end;
  begin insert into cp_tramo_sitio (tenant_id, cliente_id, tipo, alias) values (ta, c2, 'bodega', 'X'); exception when check_violation then malos := malos + 1; end;
  begin insert into cp_tramo_sitio (tenant_id, cliente_id, tipo, alias) values (ta, c2, 'frontera', '  '); exception when check_violation then malos := malos + 1; end;
  begin insert into cp_tramo_sitio (tenant_id, cliente_id, tipo, alias, rfc) values (ta, c2, 'frontera', 'Cruce', 'MALO'); exception when check_violation then malos := malos + 1; end;
  if malos <> 6 then raise exception '1041(d): solo se rechazaron % de 6 valores inválidos', malos; end if;
end $$;
reset role;

\i supabase/migrations/1041_cp_tramo_mexicano.sql

do $$
declare c1 constant uuid := '10410000-0000-4000-8000-0000000000d1'; t text; r text;
begin
  if (select count(*) from public.cp_tramo_sitio where cliente_id = c1) <> 2 or not exists (select 1 from public.cp_tramo_regla where cliente_id = c1 and destino_exportacion = 'frontera') then
    raise exception '1041(g): reaplicar cambió lo guardado';
  end if;
  foreach t in array array['cp_tramo_regla', 'cp_tramo_sitio'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception '1041(f): % sin RLS', t; end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, 'public.' || t, 'select') or has_table_privilege(r, 'public.' || t, 'insert')
        or has_table_privilege(r, 'public.' || t, 'update') or has_table_privilege(r, 'public.' || t, 'delete') then
        raise exception '1041(f): % tiene acceso a %', r, t;
      end if;
    end loop;
  end loop;
  delete from public.cliente where id = c1;
  if exists (select 1 from public.cp_tramo_regla where cliente_id = c1) or exists (select 1 from public.cp_tramo_sitio where cliente_id = c1) then
    raise exception '1041(e): borrar el cliente no se llevó su regla y sus sitios';
  end if;
end $$;

rollback;
