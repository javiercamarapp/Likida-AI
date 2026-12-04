-- REVERSA: re-aplicar el `create or replace function public.ejecutar_arco_cancelacion_cuenta` de la 0902 (cuerpo y comentario exactos, comentados al final de este archivo). No hay datos que revertir: las llaves de API que una cancelación ARCO ya haya revocado NO se reactivan (la cuenta ya quedó seudonimizada y de baja: se emite una llave nueva).
-- ═══════════════════════════════════════════════════════════════════════════
-- 1035 — F34 (escaneo Claude Security, 2-dic-2026): LA CANCELACIÓN ARCO DE UNA CUENTA DE OFICINA REVOCA TAMBIÉN SUS LLAVES DE API.
--
-- HUECO. `ejecutar_arco_cancelacion_cuenta` (0442, candado 0849, última versión en la 0902) seudonimiza la cuenta (nombre, correo, teléfono,
-- avatar), la da de baja, revoca sus tokens MCP (`mcp_oauth_token`) y borra sus conversaciones, pero NO tocaba `tenant_api_key`. Una llave de API
-- no consulta a la cuenta que la emitió: `resolverLlave` solo mira `revocada_en` y la vigencia (`expira_en`). Así, una persona cuya cuenta ya se
-- canceló seguía con sus llaves vivas —quizá una `dinero`, que lee liquidaciones, pagos y exportes, o una `ingesta_liquidaciones`, que escribe
-- desgloses— en manos de quien las conociera. La aplicación ya revoca todas las llaves de quien se da de baja o deja de ser dueño
-- (`desactivarUsuario` y `cambiarRolUsuario` → `revocarLlavesDe`, F33); la vía ARCO es otra función SQL y quedaba fuera.
--
-- QUÉ HACE. Un `create or replace` de la MISMA función: el cuerpo de la 0902 copiado tal cual y UNA sentencia nueva, justo después de revocar
-- los tokens MCP,
--   update public.tenant_api_key set revocada_en = now() where tenant_id = p_tenant and creada_por = v_user and revocada_en is null;
-- y la constancia (`solicitud_arco.evidencia`) cuenta cuántas revocó en `llaves_api_revocadas`. Revoca TODAS las vivas de esa cuenta en esa
-- flota, de cualquier área. Una ya revocada conserva su fecha; las de otro dueño o de otra flota no se tocan; y como la sentencia va después de
-- los rechazos de la función (solicitud ajena o ya cerrada, único dueño activo, superadmin), una cancelación negada no revoca nada.
--
-- LO QUE NO CAMBIA (mismos atributos y permisos que la 0902). La función es INVOKER —no es security definer: la corre service_role a través
-- de `ejecutar_arco_cancelacion`—, con `set search_path = public, extensions, pg_catalog`; REVOKE a public/anon/authenticated y EXECUTE solo para
-- service_role. El texto de la resolución al titular tampoco cambia (su fundamento lo confirma el abogado de la empresa).
--
-- EFECTO OPERATIVO. Si la cuenta cancelada creó la llave que usa un TMS (p. ej. la de ingesta del piloto), esa integración deja de autenticar:
-- otro dueño debe emitir una llave nueva ANTES de cancelar a quien la emitió. Es el mismo trato que ya recibe la baja desde el panel.
-- ADITIVA E IDEMPOTENTE (create or replace). NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.ejecutar_arco_cancelacion_cuenta(p_tenant uuid, p_solicitud uuid)
returns jsonb
language plpgsql
set search_path = public, extensions, pg_catalog
as $$
declare
  v_user uuid;
  v_tipo text;
  v_estado text;
  v_rol text;
  v_activo boolean;
  v_telefono text;
  v_otros_duenos int;
  ev jsonb := '{}'::jsonb;
  n int;
  seudonimo text;
