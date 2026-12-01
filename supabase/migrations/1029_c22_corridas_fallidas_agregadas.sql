-- 1029 — C22 / R04-08 (re-auditoría 1-dic-2026, ronda 3): `corridas_fallidas_por_grupo` sin subconsulta correlacionada.
--
-- La 0870 calculaba `ultimo_sin_fallo` con una subconsulta por CADA fallo y `tenant_id is not distinct from`, que no aprovecha ningún
-- índice: 347 ms para 0 filas con 5,480 corridas y 195 fallos (pg_stat_statements: 10,953 llamadas, 294 ms de media; la llama el
-- layout de /admin). Aquí el último ok/parcial se agrega UNA vez por (agente, flota) y se une con los fallos por clave igual
-- (la flota nula —corridas globales— se une con la nula mediante coalesce a un uuid centinela, así que se conserva la semántica
-- `is not distinct from`). Se agrega un índice parcial (agente, tenant_id, inicio desc) sobre ok/parcial para ese agregado.
--
-- MISMA firma, MISMAS columnas y MISMOS grants que la 0870: el código no cambia. ADITIVA E IDEMPOTENTE (create or replace + create
-- index if not exists). NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN.
-- REVERSA (manual): drop index if exists public.agente_corrida_ultimo_ok_idx; y volver a ejecutar la sección 3 de la 0870.
begin;

create index if not exists agente_corrida_ultimo_ok_idx
  on public.agente_corrida (agente, tenant_id, inicio desc)
  where estado in ('ok', 'parcial');

create or replace function public.corridas_fallidas_por_grupo(p_por_grupo integer default 50, p_max integer default 2000)
returns table (
  agente text, estado text, disparo text, inicio timestamptz, fin timestamptz,
  tareas_hechas integer, tareas_total integer, tenant_id uuid, tenant_nombre text, error text,
  ultimo_sin_fallo timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with ultimo_ok as (
    select o.agente, coalesce(o.tenant_id, '00000000-0000-0000-0000-000000000000'::uuid) as llave, max(o.inicio) as ultimo
      from public.agente_corrida o
     where o.estado in ('ok', 'parcial')
     group by 1, 2
  ), fallos as (
    select c.id, c.agente, c.estado, c.disparo, c.inicio, c.fin, c.tareas_hechas, c.tareas_total, c.tenant_id, c.error,
           u.ultimo as ultimo_sin_fallo
      from public.agente_corrida c
      left join ultimo_ok u
        on u.agente = c.agente
       and u.llave = coalesce(c.tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)
     where c.estado = 'fallo'
  ), vigentes as (
    select f.*, row_number() over (partition by f.agente, f.tenant_id order by f.inicio desc, f.id desc) as n
      from fallos f
     where f.ultimo_sin_fallo is null or f.inicio > f.ultimo_sin_fallo
  )
  select v.agente, v.estado, v.disparo, v.inicio, v.fin, v.tareas_hechas, v.tareas_total, v.tenant_id,
         t.nombre as tenant_nombre, v.error, v.ultimo_sin_fallo
    from vigentes v
    left join public.tenant t on t.id = v.tenant_id
   where v.n <= greatest(1, least(coalesce(p_por_grupo, 50), 500))
   order by v.inicio desc, v.id desc
   limit greatest(1, least(coalesce(p_max, 2000), 5000));
$$;

comment on function public.corridas_fallidas_por_grupo(integer, integer) is
  'A37-P-06 (0870) reescrita en la 1029 (C22/R04-08): las últimas p_por_grupo corridas en fallo por agente+flota, solo las posteriores a la última corrida ok/parcial de ese grupo (ultimo_sin_fallo, agregado una vez por grupo en lugar de una subconsulta por fallo). Evita que una flota ruidosa empuje fuera de una ventana global los fallos de otra. Solo service_role.';

revoke all on function public.corridas_fallidas_por_grupo(integer, integer) from public, anon, authenticated;
grant execute on function public.corridas_fallidas_por_grupo(integer, integer) to service_role;

commit;
