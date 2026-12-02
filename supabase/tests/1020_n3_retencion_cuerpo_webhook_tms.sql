\set ON_ERROR_STOP on
-- 1020 (N3, re-auditoría 1-dic-2026) — retención del cuerpo crudo del webhook del TMS.
-- Corre en ci-postgres tras todas las migraciones, con datos sintéticos propios, y termina en rollback.
-- Contrato:
--   · Encola solo `<tenant>/webhook-tms/…` del bucket `liquidaciones` con más de p_dias días.
--   · No toca otros buckets, otras carpetas ni cuerpos recientes.
--   · No re-encola lo ya encolado (el lote avanza aunque la API de Storage aún no borre).
--   · Rechaza plazos por debajo del piso (30 días) y topes fuera de rango.
--   · Solo service_role la ejecuta.
begin;

insert into storage.buckets(id, name) values ('liquidaciones', 'liquidaciones') on conflict (id) do nothing;
insert into storage.buckets(id, name) values ('comprobantes', 'comprobantes') on conflict (id) do nothing;

insert into storage.objects(bucket_id, name, created_at) values
  ('liquidaciones', '10200000-0000-4000-8000-000000000001/webhook-tms/2026-08-01/aaa1.json', '2026-08-01T12:00:00Z'),
  ('liquidaciones', '10200000-0000-4000-8000-000000000001/webhook-tms/2026-08-02/aaa2.json', '2026-08-02T12:00:00Z'),
  ('liquidaciones', '10200000-0000-4000-8000-000000000001/webhook-tms/2026-11-25/reciente.json', '2026-11-25T12:00:00Z'),
  ('liquidaciones', '10200000-0000-4000-8000-000000000001/externas/2026-08-01/liq.pdf', '2026-08-01T12:00:00Z'),
  ('liquidaciones', '10200000-0000-4000-8000-000000000001/otra/webhook-tms/x.json', '2026-08-01T12:00:00Z'),
  ('comprobantes', '10200000-0000-4000-8000-000000000001/webhook-tms/2026-08-01/ajeno.json', '2026-08-01T12:00:00Z');

do $prueba$
declare r jsonb; n int;
begin
  -- 1. Plazo bajo el piso o tope fuera de rango: rebota.
  begin
    perform public.purgar_cuerpo_webhook_tms(29, 500, '2026-12-01T00:00:00Z');
    raise exception '1020: aceptó p_dias = 29 (piso 30)';
  exception when sqlstate 'PU001' then null;
  end;
  begin
    perform public.purgar_cuerpo_webhook_tms(90, 0, '2026-12-01T00:00:00Z');
    raise exception '1020: aceptó p_limite = 0';
  exception when sqlstate 'PU001' then null;
  end;

  -- 2. Con tope 1: encola el más viejo y marca parcial.
  r := public.purgar_cuerpo_webhook_tms(90, 1, '2026-12-01T00:00:00Z');
  if (r->>'encolados')::int <> 1 or (r->>'parcial')::boolean is not true then
    raise exception '1020: primera vuelta con tope 1 debía encolar 1 y marcar parcial, dio %', r;
  end if;

  -- 3. La segunda vuelta AVANZA (no vuelve a elegir el ya encolado) y ya no es parcial.
  r := public.purgar_cuerpo_webhook_tms(90, 500, '2026-12-01T00:00:00Z');
  if (r->>'encolados')::int <> 1 or (r->>'parcial')::boolean is not false then
    raise exception '1020: la segunda vuelta debía encolar solo el otro cuerpo viejo, dio %', r;
  end if;

  -- 4. Exactamente los dos cuerpos viejos de webhook-tms, con su motivo; nada más.
  select count(*) into n from public.storage_huerfano_candidato
   where motivo = 'retencion_cuerpo_webhook_tms' and bucket = 'liquidaciones'
     and nombre in ('10200000-0000-4000-8000-000000000001/webhook-tms/2026-08-01/aaa1.json',
                    '10200000-0000-4000-8000-000000000001/webhook-tms/2026-08-02/aaa2.json');
  if n <> 2 then raise exception '1020: esperaba los 2 cuerpos viejos en la cola, hay %', n; end if;
  select count(*) into n from public.storage_huerfano_candidato
   where nombre like '10200000-0000-4000-8000-000000000001/%' and motivo = 'retencion_cuerpo_webhook_tms';
  if n <> 2 then raise exception '1020: encoló algo fuera de webhook-tms viejo (reciente, otra carpeta u otro bucket): % filas', n; end if;

  -- 5. Nada más que encolar: cero, sin error.
  r := public.purgar_cuerpo_webhook_tms(90, 500, '2026-12-01T00:00:00Z');
  if (r->>'encolados')::int <> 0 then raise exception '1020: tercera vuelta debía dar 0, dio %', r; end if;

  -- 6. Solo service_role.
  if has_function_privilege('authenticated', 'public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz)', 'execute')
     or has_function_privilege('anon', 'public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz)', 'execute') then
    raise exception '1020: anon/authenticated no deben poder ejecutar la purga';
  end if;
  if not has_function_privilege('service_role', 'public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz)', 'execute') then
    raise exception '1020: service_role debe poder ejecutar la purga';
  end if;
end $prueba$;

rollback;
