\set ON_ERROR_STOP on
-- 1045 — portal del proveedor contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) dominios: RFC genérico o sin forma, correo sin normalizar, hash sin forma; (b) un acceso vivo por flota+RFC+correo y otro tras revocar;
--   (c) un código no cuelga del acceso de otra flota; (d) código correcto: un uso, sesión del acceso y la flota correctos; (e) reusado, vencido,
--   revocado, sin activar, de otro correo y agotado a los cinco intentos: nada; (f) solo vale el último código; (g) el motivo solo en rechazadas;
--   (h) RLS y sin privilegios para anon/authenticated; (i) reaplicar no falla.
begin;

\i supabase/migrations/1045_portal_proveedor.sql

insert into public.tenant (id, nombre) values
  ('10450000-0000-4000-8000-0000000000a1', 'Flota A 1045'),
  ('10450000-0000-4000-8000-0000000000b1', 'Flota B 1045');

set local role service_role;
do $$
declare
  ta constant uuid := '10450000-0000-4000-8000-0000000000a1';
  tb constant uuid := '10450000-0000-4000-8000-0000000000b1';
  a1 uuid; b1 uuid; otro uuid; k uuid; malos int := 0; r record; i int; fac uuid;
begin
  -- (a)
  begin insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en) values (ta, 'XAXX010101000', 'a@x.mx', repeat('0', 64), now()); exception when check_violation then malos := malos + 1; end;
  begin insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en) values (ta, 'MALO', 'a@x.mx', repeat('0', 64), now()); exception when check_violation then malos := malos + 1; end;
  begin insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en) values (ta, 'AAA010101AAA', 'A@X.mx', repeat('0', 64), now()); exception when check_violation then malos := malos + 1; end;
  begin insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en) values (ta, 'AAA010101AAA', 'a@x.mx', 'en-claro', now()); exception when check_violation then malos := malos + 1; end;
  if malos <> 4 then raise exception '1045(a): solo se rechazaron % de 4', malos; end if;

  -- (b)
  insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en, activado_en) values (ta, 'AAA010101AAA', 'a@x.mx', repeat('1', 64), now() + interval '1 day', now()) returning id into a1;
  begin insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en) values (ta, 'AAA010101AAA', 'a@x.mx', repeat('2', 64), now()); raise exception '1045(b): dos accesos vivos iguales';
  exception when unique_violation then null; end;
  insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en, activado_en) values (tb, 'BBB010101BBB', 'b@x.mx', repeat('3', 64), now() + interval '1 day', now()) returning id into b1;

  -- (c)
  begin insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (tb, a1, repeat('a', 64), now() + interval '10 min'); raise exception '1045(c): código colgado del acceso de otra flota';
  exception when foreign_key_violation then null; end;
  begin insert into proveedor_sesion (tenant_id, acceso_id, token_hash, expira_en) values (tb, a1, repeat('a', 64), now() + interval '10 min'); raise exception '1045(c): sesión colgada del acceso de otra flota';
  exception when foreign_key_violation then null; end;

  -- (d)
  insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (ta, a1, repeat('a', 64), now() + interval '10 min') returning id into k;
  if exists (select 1 from verificar_codigo_proveedor('b@x.mx', repeat('a', 64), repeat('5', 64), now() + interval '1 hour')) then raise exception '1045(e): el código de un proveedor abrió con el correo de otro'; end if;
  select * into r from verificar_codigo_proveedor('a@x.mx', repeat('a', 64), repeat('6', 64), now() + interval '1 hour');
  if r.acceso_id is distinct from a1 or r.tenant_id is distinct from ta then raise exception '1045(d): el código correcto no abrió su acceso'; end if;
  if (select count(*) from proveedor_sesion where acceso_id = a1 and tenant_id = ta and token_hash = repeat('6', 64)) <> 1 then raise exception '1045(d): no quedó la sesión'; end if;
  if (select ultimo_acceso_en from proveedor_acceso where id = a1) is null then raise exception '1045(d): sin último acceso'; end if;
  -- (e) reusado
  if exists (select 1 from verificar_codigo_proveedor('a@x.mx', repeat('a', 64), repeat('7', 64), now() + interval '1 hour')) then raise exception '1045(e): código reusado'; end if;
  -- (e) vencido
  insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (ta, a1, repeat('b', 64), now() - interval '1 min');
  if exists (select 1 from verificar_codigo_proveedor('a@x.mx', repeat('b', 64), repeat('7', 64), now() + interval '1 hour')) then raise exception '1045(e): código vencido'; end if;
  -- (f) solo el último
  insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (ta, a1, repeat('c', 64), now() + interval '10 min');
  insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (ta, a1, repeat('d', 64), now() + interval '10 min');
  if exists (select 1 from verificar_codigo_proveedor('a@x.mx', repeat('c', 64), repeat('7', 64), now() + interval '1 hour')) then raise exception '1045(f): valió un código anterior'; end if;
  -- (e) agotado: ya lleva un fallo; cuatro más y el correcto deja de valer
  for i in 1..4 loop perform verificar_codigo_proveedor('a@x.mx', repeat('9', 64), repeat('7', 64), now() + interval '1 hour'); end loop;
  if exists (select 1 from verificar_codigo_proveedor('a@x.mx', repeat('d', 64), repeat('7', 64), now() + interval '1 hour')) then raise exception '1045(e): valió tras cinco intentos'; end if;
  -- (e) revocado
  insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (ta, a1, repeat('e', 64), now() + interval '10 min');
  update proveedor_acceso set revocado_en = now() where id = a1;
  if exists (select 1 from verificar_codigo_proveedor('a@x.mx', repeat('e', 64), repeat('7', 64), now() + interval '1 hour')) then raise exception '1045(e): acceso revocado'; end if;
  -- (b) tras revocar se puede volver a invitar; (e) sin activar no abre
  insert into proveedor_acceso (tenant_id, rfc, correo, invitacion_hash, invitacion_expira_en) values (ta, 'AAA010101AAA', 'a@x.mx', repeat('4', 64), now() + interval '1 day') returning id into otro;
  insert into proveedor_codigo (tenant_id, acceso_id, codigo_hash, expira_en) values (ta, otro, repeat('f', 64), now() + interval '10 min');
  if exists (select 1 from verificar_codigo_proveedor('a@x.mx', repeat('f', 64), repeat('7', 64), now() + interval '1 hour')) then raise exception '1045(e): acceso sin activar'; end if;

  -- (g)
  insert into factura_proveedor (tenant_id, cfdi_uuid, total, estado, xml_crudo) values (ta, '10450000-0000-4000-8000-00000000f001', 10, 'pendiente', '<prueba/>') returning id into fac;
  begin update factura_proveedor set motivo_rechazo_proveedor = 'Falta la orden' where id = fac; raise exception '1045(g): motivo en una pendiente';
  exception when check_violation then null; end;
  update factura_proveedor set estado = 'rechazada', motivo_rechazo_proveedor = 'Falta la orden' where id = fac;
end $$;
reset role;

\i supabase/migrations/1045_portal_proveedor.sql

do $$
declare t text; r text;
begin
  foreach t in array array['proveedor_acceso', 'proveedor_codigo', 'proveedor_sesion'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception '1045(h): % sin RLS', t; end if;
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = t) then raise exception '1045(h): % con políticas', t; end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, 'public.' || t, 'select') or has_table_privilege(r, 'public.' || t, 'insert')
        or has_table_privilege(r, 'public.' || t, 'update') or has_table_privilege(r, 'public.' || t, 'delete') then
        raise exception '1045(h): % tiene acceso a %', r, t;
      end if;
    end loop;
  end loop;
  foreach r in array array['anon', 'authenticated'] loop
    if has_function_privilege(r, 'public.verificar_codigo_proveedor(text, text, text, timestamptz)', 'execute') then raise exception '1045(h): % ejecuta la verificación', r; end if;
  end loop;
  delete from public.tenant where id = '10450000-0000-4000-8000-0000000000a1';
  if exists (select 1 from public.proveedor_acceso where tenant_id = '10450000-0000-4000-8000-0000000000a1') then raise exception '1045: la baja de la flota dejó accesos'; end if;
end $$;

rollback;
