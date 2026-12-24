\set ON_ERROR_STOP on
-- 1040 — corregir y cancelar una bitácora contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) la corrección saca de totales a la anterior y omite lo que tenía en cola; (b) cancelar: una vez, con evento, omite lo pendiente,
--   deja terminar lo que ya se envía y borra la propuesta; (c) una cancelada no se corrige, no se reprograma ni admite entregas nuevas;
--   (d) una reemplazada no se cancela y una de otra flota no se encuentra; (e) permisos; (f) correcciones anteriores a la migración y
--   aplicación doble.
begin;

\i supabase/migrations/1040_liquidacion_corregir_y_cancelar.sql

insert into public.tenant (id, nombre) values
  ('10400000-0000-4000-8000-0000000000a1', 'Flota A 1040'),
  ('10400000-0000-4000-8000-0000000000b1', 'Flota B 1040');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10400000-0000-4000-8000-0000000000a2', '10400000-0000-4000-8000-0000000000a1', 'Operador Uno', '5210000010401');

create function pg_temp.recibir(p_clave text, p_n integer, p_total numeric, p_entregas jsonb default '[]') returns uuid language sql as $f$
  select (public.recibir_desglose_atomico('10400000-0000-4000-8000-0000000000a1',
    jsonb_build_object('clave_externa', p_clave, 'huella', encode(sha256((p_clave || p_total)::bytea), 'hex'), 'operador_id', '10400000-0000-4000-8000-0000000000a2',
      'folios_viaje', '[]'::jsonb, 'viaje_ids', '[]'::jsonb, 'periodo_desde', '2026-12-01', 'periodo_hasta', '2026-12-05',
      'conceptos', '[{"clave":"X","descripcion":"Viaje","tipo":"percepcion","monto":10}]'::jsonb, 'total', p_total, 'moneda', 'MXN', 'pdf_origen', 'generado'),
    jsonb_build_object('bitacora', regexp_replace(p_clave, '-R[0-9]+$', ''), 'total_origen', 'tms', 'correccion_n', p_n),
    '{}'::jsonb, p_entregas)->>'liquidacion_id')::uuid;
$f$;
create function pg_temp.fuera(p_clave text) returns text language sql as $f$
  select fuera_de_totales from public.liquidacion_externa where tenant_id = '10400000-0000-4000-8000-0000000000a1' and clave_externa = p_clave;
$f$;

do $$
declare
  A constant uuid := '10400000-0000-4000-8000-0000000000a1';
  B constant uuid := '10400000-0000-4000-8000-0000000000b1';
  correos constant jsonb := '[{"rol":"operador","correo":"uno@ejemplo.test"},{"rol":"rh","correo":"rh@ejemplo.test"}]';
  v_id uuid; v_r uuid; v_e uuid; r jsonb;