begin
  select titular_user_id, tipo, estado into v_user, v_tipo, v_estado
    from solicitud_arco where id = p_solicitud and tenant_id = p_tenant;

  if v_user is null then
    return jsonb_build_object('ok', false, 'motivo', 'solicitud sin titular de cuenta o de otra flota');
  end if;
  if v_tipo <> 'cancelacion' then
    return jsonb_build_object('ok', false, 'motivo', 'esta función solo ejecuta solicitudes de cancelación');
  end if;
  if v_estado in ('resuelta', 'improcedente') then
    return jsonb_build_object('ok', false, 'motivo', 'ya estaba cerrada');
  end if;

  -- 0849 (auditoría adversarial 21-oct-2026, HALLAZGO ALTO confirmado): el
  -- MISMO candado por flota que usan equipo_cambiar_rol/equipo_desactivar_usuario
  -- (0846), tomado ANTES de leer rol/activo del titular — así toda la decisión
  -- de abajo (¿es el último dueño activo?, UPDATE) corre serializada contra
  -- cualquier otra llamada concurrente que compita por el mismo invariante
  -- para la MISMA flota, sea otra cancelación ARCO, un cambio de rol o una
  -- baja desde /dashboard/usuarios o /admin.
  perform pg_advisory_xact_lock(hashtextextended('equipo:' || p_tenant::text, 0));

  select rol, activo, telefono into v_rol, v_activo, v_telefono
    from app_user where id = v_user and tenant_id = p_tenant;
  if not found then
    return jsonb_build_object('ok', false, 'motivo', 'la cuenta del titular no existe en esta flota');
  end if;
  if v_rol = 'superadmin' then
    return jsonb_build_object('ok', false, 'motivo', 'una cuenta de plataforma no se cancela por esta vía');
  end if;

  -- No dejar la flota sin dueño: si es el único flota_admin activo, un humano
  -- nombra a otro antes (mismo criterio que desactivarUsuario). El recuento
  -- ahora corre DENTRO del candado de arriba: una llamada concurrente para la
  -- MISMA flota espera a que esta transacción confirme o aborte antes de
  -- recontar, así que ve el estado YA actualizado, nunca el viejo.
  if v_rol = 'flota_admin' and v_activo then
    select count(*) into v_otros_duenos from app_user
     where tenant_id = p_tenant and rol = 'flota_admin' and activo and id <> v_user;
    if v_otros_duenos = 0 then
      return jsonb_build_object('ok', false, 'motivo', 'es el único dueño activo de la flota: nombra a otro dueño antes de cancelar esta cuenta');
    end if;
  end if;

  seudonimo := 'Usuario ' || upper(substr(encode(digest(v_user::text, 'sha256'), 'hex'), 1, 6));

  ev := ev || jsonb_build_object(
    'titular', 'cuenta_de_oficina',
    'evidencia_fiscal_retenida', true, 'fundamento_retencion', 'CFF art. 30',
    'bitacora_auditoria_conservada', true,
    -- A37-L-03: estos correos se CONGELARON a propósito como firma/prueba (quién cerró, registró,
    -- anuló o declaró un asiento; quién revisó una liquidación). La cuenta se seudonimiza pero esos
    -- campos NO se reescriben; la constancia lo dice en vez de afirmar que no hay ligadura.
    'correos_congelados_retenidos', true,
    'correos_congelados_en', jsonb_build_array('jornada_dia.cerrado_por_email', 'jornada_asiento.registrado_por_email / anulado_por_email', 'jornada_politica.declarada_por_email', 'liquidacion.revisada_por_email'));

  delete from wa_conversacion c
   where c.tenant_id = p_tenant
     and v_telefono is not null
     and telefono_normalizado(c.telefono) = telefono_normalizado(v_telefono);
  get diagnostics n = row_count; ev := ev || jsonb_build_object('wa_conversacion', n);

  delete from envio_mensaje e
   where e.tenant_id = p_tenant
     and v_telefono is not null
     and telefono_normalizado(e.telefono) = telefono_normalizado(v_telefono);
  get diagnostics n = row_count; ev := ev || jsonb_build_object('envio_mensaje', n);

  -- Chat con el analista y copiloto: el texto lo escribió la persona (cascada a *_mensaje).
  delete from chat_conversacion where tenant_id = p_tenant and user_id = v_user;
  get diagnostics n = row_count; ev := ev || jsonb_build_object('chat_conversacion', n);

  delete from copiloto_conversacion where user_id = v_user;
  get diagnostics n = row_count; ev := ev || jsonb_build_object('copiloto_conversacion', n);

  update mcp_oauth_token set revocado_en = now()
   where tenant_id = p_tenant and user_id = v_user and revocado_en is null;
  get diagnostics n = row_count; ev := ev || jsonb_build_object('mcp_tokens_revocados', n);

  -- 1035 (F34, escaneo Claude Security 2-dic-2026): las llaves de API que esta cuenta CREÓ (`tenant_api_key.creada_por`) sobrevivían a su
  -- cancelación: la cuenta se seudonimiza y se da de baja, pero `resolverLlave` solo mira `revocada_en` y la vigencia, nunca a la cuenta
  -- que la emitió, así que una `dinero` (lee liquidaciones, pagos y exportes) o una `ingesta_liquidaciones` (escribe desgloses) seguían
  -- abiertas en manos de quien las conociera. Se revocan TODAS las vivas de esa cuenta en ESTA flota, de cualquier área, igual que la baja
  -- y la degradación de dueño en la aplicación (`revocarLlavesDe`, F33). Una ya revocada conserva su fecha (el renglón queda para la
  -- auditoría), las de otro dueño o de otra flota no se tocan, y va DESPUÉS de los rechazos de arriba: una cancelación negada (solicitud
  -- ajena o ya cerrada, único dueño activo, superadmin) no revoca nada.
  update public.tenant_api_key set revocada_en = now()
   where tenant_id = p_tenant and creada_por = v_user and revocada_en is null;
  get diagnostics n = row_count; ev := ev || jsonb_build_object('llaves_api_revocadas', n);

  update app_user
     set nombre = seudonimo,
         email = 'cancelado-' || substr(encode(digest(v_user::text || 'mail', 'sha256'), 'hex'), 1, 16) || '@arco.invalid',
         telefono = null,
         avatar_url = null,
         activo = false,
         desactivado_en = coalesce(desactivado_en, now())
   where id = v_user and tenant_id = p_tenant;
  get diagnostics n = row_count; ev := ev || jsonb_build_object('cuenta_anonimizada_y_dada_de_baja', n);

  update solicitud_arco
     set estado = 'resuelta', resuelta_en = now(), ejecutada_en = now(), evidencia = ev,
         resolucion = coalesce(resolucion, 'Se sustituyeron tu nombre y tu correo de cuenta, se quitó tu teléfono y tu foto, se dio de baja tu acceso y se eliminaron tus conversaciones de WhatsApp, del analista y del copiloto. Se conservan la bitácora de auditoría (el registro de quién hizo qué en la plataforma), la documentación fiscal de la flota (CFF art. 30) y el correo con el que firmaste o revisaste asientos de jornada y liquidaciones, que se congela a propósito como prueba de quién los firmó; el fundamento y el plazo de esa conservación los confirma el abogado de la empresa.')
   where id = p_solicitud and tenant_id = p_tenant;

  return jsonb_build_object('ok', true, 'evidencia', ev, 'seudonimo', seudonimo, 'user_id', v_user);
