-- 1061 y 1062 contra Postgres real. Ejecutar tras las migraciones:
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/1061_prospectos_por_revisar_y_sitio_evento.sql
-- Todo queda dentro de una transacción revertida.

begin;

do $$
declare
  a constant uuid := '10610000-0000-4000-8000-000000000001';
  b constant uuid := '10610000-0000-4000-8000-000000000002';
  r record;
  n integer;
  j jsonb;
begin
  -- (a) Una fila por revisar convive con su original, visible, y su dominio es cerrado.
  insert into public.prospecto(id, empresa, correo, estado) values (a, 'Prueba 1061', 'prueba-1061@example.test', 'contactado');
  insert into public.prospecto(id, empresa, correo, estado, por_revisar, coincide_con)
    values (b, 'Prueba 1061 bis', 'PRUEBA-1061@example.test', 'nuevo', 'repetido', a);
  if (select count(*) from public.prospecto where correo_normalizado = 'prueba-1061@example.test' and duplicado_de is null) <> 2 then
    raise exception 'la fila por revisar quedó oculta';
  end if;
  begin
    update public.prospecto set por_revisar = 'otra_cosa' where id = b;
    raise exception 'admitió un motivo fuera del dominio';
  exception when check_violation then null;
  end;
  begin
    update public.prospecto set cita_por_confirmar = '[]'::jsonb where id = b;
    raise exception 'admitió una cita que no es objeto';
  exception when check_violation then null;
  end;

  -- (b) El barrido no enlaza por correo aunque haya una sola coincidencia.
  delete from public.prospecto where id = b;
  perform public.aplicar_evento_calcom_tx('calcom:TEST1061:CREATED', 'BOOKING_CREATED', 'uid:T1061', null, '{}'::jsonb,
    now() - interval '1 hour', null, array['uid:T1061'], '{}'::text[], null, 'prueba-1061@example.test', 'correo_sin_verificar');
  update public.comercial_evento set reintentar_despues = now() - interval '1 minute' where clave_idempotencia = 'calcom:TEST1061:CREATED';
  perform public.reconciliar_eventos_calcom_pendientes(1000);
  select estado, calcom_booking_id into r from public.prospecto where id = a;
  if r.estado <> 'contactado' or r.calcom_booking_id is not null then raise exception 'el barrido enlazó por correo'; end if;
  if (select vinculo_error from public.comercial_evento where clave_idempotencia = 'calcom:TEST1061:CREATED') <> 'correo_sin_verificar' then
    raise exception 'el barrido perdió el diagnóstico';
  end if;

  -- (c) Cuando una persona liga la reserva, el barrido sí aplica lo pendiente de ESA reserva.
  update public.prospecto set estado = 'appointment', calcom_booking_id = 'uid:T1061', calcom_booking_aliases = array['uid:T1061'] where id = a;
  perform public.aplicar_evento_calcom_tx('calcom:TEST1061:CANCELLED', 'BOOKING_CANCELLED', 'uid:T1061', null, '{}'::jsonb,
    now() - interval '10 minutes', null, array['uid:T1061'], '{}'::text[], null, null, 'correo_sin_verificar');
  update public.comercial_evento set reintentar_despues = now() - interval '1 minute' where clave_idempotencia like 'calcom:TEST1061:%';
  perform public.reconciliar_eventos_calcom_pendientes(1000);
  if (select estado from public.prospecto where id = a) <> 'cancelled' then raise exception 'la reserva confirmada no se enlazó'; end if;

  -- (d) Purga y embudo del sitio.
  insert into public.sitio_evento(pagina, evento, created_at)
    select 'calculadora', 'pageview', timestamptz '2001-01-02 12:00+00' from generate_series(1, 1500);
  insert into public.sitio_evento(pagina, evento, created_at) values ('calculadora', 'conversion', timestamptz '2001-01-02 08:00+00');
  select sum(e.n) filter (where e.evento = 'pageview') vistas, sum(e.n) filter (where e.evento = 'conversion') conv into r
    from public.embudo_sitio('2001-01-01', '2001-01-08') e;
  if r.vistas <> 1500 or r.conv <> 1 then raise exception 'embudo %/%', r.vistas, r.conv; end if;
  j := public.purgar_sitio_evento(92, timestamptz '2001-06-01', null);
  if (j->>'borradas')::int <> 1501 then raise exception 'purga: %', j; end if;
  begin
    perform public.purgar_sitio_evento(7);
    raise exception 'aceptó un plazo demasiado corto';
  exception when sqlstate 'PU001' then null;
  end;

  -- (e) Solo service_role.
  select count(*) into n from unnest(array['anon', 'authenticated']) rol
   where has_function_privilege(rol, 'public.purgar_sitio_evento(integer,timestamptz,timestamptz)', 'execute')
      or has_function_privilege(rol, 'public.embudo_sitio(timestamptz,timestamptz)', 'execute')
      or has_function_privilege(rol, 'public.reconciliar_eventos_calcom_pendientes(integer)', 'execute');
  if n <> 0 then raise exception 'una función quedó pública'; end if;
  if not has_function_privilege('service_role', 'public.purgar_sitio_evento(integer,timestamptz,timestamptz)', 'execute')
     or not has_function_privilege('service_role', 'public.embudo_sitio(timestamptz,timestamptz)', 'execute') then
    raise exception 'service_role sin permiso';
  end if;
end $$;

rollback;
