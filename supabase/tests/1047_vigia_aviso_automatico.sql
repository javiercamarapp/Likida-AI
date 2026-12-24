\set ON_ERROR_STOP on
-- 1047 — llaves del aviso automático y alias de cliente contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) una flota con el aviso «encendido» en la 0797 NO hereda ninguna llave; (b) enviar exige armar y cada llave exige autor;
--   (c) un nombre no puede ser de dos clientes, ni colgar de un cliente ajeno; (d) dominios; (e) borrar el cliente se lleva sus alias;
--   (f) RLS encendida y sin acceso para anon/authenticated; (g) reaplicar no falla ni cambia lo guardado.
begin;

\i supabase/migrations/1047_vigia_aviso_automatico.sql

insert into public.tenant (id, nombre) values
  ('10470000-0000-4000-8000-0000000000a1', 'Flota A 1047'),
  ('10470000-0000-4000-8000-0000000000b1', 'Flota B 1047');
insert into public.cliente (id, tenant_id, nombre) values
  ('10470000-0000-4000-8000-0000000000d1', '10470000-0000-4000-8000-0000000000a1', 'Cliente Sintetico 1'),
  ('10470000-0000-4000-8000-0000000000d2', '10470000-0000-4000-8000-0000000000a1', 'Cliente Sintetico 2'),
  ('10470000-0000-4000-8000-0000000000e1', '10470000-0000-4000-8000-0000000000b1', 'Cliente Sintetico B');
insert into public.vigia_aviso_config (tenant_id, habilitado, modo) values ('10470000-0000-4000-8000-0000000000a1', true, 'autonomo');

\i supabase/migrations/1047_vigia_aviso_automatico.sql

do $$
begin
  if exists (select 1 from public.vigia_aviso_automatico where tenant_id::text like '10470000%') then
    raise exception '1047(a): una flota con el aviso encendido de antes heredó una llave';
  end if;
end $$;

set local role service_role;
do $$
declare
  ta constant uuid := '10470000-0000-4000-8000-0000000000a1';
  c1 constant uuid := '10470000-0000-4000-8000-0000000000d1';
  c2 constant uuid := '10470000-0000-4000-8000-0000000000d2';
  cb constant uuid := '10470000-0000-4000-8000-0000000000e1';
  malos int := 0;
begin
  begin insert into vigia_aviso_automatico (tenant_id, enviar_desde, enviar_por) values (ta, now(), ta); exception when check_violation then malos := malos + 1; end;
  begin insert into vigia_aviso_automatico (tenant_id, armar_desde) values (ta, now()); exception when check_violation then malos := malos + 1; end;
  begin insert into vigia_aviso_automatico (tenant_id, armar_desde, armar_por, enviar_desde) values (ta, now(), ta, now()); exception when check_violation then malos := malos + 1; end;
  if malos <> 3 then raise exception '1047(b): solo se rechazaron % de 3 llaves inválidas', malos; end if;
  insert into vigia_aviso_automatico (tenant_id, armar_desde, armar_por) values (ta, '2026-01-01T00:00:00Z', ta);

  insert into vigia_cliente_alias (tenant_id, cliente_id, texto_normalizado) values (ta, c1, 'CLIENTE UNO');
  begin insert into vigia_cliente_alias (tenant_id, cliente_id, texto_normalizado) values (ta, c2, 'CLIENTE UNO'); raise exception '1047(c): un nombre quedó en dos clientes';
  exception when unique_violation then null; end;
  begin insert into vigia_cliente_alias (tenant_id, cliente_id, texto_normalizado) values (ta, cb, 'CLIENTE B'); raise exception '1047(c): colgó un alias de un cliente ajeno';
  exception when foreign_key_violation then null; end;

  malos := 0;
  begin insert into vigia_cliente_alias (tenant_id, cliente_id, campo, texto_normalizado) values (ta, c2, 'otro', 'X'); exception when check_violation then malos := malos + 1; end;
  begin insert into vigia_cliente_alias (tenant_id, cliente_id, texto_normalizado) values (ta, c2, ''); exception when check_violation then malos := malos + 1; end;
  begin insert into vigia_cliente_alias (tenant_id, cliente_id, texto_normalizado) values (ta, c2, ' X '); exception when check_violation then malos := malos + 1; end;
  if malos <> 3 then raise exception '1047(d): solo se rechazaron % de 3 alias inválidos', malos; end if;
end $$;
reset role;

\i supabase/migrations/1047_vigia_aviso_automatico.sql

do $$
declare
  ta constant uuid := '10470000-0000-4000-8000-0000000000a1';
  c1 constant uuid := '10470000-0000-4000-8000-0000000000d1';
  t text; r text;
begin
  if (select armar_desde from public.vigia_aviso_automatico where tenant_id = ta) is distinct from '2026-01-01T00:00:00Z'::timestamptz then
    raise exception '1047(g): reaplicar cambió una llave';
  end if;
  foreach t in array array['vigia_aviso_automatico', 'vigia_cliente_alias'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception '1047(f): % sin RLS', t; end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, 'public.' || t, 'select') or has_table_privilege(r, 'public.' || t, 'insert')
        or has_table_privilege(r, 'public.' || t, 'update') or has_table_privilege(r, 'public.' || t, 'delete') then
        raise exception '1047(f): % tiene acceso a %', r, t;
      end if;
    end loop;
  end loop;
  delete from public.cliente where id = c1;
  if exists (select 1 from public.vigia_cliente_alias where cliente_id = c1) then raise exception '1047(e): borrar el cliente no se llevó sus alias'; end if;
end $$;

rollback;
