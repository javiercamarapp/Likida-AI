\set ON_ERROR_STOP on
-- 1057/1058 — la cola de peajes por turnos y el archivo en revisión. Contra Postgres real:
--   (a) una flota con muchos archivos viejos no deja sin turno a las demás, pidiendo de uno en uno y pidiendo varios;
--   (b) el archivo propio se toma sin tocar los de otros; ajeno, en revisión o ya tomado no se entrega;
--   (c) lo retenido se conserva, no lo toma el claim ni lo rearma un reenvío, y tiene tope propio;
--   (d) la purga vacía lo que nadie revisó y lo dice; (e) solo service_role.
begin;
delete from public.peaje_ingesta_archivo;
insert into public.tenant (id, nombre) values
  ('10570000-0000-4000-8000-0000000000a1', 'Flota 1057 A'), ('10570000-0000-4000-8000-0000000000b2', 'Flota 1057 B'),
  ('10570000-0000-4000-8000-0000000000c3', 'Flota 1057 C');
create or replace function pg_temp.nuevo(p_flota text, p_nombre text, p_hace interval) returns uuid language sql as $$
  insert into public.peaje_ingesta_archivo (tenant_id, huella, nombre, bytes, contenido, proximo_intento_en, recibida_en)
  values (('10570000-0000-4000-8000-0000000000' || p_flota)::uuid, encode(sha256(convert_to(p_flota || p_nombre, 'UTF8')), 'hex'), p_nombre, 1, '\x41'::bytea, now() - p_hace, now() - p_hace)
  returning id $$;
select pg_temp.nuevo('a1', 'a' || g, interval '5 hours' - g * interval '1 minute') from generate_series(1, 20) g;
select pg_temp.nuevo('b2', 'b1', interval '2 minutes');
select pg_temp.nuevo('c3', 'c1', interval '90 seconds');
select pg_temp.nuevo('c3', 'c2', interval '1 minute');
set local role service_role;

do $$
declare v text[] := '{}'; n text; m text[]; i int;
begin
  for i in 1..4 loop
    select r.nombre into n from public.peaje_archivo_reclamar(1, 300) r;
    v := v || n;
  end loop;
  if v[1:3] is distinct from array['a1', 'b1', 'c1'] then raise exception '1057(a): de uno en uno no hubo turnos: %', v; end if;
  if v[4] <> 'a2' then raise exception '1057(a): el cuarto debía ser de la flota que lleva más sin turno, fue %', v[4]; end if;
  select array_agg(r.nombre order by r.nombre) into m from public.peaje_archivo_reclamar(2, 300) r;
  if m is distinct from array['a3', 'c2'] then raise exception '1057(a): por lote no repartió: %', m; end if;
end $$;

reset role;
do $$
declare v_b uuid := pg_temp.nuevo('b2', 'propio', interval '0'); v_n int; v_int int; v_est text; v_id uuid; v_dup boolean; i int; v_j jsonb;
  k_a constant uuid := '10570000-0000-4000-8000-0000000000a1'; k_b constant uuid := '10570000-0000-4000-8000-0000000000b2';
begin
  select count(*) into v_n from public.peaje_archivo_reclamar_propio(k_a, v_b, 300);
  if v_n <> 0 then raise exception '1057(b): entregó un archivo de otra flota'; end if;
  select r.intentos into v_int from public.peaje_archivo_reclamar_propio(k_b, v_b, 300) r;
  if v_int is distinct from 1 then raise exception '1057(b): no tomó el propio o contó mal el intento: %', v_int; end if;
  select count(*) into v_n from public.peaje_archivo_reclamar_propio(k_b, v_b, 300);
  if v_n <> 0 then raise exception '1057(b): entregó dos veces el mismo archivo'; end if;
  select count(*) into v_n from public.peaje_ingesta_archivo where tenant_id = k_a and estado = 'procesando';
  if v_n <> 3 then raise exception '1057(b): tocó archivos de otra flota (%)', v_n; end if;

  delete from public.peaje_ingesta_archivo;
  select r.id, r.estado, r.duplicado into v_id, v_est, v_dup from public.peaje_archivo_retener(k_a, repeat('1', 64), 'x.csv', null, 'correo', 1, '\x41', 'motivo') r;
  if v_est <> 'en_revision' or v_dup then raise exception '1058(c): no quedó en revisión: % %', v_est, v_dup; end if;
  select count(*) into v_n from public.peaje_archivo_reclamar(50, 300);
  if v_n <> 0 then raise exception '1058(c): el claim tomó un archivo en revisión'; end if;
  select count(*) into v_n from public.peaje_archivo_reclamar_propio(k_a, v_id, 300);
  if v_n <> 0 then raise exception '1058(c): el claim propio tomó un archivo en revisión'; end if;
  select r.estado, r.duplicado into v_est, v_dup from public.peaje_archivo_encolar(k_a, repeat('1', 64), 'y.csv', null, 'correo', 1, '\x41') r;
  if v_est <> 'en_revision' or not v_dup then raise exception '1058(c): encolar cambió lo retenido: % %', v_est, v_dup; end if;
  if (public.peaje_archivo_rearmar(k_a, v_id, '\x41', 5) ->> 'ok')::boolean then raise exception '1058(c): un reenvío rearmó lo retenido'; end if;
  for i in 2..50 loop
    perform * from public.peaje_archivo_retener(k_a, encode(sha256(convert_to('r' || i, 'UTF8')), 'hex'), 'r.csv', null, 'correo', 1, '\x41', 'm');
  end loop;
  begin
    perform * from public.peaje_archivo_retener(k_a, repeat('2', 64), 'z.csv', null, 'correo', 1, '\x41', 'm');
    raise exception '1058(c): aceptó más de 50 en revisión';
  exception when program_limit_exceeded then null; end;
  perform * from public.peaje_archivo_encolar(k_a, repeat('3', 64), 'bueno.csv', null, 'api', 1, '\x41');

  update public.peaje_ingesta_archivo set recibida_en = now() - interval '40 days' where id = v_id;
  v_j := public.purgar_peaje_archivos_fallidos(30, 500, now());
  if (v_j ->> 'vaciados')::int <> 1 then raise exception '1058(d): la purga movió %', v_j; end if;
  if not exists (select 1 from public.peaje_ingesta_archivo where id = v_id and estado = 'fallida' and contenido is null and ultimo_error like 'Nadie revisó%') then
    raise exception '1058(d): la purga no dejó dicho qué pasó'; end if;

  if has_function_privilege('anon', 'public.peaje_archivo_reclamar_propio(uuid,uuid,int)', 'execute')
     or has_function_privilege('authenticated', 'public.peaje_archivo_reclamar_propio(uuid,uuid,int)', 'execute')
     or has_function_privilege('anon', 'public.peaje_archivo_reclamar(int,int)', 'execute')
     or has_function_privilege('anon', 'public.peaje_archivo_retener(uuid,text,text,text,text,int,bytea,text)', 'execute')
     or has_function_privilege('authenticated', 'public.peaje_archivo_retener(uuid,text,text,text,text,int,bytea,text)', 'execute')
     or has_function_privilege('anon', 'public.purgar_peaje_archivos_fallidos(integer,integer,timestamptz)', 'execute') then
    raise exception '1057/1058(e): anon/authenticated pueden ejecutar'; end if;
end $$;
rollback;
select '1057/1058: OK' as resultado;
