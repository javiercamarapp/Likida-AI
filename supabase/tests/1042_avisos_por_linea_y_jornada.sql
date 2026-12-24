\set ON_ERROR_STOP on
-- 1042 — contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) la ventana es por (línea, contacto): abrirla en una línea no la abre en otra; la hora solo avanza;
--   (b) el respaldo se reclama UNA vez y, si el acuse de fallo llegó antes de guardarlo, quien guarda se entera;
--   (c) 131049 espera 24 h, sobrevive a la vigencia y se reintenta una sola vez; otro error conserva su espera;
--   (d) jornada: una flota con perfil no crea trabajos, no se reclama y no cuenta en `hay_mas`; los sobrantes se borran sin tocar
--       los de otra flota; (e) quitar «Próximamente» deja en la bitácora a quien quitó, no a quien marcó;
--   (f) RLS encendida y sin acceso para anon/authenticated; (g) reaplicar no falla.
begin;

\i supabase/migrations/1042_avisos_por_linea_y_jornada.sql

insert into public.tenant (id, nombre) values
  ('10420000-0000-4000-8000-0000000000a1', 'Flota con perfil 1042'),
  ('10420000-0000-4000-8000-0000000000b1', 'Flota sin perfil 1042');
insert into public.app_user (id, tenant_id, email, rol, activo) values
  ('10420000-0000-4000-8000-000000000a01', '10420000-0000-4000-8000-0000000000a1', 'marca-1042@test.invalid', 'flota_admin', true),
  ('10420000-0000-4000-8000-000000000a02', '10420000-0000-4000-8000-0000000000a1', 'quita-1042@test.invalid', 'flota_admin', true);

-- (a) ventana por línea
do $$
declare v text; t timestamptz;
begin
  perform public.registrar_entrante_wa_linea('10420000001', '5215500000001', now() - interval '1 hour', 'wamid.1042.1');
  select estado into v from public.ventana_estado_wa_linea('10420000001', '525500000001');
  if v <> 'abierta' then raise exception '1042(a): la línea que recibió dice %', v; end if;
  select estado into v from public.ventana_estado_wa_linea('10420000002', '525500000001');
  if v <> 'desconocida' then raise exception '1042(a): otra línea heredó la ventana (%)', v; end if;
  perform public.registrar_entrante_wa_linea('10420000001', '5215500000001', now() - interval '30 hours', 'wamid.1042.0');
  select ultimo_entrante_en into t from public.ventana_estado_wa_linea('10420000001', '525500000001');
  if t < now() - interval '2 hours' then raise exception '1042(a): un mensaje viejo hizo retroceder la ventana'; end if;
  select estado into v from public.ventana_estado_wa_linea('10420000001', '525500000001', now() + interval '24 hours');
  if v <> 'cerrada' then raise exception '1042(a): pasadas 24 h dice %', v; end if;
  update public.wa_ventana_linea set ultimo_entrante_en = now() - interval '9 days' where phone_number_id = '10420000001';
  if public.purgar_wa_ventana_linea(7, 5000) < 1 then raise exception '1042(a): la purga no borró la ventana vieja'; end if;
end $$;

-- (b) respaldo
do $$
declare
  datos constant jsonb := jsonb_build_object('tenant_id', '10420000-0000-4000-8000-0000000000a1', 'contexto', 'prueba', 'telefono', '5215500000001',
    'via', 'texto', 'plantilla', jsonb_build_object('nombre', 'aviso_ejemplo_v1'));
  v text; n int;
begin
  v := public.guardar_wa_envio_respaldo('wamid.1042.r1', datos);
  if v is not null then raise exception '1042(b): sin acuse devolvió %', v; end if;
  select count(*) into n from public.reclamar_wa_envio_respaldo('wamid.1042.r1');
  if n <> 1 then raise exception '1042(b): el primer reclamo dio %', n; end if;
  select count(*) into n from public.reclamar_wa_envio_respaldo('wamid.1042.r1');
  if n <> 0 then raise exception '1042(b): el mismo respaldo se reclamó dos veces'; end if;
  perform public.registrar_estado_wa_meta('wamid.1042.r2', 'failed', 'terminal:131047 Re-engagement message');
  v := public.guardar_wa_envio_respaldo('wamid.1042.r2', datos);
  if v is null or v not like '%131047%' then raise exception '1042(b): el acuse previo no se devolvió (%)', v; end if;
  if exists (select 1 from public.wa_envio_respaldo where wamid = 'wamid.1042.r2') then raise exception '1042(b): lo atenderían dos'; end if;
