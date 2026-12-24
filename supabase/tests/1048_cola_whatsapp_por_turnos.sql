\set ON_ERROR_STOP on
-- 1048 — reparto de la cola de salida de WhatsApp. Contra Postgres real:
--   (a) la alerta crítica de GPS sale primero aunque sea la más nueva;
--   (b) un número con muchas salidas viejas no deja sin turno a los demás;
--   (c) lo vencido y lo que aún no toca no se reclama; dos reclamos no repiten fila;
--   (d) solo service_role.
begin;
delete from public.wa_outbox;
insert into public.wa_outbox (payload, proximo_intento_en, creada_en)
  select jsonb_build_object('to', '5210000000001', 'n', g), now() - interval '3 hours' + g * interval '1 second', now() - interval '3 hours'
    from generate_series(1, 60) g;
insert into public.wa_outbox (payload, proximo_intento_en) values
  ('{"to":"5210000000002","n":"b"}', now() - interval '1 minute'),
  ('{"to":"5210000000003","n":"c"}', now() - interval '1 minute');
insert into public.wa_outbox (dedupe_key, payload, proximo_intento_en) values
  ('gps:prueba:1048', '{"to":"5210000000004","n":"gps"}', now());
insert into public.wa_outbox (payload, proximo_intento_en) values ('{"to":"5210000000005","n":"futura"}', now() + interval '1 hour');
insert into public.wa_outbox (payload, proximo_intento_en, vence_en) values ('{"to":"5210000000006","n":"vencida"}', now() - interval '1 hour', now() - interval '1 minute');
set local role service_role;
do $$
declare a text[]; b text[]; i1 uuid[]; i2 uuid[];
begin
  select array_agg(payload->>'n') into a from public.reclamar_wa_outbox(1, 90);
  if a is distinct from array['gps'] then raise exception '(a) la alerta crítica no salió primero: %', a; end if;
  select array_agg(payload->>'n'), array_agg(id) into b, i1 from public.reclamar_wa_outbox(3, 90);
  if not (b @> array['b', 'c', '1']) then raise exception '(b) un número acaparó la cola: %', b; end if;
  select array_agg(payload->>'n'), array_agg(id) into b, i2 from public.reclamar_wa_outbox(100, 90);
  if cardinality(b) <> 59 or b && array['futura', 'vencida'] or i1 && i2 then raise exception '(c) reclamo incorrecto: %', cardinality(b); end if;
  if has_function_privilege('anon', 'public.reclamar_wa_outbox(integer,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.reclamar_wa_outbox(integer,integer)', 'execute')
     or not has_function_privilege('service_role', 'public.reclamar_wa_outbox(integer,integer)', 'execute') then
    raise exception '(d) solo service_role';
  end if;
end $$;
rollback;
select 'OK 1048' as resultado;
