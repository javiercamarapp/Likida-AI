-- REVERSA:
--   drop function if exists public.telefono_pendientes(text), public.telefono_confirmar(text, uuid, text, uuid), public.telefono_rechazar(text, uuid, text, uuid);
--   drop trigger if exists telefono_pendiente_limpia on public.operador; drop trigger if exists telefono_pendiente_limpia on public.app_user;
--   drop function if exists public.telefono_pendiente_limpia();
--   drop trigger if exists telefono_pendiente_rechazo on public.operador; drop trigger if exists telefono_pendiente_rechazo on public.app_user;
--   drop function if exists public.telefono_pendiente_rechazo(), public.telefonos_rechazados(uuid, text[]), public.telefono_rechazo_en(uuid, text), public.telefono_rechazo_huella(uuid, text);
--   drop table if exists public.telefono_rechazo;
--   alter table public.operador drop column if exists telefono_pendiente, drop column if exists telefono_pendiente_en, drop column if exists telefono_rechazado_en;
--   alter table public.app_user drop column if exists telefono_pendiente, drop column if exists telefono_pendiente_en, drop column if exists telefono_rechazado_en;
--   -- los contactos en 'pendiente' pasan a 'baja' antes de volver a cerrar el dominio de estado de la 0400.
-- APLICACION DOBLE: idempotente (add column if not exists, create or replace, drop ... if exists antes de crear).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1049 — El número de WhatsApp queda POR CONFIRMAR hasta que su titular dice, desde ese número, que es de esa flota.
--
-- El teléfono decide de qué flota es cada mensaje. Capturarlo no prueba que sea de quien se registra, así que desde aquí:
--   1. Un alta o un cambio de número guarda lo capturado en `telefono_pendiente`, no en `telefono`. Los lectores que resuelven
--      identidad (0950 a 0952, `resolveOperador`, `resolverCuentaOficina`) y los índices únicos miran `telefono`: el pendiente no
--      identifica a nadie, no recibe nada y NO le reserva el número a la flota que lo capturó. Dos flotas pueden tenerlo pendiente.
--   2. `telefono_confirmar` lo pasa a `telefono` cuando el titular lo acepta; ahí sí corren el guardián 0951 y los índices.
--   3. Los contactos de cliente (0400) ya tienen estado: se agrega 'pendiente', que ningún lector de identidad cuenta.
--
-- LO QUE YA ESTABA NO CAMBIA: todo `telefono` existente sigue siendo el número vigente de esa persona. No se mueve ninguna fila.
-- Compatible con el código anterior: columnas nullable sin valor por omisión y un estado nuevo que ese código no escribe.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Columnas ─────────────────────────────────────────────────────────────
alter table public.operador
  add column if not exists telefono_pendiente text,
  add column if not exists telefono_pendiente_en timestamptz,
  add column if not exists telefono_rechazado_en timestamptz;
alter table public.app_user
  add column if not exists telefono_pendiente text,
  add column if not exists telefono_pendiente_en timestamptz,
  add column if not exists telefono_rechazado_en timestamptz;

alter table public.operador drop constraint if exists operador_telefono_pendiente_forma;
alter table public.operador add constraint operador_telefono_pendiente_forma
  check (telefono_pendiente is null or (telefono_pendiente ~ '^[0-9]{10,15}$' and telefono_pendiente_en is not null));
alter table public.app_user drop constraint if exists app_user_telefono_pendiente_forma;
alter table public.app_user add constraint app_user_telefono_pendiente_forma
  check (telefono_pendiente is null or (telefono_pendiente ~ '^[0-9]{10,15}$' and telefono_pendiente_en is not null));

create index if not exists operador_telefono_pendiente_idx on public.operador (telefono_pendiente) where telefono_pendiente is not null;
-- Dentro de UNA flota, un número por confirmar = una ficha: dos envíos simultáneos del mismo archivo no duplican choferes. Entre flotas no
-- hay unicidad a propósito. Un rechazo deja de contar, para que la flota pueda volver a capturarlo cuando corresponda.
create unique index if not exists uq_operador_tenant_telefono_pendiente on public.operador (tenant_id, telefono_pendiente)
  where telefono_pendiente is not null and telefono_rechazado_en is null;
