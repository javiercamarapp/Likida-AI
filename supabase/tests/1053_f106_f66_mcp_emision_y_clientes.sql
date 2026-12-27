\set ON_ERROR_STOP on
-- 1053 y 1054 — emisión y revocación MCP atómicas, y clientes aprobados por la regla vieja (escaneo 24-dic-2026: F106, F66).
-- Contra Postgres real, con datos sintéticos y rollback:
--   (a) canje: emite el par una vez; el segundo intento es 'reuso' y revoca la familia;
--   (b) rotación: revoca el viejo y emite; repetir el viejo es 'reuso'; con la cuenta de baja es 'no_vigente' y tumba la familia;
--   (c) después de `revocar_accesos_mcp_usuario` ni el código pendiente ni el refresco emiten nada;
--   (d) si el insert del par falla, el código sigue sin usar;
--   (e) la revocación espera a la emisión en curso (mismo candado por persona);
--   (f) la 1054 solo devuelve a revisión lo aprobado sin decisión humana que no cumple la regla exacta; aplicarla dos veces no cambia nada;
--   (g) permisos.
begin;

insert into public.tenant (id, nombre) values ('10530000-0000-4000-8000-0000000000a1', 'Flota 1053');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10530000-0000-4000-8000-0000000000c1', '10530000-0000-4000-8000-0000000000a1', 'u1-1053@test.invalid', 'contador', true),
  ('10530000-0000-4000-8000-0000000000c2', '10530000-0000-4000-8000-0000000000a1', 'u2-1053@test.invalid', 'encargado', true);
insert into public.mcp_oauth_cliente (id, nombre, redirect_uris, estado, estado_por) values
  ('10530000-0000-4000-8000-0000000000e1', 'Oficial', '["https://claude.ai/api/mcp/auth_callback"]', 'aprobado', null),
  ('10530000-0000-4000-8000-0000000000e2', 'Local', '["http://localhost:33418/callback"]', 'aprobado', null),
  ('10530000-0000-4000-8000-0000000000e3', 'Otra ruta', '["https://chatgpt.com/otra/ruta"]', 'aprobado', null),
  ('10530000-0000-4000-8000-0000000000e4', 'Mezclado', '["https://claude.ai/api/mcp/auth_callback", "https://openai.com/x"]', 'aprobado', null),
  ('10530000-0000-4000-8000-0000000000e5', 'A mano', '["https://ejemplo.test/cb"]', 'aprobado', '10530000-0000-4000-8000-0000000000c1');

create function pg_temp.h(p text) returns text language sql as $f$ select md5(p) || md5(p || 'x') $f$;
create function pg_temp.cod(p_id text, p_u text, p_rol text) returns void language sql as $f$
  insert into public.mcp_oauth_codigo (id, codigo_hash, cliente_id, user_id, tenant_id, rol, redirect_uri, code_challenge, familia, expira_en)
  values (p_id::uuid, pg_temp.h(p_id), '10530000-0000-4000-8000-0000000000e1', p_u::uuid, '10530000-0000-4000-8000-0000000000a1', p_rol,
          'https://claude.ai/api/mcp/auth_callback', repeat('a', 43), gen_random_uuid(), now() + interval '5 minutes');
$f$;
select pg_temp.cod('10530000-0000-4000-8000-0000000000f1', '10530000-0000-4000-8000-0000000000c1', 'contador'),
       pg_temp.cod('10530000-0000-4000-8000-0000000000f2', '10530000-0000-4000-8000-0000000000c1', 'contador'),
       pg_temp.cod('10530000-0000-4000-8000-0000000000f3', '10530000-0000-4000-8000-0000000000c1', 'contador'),
       pg_temp.cod('10530000-0000-4000-8000-0000000000f4', '10530000-0000-4000-8000-0000000000c2', 'encargado');
