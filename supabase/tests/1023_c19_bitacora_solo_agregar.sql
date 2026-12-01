\set ON_ERROR_STOP on
-- 1023 (C19, re-auditoría 1-dic-2026) — bitacora_auditoria de solo agregar, contra Postgres REAL (datos sintéticos, rollback).
-- Contrato, aun como superusuario (sin RLS de por medio):
--   (1) UPDATE de cualquier columna de contenido rebota con P0001;
--   (2) DELETE de una fila reciente rebota; la de más de 365 días se borra (la purga 0155 sigue funcionando);
--   (3) borrar la flota y la cuenta desliga la fila (tenant_id / actor_id a NULL) y la fila sobrevive intacta;
--   (4) un UPDATE que pone tenant_id a NULL y además cambia otra columna rebota;
--   (5) TRUNCATE rebota;
--   (6) anon/authenticated no ejecutan la función.
begin;

insert into public.tenant (id, nombre) values ('10230000-0000-4000-8000-0000000000a1', 'Flota bitácora 1023');
insert into public.app_user (id, tenant_id, email, rol) values
  ('10230000-0000-4000-8000-0000000000b1', '10230000-0000-4000-8000-0000000000a1', 'admin-1023@test.invalid', 'flota_admin');
insert into public.bitacora_auditoria (tenant_id, actor_id, actor_email, accion, entidad, entidad_id, detalle, ocurrio_en) values
  ('10230000-0000-4000-8000-0000000000a1', '10230000-0000-4000-8000-0000000000b1', 'admin-1023@test.invalid', 'zzz.1023.reciente', 'prueba', '1', '{"n":1}', now() - interval '1 day'),
  (null, null, null, 'zzz.1023.vieja', 'prueba', '2', null, now() - interval '400 days'),
  ('10230000-0000-4000-8000-0000000000a1', null, null, 'zzz.1023.mezcla', 'prueba', '3', null, now());

do $$
declare n int; r record;
begin
  -- (1) reescribir rebota.
  begin
    update public.bitacora_auditoria set accion = 'BORRADO POR EL AUDITADO' where accion = 'zzz.1023.reciente';
    raise exception '1023(1): el UPDATE debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%solo agregar%' then raise; end if;
  end;
  begin
    update public.bitacora_auditoria set detalle = '{"n":2}' where accion = 'zzz.1023.reciente';
    raise exception '1023(1): el UPDATE del detalle debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%solo agregar%' then raise; end if;
  end;

  -- (2) borrar lo reciente rebota; lo de más de 365 días, no.
  begin
    delete from public.bitacora_auditoria where accion = 'zzz.1023.reciente';
    raise exception '1023(2): el DELETE reciente debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%solo agregar%' then raise; end if;
  end;
  delete from public.bitacora_auditoria where accion = 'zzz.1023.vieja';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1023(2): la fila vieja debía borrarse (borradas %)', n; end if;

  -- (4) desligar y además cambiar otra columna rebota.
  begin
    update public.bitacora_auditoria set tenant_id = null, accion = 'otra' where accion = 'zzz.1023.mezcla';
    raise exception '1023(4): el UPDATE mixto debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%solo agregar%' then raise; end if;
  end;

  -- (3) borrar la cuenta y la flota desliga (FK on delete set null) y la fila sigue con todo su contenido.
  delete from public.app_user where id = '10230000-0000-4000-8000-0000000000b1';
  delete from public.tenant where id = '10230000-0000-4000-8000-0000000000a1';
  select * into r from public.bitacora_auditoria where accion = 'zzz.1023.reciente';
  if r.id is null then raise exception '1023(3): la fila desapareció al borrar la flota'; end if;
  if r.tenant_id is not null or r.actor_id is not null or r.actor_email <> 'admin-1023@test.invalid' or r.detalle <> '{"n":1}'::jsonb then
    raise exception '1023(3): la fila cambió algo más que el desligue';
  end if;

  -- (5) TRUNCATE rebota.
  begin
    truncate public.bitacora_auditoria;
    raise exception '1023(5): el TRUNCATE debió rebotar';
  exception when sqlstate 'P0001' then
    if sqlerrm not like '%solo agregar%' then raise; end if;
  end;

  -- (6) permisos.
  if has_function_privilege('anon', 'public.bitacora_auditoria_solo_agregar()', 'execute')
     or has_function_privilege('authenticated', 'public.bitacora_auditoria_solo_agregar()', 'execute') then
    raise exception '1023(6): anon/authenticated no deben ejecutar la función';
  end if;
end $$;

-- La purga real (0155) con su mínimo de 365 días sigue funcionando con el disparador.
insert into public.bitacora_auditoria (accion, ocurrio_en) values ('zzz.1023.purga', now() - interval '500 days');
do $$
begin
  perform public.purgar_bitacora_auditoria(365, now(), null);
  if exists (select 1 from public.bitacora_auditoria where accion = 'zzz.1023.purga') then
    raise exception '1023: la purga de 365 días no borró la fila vieja';
  end if;
end $$;

rollback;