create index if not exists app_user_telefono_pendiente_idx on public.app_user (telefono_pendiente) where telefono_pendiente is not null;

comment on column public.operador.telefono_pendiente is
  '1049: número capturado que su titular aún no confirma desde ese WhatsApp. No identifica, no recibe mensajes de operación y no bloquea a otra flota.';
comment on column public.app_user.telefono_pendiente is
  '1049: número capturado que su titular aún no confirma desde ese WhatsApp. No identifica, no recibe mensajes de operación y no bloquea a otra flota.';
comment on column public.operador.telefono_rechazado_en is '1049: el titular del número pendiente dijo que no reconoce el registro.';
comment on column public.app_user.telefono_rechazado_en is '1049: el titular del número pendiente dijo que no reconoce el registro.';

-- ── 2. Contactos de cliente: estado 'pendiente' ─────────────────────────────
alter table public.vigia_contacto drop constraint if exists vigia_contacto_estado_dominio;
alter table public.vigia_contacto add constraint vigia_contacto_estado_dominio
  check (estado in ('activo', 'baja', 'suprimido', 'pendiente'));
create index if not exists vigia_contacto_pendiente_idx on public.vigia_contacto (telefono) where estado = 'pendiente';

-- ── 3. Baja o cancelación ARCO: el pendiente se borra con la persona ────────
create or replace function public.telefono_pendiente_limpia()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'operador' then
    if new.anonimizado_en is null and coalesce(new.activo, false) then return new; end if;
  elsif coalesce(new.activo, true) then
    return new;
  end if;
  new.telefono_pendiente := null;
  new.telefono_pendiente_en := null;
  new.telefono_rechazado_en := null;
  return new;
end;
$$;
drop trigger if exists telefono_pendiente_limpia on public.operador;
create trigger telefono_pendiente_limpia before update on public.operador
  for each row when (new.telefono_pendiente is not null) execute function public.telefono_pendiente_limpia();
drop trigger if exists telefono_pendiente_limpia on public.app_user;
create trigger telefono_pendiente_limpia before update on public.app_user
  for each row when (new.telefono_pendiente is not null) execute function public.telefono_pendiente_limpia();

-- ── 3b. El «no la conozco» se recuerda FUERA de la ficha, por flota y número, durante 30 días ───────────────────────────────────────
-- En la ficha se perdía al capturar otro número y volver, o con una baja y reactivación. Solo se guarda una huella ligada a la flota: dice
-- si ESE número ya se negó con ESA flota, y no sirve para cruzarlo entre flotas. El dato es un teléfono, así que la huella no es anónima:
-- por eso la tabla no la lee nadie de la API y lo vencido se borra con cada rechazo nuevo.
create table if not exists public.telefono_rechazo (
  tenant_id uuid not null references public.tenant(id) on delete cascade,
  huella text not null,
  rechazado_en timestamptz not null default now(),
  primary key (tenant_id, huella)
);
alter table public.telefono_rechazo drop constraint if exists telefono_rechazo_huella_forma;
alter table public.telefono_rechazo add constraint telefono_rechazo_huella_forma check (huella ~ '^[0-9a-f]{64}$');
alter table public.telefono_rechazo enable row level security;
revoke all on table public.telefono_rechazo from public, anon, authenticated;
grant select on table public.telefono_rechazo to service_role;
comment on table public.telefono_rechazo is
  '1049: el titular de un número dijo que no reconoce a esta flota. Huella por flota y número; vale 30 días y la flota no puede volver a pedirlo mientras tanto. La escribe telefono_rechazar.';

create or replace function public.telefono_rechazo_huella(p_tenant uuid, p_telefono text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to(p_tenant::text || ':' || p_telefono, 'UTF8')), 'hex');
$$;

-- Cuándo se negó, si el plazo sigue corriendo; NULL si no hay rechazo vigente.
create or replace function public.telefono_rechazo_en(p_tenant uuid, p_telefono text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select r.rechazado_en from public.telefono_rechazo r
   where r.tenant_id = p_tenant and r.huella = public.telefono_rechazo_huella(p_tenant, p_telefono)
     and r.rechazado_en > now() - interval '30 days';
$$;

-- De una lista, los que se negaron hace poco. Devuelve un arreglo y no filas: así no lo recorta el tope de filas de la API.
create or replace function public.telefonos_rechazados(p_tenant uuid, p_telefonos text[])
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct t.tel), '{}'::text[])
    from unnest(p_telefonos) as t(tel)
   where public.telefono_rechazo_en(p_tenant, t.tel) is not null;
