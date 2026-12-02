\set ON_ERROR_STOP on
-- 1031 (R2, re-auditoría 1-dic-2026) — autorización del primer factor del superadmin por fila con vencimiento. Postgres efímero,
-- datos sintéticos, rollback completo. Contrato:
--   · deny-all para anon/authenticated (tabla y funciones); service_role escribe y ejecuta;
--   · solo se otorga a un superadmin activo, de 1 a 120 minutos, y queda en bitacora_auditoria;
--   · vigente = sin usar y sin vencer; consumir la gasta UNA vez; una vencida no vale; otra cuenta no hereda la autorización.
begin;

insert into public.tenant (id, nombre) values ('10310000-0000-4000-8000-0000000000f1', 'Flota 1031');
insert into public.app_user (id, tenant_id, email, rol) values
  ('10310000-0000-4000-8000-000000000001', null, 'sa-1031@example.invalid', 'superadmin'),
  ('10310000-0000-4000-8000-000000000002', null, 'sa-otro-1031@example.invalid', 'superadmin'),
  ('10310000-0000-4000-8000-000000000003', '10310000-0000-4000-8000-0000000000f1', 'dueno-1031@example.invalid', 'flota_admin');

do $prueba$
declare
  SA constant uuid := '10310000-0000-4000-8000-000000000001';
  OTRO constant uuid := '10310000-0000-4000-8000-000000000002';
  FLOTA constant uuid := '10310000-0000-4000-8000-000000000003';
  r timestamptz; b boolean; n int;
begin
  -- 1. Permisos.
  if not (select relrowsecurity from pg_class where oid = 'public.superadmin_alta_factor'::regclass) then
    raise exception '1031: la tabla debe tener RLS';
  end if;
  if has_table_privilege('authenticated', 'public.superadmin_alta_factor', 'select')
     or has_table_privilege('authenticated', 'public.superadmin_alta_factor', 'insert')
     or has_table_privilege('anon', 'public.superadmin_alta_factor', 'select')
     or has_table_privilege('anon', 'public.superadmin_alta_factor', 'insert') then
    raise exception '1031: anon/authenticated no deben tocar la tabla';
  end if;
  if has_function_privilege('authenticated', 'public.otorgar_alta_factor_superadmin(uuid,integer,text)', 'execute')
     or has_function_privilege('anon', 'public.otorgar_alta_factor_superadmin(uuid,integer,text)', 'execute')
     or has_function_privilege('authenticated', 'public.consumir_alta_factor_superadmin(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.alta_factor_superadmin_vigente(uuid)', 'execute')
     or has_function_privilege('anon', 'public.alta_factor_superadmin_vigente(uuid)', 'execute') then
    raise exception '1031: un superadmin con su sesión no puede autorizarse a sí mismo';
  end if;
  if not has_function_privilege('service_role', 'public.otorgar_alta_factor_superadmin(uuid,integer,text)', 'execute')
     or not has_function_privilege('service_role', 'public.alta_factor_superadmin_vigente(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.consumir_alta_factor_superadmin(uuid)', 'execute') then
    raise exception '1031: service_role debe ejecutar las tres funciones';
  end if;

  -- 2. Sin filas: nada autorizado (producción sin tabla poblada = igual que hoy).
  if public.alta_factor_superadmin_vigente(SA) then raise exception '1031: sin otorgar no debe haber autorización'; end if;
  if public.consumir_alta_factor_superadmin(SA) then raise exception '1031: no hay nada que consumir'; end if;

  -- 3. Otorgar: solo superadmin activo, minutos 1..120.
  begin perform public.otorgar_alta_factor_superadmin(FLOTA, 30); raise exception '1031: otorgó a un rol de flota';
  exception when sqlstate '22023' then null; end;
  begin perform public.otorgar_alta_factor_superadmin(gen_random_uuid(), 30); raise exception '1031: otorgó a una cuenta inexistente';
  exception when sqlstate '22023' then null; end;
  begin perform public.otorgar_alta_factor_superadmin(SA, 0); raise exception '1031: aceptó 0 minutos';
  exception when sqlstate '22023' then null; end;
  begin perform public.otorgar_alta_factor_superadmin(SA, 121); raise exception '1031: aceptó 121 minutos';
  exception when sqlstate '22023' then null; end;
  begin perform public.otorgar_alta_factor_superadmin(SA, null); raise exception '1031: aceptó minutos nulos';
  exception when sqlstate '22023' then null; end;

  r := public.otorgar_alta_factor_superadmin(SA, 30, 'teléfono perdido');
  if r < now() + interval '29 minutes' or r > now() + interval '31 minutes' then raise exception '1031: vencimiento fuera de rango: %', r; end if;
  select count(*) into n from public.bitacora_auditoria where accion = 'superadmin.alta_factor.otorgada' and entidad_id = SA::text;
  if n <> 1 then raise exception '1031: el otorgamiento debe quedar en bitacora_auditoria (%)', n; end if;

  -- 4. Vigente para esa cuenta, no para otra.
  if not public.alta_factor_superadmin_vigente(SA) then raise exception '1031: debía estar vigente'; end if;
  if public.alta_factor_superadmin_vigente(OTRO) then raise exception '1031: otra cuenta no hereda la autorización'; end if;
  -- Consultar no consume (reintentar tras un fallo del registro sigue valiendo).
  if not public.alta_factor_superadmin_vigente(SA) then raise exception '1031: consultar no debe gastarla'; end if;

  -- 5. Consumir: una sola vez.
  if not public.consumir_alta_factor_superadmin(SA) then raise exception '1031: debía consumirse'; end if;
  if public.consumir_alta_factor_superadmin(SA) then raise exception '1031: se consumió dos veces'; end if;
  if public.alta_factor_superadmin_vigente(SA) then raise exception '1031: una usada no puede seguir vigente'; end if;
  select count(*) into n from public.superadmin_alta_factor where user_id = SA and usada_en is not null;
  if n <> 1 then raise exception '1031: debía quedar anotada la fecha de uso (%)', n; end if;

  -- 6. Vencida: no vale ni se consume.
  perform public.otorgar_alta_factor_superadmin(OTRO, 5);
  update public.superadmin_alta_factor set expira_en = now() - interval '1 second', creada_en = now() - interval '10 minutes' where user_id = OTRO;
  if public.alta_factor_superadmin_vigente(OTRO) then raise exception '1031: una vencida no debe valer'; end if;
  if public.consumir_alta_factor_superadmin(OTRO) then raise exception '1031: una vencida no debe consumirse'; end if;

  -- 7. Tope de vigencia en la tabla misma (ni siquiera service_role guarda una de más de 2 h).
  begin
    insert into public.superadmin_alta_factor (user_id, expira_en) values (SA, now() + interval '3 hours');
    raise exception '1031: aceptó una vigencia de 3 horas';
  exception when check_violation then null; end;

  -- 8. Al borrar la cuenta se van sus autorizaciones.
  delete from public.app_user where id = SA;
  select count(*) into n from public.superadmin_alta_factor where user_id = SA;
  if n <> 0 then raise exception '1031: las autorizaciones sobrevivieron al borrado de la cuenta'; end if;
end $prueba$;

rollback;
