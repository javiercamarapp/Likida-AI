-- ═══════════════════════════════════════════════════════════════════════════
-- 1064 — Asistente: LOS AVISOS PENDIENTES SE REPARTEN POR TURNOS ENTRE FLOTAS (escaneo de seguridad 24-dic-2026, F94 y F123).
--
-- El barrido leía las tareas pendientes más viejas de todas las flotas con un tope de filas y descartaba después lo que sobraba de cada una:
-- una sola flota con muchas tareas llenaba la lectura y las demás se quedaban sin aviso. `orquestador_avisos_pendientes` reparte en la base:
--   · primero las posibles emergencias, por turnos entre flotas (hasta p_limite);
--   · después las demás, a lo más p_por_flota de cada flota, también por turnos (hasta p_limite).
-- Las dos listas tienen su propio tope: ninguna deja fuera a la otra.
--
-- Solo lee. Compatible con el código desplegado, que no la llama. APLICACIÓN DOBLE: idempotente.
-- REVERSA: drop function public.orquestador_avisos_pendientes(integer, integer);
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.orquestador_avisos_pendientes(p_limite integer, p_por_flota integer)
returns table(tenant_id uuid, id uuid, urgente boolean)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with pendientes as (
    select e.tenant_id, e.id, e.creada_en, (e.motivo = 'posible_emergencia') as urgente,
           row_number() over (partition by e.tenant_id, (e.motivo = 'posible_emergencia') order by e.creada_en, e.id) as turno
      from public.orquestador_escalacion e
     where e.estado = 'abierta' and e.aviso_estado = 'pendiente'
  ), en_orden as (
    select p.tenant_id, p.id, p.urgente,
           row_number() over (partition by p.urgente order by p.turno, p.creada_en, p.id) as puesto
      from pendientes p
     where p.urgente or p.turno <= greatest(p_por_flota, 1)
  )
  select o.tenant_id, o.id, o.urgente
    from en_orden o
   where o.puesto <= least(greatest(p_limite, 1), 500)
   order by o.urgente desc, o.puesto;
$$;

comment on function public.orquestador_avisos_pendientes(integer, integer) is
  '1064: tareas del asistente con aviso por mandar, emergencias primero y repartidas por turnos entre flotas. La llama el cron escalar. Solo service_role.';

revoke all on function public.orquestador_avisos_pendientes(integer, integer) from public, anon, authenticated;
grant execute on function public.orquestador_avisos_pendientes(integer, integer) to service_role;