begin
  -- (a)
  v_id := pg_temp.recibir('BIT-1', 0, 100, correos);
  update public.liquidacion_entrega_correo set estado = 'enviada', enviada_en = now(), resend_id = '1040-1' where liquidacion_externa_id = v_id and rol = 'operador';
  v_r := pg_temp.recibir('BIT-1-R1', 1, 120, correos);
  if pg_temp.fuera('BIT-1') is distinct from 'reemplazada' or pg_temp.fuera('BIT-1-R1') is not null then raise exception '1040(a): la corrección no tomó el lugar de la original'; end if;
  if (select string_agg(estado, ',' order by rol) from public.liquidacion_entrega_correo where liquidacion_externa_id = v_id) <> 'enviada,omitida' then
    raise exception '1040(a): lo pendiente de la original no se omitió (o se tocó lo enviado)'; end if;
  perform pg_temp.recibir('BIT-1-R2', 2, 130);
  if (select count(*) from public.liquidacion_externa where tenant_id = A and clave_externa like 'BIT-1%' and fuera_de_totales is null) <> 1 then
    raise exception '1040(a): debe quedar una sola versión en totales'; end if;

  -- (d)
  if public.cancelar_liquidacion_externa(A, v_id, 'persona', 'motivo')->>'resultado' <> 'reemplazada' then raise exception '1040(d): canceló una reemplazada'; end if;
  if public.cancelar_liquidacion_externa(B, v_r, 'persona', 'motivo')->>'resultado' <> 'no_encontrada' then raise exception '1040(d): canceló la de otra flota'; end if;
  begin
    perform public.cancelar_liquidacion_externa(A, v_r, 'persona', '  ');
    raise exception '1040(b): canceló sin motivo';
  exception when invalid_parameter_value then null; end;

  -- (b)
  v_id := pg_temp.recibir('BIT-2', 0, 200, correos || '[{"rol":"archivo","correo":"archivo@ejemplo.test"}]');
  update public.liquidacion_entrega_correo set estado = 'enviada', enviada_en = now(), resend_id = '1040-2' where liquidacion_externa_id = v_id and rol = 'operador';
  update public.liquidacion_entrega_correo set estado = 'enviando', claim_token = gen_random_uuid(), claim_expira_en = now() + interval '1 minute'
   where liquidacion_externa_id = v_id and rol = 'rh' returning id into v_e;
  insert into public.liquidacion_correccion_propuesta (liquidacion_externa_id, tenant_id, huella, desglose) values (v_id, A, repeat('a', 64), '{"x":1}');
  insert into public.liquidacion_excepcion (tenant_id, clave_externa, tipo) values (A, 'BIT-2', 'correccion_pendiente');
  r := public.cancelar_liquidacion_externa(A, v_id, 'persona-1', 'Se liquidó dos veces');
  if r <> '{"resultado":"cancelada","omitidas":1,"salieron":1,"enCurso":1}'::jsonb then raise exception '1040(b): %', r; end if;
  if public.cancelar_liquidacion_externa(A, v_id, 'persona-2', 'Otra vez')->>'resultado' <> 'ya_cancelada' then raise exception '1040(b): canceló dos veces'; end if;
  if (select count(*) from public.liquidacion_externa_evento where liquidacion_externa_id = v_id and detalle->>'accion' = 'cancelar'
        and detalle->>'actor' = 'persona-1' and detalle->>'nota' = 'Se liquidó dos veces') <> 1 then raise exception '1040(b): evento de cancelación'; end if;
  if exists (select 1 from public.liquidacion_correccion_propuesta where tenant_id = A)
     or exists (select 1 from public.liquidacion_excepcion where tenant_id = A and resuelta_en is null) then raise exception '1040(b): quedó la propuesta o la excepción'; end if;

  -- (c) lo que se estaba enviando y falló no vuelve a la cola; lo que sí salió se anota.
  update public.liquidacion_entrega_correo set estado = 'pendiente', claim_token = null, claim_expira_en = null where id = v_e;
  if (select estado from public.liquidacion_entrega_correo where id = v_e) <> 'omitida' then raise exception '1040(c): volvió a la cola'; end if;
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, generacion, rol, correo) values (A, v_id, 2, 'operador', 'uno@ejemplo.test');
  if exists (select 1 from public.liquidacion_entrega_correo where liquidacion_externa_id = v_id and estado = 'pendiente') then raise exception '1040(c): admitió una entrega nueva'; end if;
  begin
    perform pg_temp.recibir('BIT-2-R1', 1, 210, correos);
    raise exception '1040(c): corrigió una cancelada';
  exception when sqlstate 'P1040' then null; end;
  if exists (select 1 from public.liquidacion_externa where tenant_id = A and clave_externa = 'BIT-2-R1') then raise exception '1040(c): quedó media corrección'; end if;

  -- (e)
  if has_function_privilege('authenticated', 'public.cancelar_liquidacion_externa(uuid,uuid,text,text,timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.cancelar_liquidacion_externa(uuid,uuid,text,text,timestamptz)', 'execute')
     or has_table_privilege('authenticated', 'public.liquidacion_correccion_propuesta', 'select')
     or has_table_privilege('anon', 'public.liquidacion_correccion_propuesta', 'select')
     or not (select relrowsecurity from pg_class where oid = 'public.liquidacion_correccion_propuesta'::regclass) then
    raise exception '1040(e): permisos abiertos'; end if;

  -- (f) una corrección guardada antes de la migración.
  update public.liquidacion_externa set fuera_de_totales = null where tenant_id = A and clave_externa in ('BIT-1', 'BIT-1-R1');
end $$;

\i supabase/migrations/1040_liquidacion_corregir_y_cancelar.sql

do $$
begin
  if pg_temp.fuera('BIT-1') is distinct from 'reemplazada' or pg_temp.fuera('BIT-1-R1') is distinct from 'reemplazada'
     or pg_temp.fuera('BIT-1-R2') is not null or pg_temp.fuera('BIT-2') is distinct from 'cancelada' then
    raise exception '1040(f): reaplicar no marcó lo anterior o cambió lo guardado'; end if;

  -- (g) el recordatorio semanal nace apagado: aplicar la migración no manda correos.
  if (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'liquidacion_correo_config'
        and column_name = 'recordatorio_retenidas' and is_nullable = 'NO') is distinct from 'false' then
    raise exception '1040(g): el recordatorio de retenidas no nace apagado'; end if;
end $$;

rollback;
