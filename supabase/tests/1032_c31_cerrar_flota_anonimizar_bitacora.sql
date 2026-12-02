\set ON_ERROR_STOP on
-- 1032 (C31, re-auditoría 1-dic-2026) — cerrar flota y anonimizar el detalle de la bitácora SOLO en ese flujo, contra Postgres REAL.
-- Datos sintéticos, todo en una transacción que se revierte. Contrato:
--   (1) sin el cierre, la bitácora sigue de solo agregar (UPDATE de detalle, de otra columna, DELETE reciente: rebotan);
--   (2) fijar a mano la bandera de otra flota, o cambiar algo más que el detalle, o poner otro detalle: siguen rebotando;
--   (3) anonimizar_bitacora_flota anonimiza SOLO el detalle de ESA flota, deja intacto el resto de columnas y la otra flota, es
--       idempotente, deja constancia y cierra la excepción al terminar (el siguiente UPDATE vuelve a rebotar);
--   (4) cerrar_flota simula por omisión (no cambia nada, cuenta), exige fecha no futura, y con simular=false apaga el canal de correo,
--       anonimiza y deja constancia sin borrar datos de la flota;
--   (5) solo service_role ejecuta las funciones; la 1023 (DELETE de más de 365 días) sigue funcionando.
begin;

insert into public.tenant (id, nombre) values
  ('10320000-0000-4000-8000-0000000000a1', 'Flota A 1032'),
  ('10320000-0000-4000-8000-0000000000b1', 'Flota B 1032');
insert into public.app_user (id, tenant_id, email, rol) values
  ('10320000-0000-4000-8000-0000000000c1', '10320000-0000-4000-8000-0000000000a1', 'admin-1032@test.invalid', 'flota_admin');
insert into public.bitacora_auditoria (tenant_id, actor_id, actor_email, accion, entidad, entidad_id, detalle, ocurrio_en) values
  ('10320000-0000-4000-8000-0000000000a1', '10320000-0000-4000-8000-0000000000c1', 'admin-1032@test.invalid', 'zzz.1032.a1', 'prueba', '1', '{"nombre":"Juan Pérez"}', now() - interval '2 days'),
  ('10320000-0000-4000-8000-0000000000a1', null, null, 'zzz.1032.a2', 'prueba', '2', '{"tel":"5551234567"}', now()),
  ('10320000-0000-4000-8000-0000000000a1', null, null, 'zzz.1032.a3', 'prueba', '3', null, now()),
  ('10320000-0000-4000-8000-0000000000b1', null, null, 'zzz.1032.b1', 'prueba', '4', '{"nombre":"Otra Flota"}', now());
insert into public.liquidacion_correo_config (tenant_id, canal, activa) values ('10320000-0000-4000-8000-0000000000a1', 'correo', true)
  on conflict (tenant_id) do update set activa = true;

do $$
declare
  A constant uuid := '10320000-0000-4000-8000-0000000000a1';
  B constant uuid := '10320000-0000-4000-8000-0000000000b1';
  n bigint; r jsonb; c int; x record; antes jsonb; despues jsonb;
