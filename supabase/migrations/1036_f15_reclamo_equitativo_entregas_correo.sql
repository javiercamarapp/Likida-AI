-- REVERSA: `drop function if exists public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer);` (nada depende de ella: sin la función, el cron cae solo al reclamo por antigüedad de la 0787, que no se toca). No hay datos que revertir.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1036 — F15 (escaneo Claude Security, 2-dic-2026): EL RECLAMO DE LA COLA DE CORREO REPARTE TURNO ENTRE FLOTAS.
--
-- HUECO. `reclamar_entregas_correo` (0787) elige las filas listas por antigüedad, de TODAS las flotas juntas: `order by proximo_intento_en, id`
-- con tope (el cron pide 150 por pasada). Con una sola flota eso es una cola justa; con varias no: quien encola miles de entregas antes que
-- las demás (un TMS que empuja su historial, una llave de ingesta comprometida que sube miles de desgloses con bitácoras distintas)
-- llena el reclamo de cada pasada con SUS filas, que son las más viejas, y las filas de las demás flotas esperan detrás horas. Las entregas
-- de corte, nómina y recibos de las otras flotas no salen aunque no hayan hecho nada. El cron de 5 min drena a lo más 25 sueltas y las
-- de RH por flota; el resto de lo reclamado se libera «a ahora» y vuelve a la cola.
--
-- QUÉ HACE. Una función NUEVA (no redefine la 0787; el nombre es otro a propósito: una sobrecarga con valores por omisión rompe a PostgREST con
-- PGRST203) con la misma firma, los mismos argumentos, las mismas validaciones, el mismo lease y el mismo conjunto de filas listas
-- (`pendiente` vencida o `enviando` con lease vencido), pero el ORDEN es por turnos entre flotas:
--   · cada fila recibe su número de turno dentro de su flota (la más antigua de la flota es el turno 1, la siguiente el 2…);
--   · se reclama por turno y, dentro del turno, por antigüedad: primero la fila más vieja de CADA flota, luego la segunda de cada una…
-- Con una sola flota con filas listas el orden es idéntico al de la 0787 (turno = lugar en la fila). Con varias, cada flota recibe su parte del
-- tope y la que sobra de una flota que tiene poco la aprovechan las demás (no se desperdicia capacidad). Dentro de una flota nada se salta
-- el orden por antigüedad. `for update skip locked` se conserva: dos reclamos simultáneos nunca devuelven la misma fila.
--
-- LO QUE NO CAMBIA. La tabla, sus índices y la función de la 0787. Mismos permisos (security definer, search_path vacío, REVOKE a
-- public/anon/authenticated y EXECUTE solo para service_role: las funciones heredan EXECUTE por PUBLIC y `revoke from anon` solo no basta).
-- El código ya trae el reclamo de la 0787 como respaldo: si esta función no existe o falla, el cron reclama como antes.
--
-- COSTO. El reparto numera las filas listas (ventana por flota): es proporcional a la cola VIVA (pendiente/enviando, justo lo que cubre el
-- índice parcial `liquidacion_entrega_correo_cola_idx`), no al histórico. Con unos miles de filas listas son milisegundos.
--
-- ADITIVA E IDEMPOTENTE (create or replace). NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.reclamar_entregas_correo_equitativo(
  p_limite    integer default 20,
  p_ahora     timestamptz default now(),
  p_lease_seg integer default 120
)
returns setof public.liquidacion_entrega_correo
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limite is null or p_limite < 1 or p_limite > 500 then
    raise exception 'p_limite fuera de 1..500';
  end if;
  if p_ahora is null then
    raise exception 'p_ahora no puede ser nulo';
  end if;
  if p_lease_seg is null or p_lease_seg < 1 or p_lease_seg > 3600 then
    raise exception 'p_lease_seg fuera de 1..3600';
  end if;

  return query
  with vencidas as (
    -- Las filas listas (el mismo criterio de la 0787) con su lugar dentro de SU flota. Esta consulta no bloquea: FOR UPDATE no se permite
    -- junto a una función de ventana en el mismo nivel, por eso el bloqueo va en la siguiente.
    select e.id,
           e.proximo_intento_en,
           row_number() over (partition by e.tenant_id order by e.proximo_intento_en, e.id) as turno
    from public.liquidacion_entrega_correo e
    where (e.estado = 'pendiente' and e.proximo_intento_en <= p_ahora)
       or (e.estado = 'enviando' and e.claim_expira_en <= p_ahora)
  ),
  elegidas as (
    -- Se vuelve a exigir que la fila siga lista cuando se bloquea: otro reclamo pudo tomarla entre la numeración y el candado.
    select e.id
    from public.liquidacion_entrega_correo e
    join vencidas v on v.id = e.id
    where (e.estado = 'pendiente' and e.proximo_intento_en <= p_ahora)
       or (e.estado = 'enviando' and e.claim_expira_en <= p_ahora)
    order by v.turno, v.proximo_intento_en, e.id
    limit p_limite
    for update of e skip locked
  )
  update public.liquidacion_entrega_correo t
     set estado          = 'enviando',
         claim_token     = gen_random_uuid(),
         claim_expira_en = p_ahora + make_interval(secs => p_lease_seg),
         updated_at      = p_ahora
    from elegidas
   where t.id = elegidas.id
  returning t.*;
end;
$$;

comment on function public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer) is
  '1036 (F15): como reclamar_entregas_correo (0787) —mismas filas listas, mismo lease, for update skip locked— pero reparte el tope por turnos entre flotas (primero la fila más antigua de cada flota, luego la segunda de cada una…) para que una flota con miles de entregas viejas no deje sin turno a las demás. Una sola flota: mismo orden que la 0787. Solo service_role.';

revoke all on function public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer)
  to service_role;

commit;
