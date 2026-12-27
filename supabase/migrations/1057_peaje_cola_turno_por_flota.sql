-- REVERSA: volver a aplicar el cuerpo de peaje_archivo_reclamar de la 0856 (create or replace + revoke/grant) y
--   `drop function if exists public.peaje_archivo_reclamar_propio(uuid, uuid, int);`. La columna puede quedarse: nadie más la lee.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1057 · COLA DE PEAJES POR TURNOS (escaneo de seguridad 24-dic-2026: F13, F44, F109)
--
-- DEFECTO. La cola es una para todas las flotas y se tomaba por antigüedad: los archivos de una sola ocupaban cada corrida y los de las
-- demás esperaban. Además la subida manual procesaba «los siguientes de la cola», que podían ser de otra flota.
--
-- ARREGLO.
--   · `peaje_archivo_reclamar` (misma firma y mismas filas elegibles que la 0856) reparte por turnos: primero el archivo que sigue de cada
--     flota, y entre flotas va antes la que lleva más tiempo sin que se le tome uno. Dentro de la flota, lo que nunca se interrumpió va
--     antes que lo que ya murió a medias. Con una sola flota con pendientes nuevos el orden es el de siempre.
--   · `peaje_archivo_reclamar_propio` toma UN archivo concreto de UNA flota: la subida del panel procesa el suyo y ningún otro.
--   · `ultimo_reclamo_en` guarda cuándo se tomó cada archivo por última vez (de ahí sale el turno de la flota).
--
-- COMPATIBLE con el código desplegado, que pide varios a la vez: recibe a lo más uno por flota mientras haya de otras. Idempotente.
-- ═══════════════════════════════════════════════════════════════════════════
begin;
-- Si la tabla está ocupada se falla y se repite: esperar aquí formaría detrás a toda la cola.
set local lock_timeout = '5s';

alter table public.peaje_ingesta_archivo add column if not exists ultimo_reclamo_en timestamptz;
comment on column public.peaje_ingesta_archivo.ultimo_reclamo_en is
  '1057: última vez que un proceso tomó este archivo. El más reciente de la flota decide su turno en peaje_archivo_reclamar.';
create index if not exists peaje_ingesta_archivo_turno_idx
  on public.peaje_ingesta_archivo (tenant_id, ultimo_reclamo_en desc) where ultimo_reclamo_en is not null;

create or replace function public.peaje_archivo_reclamar(p_limite int default 5, p_lease_segundos int default 300)
returns table (id uuid, tenant_id uuid, nombre text, proveedor text, intentos int, reclamo uuid, desglose_id uuid)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_reclamo uuid := gen_random_uuid();
begin
  if p_limite is null or p_limite < 1 or p_limite > 50 then
    raise exception 'peaje_archivo_reclamar: p_limite fuera de rango (1-50)';
  end if;
  if p_lease_segundos is null or p_lease_segundos < 30 or p_lease_segundos > 3600 then
    raise exception 'peaje_archivo_reclamar: p_lease_segundos fuera de rango (30-3600)';
  end if;

  return query
  with listos as (
    -- Sin candado: FOR UPDATE no se permite junto a una función de ventana en el mismo nivel.
    select a.id, a.tenant_id,
           row_number() over (partition by a.tenant_id
                              order by (a.estado = 'procesando'), a.proximo_intento_en, a.recibida_en, a.id) as turno
      from public.peaje_ingesta_archivo a
     where a.contenido is not null
       and ((a.estado = 'pendiente' and a.proximo_intento_en <= now())
         -- 3 = TOPE_VENCIDOS (ingesta.ts) y tope de la 0856: lo que murió tres veces a medias ya no se entrega.
         or (a.estado = 'procesando' and a.reclamado_hasta is not null and a.reclamado_hasta < now() and a.intentos < 3))
  ), flotas as (
    select f.tenant_id,
           (select max(u.ultimo_reclamo_en) from public.peaje_ingesta_archivo u
             where u.tenant_id = f.tenant_id and u.ultimo_reclamo_en is not null) as ultima
      from (select distinct l.tenant_id from listos l) f
  ), elegidos as (
    -- Se vuelve a exigir que siga listo al tomar el candado: otro proceso pudo ganarlo entre las dos lecturas.
    select a.id
      from public.peaje_ingesta_archivo a
      join listos l on l.id = a.id
      join flotas f on f.tenant_id = a.tenant_id
     where a.contenido is not null
       and ((a.estado = 'pendiente' and a.proximo_intento_en <= now())
         or (a.estado = 'procesando' and a.reclamado_hasta is not null and a.reclamado_hasta < now() and a.intentos < 3))
     order by l.turno, f.ultima nulls first, a.proximo_intento_en, a.recibida_en, a.id
     limit p_limite
       for update of a skip locked
  )
  update public.peaje_ingesta_archivo a
     set estado = 'procesando',
         reclamo = v_reclamo,
         reclamado_hasta = now() + make_interval(secs => p_lease_segundos),
         intentos = a.intentos + 1,
         ultimo_reclamo_en = clock_timestamp()
    from elegidos e
   where a.id = e.id
  returning a.id, a.tenant_id, a.nombre, a.proveedor, a.intentos, a.reclamo, a.desglose_id;
end;
$$;
comment on function public.peaje_archivo_reclamar(int, int) is
  '1057: claim de la cola de peajes (0376/0856: SKIP LOCKED, lease con token, tope de 3 vencidos) repartido por turnos entre flotas. SECURITY INVOKER: solo service_role.';
revoke all on function public.peaje_archivo_reclamar(int, int) from public, anon, authenticated;
grant execute on function public.peaje_archivo_reclamar(int, int) to service_role;

create or replace function public.peaje_archivo_reclamar_propio(p_tenant uuid, p_archivo uuid, p_lease_segundos int default 300)
returns table (id uuid, tenant_id uuid, nombre text, proveedor text, intentos int, reclamo uuid, desglose_id uuid)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if p_tenant is null or p_archivo is null then raise exception 'flota y archivo requeridos' using errcode = '22023'; end if;
  if p_lease_segundos is null or p_lease_segundos < 30 or p_lease_segundos > 3600 then
    raise exception 'peaje_archivo_reclamar_propio: p_lease_segundos fuera de rango (30-3600)';
  end if;
  return query
  update public.peaje_ingesta_archivo a
     set estado = 'procesando',
         reclamo = gen_random_uuid(),
         reclamado_hasta = now() + make_interval(secs => p_lease_segundos),
         intentos = a.intentos + 1,
         ultimo_reclamo_en = clock_timestamp()
   where a.id = p_archivo and a.tenant_id = p_tenant and a.contenido is not null
     and a.estado = 'pendiente' and a.proximo_intento_en <= now()
  returning a.id, a.tenant_id, a.nombre, a.proveedor, a.intentos, a.reclamo, a.desglose_id;
end;
$$;
comment on function public.peaje_archivo_reclamar_propio(uuid, uuid, int) is
  '1057: toma UN archivo pendiente concreto de UNA flota (la subida manual procesa el suyo, no el siguiente de la cola). SECURITY INVOKER: solo service_role.';
revoke all on function public.peaje_archivo_reclamar_propio(uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.peaje_archivo_reclamar_propio(uuid, uuid, int) to service_role;

commit;