begin
  -- (1) sin el cierre, nada se reescribe.
  begin update public.bitacora_auditoria set detalle = '{"anonimizado":true,"motivo":"cierre_flota"}' where accion = 'zzz.1032.a1';
    raise exception '1032(1): el UPDATE del detalle sin cierre debió rebotar';
  exception when sqlstate 'P0001' then if sqlerrm not like '%solo agregar%' then raise; end if; end;
  begin delete from public.bitacora_auditoria where accion = 'zzz.1032.a1';
    raise exception '1032(1): el DELETE reciente debió rebotar';
  exception when sqlstate 'P0001' then if sqlerrm not like '%solo agregar%' then raise; end if; end;

  -- (2) la bandera a mano no basta cuando no cuadra: otra flota, otra columna, otro detalle.
  perform set_config('likida.cerrando_flota', B::text, true);
  begin update public.bitacora_auditoria set detalle = '{"anonimizado":true,"motivo":"cierre_flota"}' where accion = 'zzz.1032.a1';
    raise exception '1032(2): la bandera de otra flota no debía valer';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('likida.cerrando_flota', A::text, true);
  begin update public.bitacora_auditoria set detalle = '{"otro":1}' where accion = 'zzz.1032.a1';
    raise exception '1032(2): un detalle distinto del marcador no debía valer';
  exception when sqlstate 'P0001' then null; end;
  begin update public.bitacora_auditoria set accion = 'reescrita', detalle = '{"anonimizado":true,"motivo":"cierre_flota"}' where accion = 'zzz.1032.a1';
    raise exception '1032(2): cambiar otra columna junto con el detalle no debía valer';
  exception when sqlstate 'P0001' then null; end;
  begin update public.bitacora_auditoria set detalle = '{"anonimizado":true,"motivo":"cierre_flota"}' where accion = 'zzz.1032.b1';
    raise exception '1032(2): la bandera de A no debía tocar filas de B';
  exception when sqlstate 'P0001' then null; end;
  perform set_config('likida.cerrando_flota', '', true);

  -- (4a) simulación por omisión: cuenta y no cambia nada.
  select to_jsonb(bt) - 'id' into antes from public.bitacora_auditoria bt where accion = 'zzz.1032.a1';
  r := public.cerrar_flota(A, current_date);
  if (r->>'simulacion')::boolean is not true or (r->>'bitacora_con_detalle')::int <> 2 then
    raise exception '1032(4a): la simulación debía contar 2 filas con detalle, dio %', r;
  end if;
  if (r->'filas_por_tabla'->>'bitacora_auditoria')::int < 3 or (r->'filas_por_tabla'->>'app_user')::int <> 1 then
    raise exception '1032(4a): el conteo por tabla no cuadra: %', r->'filas_por_tabla';
  end if;
  if jsonb_array_length(r->'pendiente_manual') < 1 then raise exception '1032(4a): debe decir lo que queda manual'; end if;
  select count(*) into c from public.bitacora_auditoria where tenant_id = A and detalle = '{"anonimizado":true,"motivo":"cierre_flota"}';
  if c <> 0 then raise exception '1032(4a): la simulación cambió la bitácora'; end if;
  if not (select activa from public.liquidacion_correo_config where tenant_id = A) then raise exception '1032(4a): la simulación apagó el canal'; end if;
  begin perform public.cerrar_flota(A, current_date + 1); raise exception '1032(4): aceptó una fecha futura';
  exception when sqlstate '22023' then null; end;
  begin perform public.cerrar_flota(A, null); raise exception '1032(4): aceptó fecha nula';
  exception when sqlstate '22023' then null; end;
  begin perform public.cerrar_flota(gen_random_uuid(), current_date); raise exception '1032(4): aceptó una flota inexistente';
  exception when sqlstate '22023' then null; end;

  -- (3)+(4b) cierre real.
  r := public.cerrar_flota(A, current_date, false);
  if (r->>'simulacion')::boolean is not false or (r->>'bitacora_con_detalle')::int <> 2 or (r->>'canales_correo_apagados')::int <> 1 then
    raise exception '1032(4b): respuesta inesperada %', r;
  end if;
  if (select activa from public.liquidacion_correo_config where tenant_id = A) then raise exception '1032(4b): el canal debía quedar apagado'; end if;
  select count(*) into c from public.bitacora_auditoria where tenant_id = A and accion like 'zzz.1032.a%' and detalle = '{"anonimizado":true,"motivo":"cierre_flota"}';
  if c <> 2 then raise exception '1032(3): debían anonimizarse 2 filas de A, fueron %', c; end if;
  select detalle into despues from public.bitacora_auditoria where accion = 'zzz.1032.a3';
  if despues is not null then raise exception '1032(3): una fila sin detalle debe seguir sin detalle'; end if;
  -- el resto de columnas de la fila queda idéntico.
  select to_jsonb(bt) - 'id' - 'detalle' into despues from public.bitacora_auditoria bt where accion = 'zzz.1032.a1';
  if despues is distinct from (antes - 'detalle') then raise exception '1032(3): cambió algo más que el detalle: % vs %', despues, antes; end if;
  -- la otra flota intacta.
  if (select detalle from public.bitacora_auditoria where accion = 'zzz.1032.b1') <> '{"nombre":"Otra Flota"}' then
    raise exception '1032(3): la bitácora de B no debía tocarse';
  end if;
  -- constancia, sin datos personales.
  select count(*) into c from public.bitacora_auditoria where tenant_id = A and accion in ('tenant.cierre_flota.bitacora_anonimizada', 'tenant.cierre_flota.ejecutado');
  if c <> 2 then raise exception '1032(3): faltan las filas de constancia (%)', c; end if;
  -- no se borró nada de la flota.
  if not exists (select 1 from public.app_user where id = '10320000-0000-4000-8000-0000000000c1') then raise exception '1032(4b): cerrar_flota no borra datos'; end if;
  -- idempotente: otra vuelta no anonimiza nada más y NO toca la constancia.
  n := public.anonimizar_bitacora_flota(A);
  if n <> 0 then raise exception '1032(3): la segunda vuelta anonimizó % filas', n; end if;
  select detalle into despues from public.bitacora_auditoria where accion = 'tenant.cierre_flota.ejecutado';
  if (despues->>'bitacora_anonimizada')::int <> 2 then raise exception '1032(3): la constancia se anonimizó: %', despues; end if;
  -- la excepción no sobrevive a la función: el UPDATE siguiente rebota.
  begin update public.bitacora_auditoria set detalle = '{"anonimizado":true,"motivo":"cierre_flota"}' where accion = 'zzz.1032.b1';
    raise exception '1032(3): la excepción quedó abierta tras el cierre';
  exception when sqlstate 'P0001' then null; end;
  if coalesce(current_setting('likida.cerrando_flota', true), '') <> '' then raise exception '1032(3): la bandera quedó fijada'; end if;

  -- (5) permisos y la 1023 intacta.
  if has_function_privilege('authenticated', 'public.cerrar_flota(uuid,date,boolean)', 'execute')
     or has_function_privilege('anon', 'public.cerrar_flota(uuid,date,boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.anonimizar_bitacora_flota(uuid)', 'execute')
     or has_function_privilege('anon', 'public.anonimizar_bitacora_flota(uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.cerrar_flota(uuid,date,boolean)', 'execute')
     or not has_function_privilege('service_role', 'public.anonimizar_bitacora_flota(uuid)', 'execute') then
    raise exception '1032(5): solo service_role ejecuta las funciones';
  end if;
  insert into public.bitacora_auditoria (tenant_id, accion, ocurrio_en) values (null, 'zzz.1032.vieja', now() - interval '400 days');
  delete from public.bitacora_auditoria where accion = 'zzz.1032.vieja';
  get diagnostics c = row_count;
  if c <> 1 then raise exception '1032(5): la purga de más de 365 días debía seguir funcionando'; end if;
  begin truncate public.bitacora_auditoria; raise exception '1032(5): TRUNCATE debía rebotar';
  exception when sqlstate 'P0001' then null; end;
end $$;

rollback;
