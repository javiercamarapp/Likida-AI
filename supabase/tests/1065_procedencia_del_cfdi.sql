\set ON_ERROR_STOP on
-- 1065 — procedencia del CFDI. Contra Postgres real; prueba lo que solo la base garantiza:
--   (a) un XML de igual o menor confianza no pisa al guardado (ni con el upsert del código anterior a la 1065);
--   (b) uno de más confianza sí lo sustituye y la versión anterior queda en cfdi_xml_version;
--   (c) cfdi_consolidado_reiniciar guarda y borra las líneas, y suelta los gastos que sellaron (con sus litros de ticket);
--       los de un viaje liquidado no se tocan y se cuentan;
--   (d) el UUID de un acercamiento entra con el veredicto del SAT; sin veredicto, 'pendiente'; no pisa un UUID previo;
--   (e) gasto_ligar_cfdi_campos no liga un complemento de pago;
--   (f) solo service_role; (j) la confirmación de litros no mueve un gasto liquidado; (k) moneda del pago;
--   (g) reclamar_cfdi_por_confirmar: solo lo que falta por preguntar, sin viajes liquidados ni lo que bajó del SAT, un turno
--       por flota, sin repetir lo apartado, y nada cuando venció el plazo;
--   (h) cfdi_aplicar_veredicto: nunca toca un gasto de un viaje liquidado, ni montos;
--   (i) cfdi_por_atender cuenta lo cancelado o agotado de viajes sin liquidar.
begin;
insert into public.tenant (id, nombre) values ('10470000-0000-4000-8000-0000000000a1', 'Flota 1065');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10470000-0000-4000-8000-0000000000a2', '10470000-0000-4000-8000-0000000000a1', 'Operador 1065', '5215500001047');
insert into public.viaje (id, tenant_id, operador_id, estatus) values
  ('10470000-0000-4000-8000-0000000000b1', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000a2', 'abierto'),
  ('10470000-0000-4000-8000-0000000000b2', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000a2', 'liquidado');
insert into public.gasto (id, tenant_id, viaje_id, concepto, monto, fecha, ocr_extra) values
  ('10470000-0000-4000-8000-0000000000c1', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b1', 'diesel', 1000, '2026-10-01', '{"litros": 900, "litrosTicket": 40, "estacion": "x"}'),
  ('10470000-0000-4000-8000-0000000000c2', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b2', 'diesel', 2000, '2026-10-01', '{"litros": 80}'),
  ('10470000-0000-4000-8000-0000000000c3', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b1', 'diesel', 3000, '2026-10-02', '{}'),
  ('10470000-0000-4000-8000-0000000000c4', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b1', 'diesel', 4000, '2026-10-03', null),
  ('10470000-0000-4000-8000-0000000000c5', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b1', 'diesel', 5000, '2026-10-04', null);
update public.gasto set cfdi_uuid = '10470000-0000-4000-8000-0000000000f1', cfdi_orden = 1, xml_verificado = true
 where id = '10470000-0000-4000-8000-0000000000c1';
update public.gasto set cfdi_uuid = '10470000-0000-4000-8000-0000000000f1', cfdi_orden = 2, xml_verificado = true
 where id = '10470000-0000-4000-8000-0000000000c2';
insert into public.gasto (id, tenant_id, viaje_id, concepto, monto, fecha, rfc_emisor, cfdi_uuid) values
  ('10470000-0000-4000-8000-0000000000c6', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b2', 'diesel', 600, '2026-10-05', 'AAA010101AAA', '10470000-0000-4000-8000-0000000000e1'),
  ('10470000-0000-4000-8000-0000000000c7', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b1', 'diesel', 700, '2026-10-05', 'AAA010101AAA', '10470000-0000-4000-8000-0000000000e2');
insert into public.gasto (id, tenant_id, viaje_id, concepto, monto, fecha, rfc_emisor, cfdi_uuid, cfdi_orden) values
  ('10470000-0000-4000-8000-0000000000c8', '10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b1', 'caseta', 50, '2026-10-05', 'AAA010101AAA', '10470000-0000-4000-8000-0000000000e1', 2);
insert into public.tenant (id, nombre) values ('10470000-0000-4000-8000-0000000000d1', 'Flota 1065 B');
insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10470000-0000-4000-8000-0000000000d2', '10470000-0000-4000-8000-0000000000d1', 'Operador 1065 B', '5215500001048');
insert into public.viaje (id, tenant_id, operador_id, estatus) values
  ('10470000-0000-4000-8000-0000000000d3', '10470000-0000-4000-8000-0000000000d1', '10470000-0000-4000-8000-0000000000d2', 'abierto');
insert into public.gasto (id, tenant_id, viaje_id, concepto, monto, fecha, rfc_emisor, cfdi_uuid) values
  ('10470000-0000-4000-8000-0000000000d4', '10470000-0000-4000-8000-0000000000d1', '10470000-0000-4000-8000-0000000000d3', 'diesel', 800, '2026-10-05', 'AAA010101AAA', '10470000-0000-4000-8000-0000000000e3');
insert into public.liquidacion (tenant_id, viaje_id, total_comprobado, total_anticipo, diferencia, estatus)
values ('10470000-0000-4000-8000-0000000000a1', '10470000-0000-4000-8000-0000000000b2', 2000, 2000, 0, 'cuadrada');

set local role service_role;
do $$
declare
  T constant uuid := '10470000-0000-4000-8000-0000000000a1';
  U constant text := '10470000-0000-4000-8000-0000000000f1';
  x uuid; f record; n int; r jsonb; ok boolean; tomados jsonb;
begin
  insert into public.cfdi_xml (tenant_id, cfdi_uuid, xml, origen, confianza) values (T, U, '<a/>', 'chofer', 0) returning id into x;

  -- (a) el upsert de antes, sin columnas nuevas y con otro contenido
  insert into public.cfdi_xml (tenant_id, cfdi_uuid, xml, total_conceptos) values (T, U, '<falso/>', 9)
    on conflict (tenant_id, cfdi_uuid) do update set xml = excluded.xml, total_conceptos = excluded.total_conceptos;
  select * into f from public.cfdi_xml where id = x;
  if f.xml <> '<a/>' or f.total_conceptos is not null then raise exception '(a) un XML de igual confianza pisó al guardado'; end if;

  -- (b) más confianza: sustituye y conserva
  update public.cfdi_xml set xml = '<sat/>', origen = 'sat', confianza = 4 where id = x;
  select * into f from public.cfdi_xml where id = x;
  if f.xml <> '<sat/>' or f.confianza <> 4 then raise exception '(b) la descarga del SAT no sustituyó'; end if;
  select count(*) into n from public.cfdi_xml_version where cfdi_xml_id = x and xml = '<a/>' and origen = 'chofer';
  if n <> 1 then raise exception '(b) no quedó la versión anterior'; end if;
  update public.cfdi_xml set xml = '<otro/>', origen = 'chofer', confianza = 0 where id = x;
  select * into f from public.cfdi_xml where id = x;
  if f.xml <> '<sat/>' or f.confianza <> 4 or f.origen <> 'sat' then raise exception '(a) menos confianza degradó la fila'; end if;
  update public.cfdi_xml set xml = '<otro/>', confianza = 0, tiene_multiples_conceptos = true, total_conceptos = 99 where id = x;
  if exists (select 1 from public.cfdi_xml where id = x and total_conceptos is not distinct from 99) then
    raise exception '(a) el XML se conservó con la descripción de otro'; end if;

  -- (c) rehacer las líneas
  insert into public.cfdi_consolidado_linea (tenant_id, cfdi_xml_id, indice, fuente, fecha, monto, estatus, gasto_id, litros, clave_prod_serv) values
    (T, x, 1, 'ecc12', '2026-10-01', 1000, 'conciliada', '10470000-0000-4000-8000-0000000000c1', 900, '15101505'),
    (T, x, 2, 'ecc12', '2026-10-01', 2000, 'conciliada', '10470000-0000-4000-8000-0000000000c2', 80, '15101505');
  r := public.cfdi_consolidado_reiniciar(T, x);
  if (r->>'lineas')::int <> 2 or (r->>'gastos_sueltos')::int <> 1 or (r->>'gastos_trabados')::int <> 1 then
    raise exception '(c) conteo inesperado: %', r;
  end if;
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c1';
  if f.cfdi_uuid is not null or f.xml_verificado is not null or (f.ocr_extra->>'litros')::numeric <> 40
     or f.ocr_extra ? 'litrosTicket' or f.ocr_extra->>'estacion' <> 'x' then
    raise exception '(c) el gasto no quedó suelto: %', to_jsonb(f);
  end if;
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c2';
  if f.cfdi_uuid is null then raise exception '(c) soltó un gasto de un viaje liquidado'; end if;
  select count(*) into n from public.cfdi_consolidado_linea where cfdi_xml_id = x;
  if n <> 0 then raise exception '(c) quedaron líneas'; end if;
  select count(*) into n from public.cfdi_xml_version where cfdi_xml_id = x and jsonb_array_length(lineas) = 2;
  if n <> 1 then raise exception '(c) no se guardaron las líneas anteriores'; end if;
  r := public.cfdi_consolidado_reiniciar(T, x);
  if (r->>'lineas')::int <> 0 then raise exception '(c) la segunda pasada debía ser vacía'; end if;

  -- (d) acercamientos
  ok := public.enriquecer_gasto_codigo_sat('10470000-0000-4000-8000-0000000000c3', T, '{"folioPortal":"A"}', '10470000-0000-4000-8000-0000000000f3',
        'cancelado', false, true, 'AAA010101AAA', 'BBB010101BBB');
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c3';
  if not ok or f.estado_sat <> 'cancelado' or f.efos is distinct from false or f.efos_revisar is distinct from true
     or f.rfc_emisor <> 'AAA010101AAA' or f.rfc_receptor <> 'BBB010101BBB' then raise exception '(d) el veredicto no viajó con el UUID: %', to_jsonb(f); end if;
  ok := public.enriquecer_gasto_codigo_sat('10470000-0000-4000-8000-0000000000c3', T, '{"folioPortal":"B"}', '10470000-0000-4000-8000-0000000000f4',
        'vigente', null, null, null, null);
  if ok then raise exception '(d) un segundo acercamiento pisó al primero'; end if;
  ok := public.enriquecer_gasto_codigo('10470000-0000-4000-8000-0000000000c4', T, '{"folioPortal":"C"}', '10470000-0000-4000-8000-0000000000f5');
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c4';
  if not ok or f.estado_sat <> 'pendiente' then raise exception '(d) un UUID sin veredicto debía nacer pendiente'; end if;

  -- (e) un complemento de pago no se liga
  r := public.gasto_ligar_cfdi_campos(T, '10470000-0000-4000-8000-0000000000c5', '10470000-0000-4000-8000-0000000000f6',
        '{"uuid":"10470000-0000-4000-8000-0000000000f6","tipo_comprobante":"P","total":5000,"sub_total":5000}');
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c5';
  if (r->>'ligado')::boolean or f.cfdi_uuid is not null then raise exception '(e) ligó un complemento de pago'; end if;
  r := public.gasto_ligar_cfdi_campos(T, '10470000-0000-4000-8000-0000000000c5', '10470000-0000-4000-8000-0000000000f6',
        '{"uuid":"10470000-0000-4000-8000-0000000000f6","tipo_comprobante":"I","total":5000,"sub_total":4310.34}');
  if not (r->>'campos_copiados')::boolean then raise exception '(e) una factura dejó de ligarse: %', r; end if;

  -- (f) privilegios
  if has_table_privilege('anon', 'public.cfdi_xml_version', 'select') or has_table_privilege('authenticated', 'public.cfdi_xml_version', 'select')
     or has_function_privilege('authenticated', 'public.cfdi_consolidado_reiniciar(uuid,uuid)', 'execute')
     or has_function_privilege('anon', 'public.enriquecer_gasto_codigo_sat(uuid,uuid,jsonb,text,text,boolean,boolean,text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.enriquecer_gasto_codigo(uuid,uuid,jsonb,text)', 'execute')
     or has_function_privilege('authenticated', 'public.gasto_ligar_cfdi_campos(uuid,uuid,text,jsonb)', 'execute') then
    raise exception '(f) solo service_role';
  end if;
  if has_table_privilege('anon', 'public.cfdi_reconsulta', 'select') or has_table_privilege('authenticated', 'public.cfdi_reconsulta', 'select')
     or has_function_privilege('authenticated', 'public.reclamar_cfdi_por_confirmar(integer,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.cfdi_aplicar_veredicto(uuid,text,text,boolean,boolean,text,boolean)', 'execute')
     or has_function_privilege('anon', 'public.cfdi_por_atender(uuid)', 'execute') then
    raise exception '(f) la reconsulta es solo de service_role';
  end if;

  -- (g) Con tantos lugares como flotas, toca uno a cada una aunque la primera tenga más pendientes.
  select count(distinct q.tenant_id) into n from public.reclamar_cfdi_por_confirmar((select count(*)::int from public.tenant), 60) q
   where q.tenant_id in (T, '10470000-0000-4000-8000-0000000000d1');
  if n <> 2 then raise exception '(g) una flota se llevó los turnos de la otra: %', n; end if;
  update public.cfdi_reconsulta set proximo_en = now() - interval '1 second' where tenant_id = T;
  select coalesce(jsonb_agg(to_jsonb(q)), '[]') into tomados from public.reclamar_cfdi_por_confirmar(200, 60) q;
  select q.* into f from jsonb_to_recordset(tomados) as q(cfdi_uuid text, gastos int, abiertos int, gasto_id uuid, total numeric, rfc_emisor text, tiene_xml boolean) where q.cfdi_uuid = '10470000-0000-4000-8000-0000000000e1';
  if f.gastos <> 2 or f.abiertos <> 1 or f.gasto_id <> '10470000-0000-4000-8000-0000000000c8' or f.total <> 650
     or f.rfc_emisor <> 'AAA010101AAA' or f.tiene_xml then raise exception '(g) datos para preguntar: %', to_jsonb(f); end if;
  if not tomados @> '[{"cfdi_uuid": "10470000-0000-4000-8000-0000000000e2"}]' then raise exception '(g) faltó uno pendiente'; end if;
  if tomados @> '[{"cfdi_uuid": "10470000-0000-4000-8000-0000000000f1"}]' or tomados @> '[{"cfdi_uuid": "10470000-0000-4000-8000-0000000000f3"}]' then
    raise exception '(g) reclamó uno del SAT, de un viaje liquidado o ya cancelado';
  end if;
  if exists (select 1 from public.reclamar_cfdi_por_confirmar(200, 60) q where q.tenant_id = T) then raise exception '(g) repitió lo apartado'; end if;
  update public.cfdi_reconsulta set proximo_en = now() - interval '1 second', estado = 'agotado' where tenant_id = T;
  if exists (select 1 from public.reclamar_cfdi_por_confirmar(200, 60) q where q.tenant_id = T) then raise exception '(g) volvió a preguntar con el plazo vencido'; end if;

  -- (i) agotado y cancelado cuentan; el del viaje liquidado no
  r := public.cfdi_por_atender(T);
  if (r->>'n')::int < 3 then raise exception '(i) conteo: %', r; end if;
  n := (r->>'n')::int;

  -- (h) el veredicto llega al gasto abierto y no al liquidado
  r := public.cfdi_aplicar_veredicto(T, '10470000-0000-4000-8000-0000000000E1', 'vigente', false, null, 'BBB010101BBB');
  if (r->>'gastos')::int <> 1 or (r->>'liquidados')::int <> 1 then raise exception '(h) conteo: %', r; end if;
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c6';
  if f.estado_sat is not null or f.rfc_receptor is not null then raise exception '(h) tocó un gasto liquidado: %', to_jsonb(f); end if;
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c8';
  if f.estado_sat <> 'vigente' or f.rfc_receptor <> 'BBB010101BBB' or f.xml_verificado is not null or f.monto <> 50 then
    raise exception '(h) el gasto abierto: %', to_jsonb(f); end if;
  if (public.cfdi_por_atender(T)->>'n')::int <> n - 1 then raise exception '(i) el confirmado seguía en el aviso'; end if;
  begin
    perform public.cfdi_aplicar_veredicto(T, U, 'pendiente');
    raise exception '(h) aceptó un estado que no es veredicto';
  exception when sqlstate '22023' then null; end;

  -- (j) confirmar los litros de un gasto ya liquidado solo escribe la confirmación
  select * into f from public.gasto where id = '10470000-0000-4000-8000-0000000000c2';
  if public.gasto_mezclar_ocr_extra(T, f.id, '{"litrosConfirmados": {"factura": 80, "ticket": 60}}') <> 1 then raise exception '(j) no guardó la confirmación'; end if;
  if (select to_jsonb(g) - 'ocr_extra' - 'updated_at' from public.gasto g where g.id = f.id) <> to_jsonb(f) - 'ocr_extra' - 'updated_at'
     or (select g.ocr_extra - 'litrosConfirmados' from public.gasto g where g.id = f.id) <> f.ocr_extra then raise exception '(j) movió algo más del gasto liquidado'; end if;

  -- (k) un pago dice en qué moneda está y cuánto es en pesos
  insert into public.cfdi_pago (tenant_id, cfdi_uuid, fecha_pago, docto_relacionado_uuid, imp_pagado, moneda, imp_pagado_mxn)
  values (T, 'rep-k', '2026-10-05', U, 580, 'USD', 11600);
  if (select imp_pagado_mxn from public.cfdi_pago where cfdi_uuid = 'rep-k') <> 11600 then raise exception '(k) pago en otra moneda'; end if;
end $$;
rollback;
select 'OK 1065' as resultado;
