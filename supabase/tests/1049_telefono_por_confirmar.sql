\set ON_ERROR_STOP on
-- 1049 y 1050 contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) un pendiente no identifica a nadie ni le reserva el número a la flota; (b) confirmar lo vuelve vigente, una sola vez y solo desde ese
--   número y esa línea; (c) en uso en otra flota: no se mueve nada; (d) rechazar y caducar; (e) contacto de cliente; (f) cuenta de oficina;
--   (g) baja y anonimización borran el pendiente; (h) lo existente no cambia y la aplicación doble tampoco; (i) permisos; (j) invitación;
--   (k) el «no la conozco» dura 30 días por flota y número aunque cambie la ficha.
begin;

insert into public.tenant (id, nombre) values
  ('10490000-0000-4000-8000-0000000000a1', 'Flota A 1049'),
  ('10490000-0000-4000-8000-0000000000b1', 'Flota B 1049');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10490000-0000-4000-8000-0000000000a2', '10490000-0000-4000-8000-0000000000a1', 'Ya Registrado', '520000104901');

\i supabase/migrations/1049_telefono_por_confirmar.sql
\i supabase/migrations/1049_telefono_por_confirmar.sql
\i supabase/migrations/1050_invitacion_en_lista.sql
\i supabase/migrations/1050_invitacion_en_lista.sql

do $$
declare
  A constant uuid := '10490000-0000-4000-8000-0000000000a1';
  B constant uuid := '10490000-0000-4000-8000-0000000000b1';
  N constant text := '520000104902';
  K constant text := '520000104906';
  v_a uuid; v_b uuid; v_c uuid; v_u uuid := '10490000-0000-4000-8000-0000000000c1'; v_cli uuid; r record;
