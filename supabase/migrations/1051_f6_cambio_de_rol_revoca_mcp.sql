-- 1051 — CAMBIAR EL ROL REVOCA PRIMERO LAS CONEXIONES MCP (escaneo de seguridad 24-dic-2026, F6 / F11).
--
-- La 0271 ató `mcp_oauth_codigo` y `mcp_oauth_token` a la identidad completa (user_id, tenant_id, rol) de `app_user` con una llave foránea.
-- Efecto no previsto: mientras exista UNA fila MCP de la persona, aunque esté revocada, el UPDATE del rol falla (23503) y a quien conectó
-- un cliente MCP no se le puede bajar el rol desde el panel. Un token emitido con el rol anterior no debe sobrevivir al cambio, así que la
-- función borra las filas MCP de esa persona en esa flota en la MISMA transacción, antes del UPDATE. Con cualquier rechazo
-- ('ultimo_dueno', 'conflicto') no se borra nada.
--
-- Y `revocar_mcp_oauth_usuario` (0265) solo revocaba tokens: un código de autorización sin canjear seguía sirviendo y daba tokens nuevos
-- después de «cerrar sesiones» o de la baja. Ahora también borra los códigos sin usar; sigue devolviendo cuántos TOKENS revocó.
--
-- Compatible con el código desplegado: mismas firmas, mismos valores de retorno. Idempotente (create or replace). No toca datos al aplicarse.
-- REVERSA: volver a crear `equipo_cambiar_rol` con el cuerpo de la 0846 y `revocar_mcp_oauth_usuario` con el de la 0265.

create or replace function public.equipo_cambiar_rol(
  p_tenant uuid, p_usuario uuid, p_rol_actual text, p_rol_nuevo text
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_otros int;
begin
  -- Mismo candado por flota de la 0846 (lo comparte con equipo_desactivar_usuario).
  perform pg_advisory_xact_lock(hashtextextended('equipo:' || p_tenant::text, 0));

  if p_rol_actual = 'flota_admin' then
    select count(*) into v_otros
      from public.app_user
     where tenant_id = p_tenant and rol = 'flota_admin' and activo = true and id <> p_usuario;
    if v_otros = 0 then
      return 'ultimo_dueno';
    end if;
  end if;

  -- La fila se toma con candado ANTES de borrar: con otro rol o en otra flota se sale sin haber tocado nada, y un consentimiento MCP
  -- simultáneo (que por la llave foránea necesita esta misma fila) espera y después falla por el rol que ya cambió.
  perform 1 from public.app_user u
   where u.id = p_usuario and u.tenant_id = p_tenant and u.rol = p_rol_actual
     for update;
  if not found then
    return 'conflicto';
  end if;

  if p_rol_nuevo is distinct from p_rol_actual then
    delete from public.mcp_oauth_codigo c where c.user_id = p_usuario and c.tenant_id = p_tenant;
    delete from public.mcp_oauth_token k where k.user_id = p_usuario and k.tenant_id = p_tenant;
  end if;

  update public.app_user u
     set rol = p_rol_nuevo
   where u.id = p_usuario and u.tenant_id = p_tenant and u.rol = p_rol_actual;
  return 'ok';
end;
$$;
comment on function public.equipo_cambiar_rol(uuid, uuid, text, text) is
  '0846 + 1051: cambia el rol de alguien del equipo con el recuento del último dueño activo y el UPDATE condicional en la misma transacción, bajo un candado por flota. La 1051 borra antes sus códigos y tokens MCP de esa flota (la llave foránea de la 0271 impedía el cambio y un token con el rol anterior no debe sobrevivir). Devuelve ok | ultimo_dueno | conflicto.';
revoke all on function public.equipo_cambiar_rol(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.equipo_cambiar_rol(uuid, uuid, text, text) to service_role;

create or replace function public.revocar_mcp_oauth_usuario(
  p_tenant uuid,
  p_usuario uuid
) returns bigint
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  n bigint;
begin
  -- Los códigos primero: así un canje en curso no deja un token nuevo después de esta revocación.
  delete from public.mcp_oauth_codigo
   where tenant_id = p_tenant
     and user_id = p_usuario
     and usado_en is null;
  update public.mcp_oauth_token
     set revocado_en = now()
   where tenant_id = p_tenant
     and user_id = p_usuario
     and revocado_en is null;
  get diagnostics n = row_count;
  return n;
end;
$$;
comment on function public.revocar_mcp_oauth_usuario(uuid, uuid) is
  '0265 + 1051: revoca todos los tokens MCP activos de p_usuario en p_tenant y borra sus códigos de autorización sin canjear. Devuelve cuántos TOKENS revocó. La llaman la baja, el cierre de sesiones y Mi perfil.';
revoke all on function public.revocar_mcp_oauth_usuario(uuid, uuid) from public, anon, authenticated;
grant execute on function public.revocar_mcp_oauth_usuario(uuid, uuid) to service_role;
