-- ═══════════════════════════════════════════════════════════════════════════
-- 1053 — MCP: EMITIR Y REVOCAR SE EXCLUYEN (escaneo de seguridad 24-dic-2026, F106).
--
-- El canje del código y la rotación del refresco eran dos sentencias separadas desde la app (marcar usado, insertar el par). Una revocación
-- que caía en medio cortaba lo que ya existía y el par nacía después, vivo. La 1051 ya borra los códigos sin canjear; faltaba el hueco entre
-- las dos sentencias.
--
-- Ahora las dos emisiones son UNA función cada una y comparten con la revocación un candado por persona: o la emisión termina antes (y la
-- revocación corta también el par nuevo) o empieza después (y encuentra el código borrado o el refresco revocado). De paso, si el insert del
-- par falla se deshace todo: el código o el refresco siguen sirviendo para reintentar.
--
--   · `mcp_oauth_canjear_codigo` / `mcp_oauth_rotar_refresco`: 'ok' | 'reuso' | 'no_vigente' | 'no_valido'. Con 'reuso' y 'no_vigente' la
--     familia queda revocada. La forma de la petición (PKCE, redirect_uri, cliente) la verifica antes `lib/mcp/oauth.ts`.
--   · `revocar_accesos_mcp_usuario`: tokens y códigos sin canjear, con el conteo de los dos.
--   · `revocar_mcp_oauth_usuario` (0265/1051): misma firma y mismo valor de retorno; ahora delega en la anterior.
--
-- Orden de candados: persona (advisory) → app_user → cliente → fila MCP. `equipo_cambiar_rol` (1051) toma app_user → fila MCP: sin ciclo.
--
-- Compatible con el código desplegado (no cambia firmas existentes). No toca datos al aplicarse.
-- REVERSA: volver a crear `revocar_mcp_oauth_usuario` con el cuerpo de la 1051 y borrar las otras funciones de este archivo (con el código
--          anterior ya desplegado).
-- APLICACION DOBLE: idempotente (create or replace).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.mcp_oauth_candado_persona(p_usuario uuid) returns void
language sql
security invoker
set search_path = public, pg_temp
as $$
  select pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('mcp_oauth:' || p_usuario::text, 0));
$$;
comment on function public.mcp_oauth_candado_persona(uuid) is
  '1053: candado de transacción por persona que comparten la emisión y la revocación de tokens MCP.';
revoke all on function public.mcp_oauth_candado_persona(uuid) from public, anon, authenticated;
grant execute on function public.mcp_oauth_candado_persona(uuid) to service_role;

