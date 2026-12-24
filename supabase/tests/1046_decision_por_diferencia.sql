\set ON_ERROR_STOP on
-- 1046 — decidir cada diferencia del cuadre contra Postgres REAL (datos sintéticos, termina en rollback).
--   (a) huellas: una por diferencia, estables, distintas entre iguales; qué admite descuento y qué no; (b) aprobar, proponer, doble envío
--   y pantalla vieja; (c) revertir y volver a decidir; (d) motivo, actor, rol, cuenta de baja y otra flota; (e) recálculo, cambio de
--   operador, demora ajena, rechazo y reapertura: la decisión anterior no se aplica; (f) la liquidación no cambia; (g) solo agregar, baja
--   de cuenta y de flota; (h) archivo del contador; (i) permisos y aplicación doble.
begin;

\i supabase/migrations/1046_decision_por_diferencia.sql

insert into public.tenant (id, nombre) values
  ('10460000-0000-4000-8000-0000000000a1', 'ZZZ Flota A 1046'), ('10460000-0000-4000-8000-0000000000b1', 'ZZZ Flota B 1046');
insert into public.app_user (id, tenant_id, email, nombre, rol) values
  ('10460000-0000-4000-8000-0000000000c1', '10460000-0000-4000-8000-0000000000a1', 'contador@ejemplo.test', 'Contadora', 'contador'),
  ('10460000-0000-4000-8000-0000000000c2', '10460000-0000-4000-8000-0000000000a1', 'encargado@ejemplo.test', null, 'encargado'),
  ('10460000-0000-4000-8000-0000000000c3', '10460000-0000-4000-8000-0000000000b1', 'otra@ejemplo.test', null, 'flota_admin'),
  ('10460000-0000-4000-8000-0000000000c4', '10460000-0000-4000-8000-0000000000a1', 'dueno@ejemplo.test', null, 'flota_admin');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10460000-0000-4000-8000-0000000000d1', '10460000-0000-4000-8000-0000000000a1', 'Operador Uno', '5210000010461'),
  ('10460000-0000-4000-8000-0000000000d2', '10460000-0000-4000-8000-0000000000a1', 'Operador Dos', '5210000010462');
insert into public.viaje (id, tenant_id, operador_id, folio, estatus, anticipo) values
  ('10460000-0000-4000-8000-0000000000e1', '10460000-0000-4000-8000-0000000000a1', '10460000-0000-4000-8000-0000000000d1', 'V-1046', 'liquidado', 1000);
insert into public.liquidacion (tenant_id, viaje_id, total_comprobado, total_anticipo, diferencia, estatus, diferencias) values
  ('10460000-0000-4000-8000-0000000000a1', '10460000-0000-4000-8000-0000000000e1', 800, 1000, 200, 'con_diferencias',
   '[{"tipo":"sobre_politica","concepto":"alimentacion","esperado":300,"real":420,"monto":120,"nota":"Alimentación sobre el tope"},
     {"tipo":"sin_cfdi","concepto":"caseta","monto":0,"nota":"Falta factura"},
     {"tipo":"sin_cfdi","concepto":"caseta","monto":0,"nota":"Falta factura"},
     {"tipo":"anticipo","esperado":1000,"real":800,"monto":200,"nota":"Sobró"},
     {"tipo":"duplicado","monto":90,"nota":"Copia"},
     {"tipo":"viatico_excede_fiscal","monto":50,"nota":"Fiscal"},
     {"tipo":"anticipo","monto":-10,"nota":"A favor del operador"}]');

create function pg_temp.h(p_i integer) returns text language sql as $f$
  select huella from public.diferencias_de_liquidacion('10460000-0000-4000-8000-0000000000a1',
    (select id from public.liquidacion where viaje_id = '10460000-0000-4000-8000-0000000000e1')) where indice = p_i;