end $$;

-- (c) 131049 en la cola
do $$
declare
  k constant uuid := gen_random_uuid();
  o constant uuid := gen_random_uuid();
  l uuid; f public.wa_outbox%rowtype; muerta boolean;
begin
  insert into public.wa_outbox (payload, ultimo_error) values ('{"to":"525500000001"}', 'HTTP 400: {"error":{"code":131049}}') returning id into l;
  select * into f from public.wa_outbox where id = l;
  if f.proximo_intento_en < now() + interval '24 hours' or f.vence_en <= f.proximo_intento_en then raise exception '1042(c): encolada sin espera de 24 h'; end if;

  insert into public.wa_outbox (id, payload, estado, intentos, lease_token, lease_expires_at) values
    (k, '{"to":"525500000002"}', 'sending', 1, k, now() + interval '5 minutes'), (o, '{"to":"525500000003"}', 'sending', 1, o, now() + interval '5 minutes');
  perform public.finalizar_wa_outbox(k, k, null, 'retryable:HTTP 400: {"error":{"code":131049}}');
  select * into f from public.wa_outbox where id = k;
  if f.estado <> 'pending' or f.proximo_intento_en < now() + interval '24 hours' or f.vence_en <= f.proximo_intento_en then raise exception '1042(c): no espera 24 h (% %)', f.estado, f.proximo_intento_en; end if;
  perform public.finalizar_wa_outbox(o, o, null, 'retryable:HTTP 400: {"error":{"code":130429}}');
  select * into f from public.wa_outbox where id = o;
  if f.proximo_intento_en > now() + interval '2 hours' then raise exception '1042(c): otro error heredó las 24 h'; end if;

  update public.wa_outbox set estado = 'sending', lease_token = k, lease_expires_at = now() + interval '5 minutes' where id = k;
  select x.muerta into muerta from public.finalizar_wa_outbox(k, k, null, 'retryable:HTTP 400: {"error":{"code":131049}}') x;
  if not muerta then raise exception '1042(c): el segundo 131049 se volvió a encolar'; end if;
end $$;

-- (d) jornada
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10420000-0000-4000-8000-0000000000c1', '10420000-0000-4000-8000-0000000000a1', 'Operador Sintetico A', '525500000011'),
  ('10420000-0000-4000-8000-0000000000c2', '10420000-0000-4000-8000-0000000000b1', 'Operador Sintetico B', '525500000012');
insert into public.viaje (id, tenant_id, operador_id, folio, avisado_en, aceptado_en) values
  ('10420000-0000-4000-8000-0000000000d1', '10420000-0000-4000-8000-0000000000a1', '10420000-0000-4000-8000-0000000000c1', 'V-1042-A', now(), now()),
  ('10420000-0000-4000-8000-0000000000d2', '10420000-0000-4000-8000-0000000000b1', '10420000-0000-4000-8000-0000000000c2', 'V-1042-B', now(), now());
delete from public.jornada_derivacion_trabajo;
-- Las dos sin perfil todavía: la flota A deja un sobrante como los que hay hoy.
do $$
declare n int;
begin
  perform public.sincronizar_jornadas_por_derivar(clock_timestamp(), 3);
  delete from public.jornada_derivacion_trabajo where tenant_id::text not like '10420000%';  -- datos previos de la base de pruebas
  select count(*) into n from public.jornada_derivacion_trabajo where tenant_id::text like '10420000%';
  if n <> 2 then raise exception '1042(d): preparación, % trabajos', n; end if;
