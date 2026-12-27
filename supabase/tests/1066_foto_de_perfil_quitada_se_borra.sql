\set ON_ERROR_STOP on
-- 1066 (A85-LEG-01): una cancelación ARCO manda borrar la foto del bucket `avatares`. Datos sintéticos, con rollback.
begin;

insert into public.tenant (id, nombre) values ('10660000-0000-4000-8000-0000000000a1', 'Flota 1066');
insert into public.app_user (id, tenant_id, email, nombre, rol, telefono, avatar_url) values
  ('10660000-0000-4000-8000-000000001001', '10660000-0000-4000-8000-0000000000a1', 'dueno-1066@test.invalid', 'Dueño', 'flota_admin', '529999910661', 'https://x.test/avatares/10660000-0000-4000-8000-000000001001/avatar.png?t=1'),
  ('10660000-0000-4000-8000-000000001002', '10660000-0000-4000-8000-0000000000a1', 'conta-1066@test.invalid', 'Contador', 'contador', '529999910662', 'https://x.test/avatares/10660000-0000-4000-8000-000000001002/avatar.png?t=1'),
  ('10660000-0000-4000-8000-000000001003', '10660000-0000-4000-8000-0000000000a1', 'sinfoto-1066@test.invalid', 'Sin foto', 'contador', '529999910663', null);
insert into public.solicitud_arco (id, tenant_id, operador_id, titular_user_id, titular_ref, tipo, vence_en, canal) values
  ('10660000-0000-4000-8000-000000003001', '10660000-0000-4000-8000-0000000000a1', null, '10660000-0000-4000-8000-000000001002', '529999910662', 'cancelacion', current_date + 20, 'whatsapp'),
  ('10660000-0000-4000-8000-000000003002', '10660000-0000-4000-8000-0000000000a1', null, '10660000-0000-4000-8000-000000001003', '529999910663', 'cancelacion', current_date + 20, 'whatsapp');
insert into storage.objects (bucket_id, name, created_at) values
  ('avatares', '10660000-0000-4000-8000-000000001001/avatar.png', now()),
  ('avatares', '10660000-0000-4000-8000-000000001002/avatar.png', now()),
  ('avatares', '10660000-0000-4000-8000-000000001002/avatar.jpg', now());
-- Una ruta suya ya borrada en otra ocasión: debe reabrirse.
insert into public.storage_huerfano_candidato (bucket, nombre, motivo, borrado_en)
values ('avatares', '10660000-0000-4000-8000-000000001002/avatar.jpg', 'arco', now() - interval '3 days');

set local role service_role;
do $$
declare r jsonb; n int;
begin
  -- Cambiar la foto por otra no encola nada.
  update public.app_user set avatar_url = 'https://x.test/avatares/otra.png' where id = '10660000-0000-4000-8000-000000001001';
  r := public.ejecutar_arco_cancelacion('10660000-0000-4000-8000-0000000000a1', '10660000-0000-4000-8000-000000003001');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1066: no ejecutó la cancelación: %', r; end if;
  select count(*) into n from public.storage_huerfano_candidato
   where bucket = 'avatares' and nombre like '10660000-0000-4000-8000-000000001002/avatar.%' and borrado_en is null and clase_retencion = 'operativa';
  if n <> 2 then raise exception '1066: esperaba sus 2 archivos por borrar, hay %', n; end if;

  -- Quien no tenía foto no encola nada, y la foto del dueño no se toca.
  r := public.ejecutar_arco_cancelacion('10660000-0000-4000-8000-0000000000a1', '10660000-0000-4000-8000-000000003002');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1066: no ejecutó la segunda cancelación: %', r; end if;
  select count(*) into n from public.storage_huerfano_candidato
   where bucket = 'avatares' and (nombre like '10660000-0000-4000-8000-000000001001/%' or nombre like '10660000-0000-4000-8000-000000001003/%');
  if n <> 0 then raise exception '1066: encoló fotos ajenas a la cancelación (%)', n; end if;
end $$;
reset role;

do $$
begin
  if has_function_privilege('authenticated', 'public.encolar_foto_quitada()', 'execute')
     or has_function_privilege('anon', 'public.encolar_foto_quitada()', 'execute') then
    raise exception '1066: la función del trigger quedó ejecutable por un rol de la API';
  end if;
end $$;
rollback;
