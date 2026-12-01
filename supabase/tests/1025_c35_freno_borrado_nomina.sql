\set ON_ERROR_STOP on
-- 1025 (C35 / N9, re-auditoría 1-dic-2026) — el freno al borrado de tenant cubre la nómina y renombrar a «ZZZ » no lo salta.
-- Contra Postgres REAL, datos sintéticos, rollback. Contrato:
--   (1) un tenant con liquidacion_externa (nómina) y sin CFDI ya no se borra;
--   (2) con baja autorizada en la transacción, sí;
--   (3) renombrarlo a 'ZZZ ...' rebota; un tenant sin evidencia sí se renombra y luego se borra;
--   (4) un tenant que ya era de QA ('ZZZ ') con nómina se borra como siempre;
--   (5) el índice de liquidacion.revisada_por existe.
begin;

insert into public.tenant (id, nombre) values
  ('10250000-0000-4000-8000-000000000001', 'Freno 1025 con nómina'),
  ('10250000-0000-4000-8000-000000000002', 'Freno 1025 sin nada'),
  ('10250000-0000-4000-8000-000000000003', 'ZZZ QA freno 1025'),
  ('10250000-0000-4000-8000-000000000004', 'Freno 1025 baja autorizada');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10250000-0000-4000-8000-0000000000c1', '10250000-0000-4000-8000-000000000001', 'OPERADOR 1025 A', '+520000010251'),
  ('10250000-0000-4000-8000-0000000000c3', '10250000-0000-4000-8000-000000000003', 'OPERADOR 1025 C', '+520000010253'),
  ('10250000-0000-4000-8000-0000000000c4', '10250000-0000-4000-8000-000000000004', 'OPERADOR 1025 D', '+520000010254');
insert into public.liquidacion_externa (tenant_id, clave_externa, huella, operador_id, periodo_desde, periodo_hasta, conceptos, total, moneda, pdf_origen)
select t::uuid, 'BIT-1025-' || right(t, 1), encode(sha256(convert_to(t, 'UTF8')), 'hex'), op::uuid, '2026-11-20', '2026-11-27',
       '[{"concepto":"sintetico","importe":1}]'::jsonb, 1, 'MXN', 'generado'
  from (values
    ('10250000-0000-4000-8000-000000000001', '10250000-0000-4000-8000-0000000000c1'),
    ('10250000-0000-4000-8000-000000000003', '10250000-0000-4000-8000-0000000000c3'),
    ('10250000-0000-4000-8000-000000000004', '10250000-0000-4000-8000-0000000000c4')
  ) as x(t, op);

do $prueba$
declare n int;
begin
  -- (1) nómina sin CFDI: rebota.
  begin
    delete from public.tenant where id = '10250000-0000-4000-8000-000000000001';
    raise exception '1025(1): el borrado debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%nómina%' then raise; end if;
  end;

  -- (3) renombrar a ZZZ rebota y el nombre no cambia.
  begin
    update public.tenant set nombre = 'ZZZ disfrazada 1025' where id = '10250000-0000-4000-8000-000000000001';
    raise exception '1025(3): el renombre debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%no se renombra%' then raise; end if;
  end;
  if (select nombre from public.tenant where id = '10250000-0000-4000-8000-000000000001') <> 'Freno 1025 con nómina' then
    raise exception '1025(3): el nombre cambió';
  end if;
  -- Otro renombre cualquiera sí pasa.
  update public.tenant set nombre = 'Freno 1025 con nómina (renombrada)' where id = '10250000-0000-4000-8000-000000000001';

  -- (3) sin evidencia: se renombra a ZZZ y se borra.
  update public.tenant set nombre = 'ZZZ sin nada 1025' where id = '10250000-0000-4000-8000-000000000002';
  delete from public.tenant where id = '10250000-0000-4000-8000-000000000002';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1025(3): sin evidencia debía borrarse (%)', n; end if;

  -- (4) QA de origen con nómina: se borra.
  delete from public.tenant where id = '10250000-0000-4000-8000-000000000003';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1025(4): el tenant de QA debía borrarse (%)', n; end if;

  -- (2) baja autorizada: se borra, y la autorización es por tenant.
  perform set_config('likida.baja_tenant_autorizada', '10250000-0000-4000-8000-000000000004', true);
  begin
    delete from public.tenant where id = '10250000-0000-4000-8000-000000000001';
    raise exception '1025(2): la autorización ajena no debía abrir este tenant';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%nómina%' then raise; end if;
  end;
  delete from public.tenant where id = '10250000-0000-4000-8000-000000000004';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1025(2): la baja autorizada debía borrar (%)', n; end if;

  -- (5) índice.
  if to_regclass('public.liquidacion_revisada_por_idx') is null then
    raise exception '1025(5): falta liquidacion_revisada_por_idx';
  end if;
end
$prueba$;

rollback;
