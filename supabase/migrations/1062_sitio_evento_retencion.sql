-- ═══════════════════════════════════════════════════════════════════════════
-- 1062 — `sitio_evento`: RETENCIÓN Y EMBUDO AGREGADO (escaneo de seguridad 24-dic-2026, F104).
--
-- La tabla la alimenta una ruta pública y nada la purgaba; además el parte semanal leía filas con tope, así que muchas vistas podían
-- sacar las conversiones de la lectura. Dos funciones, solo para service_role:
--   · purgar_sitio_evento: borra en tandas lo más viejo que p_dias (mínimo 35: los partes leen hasta 28 días).
--   · embudo_sitio: cuenta por página y evento en la base, sin tope de filas.
--
-- No toca filas al aplicarse. Compatible con el código desplegado. APLICACIÓN DOBLE: idempotente.
-- REVERSA: drop function de las dos.
-- ═══════════════════════════════════════════════════════════════════════════

create index if not exists sitio_evento_creado_idx on public.sitio_evento (created_at);

create or replace function public.purgar_sitio_evento(
  p_dias integer default 92,
  p_ahora timestamptz default now(),
  p_vence timestamptz default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_dias is null or p_dias < 35 then
    raise exception 'purgar_sitio_evento: % días es demasiado poco; el mínimo es 35', p_dias using errcode = 'PU001';
  end if;
  return public.purgar_en_tandas(
    'public.sitio_evento'::regclass,
    format('created_at < %L', p_ahora - make_interval(days => p_dias)),
    p_vence, 5000);
end;
$$;

comment on function public.purgar_sitio_evento(integer, timestamptz, timestamptz) is
  'Purga en tandas los eventos del sitio público más viejos que p_dias (1062). La llama /api/cron/purgar.';

create or replace function public.embudo_sitio(p_desde timestamptz, p_hasta timestamptz)
returns table(pagina text, evento text, n bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select e.pagina, e.evento, count(*)
    from public.sitio_evento e
   where e.created_at >= p_desde and e.created_at < p_hasta
   group by e.pagina, e.evento
   order by e.pagina, e.evento;
$$;

comment on function public.embudo_sitio(timestamptz, timestamptz) is
  'Vistas y conversiones por página en una ventana, contadas en la base (1062).';

revoke all on function public.purgar_sitio_evento(integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.purgar_sitio_evento(integer, timestamptz, timestamptz) to service_role;
revoke all on function public.embudo_sitio(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.embudo_sitio(timestamptz, timestamptz) to service_role;