create or replace function public.mcp_oauth_canjear_codigo(
  p_codigo uuid,
  p_acceso_hash text,
  p_acceso_expira timestamptz,
  p_refresco_hash text,
  p_refresco_expira timestamptz
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.mcp_oauth_codigo%rowtype;
begin
  select * into c from public.mcp_oauth_codigo where id = p_codigo;
  if not found then
    return 'no_valido';
  end if;
  perform public.mcp_oauth_candado_persona(c.user_id);

  perform 1 from public.app_user u
   where u.id = c.user_id and u.tenant_id = c.tenant_id and u.rol = c.rol and u.activo
     for key share;
  if not found then
    return 'no_vigente';
  end if;
  perform 1 from public.mcp_oauth_cliente k where k.id = c.cliente_id and k.estado = 'aprobado' for share;
  if not found then
    return 'no_valido';
  end if;

  -- Relectura ya con los candados: la revocación pudo borrar el código mientras se esperaba.
  select * into c from public.mcp_oauth_codigo where id = p_codigo for update;
  if not found then
    return 'no_valido';
  end if;
  if c.usado_en is not null then
    update public.mcp_oauth_token set revocado_en = now() where familia = c.familia and revocado_en is null;
    return 'reuso';
  end if;
  if c.expira_en <= now() then
    return 'no_valido';
  end if;

  update public.mcp_oauth_codigo set usado_en = now() where id = c.id;
  insert into public.mcp_oauth_token (token_hash, tipo, cliente_id, user_id, user_email, tenant_id, rol, familia, expira_en) values
    (p_acceso_hash, 'acceso', c.cliente_id, c.user_id, c.user_email, c.tenant_id, c.rol, c.familia, p_acceso_expira),
    (p_refresco_hash, 'refresco', c.cliente_id, c.user_id, c.user_email, c.tenant_id, c.rol, c.familia, p_refresco_expira);
  return 'ok';
end;
$$;
comment on function public.mcp_oauth_canjear_codigo(uuid, text, timestamptz, text, timestamptz) is
  '1053: marca usado un código de autorización MCP y emite su par de tokens en una sola transacción, excluyéndose con la revocación. Devuelve ok | reuso (revoca la familia) | no_vigente | no_valido. PKCE, redirect_uri y cliente los verifica antes lib/mcp/oauth.ts.';
revoke all on function public.mcp_oauth_canjear_codigo(uuid, text, timestamptz, text, timestamptz) from public, anon, authenticated;
grant execute on function public.mcp_oauth_canjear_codigo(uuid, text, timestamptz, text, timestamptz) to service_role;

create or replace function public.mcp_oauth_rotar_refresco(
  p_token uuid,
  p_acceso_hash text,
  p_acceso_expira timestamptz,
  p_refresco_hash text,
  p_refresco_expira timestamptz
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r public.mcp_oauth_token%rowtype;
begin
  select * into r from public.mcp_oauth_token where id = p_token and tipo = 'refresco';
  if not found then
    return 'no_valido';
  end if;
  perform public.mcp_oauth_candado_persona(r.user_id);

  perform 1 from public.app_user u
   where u.id = r.user_id and u.tenant_id = r.tenant_id and u.rol = r.rol and u.activo
     for key share;
  if not found then
    update public.mcp_oauth_token set revocado_en = now() where familia = r.familia and revocado_en is null;
    return 'no_vigente';
  end if;
  perform 1 from public.mcp_oauth_cliente k where k.id = r.cliente_id and k.estado = 'aprobado' for share;
  if not found then
    return 'no_valido';
  end if;

  select * into r from public.mcp_oauth_token where id = p_token for update;
  if not found then
    return 'no_valido';
  end if;
  if r.revocado_en is not null then
    update public.mcp_oauth_token set revocado_en = now() where familia = r.familia and revocado_en is null;
    return 'reuso';
  end if;
  if r.expira_en <= now() then
    return 'no_valido';
  end if;

  update public.mcp_oauth_token set revocado_en = now() where id = r.id;
  insert into public.mcp_oauth_token (token_hash, tipo, cliente_id, user_id, user_email, tenant_id, rol, familia, expira_en) values
    (p_acceso_hash, 'acceso', r.cliente_id, r.user_id, r.user_email, r.tenant_id, r.rol, r.familia, p_acceso_expira),
    (p_refresco_hash, 'refresco', r.cliente_id, r.user_id, r.user_email, r.tenant_id, r.rol, r.familia, p_refresco_expira);
  return 'ok';
end;
$$;
comment on function public.mcp_oauth_rotar_refresco(uuid, text, timestamptz, text, timestamptz) is
  '1053: rota un refresco MCP (revoca el viejo y emite el par) en una sola transacción, excluyéndose con la revocación. Devuelve ok | reuso | no_vigente (los dos revocan la familia) | no_valido.';
revoke all on function public.mcp_oauth_rotar_refresco(uuid, text, timestamptz, text, timestamptz) from public, anon, authenticated;
grant execute on function public.mcp_oauth_rotar_refresco(uuid, text, timestamptz, text, timestamptz) to service_role;

create or replace function public.revocar_accesos_mcp_usuario(
  p_tenant uuid,
  p_usuario uuid
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  n_codigos bigint;
  n_tokens bigint;
begin
  perform public.mcp_oauth_candado_persona(p_usuario);
  delete from public.mcp_oauth_codigo
   where tenant_id = p_tenant and user_id = p_usuario and usado_en is null and expira_en <= now();
  delete from public.mcp_oauth_codigo
   where tenant_id = p_tenant and user_id = p_usuario and usado_en is null;
  get diagnostics n_codigos = row_count;
  update public.mcp_oauth_token
     set revocado_en = now()
   where tenant_id = p_tenant and user_id = p_usuario and revocado_en is null;
  get diagnostics n_tokens = row_count;
  return jsonb_build_object('tokens', n_tokens, 'codigos', n_codigos);
end;
$$;
comment on function public.revocar_accesos_mcp_usuario(uuid, uuid) is
  '1053: corta TODO el acceso MCP de una persona en una flota: borra sus códigos sin canjear y revoca sus tokens, bajo el mismo candado que la emisión. Devuelve {tokens, codigos}; `codigos` cuenta solo los que aún servían.';
revoke all on function public.revocar_accesos_mcp_usuario(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revocar_accesos_mcp_usuario(uuid, uuid) to service_role;

create or replace function public.revocar_mcp_oauth_usuario(
  p_tenant uuid,
  p_usuario uuid
) returns bigint
language sql
security invoker
set search_path = public, pg_temp
as $$
  select (public.revocar_accesos_mcp_usuario(p_tenant, p_usuario) ->> 'tokens')::bigint;
$$;
comment on function public.revocar_mcp_oauth_usuario(uuid, uuid) is
  '0265 + 1051 + 1053: revoca los tokens MCP activos de p_usuario en p_tenant y borra sus códigos sin canjear, bajo el candado de la emisión. Devuelve cuántos TOKENS revocó. La llaman la baja y el cierre de sesiones.';
revoke all on function public.revocar_mcp_oauth_usuario(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revocar_mcp_oauth_usuario(uuid, uuid) to service_role;
