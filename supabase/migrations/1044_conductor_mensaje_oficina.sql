-- REVERSA (se pierden los mensajes de oficina guardados; lo ya enviado por WhatsApp no cambia):
--   drop trigger if exists wa_outbox_sincroniza_mensaje_oficina on public.wa_outbox;
--   drop trigger if exists operador_borra_mensajes_oficina on public.operador;
--   drop function if exists public.sincronizar_mensaje_oficina(), public.operador_borra_mensajes_oficina();
--   drop function if exists public.encolar_mensaje_oficina(uuid, uuid, uuid, text, uuid, jsonb, timestamptz), public.purgar_conductor_mensaje_oficina(integer, integer);
--   drop table if exists public.conductor_mensaje_oficina;
--   drop table if exists public.conductor_oficina_config;
--   drop index if exists public.wa_evento_pendiente_remitente_idx;
-- APLICACION DOBLE: idempotente (create ... if not exists, create or replace, drop trigger if exists antes de crearlo).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1044 — Responder al operador desde «Conversaciones».
--
--   1. `conductor_oficina_config`: el interruptor por flota. Sin fila = APAGADO, así que ninguna flota cambia al aplicarla.
--   2. `conductor_mensaje_oficina`: lo que una persona le escribió a un operador en un viaje, con quién, cuándo y en qué quedó.
--   3. `encolar_mensaje_oficina`: la ÚNICA puerta de escritura. En una transacción revisa el interruptor, el viaje, el operador y la
--      frecuencia, y guarda el mensaje JUNTO con su salida en `wa_outbox`. La llave del formulario evita que un doble clic mande dos.
--   4. El estado lo copia un disparador de `wa_outbox` (que se purga a los 90 días): la pantalla lee una sola tabla.
--   5. Al anonimizar a un operador (ARCO) se borran sus mensajes y lo que siguiera en la cola. Retención: 180 días.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.conductor_oficina_config (
  tenant_id       uuid primary key references public.tenant(id) on delete cascade,
  responde        boolean not null default false,
  actualizado_por uuid references public.app_user(id) on delete set null,
  actualizado_en  timestamptz not null default now()
);
alter table public.conductor_oficina_config enable row level security;
comment on table public.conductor_oficina_config is
  '1044: ¿la oficina de esta flota puede escribirle a sus operadores desde Conversaciones? Sin fila = no. Solo service_role.';

create table if not exists public.conductor_mensaje_oficina (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references public.tenant(id) on delete cascade,
  viaje_id     uuid not null,
  operador_id  uuid not null,
  autor_id     uuid references public.app_user(id) on delete set null,
  texto        text not null constraint conductor_mensaje_oficina_texto_largo check (char_length(texto) between 1 and 1000),
  llave        uuid not null,
  estado       text not null default 'en_cola'
    constraint conductor_mensaje_oficina_estado_dominio check (estado in ('en_cola', 'enviado', 'entregado', 'fallo')),
  motivo       text
    constraint conductor_mensaje_oficina_motivo_dominio check (motivo is null or motivo in ('ventana', 'vencido', 'plan', 'linea', 'telefono', 'whatsapp')),
  creado_en    timestamptz not null default now(),
  vence_en     timestamptz not null,
  actualizado_en timestamptz not null default now(),
  constraint conductor_mensaje_oficina_llave_unica unique (tenant_id, llave),
  -- Con la flota en la llave: un mensaje no puede colgar del viaje ni del operador de otra.
  constraint conductor_mensaje_oficina_viaje_fkey foreign key (viaje_id, tenant_id) references public.viaje (id, tenant_id) on delete cascade,
  constraint conductor_mensaje_oficina_operador_fkey foreign key (operador_id, tenant_id) references public.operador (id, tenant_id) on delete cascade
);
create index if not exists conductor_mensaje_oficina_viaje_idx on public.conductor_mensaje_oficina (tenant_id, viaje_id, creado_en);
create index if not exists conductor_mensaje_oficina_operador_idx on public.conductor_mensaje_oficina (operador_id, creado_en);
create index if not exists conductor_mensaje_oficina_creado_idx on public.conductor_mensaje_oficina (creado_en);
alter table public.conductor_mensaje_oficina enable row level security;
comment on table public.conductor_mensaje_oficina is
  '1044: mensajes que una persona de la flota le escribió a un operador desde Conversaciones. Texto libre: dato personal, solo service_role, 180 días.';

