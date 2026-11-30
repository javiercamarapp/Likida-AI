\set ON_ERROR_STOP on
-- 1016 (lote A1, auditoría 30-nov-2026) — anotación atómica del correo de lote de RH: solo las filas `enviando` con SU token y de
-- SU flota pasan a `enviada` con `resend_id = <id>/<fila>`; la repetición no cambia nada; los argumentos mal formados se rechazan;
-- solo service_role ejecuta. Datos sintéticos; corre en ci-postgres tras todas las migraciones y termina en rollback.
begin;
set local session_replication_role = replica; -- sin FKs: la prueba no necesita flotas ni liquidaciones reales

do $$
declare
  t1 constant uuid := '91016000-0000-4000-8000-0000000000a1';
  t2 constant uuid := '91016000-0000-4000-8000-0000000000a2';
  l1 constant uuid := '91016000-0000-4000-8000-0000000000b1';
  f1 constant uuid := '91016000-0000-4000-8000-0000000000c1';
  f2 constant uuid := '91016000-0000-4000-8000-0000000000c2';
  f3 constant uuid := '91016000-0000-4000-8000-0000000000c3';
  f4 constant uuid := '91016000-0000-4000-8000-0000000000c4';
  k1 constant uuid := '91016000-0000-4000-8000-0000000000d1';
  k2 constant uuid := '91016000-0000-4000-8000-0000000000d2';
  k3 constant uuid := '91016000-0000-4000-8000-0000000000d3';
  k4 constant uuid := '91016000-0000-4000-8000-0000000000d4';
  n int; err text; r record;
begin
  insert into public.liquidacion_entrega_correo (id, tenant_id, liquidacion_externa_id, rol, correo, estado, claim_token, claim_expira_en, ultimo_error) values
    (f1, t1, l1, 'rh', 'a.rh@ejemplo.test', 'enviando', k1, now(), 'lote: marca'),
    (f2, t1, l1, 'rh', 'b.rh@ejemplo.test', 'enviando', k2, now(), 'lote: marca'),
    (f3, t1, l1, 'rh', 'c.rh@ejemplo.test', 'enviando', k3, now(), null),
    (f4, t2, l1, 'rh', 'd.rh@ejemplo.test', 'enviando', k4, now(), null);

  -- 1. Una sola sentencia anota las filas propias; la de token ajeno (f3 con k4) y la de otra flota (f4) no se tocan.
  n := public.marcar_lote_correo_enviado(t1, array[f1, f2, f3, f4], array[k1, k2, k4, k4], 're_1016', now());
  if n <> 2 then raise exception '1016(1): debía anotar 2 filas y anotó %', n; end if;
  for r in select id, estado, resend_id, ultimo_error, claim_token from public.liquidacion_entrega_correo where id in (f1, f2) loop
    if r.estado <> 'enviada' or r.resend_id <> 're_1016/' || r.id::text or r.ultimo_error is not null or r.claim_token is not null then
      raise exception '1016(1): fila % mal anotada (%, %)', r.id, r.estado, r.resend_id;
    end if;
  end loop;
  if exists (select 1 from public.liquidacion_entrega_correo where id in (f3, f4) and estado <> 'enviando') then
    raise exception '1016(1): una fila ajena cambió de estado';
  end if;

  -- 2. Idempotente: repetir no cambia nada.
  n := public.marcar_lote_correo_enviado(t1, array[f1, f2], array[k1, k2], 're_1016', now());
  if n <> 0 then raise exception '1016(2): la repetición debía anotar 0 y anotó %', n; end if;

  -- 3. Argumentos mal formados.
  begin perform public.marcar_lote_correo_enviado(t1, array[f3], array[]::uuid[], 're_x'); raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1016(3): largos distintos debían fallar'; end if; end;
  begin perform public.marcar_lote_correo_enviado(t1, array[f3], array[k3], 're/x'); raise exception 'no lanzo';
  exception when others then get stacked diagnostics err = message_text; if err = 'no lanzo' then raise exception '1016(3): un id con / debía fallar'; end if; end;

  -- 4. Solo service_role ejecuta.
  if has_function_privilege('anon', 'public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz)', 'execute') then
    raise exception '1016(4): anon/authenticated no deben ejecutar la función';
  end if;
  if not has_function_privilege('service_role', 'public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz)', 'execute') then
    raise exception '1016(4): service_role debe ejecutar la función';
  end if;
end $$;

rollback;
