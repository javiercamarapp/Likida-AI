-- REVERSA:
--   drop trigger if exists jornada_derivacion_omite_perfil on public.jornada_derivacion_trabajo;
--   drop function if exists public.jornada_derivacion_omite_perfil();
--   -- y volver a crear reclamar_jornadas_por_derivar con el cuerpo de la 0325 (los trabajos borrados se rehacen solos si la flota deja el perfil);
--   drop trigger if exists wa_outbox_pausa_mercadotecnia on public.wa_outbox;
--   drop function if exists public.wa_outbox_pausa_mercadotecnia();
--   drop function if exists public.registrar_entrante_wa_linea(text, text, timestamptz, text), public.ventana_estado_wa_linea(text, text, timestamptz), public.purgar_wa_ventana_linea(integer, integer);
--   drop table if exists public.wa_ventana_linea;
--   drop function if exists public.guardar_wa_envio_respaldo(text, jsonb), public.reclamar_wa_envio_respaldo(text), public.purgar_wa_envio_respaldo(integer, integer);
--   drop table if exists public.wa_envio_respaldo;
--   drop function if exists public.fijar_agente_proximamente(uuid, text, boolean, uuid);
--   -- y volver a crear tenant_agente_proximamente_bitacora con el cuerpo de la 1038.
-- APLICACION DOBLE: idempotente (create ... if not exists, create or replace, drop trigger if exists antes de crearlo).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1042 — Avisos de WhatsApp por línea, respaldo de lo que Meta reporta tarde, y la cola de jornada solo de quien la usa.
--
--   1. `wa_ventana_linea`: la ventana de 24 h de Meta es por NÚMERO DE NEGOCIO y contacto. La 0368 la guarda solo por contacto, y
--      sirve para la línea de plataforma; las líneas propias de cada flota se anotan aquí.
--   2. `wa_envio_respaldo`: Meta acepta un mensaje (200) y reporta segundos después que no lo entregó. Aquí queda, unos días, con
--      qué plantilla se respalda y qué registro hay que corregir. Lleva teléfono: RLS sin políticas y purga corta.
--   3. `wa_outbox`: el 131049 («Meta decidió no entregar mercadotecnia a esta persona») espera 24 h, no 15 segundos, y se
--      reintenta UNA vez.
--   4. Jornada: las flotas con perfil (0770) la saltan. Sus trabajos no se crean, no se reclaman y no cuentan como «hay más».
--   5. «Próximamente»: `fijar_agente_proximamente` marca o quita dejando en la bitácora a quien lo hizo TAMBIÉN al quitar.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. Ventana de 24 h por línea y contacto ─────────────────────────────────
create table if not exists public.wa_ventana_linea (
  phone_number_id    text not null constraint wa_ventana_linea_numero_forma check (phone_number_id ~ '^[0-9]{5,40}$'),
  telefono           text not null constraint wa_ventana_linea_telefono_forma check (telefono ~ '^[1-9][0-9]{7,14}$'),
  ultimo_entrante_en timestamptz not null,
  ultimo_wamid       text,
  actualizado_en     timestamptz not null default now(),
  primary key (phone_number_id, telefono)
);
create index if not exists wa_ventana_linea_entrante_idx on public.wa_ventana_linea (ultimo_entrante_en);
alter table public.wa_ventana_linea enable row level security;
comment on table public.wa_ventana_linea is
  '1042: último mensaje ENTRANTE por (línea propia de una flota, contacto). Caché de la ventana de 24 h de Meta. La línea de plataforma sigue en wa_ventana_contacto (0368). Solo service_role.';

-- Misma semántica que registrar_entrante_wa (0368): la hora solo avanza y una hora futura se recorta.
create or replace function public.registrar_entrante_wa_linea(
  p_phone_number_id text, p_telefono text, p_en timestamptz, p_wamid text default null
) returns timestamptz
language plpgsql security definer
set search_path = ''
as $$
declare
  v_tel text := public.wa_normalizar_telefono(p_telefono);
  v_en  timestamptz := least(coalesce(p_en, clock_timestamp()), clock_timestamp());
  v_res timestamptz;
