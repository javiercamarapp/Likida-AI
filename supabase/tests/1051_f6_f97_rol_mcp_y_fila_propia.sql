\set ON_ERROR_STOP on
-- 1051 y 1052 — cambio de rol con conexiones MCP y lectura de app_user por la API de datos (escaneo 24-dic-2026: F6, F11, F97).
-- Contra Postgres real, con datos sintéticos y rollback:
--   (a) degradar a quien tiene códigos y tokens MCP (vivos Y revocados) pasa, y no queda ninguna fila MCP suya; las de otra persona no se tocan;
--   (b) 'ultimo_dueno' y 'conflicto' no borran nada;
--   (c) `revocar_mcp_oauth_usuario` revoca los tokens y borra los códigos SIN canjear; el código ya usado se conserva (detección de reuso);
--   (d) una cuenta activa, con cualquier rol, lee solo su propia fila de app_user; una de baja, ninguna;
--   (e) permisos: solo service_role ejecuta las dos funciones.
begin;

insert into public.tenant (id, nombre) values
  ('10510000-0000-4000-8000-0000000000a1', 'Flota A 1051'),
  ('10510000-0000-4000-8000-0000000000b1', 'Flota B 1051');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10510000-0000-4000-8000-0000000000c1', '10510000-0000-4000-8000-0000000000a1', 'd1-1051@test.invalid', 'flota_admin', true),
  ('10510000-0000-4000-8000-0000000000c2', '10510000-0000-4000-8000-0000000000a1', 'd2-1051@test.invalid', 'flota_admin', true),
  ('10510000-0000-4000-8000-0000000000c3', '10510000-0000-4000-8000-0000000000a1', 'conta-1051@test.invalid', 'contador', true),
  ('10510000-0000-4000-8000-0000000000c4', '10510000-0000-4000-8000-0000000000a1', 'cp-1051@test.invalid', 'captura_cp', true),
  ('10510000-0000-4000-8000-0000000000d1', '10510000-0000-4000-8000-0000000000b1', 'unico-1051@test.invalid', 'flota_admin', true);
insert into public.app_user (id, tenant_id, email, rol, activo, desactivado_en) values
  ('10510000-0000-4000-8000-0000000000c5', '10510000-0000-4000-8000-0000000000a1', 'baja-1051@test.invalid', 'encargado', false, now());

insert into public.mcp_oauth_cliente (id, nombre, redirect_uris)
values ('10510000-0000-4000-8000-0000000000e1', 'Cliente 1051', '["https://ejemplo.test/cb"]'::jsonb);

create function pg_temp.tok(p_u text, p_t text, p_rol text, p_k text, p_rev boolean) returns void language sql as $f$
  insert into public.mcp_oauth_token (token_hash, tipo, cliente_id, user_id, tenant_id, rol, familia, expira_en, revocado_en)
  values (md5(p_k) || md5(p_k || 'x'), 'refresco', '10510000-0000-4000-8000-0000000000e1', p_u::uuid, p_t::uuid, p_rol, gen_random_uuid(),
          now() + interval '1 day', case when p_rev then now() end);
$f$;
create function pg_temp.cod(p_u text, p_t text, p_rol text, p_k text, p_usado boolean) returns void language sql as $f$
  insert into public.mcp_oauth_codigo (codigo_hash, cliente_id, user_id, tenant_id, rol, redirect_uri, code_challenge, familia, expira_en, usado_en)
  values (md5(p_k) || md5(p_k || 'x'), '10510000-0000-4000-8000-0000000000e1', p_u::uuid, p_t::uuid, p_rol, 'https://ejemplo.test/cb',
          repeat('a', 43), gen_random_uuid(), now() + interval '5 minutes', case when p_usado then now() end);
$f$;
select pg_temp.tok('10510000-0000-4000-8000-0000000000c1', '10510000-0000-4000-8000-0000000000a1', 'flota_admin', 't1', false),
       pg_temp.tok('10510000-0000-4000-8000-0000000000c1', '10510000-0000-4000-8000-0000000000a1', 'flota_admin', 't2', true),
       pg_temp.cod('10510000-0000-4000-8000-0000000000c1', '10510000-0000-4000-8000-0000000000a1', 'flota_admin', 'c1', false),
       pg_temp.tok('10510000-0000-4000-8000-0000000000c3', '10510000-0000-4000-8000-0000000000a1', 'contador', 't3', false),
       pg_temp.cod('10510000-0000-4000-8000-0000000000c3', '10510000-0000-4000-8000-0000000000a1', 'contador', 'c3', false),
       pg_temp.cod('10510000-0000-4000-8000-0000000000c3', '10510000-0000-4000-8000-0000000000a1', 'contador', 'c4', true),
       pg_temp.tok('10510000-0000-4000-8000-0000000000d1', '10510000-0000-4000-8000-0000000000b1', 'flota_admin', 't4', false);