-- El hilo busca los mensajes ENTRANTES de un teléfono en la bandeja durable (0119): sin índice sería leerla entera.
create index if not exists wa_evento_pendiente_remitente_idx
  on public.wa_evento_pendiente ((evento->>'from'), recibido_en desc);

-- ── La puerta de escritura ──────────────────────────────────────────────────
create or replace function public.encolar_mensaje_oficina(
  p_tenant uuid, p_viaje uuid, p_autor uuid, p_texto text, p_llave uuid, p_payload jsonb, p_vence_en timestamptz
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_operador uuid;
  v_telefono text;
  v_estatus  text;
  v_id       uuid;
  v_previo   record;
begin
  if p_tenant is null or p_viaje is null or p_autor is null or p_llave is null then
    raise exception 'encolar_mensaje_oficina: faltan datos';
  end if;

  select v.operador_id, v.estatus into v_operador, v_estatus
    from public.viaje v where v.id = p_viaje and v.tenant_id = p_tenant;
  if v_operador is null then return jsonb_build_object('resultado', 'viaje_no_disponible'); end if;

  -- Un operador a la vez: sin esto dos envíos simultáneos pasarían los dos el límite de frecuencia.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('conductor_oficina:' || v_operador::text, 0));

  select m.id, m.viaje_id, m.texto into v_previo
    from public.conductor_mensaje_oficina m where m.tenant_id = p_tenant and m.llave = p_llave;
  if found then
    if v_previo.viaje_id <> p_viaje or v_previo.texto <> p_texto then return jsonb_build_object('resultado', 'llave_usada'); end if;
    return jsonb_build_object('resultado', 'repetido', 'id', v_previo.id);
  end if;

  if not exists (select 1 from public.conductor_oficina_config c where c.tenant_id = p_tenant and c.responde) then
    return jsonb_build_object('resultado', 'apagado');
  end if;
  if v_estatus not in ('abierto', 'en_cuadre') then return jsonb_build_object('resultado', 'viaje_no_disponible'); end if;

  select o.telefono into v_telefono
    from public.operador o
   where o.id = v_operador and o.tenant_id = p_tenant and o.activo
     and o.anonimizado_en is null and o.oposicion_automatizada is null;
  if v_telefono is null then return jsonb_build_object('resultado', 'operador_no_disponible'); end if;

  if (select count(*) from public.conductor_mensaje_oficina m where m.operador_id = v_operador and m.creado_en > now() - interval '10 minutes') >= 5
     or (select count(*) from public.conductor_mensaje_oficina m where m.operador_id = v_operador and m.creado_en > now() - interval '24 hours') >= 40 then
    return jsonb_build_object('resultado', 'limite');
  end if;

  -- El payload solo puede ser ESE texto a ESE operador, y por una línea de ESA flota.
  if p_payload is null or jsonb_typeof(p_payload) <> 'object'
     or p_payload->>'messaging_product' is distinct from 'whatsapp'
     or p_payload->>'type' is distinct from 'text'
     or p_payload->'text'->>'body' is distinct from p_texto
     or coalesce(p_payload->>'to', '') !~ '^[1-9][0-9]{7,14}$'
     or right(p_payload->>'to', 10) <> right(public.wa_normalizar_telefono(v_telefono), 10) then
    raise exception 'encolar_mensaje_oficina: el envío no corresponde al texto o al operador del viaje';
  end if;
  if p_payload ? '_canal' and not exists (
    select 1 from public.tenant_whatsapp_linea l
     where l.tenant_id = p_tenant and l.phone_number_id = p_payload->'_canal'->>'phoneNumberId') then
    raise exception 'encolar_mensaje_oficina: la línea no es de esta flota';
  end if;
  if p_vence_en is null or p_vence_en <= now() or p_vence_en > now() + interval '15 minutes' then
    raise exception 'encolar_mensaje_oficina: vigencia fuera de rango';
  end if;

  insert into public.conductor_mensaje_oficina (tenant_id, viaje_id, operador_id, autor_id, texto, llave, vence_en)
  values (p_tenant, p_viaje, v_operador, p_autor, p_texto, p_llave, p_vence_en)
  returning id into v_id;
  insert into public.wa_outbox (dedupe_key, payload, vence_en) values ('oficina:' || v_id::text, p_payload, p_vence_en);
  return jsonb_build_object('resultado', 'encolado', 'id', v_id);