begin
  -- (h) lo existente sigue vigente
  if (select telefono || coalesce(telefono_pendiente, '-') from public.operador where id = '10490000-0000-4000-8000-0000000000a2') <> '520000104901-'
     or (select resultado from public.resolver_identidad_telefono('520000104901')) <> 'unica' then raise exception '1049(h): la migración movió un número existente'; end if;

  -- (a)
  insert into public.operador (tenant_id, nombre, telefono, telefono_pendiente, telefono_pendiente_en) values (A, 'Uno', 'sin-tel:aaaaaaaaaaaaaaaaaaaa', N, now()) returning id into v_a;
  insert into public.operador (tenant_id, nombre, telefono, telefono_pendiente, telefono_pendiente_en) values (B, 'Uno B', 'sin-tel:bbbbbbbbbbbbbbbbbbbb', N, now()) returning id into v_b;
  if (select resultado from public.resolver_identidad_telefono(N)) <> 'ninguna' then raise exception '1049(a): un pendiente identificó a alguien'; end if;
  if (select count(*) from public.telefono_pendientes(N)) <> 2 then raise exception '1049(a): faltan pendientes'; end if;

  begin
    insert into public.operador (tenant_id, nombre, telefono, telefono_pendiente, telefono_pendiente_en) values (A, 'Uno otra vez', 'sin-tel:cccccccccccccccccccc', N, now());
    raise exception '1049(a): dos fichas de la misma flota con el mismo número por confirmar';
  exception when unique_violation then null;
  end;

  -- (b)
  if (select resultado from public.telefono_confirmar('operador', v_a, '520000104999')) <> 'sin_pendiente' then raise exception '1049(b): confirmó desde otro número'; end if;
  if (select resultado from public.telefono_confirmar('operador', v_a, N, B)) <> 'sin_pendiente' then raise exception '1049(b): confirmó por la línea de otra flota'; end if;
  select * into r from public.telefono_confirmar('operador', v_a, N, A);
  if r.resultado <> 'confirmado' or r.tenant_id <> A or r.flota <> 'Flota A 1049' then raise exception '1049(b): no confirmó (%)', r; end if;
  if (select telefono from public.operador where id = v_a) <> N or (select telefono_pendiente from public.operador where id = v_a) is not null then raise exception '1049(b): no quedó vigente'; end if;
  if (select tenant_id from public.resolver_identidad_telefono(N)) <> A then raise exception '1049(b): no identifica a su flota'; end if;
  if (select resultado from public.telefono_confirmar('operador', v_a, N)) <> 'sin_pendiente' then raise exception '1049(b): confirmó dos veces'; end if;

  -- (c)
  if (select resultado from public.telefono_confirmar('operador', v_b, N)) <> 'en_uso' then raise exception '1049(c): quitó el número a otra flota'; end if;
  if (select telefono_pendiente from public.operador where id = v_b) <> N or (select telefono from public.operador where id = v_b) not like 'sin-tel:%' then raise exception '1049(c): se perdió el pendiente'; end if;

  -- (d)
  if (select resultado from public.telefono_rechazar('operador', v_b, N)) <> 'rechazado' then raise exception '1049(d): no rechazó'; end if;
  if exists (select 1 from public.telefono_pendientes(N)) or (select resultado from public.telefono_confirmar('operador', v_b, N)) <> 'sin_pendiente' then raise exception '1049(d): un rechazo siguió vigente'; end if;
  update public.operador set telefono_rechazado_en = null, telefono_pendiente_en = now() - interval '91 days' where id = v_b;
  if exists (select 1 from public.telefono_pendientes(N)) then raise exception '1049(d): no caducó'; end if;

  -- (e)
  insert into public.cliente (tenant_id, nombre) values (B, 'Cliente 1049') returning id into v_cli;
  insert into public.vigia_contacto (tenant_id, cliente_id, telefono, telefono_hash, estado) values (B, v_cli, '520000104903', repeat('a', 64), 'pendiente') returning id into v_c;
  if (select resultado from public.resolver_identidad_telefono('520000104903')) <> 'ninguna' then raise exception '1049(e): el contacto pendiente identificó'; end if;
  if (select resultado from public.telefono_confirmar('vigia_contacto', v_c, '520000104903')) <> 'confirmado'
     or (select estado || consentimiento_origen from public.vigia_contacto where id = v_c) <> 'activomensaje_cliente' then raise exception '1049(e): el contacto no quedó activo'; end if;

  -- (f) una cuenta de baja de otra flota no retiene el número de quien lo prueba
  insert into public.app_user (id, tenant_id, email, rol, telefono, activo, desactivado_en) values ('10490000-0000-4000-8000-0000000000c2', B, 'dos-1049@ejemplo.test', 'contador', '520000104904', false, now());
  insert into public.app_user (id, tenant_id, email, rol, telefono_pendiente, telefono_pendiente_en) values (v_u, A, 'uno-1049@ejemplo.test', 'contador', '520000104904', now());
  if (select resultado from public.telefono_confirmar('app_user', v_u, '520000104904')) <> 'confirmado' then raise exception '1049(f): la cuenta de baja retuvo el número'; end if;

  -- (g)
  update public.operador set telefono_pendiente = '520000104905', telefono_pendiente_en = now() where id in (v_a, v_b);
  update public.operador set activo = false where id = v_a;
  update public.operador set anonimizado_en = now() where id = v_b;
  if exists (select 1 from public.operador where telefono_pendiente = '520000104905') then raise exception '1049(g): la baja dejó el pendiente'; end if;

  -- (i)
  if has_function_privilege('anon', 'public.telefono_pendientes(text)', 'execute') or has_function_privilege('authenticated', 'public.telefono_confirmar(text,uuid,text,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.telefono_rechazar(text,uuid,text,uuid)', 'execute')
     or not has_function_privilege('service_role', 'public.telefono_confirmar(text,uuid,text,uuid)', 'execute') then raise exception '1049(i): permisos'; end if;

  -- (j)
  insert into public.invitacion (tenant_id, email, rol, nombre, expira_en) values (A, 'tres-1049@ejemplo.test', 'nomina', 'Tres', now() + interval '1 day'), (A, 'cuatro-1049@ejemplo.test', 'monitoreo', null, now() + interval '1 day');
  begin
    insert into public.invitacion (tenant_id, email, rol, expira_en) values (A, 'TRES-1049@ejemplo.test', 'nomina', now() + interval '1 day');
    raise exception '1050(j): dos invitaciones vivas al mismo correo';
  exception when unique_violation then null;
  end;

  -- (k) el rechazo sobrevive a cambiar de número y volver, a la baja y reactivación, y a una ficha nueva o de otro tipo; solo en esa flota
  insert into public.operador (tenant_id, nombre, telefono, telefono_pendiente, telefono_pendiente_en) values (A, 'Ka', 'sin-tel:kkkkkkkkkkkkkkkkkkkk', K, now()) returning id into v_a;
  if (select resultado from public.telefono_rechazar('operador', v_a, K)) <> 'rechazado' then raise exception '1049(k): no rechazó'; end if;
  update public.operador set telefono_pendiente = '520000104907', telefono_pendiente_en = now(), telefono_rechazado_en = null where id = v_a;
  if (select telefono_rechazado_en from public.operador where id = v_a) is not null then raise exception '1049(k): otro número salió rechazado'; end if;
  update public.operador set telefono_pendiente = K, telefono_pendiente_en = now(), telefono_rechazado_en = null where id = v_a;
  if (select telefono_rechazado_en from public.operador where id = v_a) is null then raise exception '1049(k): cambiar de número y volver borró el rechazo'; end if;
  update public.operador set activo = false where id = v_a;
  if (select telefono_pendiente from public.operador where id = v_a) is not null then raise exception '1049(k): la baja dejó el pendiente'; end if;
  update public.operador set activo = true where id = v_a;
  update public.operador set telefono_pendiente = K, telefono_pendiente_en = now(), telefono_rechazado_en = null where id = v_a;
  if (select telefono_rechazado_en from public.operador where id = v_a) is null then raise exception '1049(k): la reactivación borró el rechazo'; end if;
  insert into public.operador (tenant_id, nombre, telefono, telefono_pendiente, telefono_pendiente_en) values (A, 'Ka dos', 'sin-tel:llllllllllllllllllll', K, now()) returning id into v_b;
  insert into public.cliente (tenant_id, nombre) values (A, 'Cliente K 1049') returning id into v_cli;
  insert into public.vigia_contacto (tenant_id, cliente_id, telefono, telefono_hash, estado)
    values (A, v_cli, K, repeat('b', 64), 'pendiente');
  if (select telefono_rechazado_en from public.operador where id = v_b) is null or exists (select 1 from public.telefono_pendientes(K))
     or (select resultado from public.telefono_confirmar('operador', v_b, K)) <> 'sin_pendiente' then raise exception '1049(k): una ficha nueva volvió a pedirlo'; end if;
  if public.telefonos_rechazados(A, array[K, '520000104907', K]) <> array[K] or public.telefonos_rechazados(B, array[K]) <> '{}' or public.telefonos_rechazados(A, '{}') <> '{}' then raise exception '1049(k): lista'; end if;
  insert into public.operador (tenant_id, nombre, telefono, telefono_pendiente, telefono_pendiente_en) values (B, 'Ka B', 'sin-tel:mmmmmmmmmmmmmmmmmmmm', K, now());
  if (select count(*) from public.telefono_pendientes(K) p where p.tenant_id = B) <> 1 then raise exception '1049(k): el rechazo a una flota alcanzó a otra'; end if;
  if exists (select 1 from public.telefono_rechazo h where h.huella like '%' || K || '%') then raise exception '1049(k): el número quedó legible'; end if;
  -- pasado el plazo se puede volver a pedir, y lo vencido se borra con el siguiente rechazo
  update public.telefono_rechazo set rechazado_en = now() - interval '31 days' where tenant_id = A;
  update public.operador set telefono_pendiente = K, telefono_pendiente_en = now(), telefono_rechazado_en = null where id = v_b;
  if (select count(*) from public.telefono_pendientes(K) p where p.tenant_id = A and p.ref_id = v_b) <> 1 then raise exception '1049(k): el rechazo no venció'; end if;
  perform public.telefono_rechazar('operador', o.id, K) from public.operador o where o.tenant_id = B and o.telefono_pendiente = K;
  if exists (select 1 from public.telefono_rechazo where tenant_id = A) then raise exception '1049(k): no se purgó lo vencido'; end if;
  if has_table_privilege('anon', 'public.telefono_rechazo', 'select') or has_table_privilege('authenticated', 'public.telefono_rechazo', 'select')
     or not (select relrowsecurity from pg_class where oid = 'public.telefono_rechazo'::regclass)
     or has_function_privilege('authenticated', 'public.telefonos_rechazados(uuid,text[])', 'execute')
     or has_function_privilege('anon', 'public.telefono_rechazo_en(uuid,text)', 'execute')
     or not has_function_privilege('service_role', 'public.telefonos_rechazados(uuid,text[])', 'execute') then raise exception '1049(k): permisos'; end if;
end $$;

rollback;