set local role service_role;
do $$
declare v text; n int; r bigint;
  a constant uuid := '10510000-0000-4000-8000-0000000000a1'; b constant uuid := '10510000-0000-4000-8000-0000000000b1';
  c1 constant uuid := '10510000-0000-4000-8000-0000000000c1'; c3 constant uuid := '10510000-0000-4000-8000-0000000000c3';
  d1 constant uuid := '10510000-0000-4000-8000-0000000000d1';
begin
  -- (b) rechazos sin efectos
  v := public.equipo_cambiar_rol(b, d1, 'flota_admin', 'contador');
  if v <> 'ultimo_dueno' then raise exception '1051(b): el único dueño dio %', v; end if;
  v := public.equipo_cambiar_rol(a, c1, 'contador', 'encargado');
  if v <> 'conflicto' then raise exception '1051(b): el rol equivocado dio %', v; end if;
  v := public.equipo_cambiar_rol(b, c1, 'contador', 'encargado');
  if v <> 'conflicto' then raise exception '1051(b): la flota equivocada dio %', v; end if;
  select count(*) into n from public.mcp_oauth_token where user_id in (c1, d1);
  if n <> 3 then raise exception '1051(b): un rechazo borró tokens (quedan %)', n; end if;

  -- (a) degradar con filas vivas y revocadas
  v := public.equipo_cambiar_rol(a, c1, 'flota_admin', 'captura_cp');
  if v <> 'ok' then raise exception '1051(a): degradar dio %', v; end if;
  if (select rol from public.app_user where id = c1) <> 'captura_cp' then raise exception '1051(a): el rol no cambió'; end if;
  select (select count(*) from public.mcp_oauth_token where user_id = c1) + (select count(*) from public.mcp_oauth_codigo where user_id = c1) into n;
  if n <> 0 then raise exception '1051(a): quedaron % filas MCP', n; end if;
  if (select count(*) from public.mcp_oauth_token where user_id = c3) <> 1 then raise exception '1051(a): tocó el token de otra persona'; end if;

  -- (c) revocación completa
  r := public.revocar_mcp_oauth_usuario(a, c3);
  if r <> 1 then raise exception '1051(c): revocó % tokens y esperaba 1', r; end if;
  select count(*) into n from public.mcp_oauth_codigo where user_id = c3 and usado_en is null;
  if n <> 0 then raise exception '1051(c): quedó un código sin canjear'; end if;
  select count(*) into n from public.mcp_oauth_codigo where user_id = c3 and usado_en is not null;
  if n <> 1 then raise exception '1051(c): se perdió el código ya usado'; end if;
end $$;
reset role;

-- (d) lo que ve cada quien con su JWT
grant select on table public.app_user to authenticated;
set local role authenticated;
do $$
declare u text; n int; mia int;
begin
  foreach u in array array['c2', 'c3', 'c4', 'c5'] loop
    perform set_config('request.jwt.claims', format('{"sub":"10510000-0000-4000-8000-0000000000%s","role":"authenticated"}', u), true);
    select count(*), count(*) filter (where id = ('10510000-0000-4000-8000-0000000000' || u)::uuid) into n, mia from public.app_user;
    if u = 'c5' and n <> 0 then raise exception '1052(d): una cuenta de baja ve % filas', n; end if;
    if u <> 'c5' and (n <> 1 or mia <> 1) then raise exception '1052(d): % ve % filas (propias %)', u, n, mia; end if;
  end loop;
end $$;
reset role;

-- (e) permisos
do $$
declare f text; q text;
begin
  foreach f in array array['public.equipo_cambiar_rol(uuid, uuid, text, text)', 'public.revocar_mcp_oauth_usuario(uuid, uuid)'] loop
    foreach q in array array['anon', 'authenticated'] loop
      if has_function_privilege(q, f, 'execute') then raise exception '1051(e): % ejecuta %', q, f; end if;
    end loop;
    if not has_function_privilege('service_role', f, 'execute') then raise exception '1051(e): service_role no ejecuta %', f; end if;
  end loop;
end $$;

rollback;
