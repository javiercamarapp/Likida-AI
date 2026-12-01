\set ON_ERROR_STOP on
-- 1024 (C03 / H16-04, re-auditoría 1-dic-2026) — cierre manual versionado de filas de entrega, contra Postgres REAL
-- (datos sintéticos, rollback). Contrato:
--   (1) cierra pendiente/enviando/enviada SIN resend_id de esa flota y rol, con resend_id = <id>/<fila>, sin lease ni ultimo_error;
--   (2) deja UNA fila liqcorreo.cierre_manual en bitacora_auditoria con actor, motivo, id del correo e ids (sin correos);
--   (3) si las filas cerrables no son las esperadas (otra flota, otro rol, ya con resend_id), no cambia NADA;
--   (4) argumentos mal formados rebotan (esperadas distinto, id con «/», motivo corto, fecha futura);
--   (5) solo service_role ejecuta.
begin;
set local session_replication_role = replica; -- sin FKs: la prueba no necesita liquidaciones reales

do $$
declare
  t1 constant uuid := '10240000-0000-4000-8000-0000000000a1';
  t2 constant uuid := '10240000-0000-4000-8000-0000000000a2';
  l1 constant uuid := '10240000-0000-4000-8000-0000000000b1';
  f1 constant uuid := '10240000-0000-4000-8000-0000000000c1';
  f2 constant uuid := '10240000-0000-4000-8000-0000000000c2';
  f3 constant uuid := '10240000-0000-4000-8000-0000000000c3';
  f4 constant uuid := '10240000-0000-4000-8000-0000000000c4';
  f5 constant uuid := '10240000-0000-4000-8000-0000000000c5';
  f6 constant uuid := '10240000-0000-4000-8000-0000000000c6';
  n int; err text; r record;
  firma constant text := 'public.cerrar_entregas_correo_a_mano(uuid, text, uuid[], integer, text, timestamptz, text, text)';
begin
  insert into public.liquidacion_entrega_correo (id, tenant_id, liquidacion_externa_id, rol, correo, estado, claim_token, claim_expira_en, resend_id, ultimo_error) values
    (f1, t1, l1, 'rh', 'a.rh@ejemplo.test', 'pendiente', null, null, null, null),
    (f2, t1, l1, 'rh', 'b.rh@ejemplo.test', 'enviando', gen_random_uuid(), now(), null, 'lote: marca'),
    (f3, t1, l1, 'rh', 'c.rh@ejemplo.test', 'enviada', null, null, null, 'cerrada a mano 30-nov'),
    (f4, t2, l1, 'rh', 'd.rh@ejemplo.test', 'pendiente', null, null, null, null),
    (f5, t1, l1, 'operador', 'e@ejemplo.test', 'pendiente', null, null, null, null),
    (f6, t1, l1, 'rh', 'f.rh@ejemplo.test', 'enviada', null, null, 're_ya/x', null);

  -- (3) Una fila de otra flota en la lista: no cambia nada.
  begin
    perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1, f4], 2, 're_1024', now() - interval '1 hour', 'persona@ejemplo.test', 'cierre de prueba 1024');
    raise exception 'no lanzo';
  exception when others then
    get stacked diagnostics err = message_text;
    if err = 'no lanzo' or err not like '%esperaban%' then raise exception '1024(3): otra flota debía rebotar (%)', err; end if;
  end;
  -- (3) Otro rol y una ya anotada con resend_id: tampoco.
  begin
    perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1, f5], 2, 're_1024', now() - interval '1 hour', 'persona@ejemplo.test', 'cierre de prueba 1024');
    raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024(3): otro rol debía rebotar'; end if; end;
  begin
    perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f6], 1, 're_1024', now() - interval '1 hour', 'persona@ejemplo.test', 'cierre de prueba 1024');
    raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024(3): con resend_id debía rebotar'; end if; end;
  if exists (select 1 from public.liquidacion_entrega_correo where id in (f1, f4, f5) and estado <> 'pendiente')
     or exists (select 1 from public.bitacora_auditoria where accion = 'liqcorreo.cierre_manual' and entidad_id = 're_1024') then
    raise exception '1024(3): un intento rechazado cambió algo';
  end if;

  -- (4) Argumentos mal formados.
  begin perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1], 2, 're_1024', now(), 'persona@ejemplo.test', 'cierre de prueba 1024'); raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024(4): esperadas distinto debía fallar'; end if; end;
  begin perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1], 1, 're/1024', now(), 'persona@ejemplo.test', 'cierre de prueba 1024'); raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024(4): id con / debía fallar'; end if; end;
  begin perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1], 1, 're_1024', now(), 'persona@ejemplo.test', 'corto'); raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024(4): motivo corto debía fallar'; end if; end;
  begin perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1], 1, 're_1024', now() + interval '1 day', 'persona@ejemplo.test', 'cierre de prueba 1024'); raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024(4): fecha futura debía fallar'; end if; end;

  -- (1) El cierre bueno: pendiente, enviando y la enviada sin resend_id del 30-nov.
  n := public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1, f2, f3, f1], 3, 're_1024', '2026-11-30T20:10:00Z', ' persona@ejemplo.test ',
         'Correo de lote 14:10 confirmado con RH; cierre sin reenvío');
  if n <> 3 then raise exception '1024(1): debía cerrar 3 filas y cerró %', n; end if;
  for r in select id, estado, resend_id, ultimo_error, claim_token, enviada_en from public.liquidacion_entrega_correo where id in (f1, f2, f3) loop
    if r.estado <> 'enviada' or r.resend_id <> 're_1024/' || r.id::text or r.ultimo_error is not null or r.claim_token is not null
       or r.enviada_en <> '2026-11-30T20:10:00Z'::timestamptz then
      raise exception '1024(1): fila % mal cerrada (%, %)', r.id, r.estado, r.resend_id;
    end if;
  end loop;

  -- (2) Una fila en la bitácora, sin correos.
  select count(*) into n from public.bitacora_auditoria
   where tenant_id = t1 and accion = 'liqcorreo.cierre_manual' and entidad_id = 're_1024' and actor_email = 'persona@ejemplo.test'
     and (detalle->>'filas')::int = 3 and detalle->>'origen' = '1024' and jsonb_array_length(detalle->'ids') = 3
     and detalle::text not like '%@ejemplo.test%';
  if n <> 1 then raise exception '1024(2): esperada 1 fila de bitácora, hay %', n; end if;

  -- Repetir el mismo cierre rebota (ya tienen resend_id) y no escribe otra constancia.
  begin
    perform public.cerrar_entregas_correo_a_mano(t1, 'rh', array[f1, f2, f3], 3, 're_1024', '2026-11-30T20:10:00Z', 'persona@ejemplo.test', 'Correo de lote 14:10 repetido');
    raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1024: repetir debía rebotar'; end if; end;

  -- (5) Solo service_role.
  if has_function_privilege('anon', firma, 'execute') or has_function_privilege('authenticated', firma, 'execute') then
    raise exception '1024(5): anon/authenticated no deben ejecutar la función';
  end if;
  if not has_function_privilege('service_role', firma, 'execute') then
    raise exception '1024(5): service_role debe ejecutar la función';
  end if;
end $$;

rollback;
