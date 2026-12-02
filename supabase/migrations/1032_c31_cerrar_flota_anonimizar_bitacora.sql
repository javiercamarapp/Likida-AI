-- REVERSA (vuelve al disparador de la 1023 sin la excepción; la 1023 debe seguir aplicada):
--   drop function if exists public.cerrar_flota(uuid, date, boolean);
--   drop function if exists public.anonimizar_bitacora_flota(uuid);
--   -- y re-aplicar `create or replace function public.bitacora_auditoria_solo_agregar()` de la 1023.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1032 — CERRAR UNA FLOTA: ANONIMIZAR EL `detalle` DE LA BITÁCORA, SOLO EN ESE FLUJO (re-auditoría 1-dic-2026, C31 / R8).
--
-- La 1023 dejó `bitacora_auditoria` de solo agregar: ni service_role reescribe una fila antes de 365 días. Pero cerrar una flota (los
-- términos §6 y §15, docs/legal/CIERRE-FLOTA.md) obliga a anonimizar lo personal que haya quedado en `detalle`. Esta migración abre
-- UNA excepción, acotada y auditada, en el disparador:
--   · el UPDATE pasa solo si la transacción fijó `likida.cerrando_flota = '<id de la flota de la fila>'` (lo hace únicamente
--     `anonimizar_bitacora_flota`, que lo limpia al terminar), la fila es de ESA flota, el ÚNICO cambio es `detalle` y el valor nuevo
--     es exactamente {"anonimizado": true, "motivo": "cierre_flota"}. No permite reescribir acción, actor, entidad ni fecha, ni
--     tocar otra flota, ni poner un detalle distinto. DELETE y TRUNCATE siguen exactamente como en la 1023;
--   · cada anonimización deja una fila nueva `tenant.cierre_flota.bitacora_anonimizada` con la cuenta de filas (sin datos personales).
-- Como el freno 1019 y la 1023, no es un control contra quien tenga service_role y quiera soltar el disparador (un DROP TRIGGER es un
-- cambio de esquema visible): es una barrera contra el error y deja rastro.
--
-- `cerrar_flota(tenant, fecha_corte, simular := true)`: por omisión SOLO SIMULA y cuenta lo que hay de esa flota (paso 6 del
-- procedimiento). Con `simular := false` hace únicamente lo seguro y acotado: apaga su canal de correo de liquidaciones,
-- anonimiza el `detalle` de su bitácora y deja la constancia. NO borra operadores, contactos, conversaciones, GPS ni nada fiscal:
-- ese paso 5 exige revisar el modelo de datos tabla por tabla (lo fiscal se conserva 5 años, CFF art. 30) y sigue siendo manual
-- (docs/legal/CIERRE-FLOTA.md). Solo service_role.
-- ADITIVA E IDEMPOTENTE. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md; requiere la 1023).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.bitacora_auditoria_solo_agregar()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception using errcode = 'P0001',
      message = 'bitacora_auditoria es de solo agregar: no se vacía (1023, C19)';
  end if;
  if tg_op = 'DELETE' then
    if old.ocurrio_en < now() - interval '365 days' then
      return old;
    end if;
    raise exception using errcode = 'P0001',
      message = format('bitacora_auditoria es de solo agregar: la fila %s tiene menos de 365 días y no se borra (1023, C19)', old.id);
  end if;
  -- 1032 (C31): única excepción de contenido: anonimizar `detalle` al cerrar la flota (ver la cabecera de la migración).
  if old.tenant_id is not null
     and current_setting('likida.cerrando_flota', true) = old.tenant_id::text
     and new.detalle = jsonb_build_object('anonimizado', true, 'motivo', 'cierre_flota')
     and (to_jsonb(new) - 'detalle') = (to_jsonb(old) - 'detalle') then
    return new;
  end if;
  -- UPDATE: solo el desligue de las FKs `on delete set null` (tenant_id / actor_id a NULL), con lo demás idéntico.
  if (to_jsonb(new) - 'tenant_id' - 'actor_id') = (to_jsonb(old) - 'tenant_id' - 'actor_id')
     and (new.tenant_id is not distinct from old.tenant_id or new.tenant_id is null)
     and (new.actor_id is not distinct from old.actor_id or new.actor_id is null) then
    return new;
  end if;
  raise exception using errcode = 'P0001',
    message = format('bitacora_auditoria es de solo agregar: la fila %s no se reescribe (1023, C19)', old.id),
    hint = 'Una corrección se anota como una fila nueva que referencia a la anterior.';
end;
$$;

