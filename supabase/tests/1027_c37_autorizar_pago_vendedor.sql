\set ON_ERROR_STOP on
-- 1027 (C37/R07-07, re-auditoría 1-dic-2026) — autorizar pagos a vendedor sin pasar del saldo, contra Postgres REAL
-- (datos sintéticos, rollback). Contrato:
--   (1) dos pagos del mismo vendedor que juntos exceden el saldo: el primero se autoriza y el segundo ve el saldo ya descontado;
--   (2) un monto menor dentro del saldo restante sí pasa; el saldo nunca queda negativo;
--   (3) ya autorizado, inexistente y sin CFDI se dicen con su resultado, sin escribir;
--   (4) la función bloquea los pagos del vendedor (for update) y solo service_role la ejecuta.
begin;
set local session_replication_role = replica; -- la siembra no necesita vendedor ni factura reales

do $$
declare
  v constant uuid := '10270000-0000-4000-8000-0000000000a1';
  actor constant uuid := '10270000-0000-4000-8000-0000000000a9';
  cfdi constant text := '10270000-0000-4000-8000-0000000000c1';
begin
  -- Vendedor y actor reales en app_user: con el rol de réplica apagado la llave foránea de la autorización se revisa.
  insert into public.app_user (id, tenant_id, email, rol) values
    (v, '10270000-0000-4000-8000-0000000000e1', 'vendedor1027@example.invalid', 'flota_admin'),
    (actor, '10270000-0000-4000-8000-0000000000e1', 'actor1027@example.invalid', 'flota_admin');
  insert into public.bo_comision_mov (vendedor_id, periodo, tipo, concepto, base_cobrada, pct_aplicado, monto, factura_saas_id)
  values (v, '2026-10-01', 'devengo', 'primer_mes', 2000, 0.5, 1000.00, '10270000-0000-4000-8000-0000000000f1');
  insert into public.bo_pago_vendedor (id, vendedor_id, periodo, monto_autorizado, cfdi_honorarios_uuid, estado) values
    ('10270000-0000-4000-8000-0000000000b1', v, '2026-10-01', 800.00, cfdi, 'borrador'),
    ('10270000-0000-4000-8000-0000000000b2', v, '2026-11-01', 800.00, cfdi, 'borrador'),
    ('10270000-0000-4000-8000-0000000000b3', v, '2026-12-01', 100.00, null, 'borrador');
end $$;

set local session_replication_role = origin; -- la autorización corre con el disparador de transiciones de la 1010 encendido

do $$
declare
  v constant uuid := '10270000-0000-4000-8000-0000000000a1';
  actor constant uuid := '10270000-0000-4000-8000-0000000000a9';
  r jsonb;
begin
  -- (1) el primero pasa; el segundo, por 800, ya no cabe en los 200 que quedan.
  r := public.bo_autorizar_pago_vendedor('10270000-0000-4000-8000-0000000000b1', null, actor);
  if r->>'resultado' <> 'ok' or (r->>'monto_cent')::bigint <> 80000 then raise exception '1027(1): el primero debía autorizarse (%)', r; end if;
  r := public.bo_autorizar_pago_vendedor('10270000-0000-4000-8000-0000000000b2', null, actor);
  if r->>'resultado' <> 'monto_excede_saldo' or (r->>'saldo_cent')::bigint <> 20000 then raise exception '1027(1): el segundo debía exceder el saldo (%)', r; end if;
  if (select estado from public.bo_pago_vendedor where id = '10270000-0000-4000-8000-0000000000b2') <> 'borrador' then
    raise exception '1027(1): el segundo no debía escribirse';
  end if;

  -- (2) por 150 sí cabe; después el saldo es 50, nunca negativo.
  r := public.bo_autorizar_pago_vendedor('10270000-0000-4000-8000-0000000000b2', 15000, actor);
  if r->>'resultado' <> 'ok' then raise exception '1027(2): 150 dentro del saldo debía pasar (%)', r; end if;
  if (select monto_autorizado from public.bo_pago_vendedor where id = '10270000-0000-4000-8000-0000000000b2') <> 150.00 then
    raise exception '1027(2): el monto autorizado debía quedar en 150';
  end if;
  if public.bo_saldo_comision(v) <> 50.00 then raise exception '1027(2): el saldo debía quedar en 50 (%)', public.bo_saldo_comision(v); end if;

  -- (3) los rechazos se dicen sin escribir.
  r := public.bo_autorizar_pago_vendedor('10270000-0000-4000-8000-0000000000b1', null, actor);
  if r->>'resultado' <> 'ya_autorizado' then raise exception '1027(3): ya autorizado (%)', r; end if;
  r := public.bo_autorizar_pago_vendedor('10270000-0000-4000-8000-00000000dead', null, actor);
  if r->>'resultado' <> 'no_existe' then raise exception '1027(3): inexistente (%)', r; end if;
  r := public.bo_autorizar_pago_vendedor('10270000-0000-4000-8000-0000000000b3', null, actor);
  if r->>'resultado' <> 'cfdi_honorarios' then raise exception '1027(3): sin CFDI (%)', r; end if;
  if (select estado from public.bo_pago_vendedor where id = '10270000-0000-4000-8000-0000000000b3') <> 'borrador' then
    raise exception '1027(3): el pago sin CFDI no debía moverse';
  end if;

  -- (4) candado y permisos.
  if pg_get_functiondef('public.bo_autorizar_pago_vendedor(uuid, bigint, uuid)'::regprocedure) !~* 'for update' then
    raise exception '1027(4): la función debía bloquear los pagos del vendedor';
  end if;
  if has_function_privilege('anon', 'public.bo_autorizar_pago_vendedor(uuid, bigint, uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.bo_autorizar_pago_vendedor(uuid, bigint, uuid)', 'execute') then
    raise exception '1027(4): anon y authenticated no ejecutan la función';
  end if;
  if not has_function_privilege('service_role', 'public.bo_autorizar_pago_vendedor(uuid, bigint, uuid)', 'execute') then
    raise exception '1027(4): service_role debía poder ejecutarla';
  end if;
end $$;

rollback;