insert into public.mcp_oauth_token (token_hash, tipo, cliente_id, user_id, tenant_id, rol, familia, expira_en)
select pg_temp.h('t-' || e), 'refresco', ('10530000-0000-4000-8000-0000000000' || e)::uuid, '10530000-0000-4000-8000-0000000000c2',
       '10530000-0000-4000-8000-0000000000a1', 'encargado', gen_random_uuid(), now() + interval '1 day'
  from unnest(array['e1', 'e2', 'e3', 'e4', 'e5']) e;

set local role service_role;
do $$
declare
  v text; n int; j jsonb; r1 uuid; r2 uuid; fam uuid;
  a constant uuid := '10530000-0000-4000-8000-0000000000a1'; c1 constant uuid := '10530000-0000-4000-8000-0000000000c1';
  f1 constant uuid := '10530000-0000-4000-8000-0000000000f1'; f2 constant uuid := '10530000-0000-4000-8000-0000000000f2';
  f3 constant uuid := '10530000-0000-4000-8000-0000000000f3';
  d1 constant timestamptz := now() + interval '8 hours'; d2 constant timestamptz := now() + interval '60 days';
begin
  -- (a)
  v := public.mcp_oauth_canjear_codigo(f1, pg_temp.h('a1'), d1, pg_temp.h('r1'), d2);
  if v <> 'ok' then raise exception '1053(a): el canje dio %', v; end if;
  select familia into fam from public.mcp_oauth_codigo where id = f1;
  select count(*) into n from public.mcp_oauth_token where familia = fam and revocado_en is null;
  if n <> 2 then raise exception '1053(a): emitió % tokens', n; end if;
  -- (b)
  select id into r1 from public.mcp_oauth_token where token_hash = pg_temp.h('r1');
  v := public.mcp_oauth_rotar_refresco(r1, pg_temp.h('a2'), d1, pg_temp.h('r2'), d2);
  if v <> 'ok' then raise exception '1053(b): la rotación dio %', v; end if;
  if (select revocado_en from public.mcp_oauth_token where id = r1) is null then raise exception '1053(b): el refresco viejo sigue vivo'; end if;
  v := public.mcp_oauth_rotar_refresco(r1, pg_temp.h('a3'), d1, pg_temp.h('r3'), d2);
  if v <> 'reuso' then raise exception '1053(b): repetir el viejo dio %', v; end if;
  select count(*) into n from public.mcp_oauth_token where familia = fam and revocado_en is null;
  if n <> 0 then raise exception '1053(b): el reuso dejó % tokens vivos', n; end if;
  v := public.mcp_oauth_canjear_codigo(f1, pg_temp.h('a4'), d1, pg_temp.h('r4'), d2);
  if v <> 'reuso' then raise exception '1053(a): el segundo canje dio %', v; end if;
  -- (d) hash repetido: el insert falla y el código sigue sin usar
  begin
    v := public.mcp_oauth_canjear_codigo(f2, pg_temp.h('a1'), d1, pg_temp.h('r5'), d2);
    raise exception '1053(d): esperaba un fallo y dio %', v;
  exception when unique_violation then null;
  end;
  if (select usado_en from public.mcp_oauth_codigo where id = f2) is not null then raise exception '1053(d): el código quedó quemado'; end if;
  -- (c)
  v := public.mcp_oauth_canjear_codigo(f2, pg_temp.h('a6'), d1, pg_temp.h('r6'), d2);
  if v <> 'ok' then raise exception '1053(c): el canje dio %', v; end if;
  select id into r2 from public.mcp_oauth_token where token_hash = pg_temp.h('r6');
  j := public.revocar_accesos_mcp_usuario(a, c1);
  if (j ->> 'tokens')::int <> 2 or (j ->> 'codigos')::int <> 1 then raise exception '1053(c): revocó %', j; end if;
  v := public.mcp_oauth_canjear_codigo(f3, pg_temp.h('a7'), d1, pg_temp.h('r7'), d2);
  if v <> 'no_valido' then raise exception '1053(c): el código pendiente dio %', v; end if;
  v := public.mcp_oauth_rotar_refresco(r2, pg_temp.h('a8'), d1, pg_temp.h('r8'), d2);
  if v <> 'reuso' then raise exception '1053(c): el refresco cortado dio %', v; end if;
  select count(*) into n from public.mcp_oauth_token where user_id = c1 and revocado_en is null;
  if n <> 0 then raise exception '1053(c): quedaron % tokens vivos', n; end if;
  if public.revocar_mcp_oauth_usuario(a, c1) <> 0 then raise exception '1053(c): la firma anterior contó de más'; end if;