end $$;
comment on function public.encolar_mensaje_oficina(uuid, uuid, uuid, text, uuid, jsonb, timestamptz) is
  '1044: guarda el mensaje de oficina y su salida de WhatsApp en una transacción. resultado: encolado | repetido | llave_usada | apagado | viaje_no_disponible | operador_no_disponible | limite. Solo service_role.';

-- ── En qué quedó ────────────────────────────────────────────────────────────
-- Se guarda una CATEGORÍA y nunca la respuesta cruda de Meta (puede traer el teléfono).
create or replace function public.sincronizar_mensaje_oficina()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_error text := coalesce(new.ultimo_error, '');
  v_estado text;
begin
  v_estado := case
    when new.provider_status in ('delivered', 'read') then 'entregado'
    when new.estado = 'dead' then 'fallo'
    when new.estado = 'sent' then 'enviado'
    else 'en_cola' end;
  update public.conductor_mensaje_oficina m
     set estado = v_estado,
         motivo = case
           when v_estado <> 'fallo' then null
           when v_error ~ '(^|[^0-9])131047([^0-9]|$)' then 'ventana'
           when v_error like '%plan\_%' then 'plan'
           when v_error like '%linea\_%' then 'linea'
           when v_error like 'vencida%' then 'vencido'
           when v_error ~ '(^|[^0-9])(131026|131030)([^0-9]|$)' then 'telefono'
           else 'whatsapp' end,
         actualizado_en = now()
   where m.id = substr(new.dedupe_key, 9)::uuid;
  return null;
end $$;

drop trigger if exists wa_outbox_sincroniza_mensaje_oficina on public.wa_outbox;
create trigger wa_outbox_sincroniza_mensaje_oficina
  after update on public.wa_outbox
  for each row
  when (new.dedupe_key ~ '^oficina:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        and (old.estado is distinct from new.estado or old.provider_status is distinct from new.provider_status))
  execute function public.sincronizar_mensaje_oficina();

-- ── ARCO y retención ────────────────────────────────────────────────────────
create or replace function public.operador_borra_mensajes_oficina()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from public.wa_outbox w
   using public.conductor_mensaje_oficina m
   where m.operador_id = new.id and w.dedupe_key = 'oficina:' || m.id::text;
  delete from public.conductor_mensaje_oficina m where m.operador_id = new.id;
  return null;
end $$;

drop trigger if exists operador_borra_mensajes_oficina on public.operador;
create trigger operador_borra_mensajes_oficina
  after update of anonimizado_en on public.operador
  for each row when (old.anonimizado_en is null and new.anonimizado_en is not null)
  execute function public.operador_borra_mensajes_oficina();

create or replace function public.purgar_conductor_mensaje_oficina(p_dias integer default 180, p_limite integer default 5000)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare v_n integer;
begin
  if p_dias < 30 or p_limite < 1 then raise exception 'parámetros de purga inválidos'; end if;
  with viejos as (
    select id from public.conductor_mensaje_oficina
     where creado_en < now() - make_interval(days => p_dias)
     order by creado_en limit p_limite
  )
  delete from public.conductor_mensaje_oficina m using viejos v where m.id = v.id;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- ── Permisos ────────────────────────────────────────────────────────────────
revoke all on function public.sincronizar_mensaje_oficina() from public, anon, authenticated;
revoke all on function public.operador_borra_mensajes_oficina() from public, anon, authenticated;
do $$
declare v text;
begin
  foreach v in array array['public.conductor_oficina_config', 'public.conductor_mensaje_oficina'] loop
    execute format('revoke all on table %s from public, anon, authenticated', v);
    execute format('grant select, insert, update, delete on table %s to service_role', v);
  end loop;
  foreach v in array array[
    'public.encolar_mensaje_oficina(uuid, uuid, uuid, text, uuid, jsonb, timestamptz)',
    'public.purgar_conductor_mensaje_oficina(integer, integer)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', v);
    execute format('grant execute on function %s to service_role', v);
  end loop;
end $$;
