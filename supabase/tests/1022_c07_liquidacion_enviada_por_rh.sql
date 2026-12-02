\set ON_ERROR_STOP on
-- 1022 (C07, re-auditoría 1-dic-2026) — el histórico de liquidaciones cuyo desglose ya salió a RH pasa a `enviada`.
-- Contra Postgres REAL, datos sintéticos, rollback. Contrato:
--   (1) canal `correo` + entrega `rh` enviada/entregada → `enviada`, enviada_en = la primera salida, UN evento `enviada` origen 1022;
--   (2) canal `ambos` CON PDF NO se toca (es el trabajo de WhatsApp al operador); `ambos` SIN PDF sí pasa a `enviada`;
--   (3) sin entrega `rh` salida (pendiente, rebotada, fallida) NO se toca;
--   (4) una `fallida` o una ya `enviada` NO se reinterpreta;
--   (5) otra flota con canal `correo` no arrastra a esta: el cruce es por (tenant, liquidación);
--   (6) reaplicar no cambia nada ni duplica eventos (idempotente).
begin;

insert into public.tenant (id, nombre) values
  ('10220000-0000-4000-8000-0000000000a1', 'Flota correo 1022'),
  ('10220000-0000-4000-8000-0000000000b1', 'Flota ambos 1022');
insert into public.liquidacion_correo_config (tenant_id, canal) values
  ('10220000-0000-4000-8000-0000000000a1', 'correo'),
  ('10220000-0000-4000-8000-0000000000b1', 'ambos');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10220000-0000-4000-8000-0000000000c1', '10220000-0000-4000-8000-0000000000a1', 'OPERADOR 1022 A', '+520000001022'),
  ('10220000-0000-4000-8000-0000000000c2', '10220000-0000-4000-8000-0000000000b1', 'OPERADOR 1022 B', '+520000001023');

-- d1 sale (2 filas rh, enviada + entregada) · d2 sin salir (pendiente + rebotada) · d3 fallida con rh enviada · d4 ya enviada
-- d5 en la flota `ambos` con PDF y rh enviada · d6 en la flota `ambos` SIN PDF y rh enviada.
insert into public.liquidacion_externa (id, tenant_id, clave_externa, huella, operador_id, periodo_desde, periodo_hasta, conceptos, total, moneda, pdf_origen, estado)
select x.id::uuid, x.t::uuid, x.clave, encode(sha256(convert_to(x.clave, 'UTF8')), 'hex'), x.op::uuid, '2026-11-20', '2026-11-27', '[{"concepto":"sintetico","importe":1}]'::jsonb, 1, 'MXN', 'generado', x.estado
  from (values
    ('10220000-0000-4000-8000-0000000000d1', '10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000c1', 'BIT-1022-1', 'pendiente'),
    ('10220000-0000-4000-8000-0000000000d2', '10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000c1', 'BIT-1022-2', 'pendiente'),
    ('10220000-0000-4000-8000-0000000000d3', '10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000c1', 'BIT-1022-3', 'fallida'),
    ('10220000-0000-4000-8000-0000000000d4', '10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000c1', 'BIT-1022-4', 'pendiente'),
    ('10220000-0000-4000-8000-0000000000d5', '10220000-0000-4000-8000-0000000000b1', '10220000-0000-4000-8000-0000000000c2', 'BIT-1022-5', 'pendiente'),
    ('10220000-0000-4000-8000-0000000000d6', '10220000-0000-4000-8000-0000000000b1', '10220000-0000-4000-8000-0000000000c2', 'BIT-1022-6', 'pendiente')
  ) as x(id, t, op, clave, estado);
update public.liquidacion_externa set pdf_ruta = '10220000-0000-4000-8000-0000000000b1/externas/d5.pdf'
 where id = '10220000-0000-4000-8000-0000000000d5';
update public.liquidacion_externa set estado = 'enviada', enviada_en = '2026-11-01T12:00:00Z'
 where id = '10220000-0000-4000-8000-0000000000d4';

insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, estado, resend_id, enviada_en, entregada_en) values
  ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000d1', 'rh', 'rh.uno@ejemplo.test', 'entregada', 're_1022_a/1', '2026-11-28T15:00:00Z', '2026-11-28T15:01:00Z'),
  ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000d1', 'rh', 'rh.dos@ejemplo.test', 'enviada', 're_1022_a/2', '2026-11-28T14:00:00Z', null),
  ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000d2', 'rh', 'rh.uno@ejemplo.test', 'pendiente', null, null, null),
  ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000d2', 'rh', 'rh.dos@ejemplo.test', 'rebotada', 're_1022_b/1', null, null),
  ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000d3', 'rh', 'rh.uno@ejemplo.test', 'enviada', 're_1022_c/1', '2026-11-28T14:00:00Z', null),
  ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000d4', 'rh', 'rh.uno@ejemplo.test', 'enviada', 're_1022_d/1', '2026-11-28T14:00:00Z', null),
  ('10220000-0000-4000-8000-0000000000b1', '10220000-0000-4000-8000-0000000000d5', 'rh', 'rh.uno@ejemplo.test', 'enviada', 're_1022_e/1', '2026-11-28T14:00:00Z', null),
  ('10220000-0000-4000-8000-0000000000b1', '10220000-0000-4000-8000-0000000000d6', 'rh', 'rh.uno@ejemplo.test', 'enviada', 're_1022_f/1', '2026-11-28T14:00:00Z', null);

\ir ../migrations/1022_c07_liquidacion_enviada_por_rh.sql
\ir ../migrations/1022_c07_liquidacion_enviada_por_rh.sql

do $$
declare r record; n int;
begin
  -- (1) d1 pasa a enviada con la primera salida y un solo evento, aunque la migración corrió dos veces (6).
  select estado, enviada_en into r from public.liquidacion_externa where id = '10220000-0000-4000-8000-0000000000d1';
  if r.estado <> 'enviada' or r.enviada_en <> '2026-11-28T14:00:00Z'::timestamptz then
    raise exception '1022(1): d1 debía quedar enviada con la primera salida (%, %)', r.estado, r.enviada_en;
  end if;
  select count(*) into n from public.liquidacion_externa_evento
   where liquidacion_externa_id = '10220000-0000-4000-8000-0000000000d1' and tipo = 'enviada' and detalle->>'origen' = '1022'
     and detalle->>'rol' = 'rh' and detalle->>'canal' = 'correo';
  if n <> 1 then raise exception '1022(1/6): esperado 1 evento de d1, hay %', n; end if;

  -- (3) d2 sin salida confirmada sigue pendiente.
  if (select estado from public.liquidacion_externa where id = '10220000-0000-4000-8000-0000000000d2') <> 'pendiente' then
    raise exception '1022(3): d2 no salió a RH y cambió de estado';
  end if;
  -- (4) d3 fallida y d4 ya enviada no se tocan (d4 conserva su enviada_en).
  if (select estado from public.liquidacion_externa where id = '10220000-0000-4000-8000-0000000000d3') <> 'fallida' then
    raise exception '1022(4): una fallida no se reinterpreta';
  end if;
  if (select enviada_en from public.liquidacion_externa where id = '10220000-0000-4000-8000-0000000000d4') <> '2026-11-01T12:00:00Z'::timestamptz then
    raise exception '1022(4): d4 ya estaba enviada y su fecha cambió';
  end if;
  -- (2/5) d5, de la flota `ambos` y con PDF, sigue pendiente aunque su RH salió y otra flota tenga canal correo.
  if (select estado from public.liquidacion_externa where id = '10220000-0000-4000-8000-0000000000d5') <> 'pendiente' then
    raise exception '1022(2): canal ambos con PDF es del WhatsApp al operador; no debía cambiar';
  end if;
  -- (2) d6, de la flota `ambos` y SIN PDF (WhatsApp la aparta), pasa a enviada.
  if (select estado from public.liquidacion_externa where id = '10220000-0000-4000-8000-0000000000d6') <> 'enviada' then
    raise exception '1022(2): canal ambos sin PDF debía pasar a enviada';
  end if;
  -- Solo los eventos de d1 y d6.
  select count(*) into n from public.liquidacion_externa_evento
   where tenant_id in ('10220000-0000-4000-8000-0000000000a1', '10220000-0000-4000-8000-0000000000b1') and detalle->>'origen' = '1022';
  if n <> 2 then raise exception '1022: esperados 2 eventos en total, hay %', n; end if;
end $$;

rollback;
