\set ON_ERROR_STOP on
-- 1029 (C22/R04-08, re-auditoría 1-dic-2026, ronda 3) — corridas_fallidas_por_grupo reescrita sin subconsulta correlacionada, contra
-- Postgres REAL. Datos sintéticos; todo en una transacción que se revierte. Contrato:
--   (1) equivalencia: el resultado es idéntico al de la formulación anterior (subconsulta con `is not distinct from`), incluida la
--       flota nula (corridas globales);
--   (2) una flota ruidosa no empuja fuera los fallos de otra; solo cuentan los posteriores a la última ok/parcial del GRUPO;
--   (3) ultimo_sin_fallo es null si el grupo nunca salió bien; el índice parcial existe; solo service_role ejecuta.
begin;

insert into public.tenant (id, nombre) values
  ('10290000-0000-4000-8000-0000000000a1', 'Flota A 1029'),
  ('10290000-0000-4000-8000-0000000000b1', 'Flota B 1029');

do $$
declare
  A constant uuid := '10290000-0000-4000-8000-0000000000a1';
  B constant uuid := '10290000-0000-4000-8000-0000000000b1';
  n int; e boolean; dif int;
begin
  insert into public.agente_corrida (tenant_id, agente, inicio, estado, error)
    select A, 'conductores', timestamptz '2026-10-01 00:00:00+00' + (i || ' minutes')::interval, 'fallo', 'ruido' from generate_series(1, 60) i;
  insert into public.agente_corrida (tenant_id, agente, inicio, estado, error) values (B, 'conductores', '2026-09-30 10:00:00+00', 'fallo', 'solo B');
  -- una corrida GLOBAL (flota nula) fallida y otra anterior ok: se agrupan entre sí, no con las flotas.
  insert into public.agente_corrida (tenant_id, agente, inicio, estado) values (null, 'conductores', '2026-09-01 00:00:00+00', 'ok');
  insert into public.agente_corrida (tenant_id, agente, inicio, estado, error) values
    (null, 'conductores', '2026-09-02 00:00:00+00', 'fallo', 'global tarde'),
    (null, 'conductores', '2026-08-31 00:00:00+00', 'fallo', 'global antes del ok');

  select count(*) into n from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id = B;
  if n <> 1 then raise exception '1029(2a): el fallo de B debía aparecer: %', n; end if;
  select count(*) into n from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id = A;
  if n <> 5 then raise exception '1029(2b): tope por grupo de 5: %', n; end if;
  select count(*) into n from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id is null;
  if n <> 1 then raise exception '1029(2c): la flota nula solo cuenta el fallo posterior a su ok: %', n; end if;
  select ultimo_sin_fallo is null into e from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id = B;
  if e is not true then raise exception '1029(3a): B nunca salió bien: ultimo_sin_fallo debe ser null'; end if;
  select ultimo_sin_fallo is not null into e from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id is null limit 1;
  if e is not true then raise exception '1029(3b): la flota nula sí tuvo un ok'; end if;

  -- una ok posterior rompe la racha de ESA flota y no la de la otra.
  insert into public.agente_corrida (tenant_id, agente, inicio, estado) values (A, 'conductores', '2026-10-02 00:00:00+00', 'parcial');
  select count(*) into n from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id = A;
  if n <> 0 then raise exception '1029(2d): tras un parcial posterior la racha de A se rompe: %', n; end if;
  select count(*) into n from public.corridas_fallidas_por_grupo(5, 2000) where tenant_id = B;
  if n <> 1 then raise exception '1029(2e): el parcial de A no rompe la racha de B: %', n; end if;

  -- (1) equivalencia con la formulación anterior (0870), sobre estos mismos datos.
  with viejo as (
    with fallos as (
      select c.id, c.agente, c.tenant_id, c.inicio,
             (select max(o.inicio) from public.agente_corrida o
               where o.agente = c.agente and o.tenant_id is not distinct from c.tenant_id and o.estado in ('ok', 'parcial')) as ultimo_sin_fallo
        from public.agente_corrida c where c.estado = 'fallo'
    ), vigentes as (
      select f.*, row_number() over (partition by f.agente, f.tenant_id order by f.inicio desc, f.id desc) as rn
        from fallos f where f.ultimo_sin_fallo is null or f.inicio > f.ultimo_sin_fallo
    )
    select agente, tenant_id, inicio, ultimo_sin_fallo from vigentes where rn <= 50
  ), nuevo as (
    select agente, tenant_id, inicio, ultimo_sin_fallo from public.corridas_fallidas_por_grupo(50, 2000)
  )
  select (select count(*) from (select * from viejo except select * from nuevo) x)
       + (select count(*) from (select * from nuevo except select * from viejo) y) into dif;
  if dif <> 0 then raise exception '1029(1): el resultado difiere de la formulación anterior en % filas', dif; end if;

  if to_regclass('public.agente_corrida_ultimo_ok_idx') is null then raise exception '1029(3c): falta el índice parcial'; end if;
end $$;

do $$
begin
  if has_function_privilege('anon', 'public.corridas_fallidas_por_grupo(integer,integer)', 'execute')
     or has_function_privilege('authenticated', 'public.corridas_fallidas_por_grupo(integer,integer)', 'execute')
     or not has_function_privilege('service_role', 'public.corridas_fallidas_por_grupo(integer,integer)', 'execute') then
    raise exception '1029(3d): privilegios de corridas_fallidas_por_grupo';
  end if;
end $$;

rollback;
\echo '1029: OK'
