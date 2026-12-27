-- REVERSA: drop trigger if exists trg_app_user_foto_quitada on public.app_user; drop function if exists public.encolar_foto_quitada(); Las filas ya encoladas pueden quedarse: apuntan a fotos que nadie usa.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1066 — QUITAR LA FOTO DE PERFIL TAMBIÉN BORRA EL ARCHIVO (A85-LEG-01, 27-dic-2026).
--
-- HUECO. Las dos cancelaciones ARCO (`ejecutar_arco_cancelacion` y `ejecutar_arco_cancelacion_cuenta`) ponen `app_user.avatar_url` en NULL y la
-- constancia le dice al titular que se quitó su foto, pero el archivo seguía en el bucket `avatares`: nadie lo mandaba borrar.
--
-- QUÉ HACE. Un trigger sobre `app_user`: cuando `avatar_url` pasa de tener valor a NULL, encola en `storage_huerfano_candidato` los
-- archivos que esa persona tenga en el bucket (`<id>/…`; solo los que existen: una ruta inexistente nunca se sella y estorba en la cola). El borrado real lo hace el barrido nocturno por la API de
-- Storage (0165 prohíbe hacerlo desde SQL) y sella `borrado_en` solo cuando la API confirma. Va en la columna y no en cada función: cubre las
-- dos cancelaciones de hoy y cualquier camino futuro, sin volver a copiar sus cuerpos. Si la ruta ya se había borrado antes, se reabre.
--
-- NO reescribe datos existentes. Medido en producción el 27-dic-2026: 0 fotos en el bucket y 0 cancelaciones ejecutadas, así que no hay rezago.
-- ADITIVA E IDEMPOTENTE.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.encolar_foto_quitada()
returns trigger
language plpgsql
security definer
set search_path = public, pg_catalog
as $$
begin
  insert into public.storage_huerfano_candidato (bucket, nombre, motivo)
  select 'avatares', o.name, 'arco'
    from storage.objects o
   where o.bucket_id = 'avatares' and o.name like new.id::text || '/%'
  on conflict (bucket, nombre) do update
    set borrado_en = null, detectado_en = now(), motivo = excluded.motivo;
  return null;
end;
$$;

comment on function public.encolar_foto_quitada() is
  '1066 (A85-LEG-01): al quedar app_user.avatar_url en NULL, encola la foto de esa persona para que el barrido la borre del bucket avatares.';

revoke all on function public.encolar_foto_quitada() from public, anon, authenticated;

drop trigger if exists trg_app_user_foto_quitada on public.app_user;
create trigger trg_app_user_foto_quitada
after update of avatar_url on public.app_user
for each row
when (old.avatar_url is not null and new.avatar_url is null)
execute function public.encolar_foto_quitada();

commit;
