-- 1063 y 1064 contra Postgres real. Ejecutar tras las migraciones:
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/1063_propuesta_de_pago_y_avisos_por_turnos.sql
-- Todo queda dentro de una transacción revertida.

begin;

do $$
declare
  ta constant uuid := '10630000-0000-4000-8000-00000000000a';
  tb constant uuid := '10630000-0000-4000-8000-00000000000b';
  c constant uuid := '10630000-0000-4000-8000-000000000001';
  f1 constant uuid := '10630000-0000-4000-8000-000000000011';
  f2 constant uuid := '10630000-0000-4000-8000-000000000012';
  l1 constant uuid := '10630000-0000-4000-8000-000000000021';
  l2 constant uuid := '10630000-0000-4000-8000-000000000022';
  j jsonb;
  i integer;
  n integer;
  previas integer;
begin
  insert into public.tenant(id, nombre) values (ta, 'Prueba 1063 A'), (tb, 'Prueba 1063 B');
  insert into public.cliente(id, tenant_id, nombre) values (c, ta, 'Cliente 1063');
  insert into public.factura_emitida(id, tenant_id, cliente_id, fecha, subtotal, total, estatus)
    values (f1, ta, c, current_date, 1000, 1000, 'emitida'), (f2, ta, c, current_date, 1000, 1000, 'emitida');
  insert into public.portal_pago_liga(id, tenant_id, factura_id, token_hash, token_prefijo, expira_en)
    values (l1, ta, f1, repeat('a', 64), 'prueba1063a', now() + interval '30 days'), (l2, ta, f2, repeat('b', 64), 'prueba1063b', now() + interval '30 days');

  -- (a) Alta, segundo clic y tope por enlace en la hora.
  j := public.portal_pago_propuesta_registrar(ta, l1, f1, current_date, 10, 'REF-0', 'transferencia', 3, 60, 25);
  if j->>'codigo' <> 'creada' or (select estado from public.portal_pago_propuesta where id = (j->>'id')::uuid) <> 'pendiente' then raise exception 'alta: %', j; end if;
  j := public.portal_pago_propuesta_registrar(ta, l1, f1, current_date, 10, 'ref-0', 'transferencia', 3, 60, 25);
  if j->>'codigo' <> 'repetida' then raise exception 'segundo clic: %', j; end if;
  for i in 1..5 loop
    j := public.portal_pago_propuesta_registrar(ta, l1, f1, current_date, 10, 'REF-' || i, 'transferencia', 3, 60, 25);
  end loop;
  if j->>'codigo' <> 'tope_hora' or (select count(*) from public.portal_pago_propuesta where tenant_id = ta) <> 3 then raise exception 'tope por enlace: %', j; end if;

  -- (b) Tope por flota en la hora, con otro enlace.
  j := public.portal_pago_propuesta_registrar(ta, l2, f2, current_date, 10, 'OTRA-1', null, 3, 3, 25);
  if j->>'codigo' <> 'tope_hora' then raise exception 'tope por flota: %', j; end if;

  -- (c) Pendientes de la factura: lo viejo ya no cuenta para la hora, pero sí para la factura.
  update public.portal_pago_propuesta set registrada_en = now() - interval '2 hours' where tenant_id = ta;
  j := public.portal_pago_propuesta_registrar(ta, l1, f1, current_date, 10, 'REF-9', 'transferencia', 3, 60, 3);
  if j->>'codigo' <> 'tope_factura' then raise exception 'tope por factura: %', j; end if;

  -- (d) Un enlace de otra factura o de otra flota no registra.
  begin
    perform public.portal_pago_propuesta_registrar(ta, l1, f2, current_date, 10, 'OTRO-1', null, 3, 60, 25);
    raise exception 'aceptó un enlace de otra factura';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.portal_pago_propuesta_registrar(tb, l1, f1, current_date, 10, 'OTRO-1', null, 3, 60, 25);
    raise exception 'aceptó un enlace de otra flota';
  exception when foreign_key_violation then null;
  end;

  -- (e) Avisos: 1,500 tareas viejas de una flota no dejan fuera a la otra, y las emergencias van primero.
  update public.orquestador_escalacion set aviso_estado = 'omitido' where aviso_estado = 'pendiente';
  insert into public.orquestador_escalacion(tenant_id, creada_en, destino, motivo, resumen, pedida_por_rol, dedupe_key)
    select ta, now() - interval '10 days' + make_interval(secs => g), 'jefe_de_trafico', 'otro', 'x', 'encargado', 'p1063:' || g from generate_series(1, 1500) g;
  insert into public.orquestador_escalacion(tenant_id, creada_en, destino, motivo, resumen, pedida_por_rol, dedupe_key)
    select ta, now() - interval '5 days', 'mesa_de_control', 'posible_emergencia', 'x', 'encargado', 'u1063:' || g from generate_series(1, 60) g;
  insert into public.orquestador_escalacion(tenant_id, destino, motivo, resumen, pedida_por_rol, dedupe_key)
    values (tb, 'jefe_de_trafico', 'otro', 'x', 'encargado', 'p1063'), (tb, 'mesa_de_control', 'posible_emergencia', 'x', 'encargado', 'u1063');
  select count(*) into n from public.orquestador_avisos_pendientes(40, 3) a where a.tenant_id = tb;
  if n <> 2 then raise exception 'la otra flota recibió % de 2', n; end if;
  select count(*) into n from public.orquestador_avisos_pendientes(40, 3) a where a.tenant_id = ta and not a.urgente;
  if n <> 3 then raise exception 'la flota con muchas aportó % normales', n; end if;
  select count(*) into n from public.orquestador_avisos_pendientes(40, 3) a where a.urgente;
  if n <> 40 then raise exception 'emergencias: %', n; end if;
  select count(*) into previas from (select a.urgente, row_number() over () r from public.orquestador_avisos_pendientes(40, 3) a) x where x.r <= 40 and not x.urgente;
  if previas <> 0 then raise exception 'una tarea normal salió antes que una emergencia'; end if;

  -- (f) Solo service_role.
  select count(*) into n from unnest(array['anon', 'authenticated']) rol
   where has_function_privilege(rol, 'public.portal_pago_propuesta_registrar(uuid,uuid,uuid,date,numeric,text,text,integer,integer,integer)', 'execute')
      or has_function_privilege(rol, 'public.orquestador_avisos_pendientes(integer,integer)', 'execute');
  if n <> 0 then raise exception 'función abierta a % roles', n; end if;
  if not has_function_privilege('service_role', 'public.portal_pago_propuesta_registrar(uuid,uuid,uuid,date,numeric,text,text,integer,integer,integer)', 'execute')
     or not has_function_privilege('service_role', 'public.orquestador_avisos_pendientes(integer,integer)', 'execute') then
    raise exception 'service_role sin permiso';
  end if;
end $$;

rollback;