begin
  insert into public.wa_ventana_linea as w (phone_number_id, telefono, ultimo_entrante_en, ultimo_wamid, actualizado_en)
  values (btrim(p_phone_number_id), v_tel, v_en, left(nullif(btrim(p_wamid), ''), 500), clock_timestamp())
  on conflict (phone_number_id, telefono) do update set
    ultimo_wamid = case when excluded.ultimo_entrante_en > w.ultimo_entrante_en then excluded.ultimo_wamid else w.ultimo_wamid end,
    ultimo_entrante_en = greatest(w.ultimo_entrante_en, excluded.ultimo_entrante_en),
    actualizado_en = clock_timestamp()
  returning w.ultimo_entrante_en into v_res;
  return v_res;
end $$;

create or replace function public.ventana_estado_wa_linea(
  p_phone_number_id text, p_telefono text, p_ahora timestamptz default now()
) returns table (estado text, ultimo_entrante_en timestamptz, expira_en timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select
    case when w.telefono is null then 'desconocida'
         when w.ultimo_entrante_en > p_ahora - interval '24 hours' then 'abierta'
         else 'cerrada' end,
    w.ultimo_entrante_en,
    w.ultimo_entrante_en + interval '24 hours'
  from (select 1) base
  left join public.wa_ventana_linea w
    on w.phone_number_id = btrim(p_phone_number_id) and w.telefono = public.wa_normalizar_telefono(p_telefono)
$$;

create or replace function public.purgar_wa_ventana_linea(p_dias integer default 7, p_limite integer default 5000)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_n integer;
begin
  if p_dias < 2 or p_limite < 1 then raise exception 'parámetros de purga inválidos'; end if;
  with viejas as (
    select phone_number_id, telefono from public.wa_ventana_linea
     where ultimo_entrante_en < now() - make_interval(days => p_dias)
     order by ultimo_entrante_en limit p_limite
  )
  delete from public.wa_ventana_linea w using viejas v
   where w.phone_number_id = v.phone_number_id and w.telefono = v.telefono;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── 2. Con qué se respalda un envío que Meta reporta fallido DESPUÉS ────────
create table if not exists public.wa_envio_respaldo (
  wamid        text primary key check (length(wamid) between 1 and 500),
  tenant_id    uuid references public.tenant(id) on delete cascade,
  contexto     text not null check (length(contexto) between 1 and 120),
  telefono     text not null check (telefono ~ '^[1-9][0-9]{7,14}$'),
  -- Por dónde salió lo que Meta aceptó.
  via          text not null check (via in ('texto', 'botones', 'plantilla')),
  -- La plantilla con la que se respalda: nombre, idioma, parámetros, botones y encabezado.
  plantilla    jsonb not null check (jsonb_typeof(plantilla) = 'object'),
  -- Qué registro corregir (mensaje al cliente o aviso de escalamiento). NULL = ninguno.
  referencia   jsonb check (referencia is null or jsonb_typeof(referencia) = 'object'),
  estado       text not null default 'esperando' check (estado in ('esperando', 'reclamado')),
  reclamado_en timestamptz,
  creado_en    timestamptz not null default now()
);
create index if not exists wa_envio_respaldo_creado_idx on public.wa_envio_respaldo (creado_en);
create index if not exists wa_envio_respaldo_tenant_idx on public.wa_envio_respaldo (tenant_id);
alter table public.wa_envio_respaldo enable row level security;
comment on table public.wa_envio_respaldo is
  '1042: envíos directos que Meta ACEPTÓ y con qué respaldarlos si después reporta que fallaron. Lleva teléfono y parámetros: solo service_role y purga de días (purgar_wa_envio_respaldo).';

-- Guarda el respaldo. Si el acuse de fallo YA había llegado, no guarda nada y devuelve el error: lo atiende quien envió. Toma el
-- mismo candado por wamid que registrar_estado_wa_meta: o el acuse ve la fila, o quien guarda ve el acuse.
create or replace function public.guardar_wa_envio_respaldo(p_wamid text, p_datos jsonb)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare v_error text;
begin
  perform pg_advisory_xact_lock(hashtextextended(btrim(p_wamid), 0));
  select coalesce(r.error, 'terminal:Meta failed') into v_error
    from public.wa_meta_receipt r
   where r.wamid = btrim(p_wamid) and r.provider_status = 'failed';
  if v_error is not null then return v_error; end if;
  insert into public.wa_envio_respaldo (wamid, tenant_id, contexto, telefono, via, plantilla, referencia)
  values (btrim(p_wamid), nullif(p_datos->>'tenant_id', '')::uuid, left(p_datos->>'contexto', 120),
          public.wa_normalizar_telefono(p_datos->>'telefono'), p_datos->>'via', p_datos->'plantilla',
          case when jsonb_typeof(p_datos->'referencia') = 'object' then p_datos->'referencia' end)
  on conflict (wamid) do nothing;
  return v_error;
end $$;

-- Reclama UNA vez el respaldo de un wamid (Meta reentrega los acuses).
create or replace function public.reclamar_wa_envio_respaldo(p_wamid text)
returns setof public.wa_envio_respaldo
language sql security definer
set search_path = ''
as $$
  update public.wa_envio_respaldo r
     set estado = 'reclamado', reclamado_en = clock_timestamp()
   where r.wamid = btrim(p_wamid) and r.estado = 'esperando'
  returning r.*
$$;

create or replace function public.purgar_wa_envio_respaldo(p_dias integer default 3, p_limite integer default 5000)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_n integer;
begin
  if p_dias < 2 or p_limite < 1 then raise exception 'parámetros de purga inválidos'; end if;
  with viejas as (
    select wamid from public.wa_envio_respaldo
     where creado_en < now() - make_interval(days => p_dias)
     order by creado_en limit p_limite
  )
  delete from public.wa_envio_respaldo r using viejas v where r.wamid = v.wamid;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── 3. 131049: esperar 24 h y reintentar una sola vez ───────────────────────
create or replace function public.wa_outbox_pausa_mercadotecnia()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  c_codigo constant text := '(^|[^0-9])131049([^0-9]|$)';
begin
  if new.estado <> 'pending' or coalesce(new.ultimo_error, '') !~ c_codigo then return new; end if;
  if tg_op = 'UPDATE' then
    -- Solo la vuelta a la cola tras un intento; soltar o tocar otra columna no vuelve a sumar 24 h.
    if old.estado = 'pending' then return new; end if;
    if coalesce(old.ultimo_error, '') ~ c_codigo then
      -- Ya había esperado 24 h y Meta volvió a decir que no: insistir días después entregaría un aviso caduco.
      new.estado := 'dead';
      return new;
    end if;
  end if;
  new.proximo_intento_en := greatest(new.proximo_intento_en, now() + interval '24 hours');
  -- La vigencia de 24 h (0902) lo mataría justo antes del reintento.
  new.vence_en := greatest(coalesce(new.vence_en, now()), new.proximo_intento_en + interval '6 hours');
  return new;
end $$;

-- «pausa» corre después de «fija_vigencia» (los BEFORE van en orden alfabético), así que la vigencia larga es la que queda.
drop trigger if exists wa_outbox_pausa_mercadotecnia on public.wa_outbox;
create trigger wa_outbox_pausa_mercadotecnia
  before insert or update of estado on public.wa_outbox
  for each row execute function public.wa_outbox_pausa_mercadotecnia();

-- ── 4. Jornada: solo flotas sin perfil ──────────────────────────────────────
-- Un trabajo de una flota con perfil no nace, lo inserte quien lo inserte (el barrido o el diario de invalidaciones).
create or replace function public.jornada_derivacion_omite_perfil()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.tenant_perfil tp where tp.tenant_id = new.tenant_id) then return null; end if;
  return new;
