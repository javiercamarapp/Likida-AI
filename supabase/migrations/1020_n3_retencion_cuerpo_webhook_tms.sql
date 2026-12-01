-- REVERSA: drop function if exists public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz);
-- ═══════════════════════════════════════════════════════════════════════════
-- 1020 — RETENCIÓN DEL CUERPO CRUDO DEL WEBHOOK DEL TMS (re-auditoría 1-dic-2026, N3).
--
-- C11 guarda los bytes que mandó el TMS en el bucket privado `liquidaciones`, en `<tenant>/webhook-tms/<día>/<sha256>.json`
-- (`cuerpo_webhook.ts`): nómina con nombres e importes, en cada POST, incluidos los rechazados. No había purga. Esta función
-- ENCOLA en `storage_huerfano_candidato` (Supabase prohíbe borrar objetos desde SQL, ver 0165) los cuerpos con más de `p_dias`
-- días (90 por omisión, el mismo plazo que `wa_envio_registro` y los datos personales del Vigía; piso 30 para que ninguna llamada
-- borre la constancia antes de que se pueda reprocesar una disputa del mes). El cron `purgar` la llama (retencion_agentes.ts) y
-- `borrarStorageMarcado` borra lo encolado por la API de Storage. Lo normalizado (`liquidacion_externa`) conserva su propia
-- retención de 60 meses: esto solo quita la copia cruda.
--
-- Solo toca rutas cuyo SEGUNDO segmento es exactamente `webhook-tms` (el primero es la flota). No re-encola lo que ya está en la
-- cola (sin eso, un lote de `p_limite` objetos aún no borrados por la API se volvería a elegir cada noche y el resto nunca avanzaría).
-- Aditiva e idempotente. Solo service_role.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.purgar_cuerpo_webhook_tms(
  p_dias integer default 90, p_limite integer default 500, p_ahora timestamptz default now()
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_n integer;
begin
  if p_dias is null or p_dias < 30 or p_limite is null or p_limite < 1 or p_limite > 5000 then
    raise exception 'parámetros de purga inválidos (p_dias >= 30, p_limite 1..5000)' using errcode = 'PU001';
  end if;
  with viejos as (
    select o.name
      from storage.objects o
     where o.bucket_id = 'liquidaciones'
       and split_part(o.name, '/', 2) = 'webhook-tms'
       and o.created_at < p_ahora - make_interval(days => p_dias)
       and not exists (
         select 1 from public.storage_huerfano_candidato c where c.bucket = 'liquidaciones' and c.nombre = o.name
       )
     order by o.created_at, o.name
     limit p_limite
  ), encolados as (
    insert into public.storage_huerfano_candidato (bucket, nombre, motivo)
    select 'liquidaciones', name, 'retencion_cuerpo_webhook_tms' from viejos
    on conflict (bucket, nombre) do nothing
    returning nombre
  )
  select count(*) into v_n from encolados;
  return jsonb_build_object('encolados', v_n, 'parcial', v_n >= p_limite);
end $$;
revoke all on function public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz) to service_role;
comment on function public.purgar_cuerpo_webhook_tms(integer, integer, timestamptz) is
  '1020 (N3): encola para borrado los cuerpos crudos del webhook del TMS (<tenant>/webhook-tms/…) con más de p_dias días (90 por omisión, piso 30). No re-encola lo ya encolado. Solo service_role.';