end;
$$;

comment on function public.ejecutar_arco_cancelacion_cuenta(uuid, uuid) is
  '0442 + 0849 + 0902 (A37-L-03) + 1035 (F34): cancelación ARCO de una CUENTA DE OFICINA. Mismo candado por flota que 0846/0849. Seudonimiza nombre y correo, quita teléfono/avatar, da de baja, revoca MCP y las llaves de API que la cuenta creó (tenant_api_key.creada_por, de cualquier área), borra conversaciones. Los correos congelados como firma (jornada, revisión de liquidaciones) se CONSERVAN y la constancia lo declara. NO borra el login de Auth. Se niega con el único dueño activo y con superadmin.';

revoke all on function public.ejecutar_arco_cancelacion_cuenta(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ejecutar_arco_cancelacion_cuenta(uuid, uuid) to service_role;

commit;

-- ═══════════════════════════════════════════════════════════════════════════
-- REVERSA EXACTA — definición vigente ANTES de la 1035 (la de la 0902). Para volver, descomentar y correr dentro de una transacción
-- (los permisos no cambian: `create or replace` los conserva, pero se repiten por si la función se hubiera recreado):
--
--   create or replace function public.ejecutar_arco_cancelacion_cuenta(p_tenant uuid, p_solicitud uuid)
--   returns jsonb
--   language plpgsql
--   set search_path = public, extensions, pg_catalog
--   as $$
--   declare
--     v_user uuid;
--     v_tipo text;
--     v_estado text;
--     v_rol text;
--     v_activo boolean;
--     v_telefono text;
--     v_otros_duenos int;
--     ev jsonb := '{}'::jsonb;
--     n int;
--     seudonimo text;
--   begin
--     select titular_user_id, tipo, estado into v_user, v_tipo, v_estado
--       from solicitud_arco where id = p_solicitud and tenant_id = p_tenant;
--
--     if v_user is null then
--       return jsonb_build_object('ok', false, 'motivo', 'solicitud sin titular de cuenta o de otra flota');
--     end if;
--     if v_tipo <> 'cancelacion' then
--       return jsonb_build_object('ok', false, 'motivo', 'esta función solo ejecuta solicitudes de cancelación');
--     end if;
--     if v_estado in ('resuelta', 'improcedente') then
--       return jsonb_build_object('ok', false, 'motivo', 'ya estaba cerrada');
--     end if;
--
--     -- 0849 (auditoría adversarial 21-oct-2026, HALLAZGO ALTO confirmado): el
--     -- MISMO candado por flota que usan equipo_cambiar_rol/equipo_desactivar_usuario
--     -- (0846), tomado ANTES de leer rol/activo del titular — así toda la decisión
--     -- de abajo (¿es el último dueño activo?, UPDATE) corre serializada contra
--     -- cualquier otra llamada concurrente que compita por el mismo invariante
--     -- para la MISMA flota, sea otra cancelación ARCO, un cambio de rol o una
--     -- baja desde /dashboard/usuarios o /admin.
--     perform pg_advisory_xact_lock(hashtextextended('equipo:' || p_tenant::text, 0));
--
--     select rol, activo, telefono into v_rol, v_activo, v_telefono
--       from app_user where id = v_user and tenant_id = p_tenant;
--     if not found then
--       return jsonb_build_object('ok', false, 'motivo', 'la cuenta del titular no existe en esta flota');
--     end if;
--     if v_rol = 'superadmin' then
--       return jsonb_build_object('ok', false, 'motivo', 'una cuenta de plataforma no se cancela por esta vía');
--     end if;
--
--     -- No dejar la flota sin dueño: si es el único flota_admin activo, un humano
--     -- nombra a otro antes (mismo criterio que desactivarUsuario). El recuento
--     -- ahora corre DENTRO del candado de arriba: una llamada concurrente para la
--     -- MISMA flota espera a que esta transacción confirme o aborte antes de
--     -- recontar, así que ve el estado YA actualizado, nunca el viejo.
--     if v_rol = 'flota_admin' and v_activo then
--       select count(*) into v_otros_duenos from app_user
--        where tenant_id = p_tenant and rol = 'flota_admin' and activo and id <> v_user;
--       if v_otros_duenos = 0 then
--         return jsonb_build_object('ok', false, 'motivo', 'es el único dueño activo de la flota: nombra a otro dueño antes de cancelar esta cuenta');
--       end if;
--     end if;
--
--     seudonimo := 'Usuario ' || upper(substr(encode(digest(v_user::text, 'sha256'), 'hex'), 1, 6));
--
--     ev := ev || jsonb_build_object(
--       'titular', 'cuenta_de_oficina',
--       'evidencia_fiscal_retenida', true, 'fundamento_retencion', 'CFF art. 30',
--       'bitacora_auditoria_conservada', true,
--       -- A37-L-03: estos correos se CONGELARON a propósito como firma/prueba (quién cerró, registró,
--       -- anuló o declaró un asiento; quién revisó una liquidación). La cuenta se seudonimiza pero esos
--       -- campos NO se reescriben; la constancia lo dice en vez de afirmar que no hay ligadura.
--       'correos_congelados_retenidos', true,
--       'correos_congelados_en', jsonb_build_array('jornada_dia.cerrado_por_email', 'jornada_asiento.registrado_por_email / anulado_por_email', 'jornada_politica.declarada_por_email', 'liquidacion.revisada_por_email'));
--
--     delete from wa_conversacion c
--      where c.tenant_id = p_tenant
--        and v_telefono is not null
--        and telefono_normalizado(c.telefono) = telefono_normalizado(v_telefono);
--     get diagnostics n = row_count; ev := ev || jsonb_build_object('wa_conversacion', n);
--
--     delete from envio_mensaje e
--      where e.tenant_id = p_tenant
--        and v_telefono is not null
--        and telefono_normalizado(e.telefono) = telefono_normalizado(v_telefono);
--     get diagnostics n = row_count; ev := ev || jsonb_build_object('envio_mensaje', n);
--
--     -- Chat con el analista y copiloto: el texto lo escribió la persona (cascada a *_mensaje).
--     delete from chat_conversacion where tenant_id = p_tenant and user_id = v_user;
--     get diagnostics n = row_count; ev := ev || jsonb_build_object('chat_conversacion', n);
--
--     delete from copiloto_conversacion where user_id = v_user;
--     get diagnostics n = row_count; ev := ev || jsonb_build_object('copiloto_conversacion', n);
--
--     update mcp_oauth_token set revocado_en = now()
--      where tenant_id = p_tenant and user_id = v_user and revocado_en is null;
--     get diagnostics n = row_count; ev := ev || jsonb_build_object('mcp_tokens_revocados', n);
--
--     update app_user
--        set nombre = seudonimo,
--            email = 'cancelado-' || substr(encode(digest(v_user::text || 'mail', 'sha256'), 'hex'), 1, 16) || '@arco.invalid',
--            telefono = null,
--            avatar_url = null,
--            activo = false,
--            desactivado_en = coalesce(desactivado_en, now())
--      where id = v_user and tenant_id = p_tenant;
--     get diagnostics n = row_count; ev := ev || jsonb_build_object('cuenta_anonimizada_y_dada_de_baja', n);
--
--     update solicitud_arco
--        set estado = 'resuelta', resuelta_en = now(), ejecutada_en = now(), evidencia = ev,
--            resolucion = coalesce(resolucion, 'Se sustituyeron tu nombre y tu correo de cuenta, se quitó tu teléfono y tu foto, se dio de baja tu acceso y se eliminaron tus conversaciones de WhatsApp, del analista y del copiloto. Se conservan la bitácora de auditoría (el registro de quién hizo qué en la plataforma), la documentación fiscal de la flota (CFF art. 30) y el correo con el que firmaste o revisaste asientos de jornada y liquidaciones, que se congela a propósito como prueba de quién los firmó; el fundamento y el plazo de esa conservación los confirma el abogado de la empresa.')
--      where id = p_solicitud and tenant_id = p_tenant;
--
--     return jsonb_build_object('ok', true, 'evidencia', ev, 'seudonimo', seudonimo, 'user_id', v_user);
--   end;
--   $$;
--
--   comment on function public.ejecutar_arco_cancelacion_cuenta(uuid, uuid) is
--     '0442 + 0849 + 0902 (A37-L-03): cancelación ARCO de una CUENTA DE OFICINA. Mismo candado por flota que 0846/0849. Seudonimiza nombre y correo, quita teléfono/avatar, da de baja, revoca MCP, borra conversaciones. Los correos congelados como firma (jornada, revisión de liquidaciones) se CONSERVAN y la constancia lo declara. NO borra el login de Auth. Se niega con el único dueño activo y con superadmin.';
--
--   revoke all on function public.ejecutar_arco_cancelacion_cuenta(uuid, uuid) from public, anon, authenticated;
--   grant execute on function public.ejecutar_arco_cancelacion_cuenta(uuid, uuid) to service_role;
-- ═══════════════════════════════════════════════════════════════════════════