end $$;
insert into public.tenant_perfil (tenant_id, perfil) values ('10420000-0000-4000-8000-0000000000a1', 'cinco_agentes');
do $$
declare n int; r record;
begin
  select count(*) filter (where tenant_id = '10420000-0000-4000-8000-0000000000a1') as de_perfil, bool_or(hay_mas) as mas into r
    from public.reclamar_jornadas_por_derivar(1000, 'prueba-1042', 60);
  if r.de_perfil <> 0 then raise exception '1042(d): se reclamó trabajo de una flota con perfil'; end if;
  if r.mas is not false then raise exception '1042(d): el sobrante de la flota con perfil cuenta como hay_mas (%)', r.mas; end if;
end $$;
-- (g) reaplicar; y su limpieza se lleva el sobrante sin tocar el de la otra flota.
\i supabase/migrations/1042_avisos_por_linea_y_jornada.sql
do $$
declare a int; b int;
begin
  perform public.sincronizar_jornadas_por_derivar(clock_timestamp(), 3);
  select count(*) filter (where tenant_id = '10420000-0000-4000-8000-0000000000a1'), count(*) filter (where tenant_id = '10420000-0000-4000-8000-0000000000b1')
    into a, b from public.jornada_derivacion_trabajo;
  if a <> 0 then raise exception '1042(d): la flota con perfil conserva o vuelve a crear % trabajos', a; end if;
  if b <> 1 then raise exception '1042(d): la flota sin perfil quedó con % trabajos', b; end if;
end $$;

-- (e) «Próximamente»
do $$
declare
  ta constant uuid := '10420000-0000-4000-8000-0000000000a1';
  marca constant uuid := '10420000-0000-4000-8000-000000000a01';
  quita constant uuid := '10420000-0000-4000-8000-000000000a02';
  v uuid;
begin
  if not public.fijar_agente_proximamente(ta, 'conductor', true, marca) then raise exception '1042(e): marcar no cambió nada'; end if;
  if public.fijar_agente_proximamente(ta, 'conductor', true, quita) then raise exception '1042(e): marcar dos veces dice que cambió'; end if;
  if not public.fijar_agente_proximamente(ta, 'conductor', false, quita) then raise exception '1042(e): quitar no cambió nada'; end if;
  if public.fijar_agente_proximamente(ta, 'conductor', false, quita) then raise exception '1042(e): quitar dos veces dice que cambió'; end if;
  select actor_id into v from public.bitacora_auditoria where tenant_id = ta and accion = 'agente_proximamente.marcar';
  if v is distinct from marca then raise exception '1042(e): el alta no dice quién marcó'; end if;
  select actor_id into v from public.bitacora_auditoria where tenant_id = ta and accion = 'agente_proximamente.quitar';
  if v is distinct from quita then raise exception '1042(e): la baja dice % en vez de quien quitó', v; end if;
end $$;

-- (f) permisos
do $$
declare t text; r text; f text;
begin
  foreach t in array array['public.wa_ventana_linea', 'public.wa_envio_respaldo'] loop
    if not (select relrowsecurity from pg_class where oid = t::regclass) then raise exception '1042(f): % sin RLS', t; end if;
    foreach r in array array['anon', 'authenticated'] loop
      if has_table_privilege(r, t, 'SELECT,INSERT,UPDATE,DELETE') then raise exception '1042(f): % accede a %', r, t; end if;
    end loop;
  end loop;
  foreach f in array array['public.registrar_entrante_wa_linea(text,text,timestamptz,text)', 'public.ventana_estado_wa_linea(text,text,timestamptz)',
    'public.guardar_wa_envio_respaldo(text,jsonb)', 'public.reclamar_wa_envio_respaldo(text)', 'public.fijar_agente_proximamente(uuid,text,boolean,uuid)',
    'public.purgar_wa_ventana_linea(integer,integer)', 'public.purgar_wa_envio_respaldo(integer,integer)', 'public.reclamar_jornadas_por_derivar(integer,text,integer)'] loop
    if has_function_privilege('anon', f, 'EXECUTE') or has_function_privilege('authenticated', f, 'EXECUTE') then raise exception '1042(f): % abierta', f; end if;
    if not has_function_privilege('service_role', f, 'EXECUTE') then raise exception '1042(f): service_role no ejecuta %', f; end if;
  end loop;
end $$;

rollback;
