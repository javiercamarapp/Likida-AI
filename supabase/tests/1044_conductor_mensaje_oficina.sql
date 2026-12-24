\set ON_ERROR_STOP on
-- 1044 — contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) nace apagado: sin encenderlo no se guarda ni se encola nada; (b) la misma llave no manda dos y una llave usada no sirve para otro texto;
--   (c) la salida es ESE texto a ESE operador por una línea de ESA flota, con vigencia corta; (d) límite de frecuencia;
--   (e) otra flota, viaje cerrado, baja y oposición no pasan; (f) el estado sigue a la cola, sin guardar la respuesta de Meta;
--   (g) al anonimizar se borran los mensajes y su salida; (h) purga; (i) RLS y permisos; (j) reaplicar no falla.
begin;

\i supabase/migrations/1044_conductor_mensaje_oficina.sql

insert into public.tenant (id, nombre) values
  ('10440000-0000-4000-8000-0000000000a1', 'Flota sintética A 1044'),
  ('10440000-0000-4000-8000-0000000000b1', 'Flota sintética B 1044');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10440000-0000-4000-8000-000000000a01', '10440000-0000-4000-8000-0000000000a1', 'trafico-1044@test.invalid', 'encargado', true);
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10440000-0000-4000-8000-0000000000c1', '10440000-0000-4000-8000-0000000000a1', 'Operador Sintetico', '525500000441');
insert into public.viaje (id, tenant_id, operador_id, folio) values
  ('10440000-0000-4000-8000-0000000000d1', '10440000-0000-4000-8000-0000000000a1', '10440000-0000-4000-8000-0000000000c1', 'V-1044');

create function pg_temp.enviar(p_llave uuid, p_texto text, p_tenant uuid default '10440000-0000-4000-8000-0000000000a1', p_para text default '525500000441', p_extra jsonb default '{}')
returns text language sql as $$
  select public.encolar_mensaje_oficina(p_tenant, '10440000-0000-4000-8000-0000000000d1', '10440000-0000-4000-8000-000000000a01', p_texto, p_llave,
    jsonb_build_object('messaging_product', 'whatsapp', 'to', p_para, 'type', 'text', 'text', jsonb_build_object('body', p_texto)) || p_extra,
    now() + interval '10 minutes')->>'resultado'
$$;

do $$
declare
  k constant uuid := '10440000-0000-4000-8000-00000000e001';
  r text; n int; f record; ok boolean; i int;
begin
  -- (a)
  r := pg_temp.enviar(k, 'Hola');
  if r <> 'apagado' then raise exception '1044(a): sin encender dio %', r; end if;
  select count(*) into n from public.wa_outbox where dedupe_key like 'oficina:%';
  if n <> 0 then raise exception '1044(a): apagado y encoló %', n; end if;
  insert into public.conductor_oficina_config (tenant_id, responde) values ('10440000-0000-4000-8000-0000000000a1', true);

  -- (b)
  r := pg_temp.enviar(k, 'Hola'); if r <> 'encolado' then raise exception '1044(b): dio %', r; end if;
  r := pg_temp.enviar(k, 'Hola'); if r <> 'repetido' then raise exception '1044(b): el doble clic dio %', r; end if;
  r := pg_temp.enviar(k, 'Otro'); if r <> 'llave_usada' then raise exception '1044(b): otra carga con la misma llave dio %', r; end if;
  select count(*) into n from public.wa_outbox where dedupe_key like 'oficina:%';
  if n <> 1 then raise exception '1044(b): % salidas; se esperaba 1', n; end if;
  select vence_en into f from public.wa_outbox where dedupe_key like 'oficina:%';
  if f.vence_en > now() + interval '15 minutes' then raise exception '1044(c): la salida conserva la vigencia de 24 h'; end if;

  -- (c)
  ok := false; begin perform pg_temp.enviar(gen_random_uuid(), 'x', p_para => '525500000999'); exception when others then ok := true; end;
  if not ok then raise exception '1044(c): aceptó otro teléfono'; end if;
  ok := false; begin perform pg_temp.enviar(gen_random_uuid(), 'x', p_extra => '{"_canal":{"phoneNumberId":"10440000001"}}'); exception when others then ok := true; end;
  if not ok then raise exception '1044(c): aceptó una línea que no es de la flota'; end if;

  -- (e)
  r := pg_temp.enviar(gen_random_uuid(), 'x', p_tenant => '10440000-0000-4000-8000-0000000000b1');
  if r <> 'viaje_no_disponible' then raise exception '1044(e): otra flota dio %', r; end if;
  update public.operador set activo = false where id = '10440000-0000-4000-8000-0000000000c1';
  r := pg_temp.enviar(gen_random_uuid(), 'x'); if r <> 'operador_no_disponible' then raise exception '1044(e): baja dio %', r; end if;
  update public.operador set activo = true, oposicion_automatizada = now() where id = '10440000-0000-4000-8000-0000000000c1';
  r := pg_temp.enviar(gen_random_uuid(), 'x'); if r <> 'operador_no_disponible' then raise exception '1044(e): oposición dio %', r; end if;
  update public.operador set oposicion_automatizada = null where id = '10440000-0000-4000-8000-0000000000c1';

  -- (d) uno ya salió: caben cuatro más en diez minutos.
  for i in 1..4 loop
    r := pg_temp.enviar(gen_random_uuid(), 'Mensaje ' || i); if r <> 'encolado' then raise exception '1044(d): el % dio %', i + 1, r; end if;
  end loop;
  r := pg_temp.enviar(gen_random_uuid(), 'Uno más'); if r <> 'limite' then raise exception '1044(d): el sexto dio %', r; end if;