end $$;

drop trigger if exists jornada_derivacion_omite_perfil on public.jornada_derivacion_trabajo;
create trigger jornada_derivacion_omite_perfil
  before insert on public.jornada_derivacion_trabajo
  for each row execute function public.jornada_derivacion_omite_perfil();

-- El cuerpo es el de la 0325 con dos condiciones: ni el lote ni `hay_mas` miran flotas con perfil.
create or replace function public.reclamar_jornadas_por_derivar(
  p_limite integer,
  p_owner text,
  p_lease_seconds integer default 180
) returns table (
  id uuid,
  tenant_id uuid,
  operador_id uuid,
  unidad_id uuid,
  unidad_ids uuid[],
  aceptado_en timestamptz,
  dia date,
  zona_horaria text,
  claim_token uuid,
  input_version text,
  aviso_previo boolean,
  gps_primera_en timestamptz,
  gps_primera_unidad_id uuid,
  gps_ultima_en timestamptz,
  gps_ultima_unidad_id uuid,
  intentos integer,
  hay_mas boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_limite < 1 or p_limite > 1000 then
    raise exception 'jornada derivacion claim size must be between 1 and 1000';
  end if;
  if nullif(btrim(p_owner), '') is null then
    raise exception 'jornada derivacion lease owner is required';
  end if;
  if p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception 'jornada derivacion lease seconds must be between 30 and 900';
  end if;

  return query
  with elegibles as materialized (
    select j.tenant_id, j.operador_id, j.dia,
           row_number() over (
             partition by j.tenant_id
             order by j.procesado_al_menos_una_vez, j.siguiente_intento_en,
                      j.aceptado_en, j.viaje_id
           ) as turno_tenant
      from public.jornada_derivacion_trabajo j
     where (j.claim_token is null or j.lease_expires_at <= clock_timestamp())
       and j.siguiente_intento_en <= clock_timestamp()
       -- 1042: una flota con perfil salta la jornada; lo suyo ni se reclama ni ocupa el lote.
       and not exists (select 1 from public.tenant_perfil tp where tp.tenant_id = j.tenant_id)
  ), candidatos as materialized (
    select j.tenant_id, j.operador_id, j.dia, e.turno_tenant
      from public.jornada_derivacion_trabajo j
      join elegibles e using (tenant_id, operador_id, dia)
     -- Nunca una revisita desplaza trabajo que jamás tuvo primer intento. La
     -- ronda por tenant se conserva dentro de cada clase para evitar monopolio.
     order by j.procesado_al_menos_una_vez, e.turno_tenant, j.tenant_id
     for update of j skip locked
     limit p_limite
  ), limites as materialized (
    select j.*, c.turno_tenant, t.zona_horaria,
           (j.dia::timestamp at time zone t.zona_horaria) as desde,
           ((j.dia + 1)::timestamp at time zone t.zona_horaria) as hasta,
           (o.aviso_privacidad_en is not null) as aviso_previo
      from candidatos c
      join public.jornada_derivacion_trabajo j
        using (tenant_id, operador_id, dia)
      join public.tenant t on t.id = j.tenant_id
      join public.operador o
        on o.id = j.operador_id and o.tenant_id = j.tenant_id
  ), gps_primero as materialized (
    select distinct on (l.tenant_id, l.operador_id, l.dia)
           l.tenant_id, l.operador_id, l.dia, p.medida_en, p.unidad_id
      from limites l
      join public.posicion p
       on p.tenant_id = l.tenant_id
       and p.unidad_id = any(l.unidad_ids)
       and p.medida_en >= l.desde and p.medida_en < l.hasta
       and not exists (
         select 1 from public.viaje otro
          where otro.tenant_id=l.tenant_id
            and otro.unidad_id=p.unidad_id
            and otro.operador_id <> l.operador_id
            and otro.aceptado_en is not null
            and otro.aceptado_en >= l.desde and otro.aceptado_en < l.hasta
       )
     order by l.tenant_id, l.operador_id, l.dia, p.medida_en, p.id
  ), gps_ultimo as materialized (
    select distinct on (l.tenant_id, l.operador_id, l.dia)
           l.tenant_id, l.operador_id, l.dia, p.medida_en, p.unidad_id
      from limites l
      join public.posicion p
       on p.tenant_id = l.tenant_id
       and p.unidad_id = any(l.unidad_ids)
       and p.medida_en >= l.desde and p.medida_en < l.hasta
       and not exists (
         select 1 from public.viaje otro
          where otro.tenant_id=l.tenant_id
            and otro.unidad_id=p.unidad_id
            and otro.operador_id <> l.operador_id
            and otro.aceptado_en is not null
            and otro.aceptado_en >= l.desde and otro.aceptado_en < l.hasta
       )
     order by l.tenant_id, l.operador_id, l.dia, p.medida_en desc, p.id desc
  ), fuentes as materialized (
    select l.*,
           pri.medida_en as primera_en,
           pri.unidad_id as primera_unidad_id,
           ult.medida_en as ultima_en,
           ult.unidad_id as ultima_unidad_id,
           md5(concat_ws('|', l.viajes_version,
             coalesce(pri.medida_en::text, '-'), coalesce(pri.unidad_id::text, '-'),
             coalesce(ult.medida_en::text, '-'), coalesce(ult.unidad_id::text, '-')
           )) as version_actual
      from limites l
      left join gps_primero pri using (tenant_id, operador_id, dia)
      left join gps_ultimo ult using (tenant_id, operador_id, dia)
  ), reclamados as (
    update public.jornada_derivacion_trabajo j
       set input_version = f.version_actual,
           claim_input_version = f.version_actual,
           claim_token = gen_random_uuid(),
           claim_owner = left(p_owner, 100),
           claim_zona_horaria = f.zona_horaria,
           claim_aviso_previo = f.aviso_previo,
           claim_gps_primera_en = f.primera_en,
           claim_gps_primera_unidad_id = f.primera_unidad_id,
           claim_gps_ultima_en = f.ultima_en,
           claim_gps_ultima_unidad_id = f.ultima_unidad_id,
           lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
           intentos = j.intentos + 1,
           updated_at = clock_timestamp()
      from fuentes f
     where (j.tenant_id, j.operador_id, j.dia) =
           (f.tenant_id, f.operador_id, f.dia)
    returning j.*, f.turno_tenant
  )
  select r.viaje_id, r.tenant_id, r.operador_id, r.unidad_id, r.unidad_ids,
         r.aceptado_en, r.dia, r.claim_zona_horaria, r.claim_token,
         r.claim_input_version, r.claim_aviso_previo,
         r.claim_gps_primera_en, r.claim_gps_primera_unidad_id,
         r.claim_gps_ultima_en, r.claim_gps_ultima_unidad_id, r.intentos,
         exists (
           select 1 from public.jornada_derivacion_trabajo pendiente
            where (pendiente.claim_token is null
                   or pendiente.lease_expires_at <= clock_timestamp())
              and pendiente.siguiente_intento_en <= clock_timestamp()
              and not exists (select 1 from public.tenant_perfil tp where tp.tenant_id = pendiente.tenant_id)
              and not exists (
                select 1 from reclamados ya
                 where (ya.tenant_id, ya.operador_id, ya.dia) =
                       (pendiente.tenant_id, pendiente.operador_id, pendiente.dia)
              )
         ) as hay_mas
    from reclamados r
   order by r.procesado_al_menos_una_vez, r.turno_tenant, r.tenant_id;
end;
$$;

-- Los sobrantes de flotas con perfil. La cola es reconstruible (0325) y nadie los iba a procesar; los de las demás flotas no se
-- tocan, ni los que alguien tenga reclamados en este momento.
delete from public.jornada_derivacion_trabajo j
 using public.tenant_perfil tp
 where tp.tenant_id = j.tenant_id
   and (j.claim_token is null or j.lease_expires_at <= clock_timestamp());

-- ── 5. «Próximamente» con registro de quién quita ───────────────────────────
-- Igual que en la 1038, salvo la baja: `old.cambiado_por` es quien MARCÓ el agente; quien lo quita llega en `likida.actor`.
create or replace function public.tenant_agente_proximamente_bitacora()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (tg_op = 'DELETE') then
    -- Baja por el cascade de borrar la flota: el tenant ya no existe y la FK de la bitácora rebotaría.
    if not exists (select 1 from public.tenant where id = old.tenant_id) then
      return old;
    end if;
    insert into public.bitacora_auditoria (tenant_id, actor_id, accion, entidad, entidad_id, detalle)
    values (old.tenant_id, coalesce(nullif(current_setting('likida.actor', true), '')::uuid, old.cambiado_por),
            'agente_proximamente.quitar', 'tenant', old.tenant_id::text, jsonb_build_object('agente', old.agente));
    return old;
  elsif (tg_op = 'UPDATE') then
    insert into public.bitacora_auditoria (tenant_id, actor_id, accion, entidad, entidad_id, detalle)
    values (new.tenant_id, new.cambiado_por, 'agente_proximamente.cambiar', 'tenant', new.tenant_id::text,
            jsonb_build_object('de', old.agente, 'a', new.agente));
    return new;
  end if;
  insert into public.bitacora_auditoria (tenant_id, actor_id, accion, entidad, entidad_id, detalle)
  values (new.tenant_id, new.cambiado_por, 'agente_proximamente.marcar', 'tenant', new.tenant_id::text,
          jsonb_build_object('agente', new.agente));
  return new;
end;
$$;

-- Marca o quita. Devuelve si algo cambió (repetir la misma orden no ensucia la bitácora).
create or replace function public.fijar_agente_proximamente(
  p_tenant uuid, p_agente text, p_proximamente boolean, p_actor uuid
) returns boolean
language plpgsql security definer
set search_path = public
as $$
declare v_n integer;
begin
  if p_tenant is null or p_actor is null or p_proximamente is null then
    raise exception 'fijar_agente_proximamente: faltan datos';
  end if;
  if p_proximamente then
    insert into public.tenant_agente_proximamente (tenant_id, agente, cambiado_por)
    values (p_tenant, p_agente, p_actor)
    on conflict (tenant_id, agente) do nothing;
  else
    perform set_config('likida.actor', p_actor::text, true);
    delete from public.tenant_agente_proximamente where tenant_id = p_tenant and agente = p_agente;
  end if;
  get diagnostics v_n = row_count;
  perform set_config('likida.actor', '', true);
  return v_n > 0;
end;
$$;

-- ── Permisos ────────────────────────────────────────────────────────────────
revoke all on function public.wa_outbox_pausa_mercadotecnia() from public, anon, authenticated;
revoke all on function public.jornada_derivacion_omite_perfil() from public, anon, authenticated;
revoke all on function public.tenant_agente_proximamente_bitacora() from public, anon, authenticated;
do $$
declare v text;
begin
  -- 0947: ninguna tabla nace abierta.
  foreach v in array array['public.wa_ventana_linea', 'public.wa_envio_respaldo'] loop
    execute format('revoke all on table %s from public, anon, authenticated', v);
    execute format('grant select, insert, update, delete on table %s to service_role', v);
  end loop;
  foreach v in array array[
    'public.registrar_entrante_wa_linea(text, text, timestamptz, text)',
    'public.ventana_estado_wa_linea(text, text, timestamptz)',
    'public.purgar_wa_ventana_linea(integer, integer)',
    'public.guardar_wa_envio_respaldo(text, jsonb)',
    'public.reclamar_wa_envio_respaldo(text)',
    'public.purgar_wa_envio_respaldo(integer, integer)',
    'public.reclamar_jornadas_por_derivar(integer, text, integer)',
    'public.fijar_agente_proximamente(uuid, text, boolean, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', v);
    execute format('grant execute on function %s to service_role', v);
  end loop;
end $$;
