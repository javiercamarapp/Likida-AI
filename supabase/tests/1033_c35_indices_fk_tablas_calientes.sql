\set ON_ERROR_STOP on
-- 1033 (C35, re-auditoría 1-dic-2026) — índices en las FKs por tenant de las tablas calientes de liquidaciones, entregas y atención,
-- contra Postgres REAL. Contrato: cada índice existe, es válido y arranca en las columnas de su FK (en el orden de la FK); y la
-- búsqueda que hace Postgres al borrar o cambiar la fila padre (WHERE fk = $1 AND tenant_id = $2) lo usa en vez de un recorrido
-- secuencial. Solo lee catálogos: no escribe nada.
begin;

do $$
declare
  c record; n int; plan text;
begin
  for c in select * from (values
    ('liquidacion_entrega_correo_liq_externa_fk_idx', 'liquidacion_entrega_correo', 'liquidacion_externa_id,tenant_id'),
    ('factura_proveedor_entrega_fk_idx',              'factura_proveedor',          'entrega_id,tenant_id'),
    ('vigia_conversacion_cliente_fk_idx',             'vigia_conversacion',         'cliente_id,tenant_id'),
    ('vigia_conversacion_contacto_fk_idx',            'vigia_conversacion',         'contacto_id,tenant_id'),
    ('vigia_conversacion_viaje_fk_idx',               'vigia_conversacion',         'viaje_id,tenant_id'),
    ('vigia_aviso_correo_conversacion_fk_idx',        'vigia_aviso_correo',         'conversacion_id,tenant_id'),
    ('vigia_aviso_correo_director_fk_idx',            'vigia_aviso_correo',         'director_id,tenant_id'),
    ('incidencia_operador_fk_idx',                    'incidencia',                 'operador_id,tenant_id'),
    ('orquestador_escalacion_viaje_fk_idx',           'orquestador_escalacion',     'viaje_id,tenant_id')
  ) v(indice, tabla, columnas)
  loop
    select count(*) into n
      from pg_index i
      join pg_class ic on ic.oid = i.indexrelid
      join pg_class tc on tc.oid = i.indrelid and tc.relnamespace = 'public'::regnamespace
     where ic.relname = c.indice and tc.relname = c.tabla and i.indisvalid
       and (select string_agg(a.attname, ',' order by k.ord)
              from unnest(i.indkey::int2[]) with ordinality k(attnum, ord)
              join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
             where k.ord <= 2) = c.columnas;
    if n <> 1 then raise exception '1033: falta o no es válido el índice % sobre %(%)', c.indice, c.tabla, c.columnas; end if;
  end loop;

  -- La comprobación de FK del padre usa el índice (sin recorrido secuencial).
  set local enable_seqscan = off;
  for plan in execute $q$explain select 1 from only public.liquidacion_entrega_correo x
      where liquidacion_externa_id = '10330000-0000-4000-8000-000000000001' and tenant_id = '10330000-0000-4000-8000-000000000002'$q$ loop
    if plan like '%Seq Scan%' then raise exception '1033: liquidacion_entrega_correo sigue con recorrido secuencial: %', plan; end if;
  end loop;
  for plan in execute $q$explain select 1 from only public.factura_proveedor x
      where entrega_id = '10330000-0000-4000-8000-000000000001' and tenant_id = '10330000-0000-4000-8000-000000000002'$q$ loop
    if plan like '%Seq Scan%' then raise exception '1033: factura_proveedor sigue con recorrido secuencial: %', plan; end if;
  end loop;
  for plan in execute $q$explain select 1 from only public.incidencia x
      where operador_id = '10330000-0000-4000-8000-000000000001' and tenant_id = '10330000-0000-4000-8000-000000000002'$q$ loop
    if plan like '%Seq Scan%' then raise exception '1033: incidencia sigue con recorrido secuencial: %', plan; end if;
  end loop;
end $$;

rollback;