create or replace function public.anonimizar_bitacora_flota(p_tenant uuid)
returns bigint
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare n bigint;
begin
  if p_tenant is null or not exists (select 1 from public.tenant t where t.id = p_tenant) then
    raise exception using errcode = '22023', message = 'anonimizar_bitacora_flota: la flota no existe';
  end if;
  perform set_config('likida.cerrando_flota', p_tenant::text, true);
  update public.bitacora_auditoria b
     set detalle = jsonb_build_object('anonimizado', true, 'motivo', 'cierre_flota')
   where b.tenant_id = p_tenant
     and b.detalle is not null
     and b.accion not like 'tenant.cierre_flota.%'   -- la constancia del propio cierre (solo conteos) no se anonimiza
     and b.detalle is distinct from jsonb_build_object('anonimizado', true, 'motivo', 'cierre_flota');
  get diagnostics n = row_count;
  -- La excepción no sobrevive a esta llamada, aunque la transacción siga abierta.
  perform set_config('likida.cerrando_flota', '', true);
  insert into public.bitacora_auditoria (tenant_id, actor_id, accion, entidad, entidad_id, detalle)
    values (p_tenant, null, 'tenant.cierre_flota.bitacora_anonimizada', 'tenant', p_tenant::text, jsonb_build_object('filas', n));
  return n;
end $$;

create or replace function public.cerrar_flota(p_tenant uuid, p_fecha_corte date, p_simular boolean default true)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_tablas jsonb := '{}'::jsonb;
  v_bitacora bigint;
  v_correo bigint := 0;
  r record; n bigint;
begin
  if p_tenant is null or not exists (select 1 from public.tenant t where t.id = p_tenant) then
    raise exception using errcode = '22023', message = 'cerrar_flota: la flota no existe';
  end if;
  if p_fecha_corte is null or p_fecha_corte > current_date then
    raise exception using errcode = '22023', message = 'cerrar_flota: la fecha de corte es obligatoria y no puede ser futura';
  end if;
  if p_simular is null then
    raise exception using errcode = '22023', message = 'cerrar_flota: indica explícitamente si es simulación';
  end if;

  if not p_simular then
    update public.liquidacion_correo_config set activa = false where tenant_id = p_tenant and activa;
    get diagnostics v_correo = row_count;
    v_bitacora := public.anonimizar_bitacora_flota(p_tenant);
  else
    select count(*) into v_bitacora from public.bitacora_auditoria b
     where b.tenant_id = p_tenant and b.detalle is not null and b.accion not like 'tenant.cierre_flota.%'
       and b.detalle is distinct from jsonb_build_object('anonimizado', true, 'motivo', 'cierre_flota');
  end if;

  -- Paso 6 del procedimiento: lo que queda de la flota, por tabla (solo las que tienen datos).
  for r in
    select c.relname
      from pg_class c
      join pg_namespace s on s.oid = c.relnamespace and s.nspname = 'public'
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
     where c.relkind in ('r', 'p')
     order by c.relname
  loop
    execute format('select count(*) from public.%I where tenant_id = $1', r.relname) into n using p_tenant;
    if n > 0 then v_tablas := v_tablas || jsonb_build_object(r.relname, n); end if;
  end loop;

  if not p_simular then
    insert into public.bitacora_auditoria (tenant_id, actor_id, accion, entidad, entidad_id, detalle)
      values (p_tenant, null, 'tenant.cierre_flota.ejecutado', 'tenant', p_tenant::text,
              jsonb_build_object('fecha_corte', p_fecha_corte, 'bitacora_anonimizada', v_bitacora, 'canales_correo_apagados', v_correo));
  end if;

  return jsonb_build_object(
    'simulacion', p_simular,
    'fecha_corte', p_fecha_corte,
    'bitacora_con_detalle', v_bitacora,
    'canales_correo_apagados', v_correo,
    'filas_por_tabla', v_tablas,
    'pendiente_manual', jsonb_build_array(
      'paso 5 de docs/legal/CIERRE-FLOTA.md: borrar o anonimizar operadores, contactos, conversaciones, GPS, usuarios del panel y objetos de Storage no fiscales (no hay borrado automático: revisar el modelo por tabla)',
      'lo fiscal se conserva (CFF art. 30) y se separa en el paso 4',
      'constancia por escrito a la flota (paso 7) y borrado en proveedores (paso 8)'));
end $$;

revoke all on function public.anonimizar_bitacora_flota(uuid) from public, anon, authenticated;
revoke all on function public.cerrar_flota(uuid, date, boolean) from public, anon, authenticated;
grant execute on function public.anonimizar_bitacora_flota(uuid) to service_role;
grant execute on function public.cerrar_flota(uuid, date, boolean) to service_role;
comment on function public.anonimizar_bitacora_flota(uuid) is
  '1032 (C31): única vía que anonimiza el detalle de bitacora_auditoria de una flota (fija likida.cerrando_flota solo dentro de la llamada). Deja una fila de constancia. Solo service_role.';
comment on function public.cerrar_flota(uuid, date, boolean) is
  '1032 (C31): cierre de flota. Por omisión solo simula y cuenta lo que hay por tabla. Con simular=false apaga su canal de correo y anonimiza el detalle de su bitácora; NO borra operadores ni nada fiscal (paso 5 manual, docs/legal/CIERRE-FLOTA.md). Solo service_role.';

commit;
