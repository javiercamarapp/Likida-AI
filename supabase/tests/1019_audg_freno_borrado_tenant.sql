-- 1019 — freno al borrado de un tenant con evidencia fiscal (C35 / R08-04, auditoría 30-nov-2026).
-- PostgreSQL efímero, datos sintéticos propios, rollback completo.
--
-- `delete from tenant` arrastra en cascada 221 tablas, incluidos `cfdi_xml` y `factura_emitida`, que el CFF (art. 30)
-- obliga a conservar 5 años. Contrato:
--   · Sin evidencia fiscal (o solo facturas en borrador): se borra igual que antes.
--   · Con evidencia fiscal: el borrado rebota, salvo que la MISMA transacción autorice ese tenant con
--     `set_config('likida.baja_tenant_autorizada', '<id>', true)`.
--   · Tenants de QA (`nombre` que empieza con 'ZZZ '): se borran como siempre (limpieza del motor de QA).

\set ON_ERROR_STOP on

begin;

insert into public.tenant(id, nombre) values
  ('10190000-0000-4000-8000-000000000001', 'Freno 1019 sin fiscal'),
  ('10190000-0000-4000-8000-000000000002', 'Freno 1019 con CFDI'),
  ('10190000-0000-4000-8000-000000000003', 'Freno 1019 con factura emitida'),
  ('10190000-0000-4000-8000-000000000004', 'Freno 1019 solo borrador'),
  ('10190000-0000-4000-8000-000000000005', 'ZZZ QA freno 1019'),
  ('10190000-0000-4000-8000-000000000006', 'Freno 1019 baja autorizada');

insert into public.cfdi_xml(tenant_id, cfdi_uuid, xml) values
  ('10190000-0000-4000-8000-000000000002', 'aaaaaaaa-1019-4000-8000-000000000002', '<cfdi/>'),
  ('10190000-0000-4000-8000-000000000005', 'aaaaaaaa-1019-4000-8000-000000000005', '<cfdi/>'),
  ('10190000-0000-4000-8000-000000000006', 'aaaaaaaa-1019-4000-8000-000000000006', '<cfdi/>');

insert into public.cliente(id, tenant_id, nombre) values
  ('10191000-0000-4000-8000-000000000003', '10190000-0000-4000-8000-000000000003', 'Cliente 1019 emitida'),
  ('10191000-0000-4000-8000-000000000004', '10190000-0000-4000-8000-000000000004', 'Cliente 1019 borrador');
insert into public.factura_emitida(tenant_id, cliente_id, fecha, subtotal, iva, total, moneda, estatus) values
  ('10190000-0000-4000-8000-000000000003', '10191000-0000-4000-8000-000000000003', current_date, 100, 16, 116, 'MXN', 'emitida'),
  ('10190000-0000-4000-8000-000000000004', '10191000-0000-4000-8000-000000000004', current_date, 100, 16, 116, 'MXN', 'borrador');

do $prueba$
declare n int;
begin
  -- 1. Sin evidencia fiscal: se borra.
  delete from public.tenant where id = '10190000-0000-4000-8000-000000000001';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1019 sin fiscal: esperado 1 borrado, obtenido %', n; end if;

  -- 2. Con CFDI: rebota y el tenant (con su XML) sigue ahí.
  begin
    delete from public.tenant where id = '10190000-0000-4000-8000-000000000002';
    raise exception '1019 con CFDI: el borrado debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%evidencia fiscal%' then raise; end if;
  end;
  if not exists (select 1 from public.cfdi_xml where tenant_id = '10190000-0000-4000-8000-000000000002') then
    raise exception '1019 con CFDI: el XML desapareció';
  end if;

  -- 3. Con factura emitida: rebota.
  begin
    delete from public.tenant where id = '10190000-0000-4000-8000-000000000003';
    raise exception '1019 con factura emitida: el borrado debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%evidencia fiscal%' then raise; end if;
  end;

  -- 4. Una factura en borrador no es evidencia fiscal: se borra.
  delete from public.tenant where id = '10190000-0000-4000-8000-000000000004';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1019 solo borrador: esperado 1 borrado, obtenido %', n; end if;

  -- 5. Tenant de QA: se borra aunque tenga CFDI.
  delete from public.tenant where id = '10190000-0000-4000-8000-000000000005';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1019 QA: esperado 1 borrado, obtenido %', n; end if;

  -- 6. La autorización es POR TENANT: autorizar otro id no abre este.
  perform set_config('likida.baja_tenant_autorizada', '10190000-0000-4000-8000-000000000002', true);
  begin
    delete from public.tenant where id = '10190000-0000-4000-8000-000000000006';
    raise exception '1019 autorización ajena: el borrado debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%evidencia fiscal%' then raise; end if;
  end;

  -- 7. Autorizado explícitamente en la transacción: se borra.
  perform set_config('likida.baja_tenant_autorizada', '10190000-0000-4000-8000-000000000006', true);
  delete from public.tenant where id = '10190000-0000-4000-8000-000000000006';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1019 autorizado: esperado 1 borrado, obtenido %', n; end if;
end
$prueba$;

rollback;
\echo '1019_audg_freno_borrado_tenant: PASS (evidencia fiscal frena el borrado; QA y baja autorizada pasan)'