$$;

-- Lo garantiza la base: cualquier camino que vuelva a capturar el número lo deja ya marcado como rechazado (ni se invita ni se pregunta).
create or replace function public.telefono_pendiente_rechazo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.telefono_rechazado_en is null and new.tenant_id is not null then
    new.telefono_rechazado_en := public.telefono_rechazo_en(new.tenant_id, new.telefono_pendiente);
  end if;
  return new;
end;
$$;
drop trigger if exists telefono_pendiente_rechazo on public.operador;
create trigger telefono_pendiente_rechazo before insert or update on public.operador
  for each row when (new.telefono_pendiente is not null) execute function public.telefono_pendiente_rechazo();
drop trigger if exists telefono_pendiente_rechazo on public.app_user;
create trigger telefono_pendiente_rechazo before insert or update on public.app_user
  for each row when (new.telefono_pendiente is not null) execute function public.telefono_pendiente_rechazo();

-- ── 4. Qué flotas esperan que este número confirme ──────────────────────────
-- Un pendiente caduca a los 90 días; la flota lo renueva volviendo a guardarlo.
create or replace function public.telefono_pendientes(p_telefono text)
returns table (tipo text, ref_id uuid, tenant_id uuid, flota text, pendiente_en timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select x.tipo, x.ref_id, x.tenant_id, t.nombre, x.en
    from (
      select 'operador'::text as tipo, o.id as ref_id, o.tenant_id, o.telefono_pendiente_en as en
        from public.operador o
       where o.telefono_pendiente = p_telefono and o.activo and o.telefono_rechazado_en is null
      union all
      select 'app_user', u.id, u.tenant_id, u.telefono_pendiente_en
        from public.app_user u
       where u.telefono_pendiente = p_telefono and coalesce(u.activo, true) and u.tenant_id is not null and u.telefono_rechazado_en is null
      union all
      select 'vigia_contacto', c.id, c.tenant_id, c.updated_at
        from public.vigia_contacto c
       where c.telefono = p_telefono and c.estado = 'pendiente'
    ) x
    join public.tenant t on t.id = x.tenant_id
   where p_telefono ~ '^[0-9]{11,15}$' and x.en > now() - interval '90 days'
     and public.telefono_rechazo_en(x.tenant_id, p_telefono) is null
   order by x.en desc, x.ref_id
   limit 20;
$$;

-- ── 5. El titular acepta ────────────────────────────────────────────────────
-- `p_telefono` es el remitente del mensaje: solo confirma lo que está pendiente PARA ESE número. `p_tenant` acota a la flota dueña
-- de la línea por la que entró (NULL = línea de la plataforma).
create or replace function public.telefono_confirmar(p_tipo text, p_ref uuid, p_telefono text, p_tenant uuid default null)
returns table (resultado text, tenant_id uuid, flota text, anterior text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_flota text;
  v_anterior text;
begin
  select p.tenant_id, p.flota into v_tenant, v_flota
    from public.telefono_pendientes(p_telefono) p
   where p.tipo = p_tipo and p.ref_id = p_ref and (p_tenant is null or p.tenant_id = p_tenant);
  if v_tenant is null then
    return query select 'sin_pendiente'::text, null::uuid, null::text, null::text;
    return;
  end if;

  begin
    if p_tipo = 'operador' then
      select o.telefono into v_anterior from public.operador o
       where o.id = p_ref and o.telefono_pendiente = p_telefono and o.activo for update;
      if not found then return query select 'sin_pendiente'::text, null::uuid, null::text, null::text; return; end if;
      update public.operador o
         set telefono = p_telefono, telefono_pendiente = null, telefono_pendiente_en = null, telefono_rechazado_en = null
       where o.id = p_ref;
    elsif p_tipo = 'app_user' then
      select u.telefono into v_anterior from public.app_user u
       where u.id = p_ref and u.telefono_pendiente = p_telefono and coalesce(u.activo, true) for update;
      if not found then return query select 'sin_pendiente'::text, null::uuid, null::text, null::text; return; end if;
      -- El índice único de la 0059 también cuenta cuentas dadas de baja: quien probó tener el número lo recupera de ellas.
      update public.app_user u set telefono = null
       where u.id <> p_ref and u.activo = false and u.telefono is not null
         and public.telefono_canonico(u.telefono) = public.telefono_canonico(p_telefono);
      update public.app_user u
         set telefono = p_telefono, telefono_pendiente = null, telefono_pendiente_en = null, telefono_rechazado_en = null
       where u.id = p_ref;
    else
      update public.vigia_contacto c
         set estado = 'activo', consentimiento_en = now(), consentimiento_origen = 'mensaje_cliente', optout_en = null, updated_at = now()
       where c.id = p_ref and c.telefono = p_telefono and c.estado = 'pendiente';
      if not found then return query select 'sin_pendiente'::text, null::uuid, null::text, null::text; return; end if;
    end if;
  exception when unique_violation then
    -- El número sigue vigente en otro registro. Se deshace este bloque y el pendiente se conserva.
    return query select 'en_uso'::text, v_tenant, v_flota, null::text;
    return;
  end;
  return query select 'confirmado'::text, v_tenant, v_flota, v_anterior;
end;
$$;

-- ── 6. El titular no reconoce el registro ───────────────────────────────────
create or replace function public.telefono_rechazar(p_tipo text, p_ref uuid, p_telefono text, p_tenant uuid default null)
returns table (resultado text, tenant_id uuid, flota text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_flota text;
begin
  select p.tenant_id, p.flota into v_tenant, v_flota
    from public.telefono_pendientes(p_telefono) p
   where p.tipo = p_tipo and p.ref_id = p_ref and (p_tenant is null or p.tenant_id = p_tenant);
  if v_tenant is null then
    return query select 'sin_pendiente'::text, null::uuid, null::text;
    return;
  end if;
  if p_tipo = 'operador' then
    update public.operador o set telefono_rechazado_en = now() where o.id = p_ref and o.telefono_pendiente = p_telefono;
  elsif p_tipo = 'app_user' then
    update public.app_user u set telefono_rechazado_en = now() where u.id = p_ref and u.telefono_pendiente = p_telefono;
  else
    update public.vigia_contacto c set estado = 'baja', optout_en = now(), updated_at = now()
     where c.id = p_ref and c.telefono = p_telefono and c.estado = 'pendiente';
  end if;
  delete from public.telefono_rechazo r where r.rechazado_en < now() - interval '30 days';
  insert into public.telefono_rechazo as r (tenant_id, huella, rechazado_en)
    values (v_tenant, public.telefono_rechazo_huella(v_tenant, p_telefono), now())
    on conflict on constraint telefono_rechazo_pkey do update set rechazado_en = excluded.rechazado_en;
  return query select 'rechazado'::text, v_tenant, v_flota;
end;
$$;

comment on function public.telefono_pendientes(text) is '1049: registros vigentes que esperan la confirmación de este número. Solo service_role.';
comment on function public.telefono_confirmar(text, uuid, text, uuid) is '1049: el titular acepta; pasa el pendiente a número vigente (corren 0951 y los índices). confirmado | en_uso | sin_pendiente.';
comment on function public.telefono_rechazar(text, uuid, text, uuid) is '1049: el titular no reconoce el registro. rechazado | sin_pendiente.';

-- ── 7. Permisos ─────────────────────────────────────────────────────────────
revoke all on function public.telefono_pendiente_limpia() from public, anon, authenticated;
revoke all on function public.telefono_pendiente_rechazo() from public, anon, authenticated;
do $$
declare v text;
begin
  foreach v in array array[
    'public.telefono_pendientes(text)',
    'public.telefono_rechazo_huella(uuid, text)',
    'public.telefono_rechazo_en(uuid, text)',
    'public.telefonos_rechazados(uuid, text[])',
    'public.telefono_confirmar(text, uuid, text, uuid)',
    'public.telefono_rechazar(text, uuid, text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', v);
    execute format('grant execute on function %s to service_role', v);
  end loop;
end $$;