end $$;

-- (f)
do $$
declare
  m uuid; s uuid; e record;
begin
  select id into m from public.conductor_mensaje_oficina where llave = '10440000-0000-4000-8000-00000000e001';
  select id into s from public.wa_outbox where dedupe_key = 'oficina:' || m;
  update public.wa_outbox set estado = 'sending', lease_token = s, lease_expires_at = now() + interval '5 minutes' where id = s;
  perform public.finalizar_wa_outbox(s, s, 'wamid.1044.1', null);
  select estado, motivo into e from public.conductor_mensaje_oficina where id = m;
  if e.estado <> 'enviado' or e.motivo is not null then raise exception '1044(f): aceptado quedó % %', e.estado, e.motivo; end if;
  perform public.registrar_estado_wa_meta('wamid.1044.1', 'delivered', null);
  select estado into e from public.conductor_mensaje_oficina where id = m;
  if e.estado <> 'entregado' then raise exception '1044(f): entregado quedó %', e.estado; end if;

  select id into m from public.conductor_mensaje_oficina where texto = 'Mensaje 1';
  select id into s from public.wa_outbox where dedupe_key = 'oficina:' || m;
  update public.wa_outbox set estado = 'sending', lease_token = s, lease_expires_at = now() + interval '5 minutes' where id = s;
  perform public.finalizar_wa_outbox(s, s, 'wamid.1044.2', null);
  perform public.registrar_estado_wa_meta('wamid.1044.2', 'failed', 'terminal:131047 Re-engagement message');
  select estado, motivo into e from public.conductor_mensaje_oficina where id = m;
  if e.estado <> 'fallo' or e.motivo <> 'ventana' then raise exception '1044(f): el rechazo por ventana quedó % %', e.estado, e.motivo; end if;

  select id into m from public.conductor_mensaje_oficina where texto = 'Mensaje 2';
  update public.wa_outbox set vence_en = now() - interval '1 minute' where dedupe_key = 'oficina:' || m;
  perform public.vencer_wa_outbox(100);
  select estado, motivo into e from public.conductor_mensaje_oficina where id = m;
  if e.estado <> 'fallo' or e.motivo <> 'vencido' then raise exception '1044(f): lo vencido quedó % %', e.estado, e.motivo; end if;
end $$;

-- (i)
do $$
declare t text; r text; f text;
begin
  foreach t in array array['public.conductor_oficina_config', 'public.conductor_mensaje_oficina'] loop
    if not (select relrowsecurity from pg_class where oid = t::regclass) then raise exception '1044(i): % sin RLS', t; end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, t, 'select, insert, update, delete') then raise exception '1044(i): % tiene acceso a %', r, t; end if;
    end loop;
    if not has_table_privilege('service_role', t, 'select') then raise exception '1044(i): service_role no lee %', t; end if;
  end loop;
  foreach f in array array['public.encolar_mensaje_oficina(uuid,uuid,uuid,text,uuid,jsonb,timestamptz)', 'public.purgar_conductor_mensaje_oficina(integer,integer)'] loop
    foreach r in array array['anon', 'authenticated'] loop
      if has_function_privilege(r, f, 'execute') then raise exception '1044(i): % ejecuta %', r, f; end if;
    end loop;
    if not has_function_privilege('service_role', f, 'execute') then raise exception '1044(i): service_role no ejecuta %', f; end if;
  end loop;
end $$;

-- (j) y (h)
\i supabase/migrations/1044_conductor_mensaje_oficina.sql
do $$
declare n int;
begin
  update public.conductor_mensaje_oficina set creado_en = now() - interval '200 days' where texto = 'Mensaje 3';
  n := public.purgar_conductor_mensaje_oficina(180, 5000);
  if n < 1 or exists (select 1 from public.conductor_mensaje_oficina where texto = 'Mensaje 3') then raise exception '1044(h): la purga borró %', n; end if;
  if not exists (select 1 from public.conductor_mensaje_oficina where texto = 'Mensaje 4') then raise exception '1044(h): borró uno reciente'; end if;
end $$;

-- (g)
do $$
declare n int;
begin
  update public.operador set anonimizado_en = now() where id = '10440000-0000-4000-8000-0000000000c1';
  select count(*) into n from public.conductor_mensaje_oficina where operador_id = '10440000-0000-4000-8000-0000000000c1';
  if n <> 0 then raise exception '1044(g): quedaron % mensajes', n; end if;
  -- La salida de «Mensaje 3» la purga la cola por su cuenta (0288): aquí se comprueba la de un mensaje vivo.
  if exists (select 1 from public.wa_outbox where dedupe_key like 'oficina:%' and payload->'text'->>'body' = 'Mensaje 4') then raise exception '1044(g): la salida siguió en la cola'; end if;
end $$;

rollback;