end $$;
reset role;

-- (e) el candado de la persona lo tiene esta transacción después de emitir
do $$
begin
  if not exists (
    select 1 from pg_locks l
     where l.locktype = 'advisory' and l.pid = pg_backend_pid() and l.granted
       and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('mcp_oauth:10530000-0000-4000-8000-0000000000c1', 0)
  ) then raise exception '1053(e): la emisión no tomó el candado de la persona'; end if;
end $$;

-- (b) cuenta de baja
update public.app_user set activo = false, desactivado_en = now() where id = '10530000-0000-4000-8000-0000000000c2';
do $$
declare v text; t uuid;
begin
  select id into t from public.mcp_oauth_token where token_hash = pg_temp.h('t-e1');
  v := public.mcp_oauth_rotar_refresco(t, pg_temp.h('b1'), now() + interval '1 hour', pg_temp.h('b2'), now() + interval '1 day');
  if v <> 'no_vigente' then raise exception '1053(b): la cuenta de baja dio %', v; end if;
  if (select revocado_en from public.mcp_oauth_token where id = t) is null then raise exception '1053(b): la familia de la baja sigue viva'; end if;
  v := public.mcp_oauth_canjear_codigo('10530000-0000-4000-8000-0000000000f4', pg_temp.h('b3'), now() + interval '1 hour', pg_temp.h('b4'), now() + interval '1 day');
  if v <> 'no_vigente' then raise exception '1053(b): el código de la baja dio %', v; end if;
end $$;

-- (f)
\ir ../migrations/1054_f66_mcp_clientes_regla_exacta.sql
\ir ../migrations/1054_f66_mcp_clientes_regla_exacta.sql
do $$
declare estados text; n int;
begin
  select string_agg(right(id::text, 2) || '=' || estado, ',' order by id) into estados
    from public.mcp_oauth_cliente where id::text like '10530000-%';
  if estados <> 'e1=aprobado,e2=aprobado,e3=pendiente,e4=pendiente,e5=aprobado' then raise exception '1054(f): %', estados; end if;
  select count(*) into n from public.mcp_oauth_token
   where token_hash in (pg_temp.h('t-e3'), pg_temp.h('t-e4')) and revocado_en is null;
  if n <> 0 then raise exception '1054(f): % tokens de clientes devueltos siguen vivos', n; end if;
  select count(*) into n from public.mcp_oauth_token
   where token_hash in (pg_temp.h('t-e2'), pg_temp.h('t-e5')) and revocado_en is null;
  if n <> 2 then raise exception '1054(f): tocó tokens de clientes que siguen aprobados'; end if;
end $$;

-- (g)
do $$
declare f text; q text;
begin
  foreach f in array array[
    'public.mcp_oauth_candado_persona(uuid)', 'public.revocar_accesos_mcp_usuario(uuid, uuid)', 'public.revocar_mcp_oauth_usuario(uuid, uuid)',
    'public.mcp_oauth_canjear_codigo(uuid, text, timestamptz, text, timestamptz)',
    'public.mcp_oauth_rotar_refresco(uuid, text, timestamptz, text, timestamptz)'
  ] loop
    foreach q in array array['anon', 'authenticated'] loop
      if has_function_privilege(q, f, 'execute') then raise exception '1053(g): % ejecuta %', q, f; end if;
    end loop;
    if not has_function_privilege('service_role', f, 'execute') then raise exception '1053(g): service_role no ejecuta %', f; end if;
  end loop;
end $$;

rollback;
