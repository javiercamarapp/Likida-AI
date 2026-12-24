-- REVERSA: `update public.peaje_ingesta_archivo set estado = 'fallida' where estado = 'en_revision';`, `drop function if exists
--   public.peaje_archivo_retener(uuid, text, text, text, text, int, bytea, text);`, volver a crear los dos CHECK de la 0376 y el cuerpo de
--   purgar_peaje_archivos_fallidos de la 0562.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1058 · ARCHIVO DE PEAJES EN REVISIÓN (escaneo de seguridad 24-dic-2026, F84)
--
-- DEFECTO. Un desglose que llega por correo sin que el proveedor de correo haya comprobado al remitente se procesaba solo.
--
-- ARREGLO. Estado nuevo `en_revision`: el archivo se conserva completo y a la vista, pero ningún proceso automático lo toma (el claim solo
-- entrega `pendiente` y `procesando` vencido) ni lo rearma un reenvío (0861 solo rearma `fallida`). Sale de ahí cuando una persona lo
-- acepta en el panel o cuando el MISMO contenido llega por un canal comprobado.
--   · `peaje_archivo_retener`: lo guarda bajo el mismo candado por flota de la 0850, sin duplicar por huella. Tope propio de 50 por flota,
--     aparte del de pendientes: los correos sin comprobar no le quitan lugar a los archivos buenos.
--   · `purgar_peaje_archivos_fallidos` (0562): lo que nadie revisó en el plazo se vacía igual que un fallido y queda dicho en la fila.
--
-- COMPATIBLE con el código desplegado: solo amplía el dominio de `estado`; nadie escribe el valor nuevo hasta el despliegue. No mueve
-- filas. Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════
begin;
-- Si la tabla está ocupada se falla y se repite: esperar aquí formaría detrás a toda la cola.
set local lock_timeout = '5s';

alter table public.peaje_ingesta_archivo drop constraint if exists peaje_ingesta_archivo_estado_dominio;
alter table public.peaje_ingesta_archivo add constraint peaje_ingesta_archivo_estado_dominio
  check (estado in ('pendiente', 'procesando', 'procesada', 'fallida', 'en_revision'));
alter table public.peaje_ingesta_archivo drop constraint if exists peaje_ingesta_archivo_contenido_coherente;
alter table public.peaje_ingesta_archivo add constraint peaje_ingesta_archivo_contenido_coherente check (
  (estado = 'procesada' and contenido is null)
  or (estado in ('pendiente', 'procesando', 'en_revision') and contenido is not null)
  or estado = 'fallida'
);

create or replace function public.peaje_archivo_retener(
  p_tenant uuid, p_huella text, p_nombre text, p_proveedor text, p_origen text, p_bytes int, p_contenido bytea, p_motivo text
) returns table (id uuid, estado text, duplicado boolean)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_estado text;
  v_n integer;
begin
  if p_tenant is null then raise exception 'flota requerida' using errcode = '22023'; end if;
  -- MISMO candado por flota que `peaje_archivo_encolar` (0850): recibir y retener el mismo archivo a la vez no choca.
  perform pg_advisory_xact_lock(hashtextextended('peaje_ingesta_tope:' || p_tenant::text, 0));

  select a.id, a.estado into v_id, v_estado
    from public.peaje_ingesta_archivo a
   where a.tenant_id = p_tenant and a.huella = p_huella;
  if found then
    -- Ya estaba: se deja como está. Un correo sin comprobar no rearma un fallido ni toca uno en curso.
    return query select v_id, v_estado, true;
    return;
  end if;

  select count(*) into v_n
    from public.peaje_ingesta_archivo a
   where a.tenant_id = p_tenant and a.estado = 'en_revision';
  -- 50 = MAX_EN_REVISION_POR_FLOTA en src/lib/likida/peajes/ingesta.ts. Cambian juntos.
  if v_n >= 50 then
    raise exception 'tope de 50 archivos en revisión por flota' using errcode = '54000';
  end if;

  insert into public.peaje_ingesta_archivo (tenant_id, huella, nombre, proveedor, origen, bytes, contenido, estado, ultimo_error)
  values (p_tenant, p_huella, p_nombre, p_proveedor, p_origen, p_bytes, p_contenido, 'en_revision', left(p_motivo, 1000))
  returning peaje_ingesta_archivo.id into v_id;
  return query select v_id, 'en_revision'::text, false;
end;
$$;
comment on function public.peaje_archivo_retener(uuid, text, text, text, text, int, bytea, text) is
  '1058: guarda un archivo de peajes en_revision (remitente sin comprobar): se conserva, no se procesa solo, dedupe por huella y tope propio de 50 por flota. SECURITY INVOKER: solo service_role.';
revoke all on function public.peaje_archivo_retener(uuid, text, text, text, text, int, bytea, text) from public, anon, authenticated;
grant execute on function public.peaje_archivo_retener(uuid, text, text, text, text, int, bytea, text) to service_role;

create or replace function public.purgar_peaje_archivos_fallidos(
  p_dias integer default 30, p_limite integer default 500, p_ahora timestamptz default now()
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare v_n integer;
begin
  if p_dias < 7 or p_limite < 1 or p_limite > 5000 then
    raise exception 'parámetros de purga inválidos (p_dias >= 7, p_limite 1..5000)' using errcode = 'PU001';
  end if;
  with viejos as (
    select id from public.peaje_ingesta_archivo
     where estado in ('fallida', 'en_revision') and contenido is not null
       and recibida_en < p_ahora - make_interval(days => p_dias)
     order by recibida_en, id limit p_limite for update skip locked
  )
  update public.peaje_ingesta_archivo a
     set contenido = null,
         ultimo_error = case when a.estado = 'en_revision'
           then 'Nadie revisó este archivo en ' || p_dias || ' días y su contenido se borró. Pide que lo manden otra vez.' else a.ultimo_error end,
         estado = 'fallida'
    from viejos v where a.id = v.id;
  get diagnostics v_n = row_count;
  return jsonb_build_object('vaciados', v_n, 'parcial', v_n >= p_limite);
end $$;
revoke all on function public.purgar_peaje_archivos_fallidos(integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.purgar_peaje_archivos_fallidos(integer, integer, timestamptz) to service_role;
comment on function public.purgar_peaje_archivos_fallidos(integer, integer, timestamptz) is
  '0562/1058: vacía el contenido de los archivos de peajes fallidos o que nadie revisó en más de 30 días (la fila queda de constancia). Solo service_role.';

commit;
