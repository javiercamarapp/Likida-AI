\set ON_ERROR_STOP on
-- 1039 — modo «directo» de servicio al cliente contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) entran los tres modos y se rechaza uno inventado; (b) sin elegir modo, una flota nueva nace en «siempre» y apagada;
--   (c) reaplicar la migración dos veces no falla ni cambia lo guardado.
begin;

\i supabase/migrations/1039_vigia_modo_directo.sql

insert into public.tenant (id, nombre) values
  ('10390000-0000-4000-8000-0000000000a1', 'Flota A 1039'),
  ('10390000-0000-4000-8000-0000000000b1', 'Flota B 1039');
insert into public.vigia_config (tenant_id) values ('10390000-0000-4000-8000-0000000000b1');
insert into public.vigia_config (tenant_id, modo_aprobacion) values ('10390000-0000-4000-8000-0000000000a1', 'autoenviar_bajo_riesgo');
update public.vigia_config set modo_aprobacion = 'directo' where tenant_id = '10390000-0000-4000-8000-0000000000a1';

\i supabase/migrations/1039_vigia_modo_directo.sql

do $$
declare
  A constant uuid := '10390000-0000-4000-8000-0000000000a1';
  B constant uuid := '10390000-0000-4000-8000-0000000000b1';
begin
  if (select modo_aprobacion from public.vigia_config where tenant_id = A) <> 'directo' then
    raise exception '1039(c): reaplicar cambió el modo guardado';
  end if;
  if not exists (select 1 from public.vigia_config where tenant_id = B and modo_aprobacion = 'siempre' and habilitado = false) then
    raise exception '1039(b): una flota nueva no nace apagada y en «siempre»';
  end if;
  begin
    update public.vigia_config set modo_aprobacion = 'libre' where tenant_id = B;
    raise exception '1039(a): el dominio aceptó un modo inventado';
  exception when check_violation then null;
  end;
end $$;

rollback;
