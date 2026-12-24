\set ON_ERROR_STOP on
-- 1043 — respuesta de gastos/ETC contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) una sola respuesta por viaje: la primera vale; (b) otra flota, otro operador o viaje liquidado no guardan; (c) valores inválidos;
--   (d) el aviso se reclama una vez y solo con «si»; (e) atender exige firma y motivo, y solo con «si»; (f) RLS y permisos;
--   (g) cascada al borrar el viaje y aplicación doble.
begin;

\i supabase/migrations/1043_viaje_gastos_respuesta.sql

insert into public.tenant (id, nombre) values
  ('10430000-0000-4000-8000-0000000000a1', 'Flota A 1043'),
  ('10430000-0000-4000-8000-0000000000b1', 'Flota B 1043');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10430000-0000-4000-8000-0000000000a2', '10430000-0000-4000-8000-0000000000a1', 'Operador Uno', '5210000010431'),
  ('10430000-0000-4000-8000-0000000000a3', '10430000-0000-4000-8000-0000000000a1', 'Operador Dos', '5210000010432');
insert into public.viaje (id, tenant_id, operador_id, folio, estatus) values
  ('10430000-0000-4000-8000-0000000000c1', '10430000-0000-4000-8000-0000000000a1', '10430000-0000-4000-8000-0000000000a2', '1043-SI', 'abierto'),
  ('10430000-0000-4000-8000-0000000000c2', '10430000-0000-4000-8000-0000000000a1', '10430000-0000-4000-8000-0000000000a3', '1043-NO', 'abierto'),
  ('10430000-0000-4000-8000-0000000000c3', '10430000-0000-4000-8000-0000000000a1', '10430000-0000-4000-8000-0000000000a2', '1043-LIQ', 'liquidado');

set local role service_role;
do $$
declare
  A constant uuid := '10430000-0000-4000-8000-0000000000a1';
  B constant uuid := '10430000-0000-4000-8000-0000000000b1';
  o1 constant uuid := '10430000-0000-4000-8000-0000000000a2';
  o2 constant uuid := '10430000-0000-4000-8000-0000000000a3';
  v1 constant uuid := '10430000-0000-4000-8000-0000000000c1';
  v2 constant uuid := '10430000-0000-4000-8000-0000000000c2';
  v3 constant uuid := '10430000-0000-4000-8000-0000000000c3';
  n integer; malos integer := 0;
begin
  -- (b)
  if public.responder_gastos_viaje(B, v1, o1, 'si') <> 'no_encontrado' then raise exception '1043(b): guardó con otra flota'; end if;
  if public.responder_gastos_viaje(A, v1, o2, 'si') <> 'no_encontrado' then raise exception '1043(b): guardó con otro operador'; end if;
  if public.responder_gastos_viaje(A, v3, o1, 'si') <> 'no_encontrado' then raise exception '1043(b): guardó en un viaje liquidado'; end if;
  if exists (select 1 from public.viaje_gastos_respuesta where tenant_id in (A, B)) then raise exception '1043(b): quedó una fila'; end if;

  -- (a)
  if public.responder_gastos_viaje(A, v1, o1, 'si', '2026-12-24T12:00:00Z') <> 'guardado' then raise exception '1043(a): no guardó la primera'; end if;
  if public.responder_gastos_viaje(A, v1, o1, 'no', '2026-12-24T13:00:00Z') <> 'ya_respondio' then raise exception '1043(a): aceptó una segunda'; end if;
  if (select respuesta || '|' || operador_id || '|' || (respondido_en = '2026-12-24T12:00:00Z') from public.viaje_gastos_respuesta where viaje_id = v1) <> 'si|' || o1 || '|true' then
    raise exception '1043(a): la segunda pisó a la primera'; end if;
  if public.responder_gastos_viaje(A, v2, o2, 'no') <> 'guardado' then raise exception '1043(a): no guardó el «no»'; end if;

  -- (c)
  begin perform public.responder_gastos_viaje(A, v1, o1, 'quizá'); raise exception '1043(c): aceptó una respuesta fuera de si/no';
  exception when invalid_parameter_value then null; end;
  begin perform public.responder_gastos_viaje(A, v1, null, 'si'); raise exception '1043(c): aceptó sin operador';
  exception when invalid_parameter_value then null; end;

  -- (d)
  update public.viaje_gastos_respuesta set aviso_reclamado_en = now() where viaje_id = v1 and tenant_id = A and respuesta = 'si' and aviso_reclamado_en is null and atendido_en is null;
  get diagnostics n = row_count; if n <> 1 then raise exception '1043(d): no se pudo reclamar el aviso'; end if;
  update public.viaje_gastos_respuesta set aviso_reclamado_en = now() where viaje_id = v1 and tenant_id = A and respuesta = 'si' and aviso_reclamado_en is null and atendido_en is null;
  get diagnostics n = row_count; if n <> 0 then raise exception '1043(d): el aviso se reclamó dos veces'; end if;
  begin update public.viaje_gastos_respuesta set aviso_reclamado_en = now() where viaje_id = v2; raise exception '1043(d): avisó de un «no»';
  exception when check_violation then null; end;

  -- (e)
  begin update public.viaje_gastos_respuesta set atendido_en = now() where viaje_id = v1; exception when check_violation then malos := malos + 1; end;
  begin update public.viaje_gastos_respuesta set atendido_en = now(), atendido_email = 'a@ejemplo.test', atendido_motivo = '    x' where viaje_id = v1; exception when check_violation then malos := malos + 1; end;
  begin update public.viaje_gastos_respuesta set atendido_en = now(), atendido_email = 'a@ejemplo.test', atendido_motivo = 'Vale generado' where viaje_id = v2; exception when check_violation then malos := malos + 1; end;
  if malos <> 3 then raise exception '1043(e): solo se rechazaron % de 3 atenciones inválidas', malos; end if;
  update public.viaje_gastos_respuesta set atendido_en = now(), atendido_email = 'a@ejemplo.test', atendido_motivo = 'Vale generado' where viaje_id = v1 and tenant_id = A and respuesta = 'si' and atendido_en is null;
  get diagnostics n = row_count; if n <> 1 then raise exception '1043(e): no se pudo atender'; end if;
end $$;
reset role;

\i supabase/migrations/1043_viaje_gastos_respuesta.sql

do $$
declare
  v1 constant uuid := '10430000-0000-4000-8000-0000000000c1';
  f constant text := 'public.responder_gastos_viaje(uuid, uuid, uuid, text, timestamptz)';
  r text;
begin
  if (select atendido_email from public.viaje_gastos_respuesta where viaje_id = v1) is distinct from 'a@ejemplo.test' then raise exception '1043(g): reaplicar cambió lo guardado'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.viaje_gastos_respuesta'::regclass) then raise exception '1043(f): sin RLS'; end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.viaje_gastos_respuesta', 'select') or has_table_privilege(r, 'public.viaje_gastos_respuesta', 'insert')
      or has_table_privilege(r, 'public.viaje_gastos_respuesta', 'update') or has_table_privilege(r, 'public.viaje_gastos_respuesta', 'delete')
      or has_function_privilege(r, f, 'execute') then raise exception '1043(f): % tiene acceso', r; end if;
  end loop;
  if not has_function_privilege('service_role', f, 'execute') then raise exception '1043(f): service_role no puede responder'; end if;
  delete from public.viaje where id = v1;
  if exists (select 1 from public.viaje_gastos_respuesta where viaje_id = v1) then raise exception '1043(g): borrar el viaje no se llevó su respuesta'; end if;
end $$;

rollback;