$f$;
create function pg_temp.decide(p_huella text, p_accion text, p_previa uuid default null, p_motivo text default 'motivo',
  p_actor uuid default '10460000-0000-4000-8000-0000000000c1', p_tenant uuid default '10460000-0000-4000-8000-0000000000a1') returns jsonb language sql as $f$
  select public.decidir_diferencia(p_tenant, (select id from public.liquidacion where viaje_id = '10460000-0000-4000-8000-0000000000e1'),
    p_huella, p_accion, p_motivo, p_actor, p_previa);
$f$;
create function pg_temp.estado(p_n integer) returns text language sql as $f$
  select estado from (select row_number() over (order by n) as i, estado from public.decisiones_diferencia_periodo(
    '10460000-0000-4000-8000-0000000000a1', now() - interval '1 day', now() + interval '1 day')) z where i = p_n;
$f$;

do $$
declare
  A constant uuid := '10460000-0000-4000-8000-0000000000a1';
  L uuid;  -- la base deriva el id del viaje al insertar
  V constant uuid := '10460000-0000-4000-8000-0000000000e1';
  antes text; h0 text; h1 text; h3 text; r jsonb; id0 uuid; id1 uuid; idr uuid; r2 jsonb;
begin
  select id into L from public.liquidacion where viaje_id = V;
  select md5(x::text) into antes from public.liquidacion x where id = L;
  -- (a)
  if (select count(distinct huella) from public.diferencias_de_liquidacion(A, L)) <> 7 then raise exception '1046(a): huellas repetidas'; end if;
  if (select string_agg(descuento, ',' order by indice) from public.diferencias_de_liquidacion(A, L))
     <> 'posible,sin_monto,sin_monto,posible,ya_excluido,solo_fiscal,a_favor_operador' then raise exception '1046(a): qué admite descuento'; end if;
  h0 := pg_temp.h(0); h1 := pg_temp.h(1); h3 := pg_temp.h(3);

  -- (b)
  r := pg_temp.decide(h0, 'descuento');
  if r->>'resultado' <> 'guardada' then raise exception '1046(b): %', r; end if;
  id0 := (r->>'id')::uuid;
  if pg_temp.decide(h0, 'descuento')->>'resultado' <> 'ya_decidida' then raise exception '1046(b): doble envío'; end if;
  if pg_temp.decide(h0, 'aprobar', id0)->>'resultado' <> 'ya_decidida' then raise exception '1046(b): cambió sin revertir'; end if;
  if pg_temp.decide(h1, 'descuento')->>'razon' <> 'sin_monto' then raise exception '1046(b): descuento sin monto'; end if;
  if pg_temp.decide(pg_temp.h(5), 'descuento')->>'razon' <> 'solo_fiscal' then raise exception '1046(b): descuento por motivo fiscal'; end if;
  r := pg_temp.decide(h1, 'aprobar'); id1 := (r->>'id')::uuid;
  if r->>'resultado' <> 'guardada' then raise exception '1046(b): aprobar sin monto: %', r; end if;

  -- (c)
  if pg_temp.decide(h3, 'revertir')->>'resultado' <> 'nada_que_revertir' then raise exception '1046(c): revirtió la nada'; end if;
  r := pg_temp.decide(h1, 'revertir', id1, 'me equivoqué'); idr := (r->>'id')::uuid;
  if r->>'resultado' <> 'guardada' then raise exception '1046(c): %', r; end if;
  if pg_temp.decide(h1, 'revertir', id1)->>'resultado' <> 'ya_decidida' then raise exception '1046(c): revirtió dos veces'; end if;
  if pg_temp.decide(h1, 'aprobar', idr)->>'resultado' <> 'guardada' then raise exception '1046(c): no dejó volver a decidir'; end if;

  -- (d)
  begin perform pg_temp.decide(h3, 'aprobar', null, '   '); raise exception '1046(d): sin motivo'; exception when invalid_parameter_value then null; end;
  begin perform pg_temp.decide(h3, 'borrar'); raise exception '1046(d): acción inventada'; exception when invalid_parameter_value then null; end;
  begin perform pg_temp.decide(h3, 'aprobar', null, 'x', '10460000-0000-4000-8000-0000000000c2'); raise exception '1046(d): decidió el encargado'; exception when insufficient_privilege then null; end;
  begin perform pg_temp.decide(h3, 'aprobar', null, 'x', '10460000-0000-4000-8000-0000000000c3'); raise exception '1046(d): decidió otra flota'; exception when insufficient_privilege then null; end;
  if pg_temp.decide(h3, 'aprobar', null, 'x', '10460000-0000-4000-8000-0000000000c3', '10460000-0000-4000-8000-0000000000b1')->>'resultado' <> 'no_encontrada' then
    raise exception '1046(d): encontró la liquidación de otra flota'; end if;
  if (select count(*) from public.bitacora_auditoria where tenant_id = A and accion like 'liquidacion.diferencia_%' and actor_email = 'contador@ejemplo.test') <> 4 then
    raise exception '1046(d): bitácora'; end if;

  -- (f)
  if (select md5(x::text) from public.liquidacion x where id = L) <> antes then raise exception '1046(f): la decisión tocó la liquidación'; end if;

  -- (h) y (e)
  if pg_temp.estado(1) <> 'vigente' or pg_temp.estado(2) <> 'revertida' or pg_temp.estado(3) <> 'vigente' then raise exception '1046(h): estados'; end if;
  update public.viaje set demora_no_imputable = true where id = V;
  if pg_temp.h(0) = h0 or pg_temp.estado(1) <> 'calculo_anterior' then raise exception '1046(e): la demora ajena dejó viva la propuesta'; end if;
  if (select descuento from public.diferencias_de_liquidacion(A, L) where indice = 0) <> 'obligacion_patron' then raise exception '1046(e): 263-I'; end if;
  if pg_temp.decide(pg_temp.h(0), 'descuento')->>'razon' <> 'obligacion_patron' then raise exception '1046(e): propuso lo que paga el patrón'; end if;
  if pg_temp.decide(h0, 'revertir', id0)->>'resultado' <> 'cambio' then raise exception '1046(e): decidió sobre una huella vieja'; end if;
  update public.viaje set demora_no_imputable = null where id = V;
  if pg_temp.h(0) <> h0 then raise exception '1046(e): huella no estable'; end if;

  r2 := public.leer_decisiones_diferencia(A, L);
  if not (r2->>'decidible')::boolean or jsonb_array_length(r2->'diferencias') <> 7 or jsonb_array_length(r2->'decisiones') <> 4
     or r2->'decisiones'->0->>'quien' <> 'Contadora' then raise exception '1046: lectura %', r2; end if;
  if public.leer_decisiones_diferencia('10460000-0000-4000-8000-0000000000b1', L) is not null then raise exception '1046: leyó otra flota'; end if;

  -- (e) reabrir borra la liquidación; lo decidido queda y no se aplica hasta que un cálculo idéntico lo confirme.
  perform public.reabrir_viaje_tx(A, V);
  if (select count(*) from public.liquidacion_diferencia_decision where viaje_id = V) <> 4 then raise exception '1046(e): reabrir borró decisiones'; end if;
  if pg_temp.estado(1) <> 'viaje_reabierto' then raise exception '1046(e): vigente con el viaje reabierto'; end if;
  -- El mismo cálculo para otro operador no hereda la propuesta; para el mismo operador, sí sigue en pie.
  update public.viaje set operador_id = '10460000-0000-4000-8000-0000000000d2', estatus = 'liquidado' where id = V;
  insert into public.liquidacion (tenant_id, viaje_id, total_comprobado, total_anticipo, diferencia, estatus, diferencias)
    select tenant_id, viaje_id, total_comprobado, total_anticipo, diferencia, estatus, diferencias from public.liquidacion_historico where viaje_id = V;
  if pg_temp.h(0) = h0 or pg_temp.estado(1) <> 'calculo_anterior' then raise exception '1046(e): la propuesta pasó a otro operador'; end if;
  if (select operador from public.decisiones_diferencia_periodo(A, now() - interval '1 day', now() + interval '1 day') limit 1) <> 'Operador Uno' then
    raise exception '1046(h): cambió el operador de lo ya decidido'; end if;
  perform public.reabrir_viaje_tx(A, V);
  update public.viaje set operador_id = '10460000-0000-4000-8000-0000000000d1', estatus = 'liquidado' where id = V;
  insert into public.liquidacion (tenant_id, viaje_id, total_comprobado, total_anticipo, diferencia, estatus, diferencias)
    select tenant_id, viaje_id, total_comprobado, total_anticipo, diferencia, estatus, diferencias from public.liquidacion_historico where viaje_id = V limit 1;
  if pg_temp.h(0) <> h0 or pg_temp.estado(1) <> 'vigente' then raise exception '1046(e): un cálculo idéntico perdió la decisión'; end if;
  -- Rechazada: no se decide hasta que se vuelva a cuadrar.
  perform public.revisar_liquidacion(A, L, 'rechazar', 'falta un ticket', null, '10460000-0000-4000-8000-0000000000c4');
  if pg_temp.decide(h3, 'aprobar')->>'resultado' <> 'no_vigente' or pg_temp.estado(1) <> 'viaje_reabierto'
     or (public.leer_decisiones_diferencia(A, L)->>'decidible')::boolean then raise exception '1046(e): decidió sobre una rechazada'; end if;

  -- (g)
  begin update public.liquidacion_diferencia_decision set motivo = 'otro' where id = id0; raise exception '1046(g): reescribió'; exception when sqlstate 'P1046' then null; end;
  begin delete from public.liquidacion_diferencia_decision where id = id0; raise exception '1046(g): borró'; exception when sqlstate 'P1046' then null; end;
  begin truncate public.liquidacion_diferencia_decision; raise exception '1046(g): vació'; exception when sqlstate 'P1046' then null; end;
  delete from public.app_user where id = '10460000-0000-4000-8000-0000000000c1';
  if (select count(*) from public.liquidacion_diferencia_decision where viaje_id = V and actor_id is null and actor_email = 'contador@ejemplo.test') <> 4 then
    raise exception '1046(g): la baja de la cuenta perdió quién decidió'; end if;

  -- (i)
  if exists (select 1 from unnest(array['anon', 'authenticated']) rol
              where has_table_privilege(rol, 'public.liquidacion_diferencia_decision', 'select, insert, update, delete')
                 or has_function_privilege(rol, 'public.decidir_diferencia(uuid,uuid,text,text,text,uuid,uuid)', 'execute')
                 or has_function_privilege(rol, 'public.leer_decisiones_diferencia(uuid,uuid)', 'execute')
                 or has_function_privilege(rol, 'public.diferencias_de_liquidacion(uuid,uuid)', 'execute')
                 or has_function_privilege(rol, 'public.descuento_de_diferencia(jsonb,text,boolean)', 'execute')
                 or has_function_privilege(rol, 'public.decisiones_diferencia_periodo(uuid,timestamptz,timestamptz,bigint,integer)', 'execute'))
     or not (select relrowsecurity from pg_class where oid = 'public.liquidacion_diferencia_decision'::regclass) then
    raise exception '1046(i): permisos abiertos'; end if;
end $$;

\i supabase/migrations/1046_decision_por_diferencia.sql

do $$
begin
  if (select count(*) from public.liquidacion_diferencia_decision where tenant_id = '10460000-0000-4000-8000-0000000000a1') <> 4 then
    raise exception '1046(i): reaplicar cambió lo guardado'; end if;
  delete from public.tenant where id = '10460000-0000-4000-8000-0000000000a1';
  if exists (select 1 from public.liquidacion_diferencia_decision where tenant_id = '10460000-0000-4000-8000-0000000000a1') then
    raise exception '1046(g): la baja de la flota dejó decisiones'; end if;
end $$;

rollback;
