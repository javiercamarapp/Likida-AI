-- REVERSA (vuelve a sumar reemplazadas y canceladas; las entregas omitidas NO vuelven a la cola):
--   drop trigger if exists liquidacion_desglose_reemplaza_anteriores on public.liquidacion_desglose;
--   drop trigger if exists liquidacion_entrega_correo_fuera_de_totales on public.liquidacion_entrega_correo;
--   drop function if exists public.liquidacion_desglose_reemplaza_anteriores();
--   drop function if exists public.liquidacion_entrega_correo_fuera_de_totales();
--   drop function if exists public.cancelar_liquidacion_externa(uuid, uuid, text, text, timestamptz);
--   drop table if exists public.liquidacion_correccion_propuesta;
--   drop index if exists public.liquidacion_externa_canceladas_idx;
--   alter table public.liquidacion_externa drop constraint if exists liquidacion_externa_fuera_de_totales_dominio;
--   alter table public.liquidacion_externa drop column if exists fuera_de_totales, drop column if exists cancelada_en;
--   alter table public.liquidacion_correo_config drop column if exists recordatorio_retenidas;
-- APLICACION DOBLE: idempotente.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1040 — Corregir y cancelar una bitácora de liquidación desde el panel.
--
--   1. `liquidacion_externa.fuera_de_totales`: NULL = cuenta. 'reemplazada' = una corrección (`<clave>-R<n>`) tomó su lugar;
--      'cancelada' = una persona la canceló. Es el ÚNICO marcador: toda suma, conteo y exportación filtra por él.
--      Lo escribe la base: 'reemplazada' un disparador al guardar el encabezado de la corrección (misma transacción que la inserta) y
--      'cancelada' la función de abajo. Ambos toman la MISMA fila con `for update`, así que corregir y cancelar a la vez se ordenan solos.
--   2. Nada sale de una fuera de totales: una entrega que nazca o vuelva a `pendiente` queda `omitida`. La que ya está `enviando` termina.
--   3. `liquidacion_correccion_propuesta`: la versión distinta que reenvió el sistema de origen, PRIVADA (trae importes; por eso no va en
--      `liquidacion_excepcion`, 0786). Solo service_role. Se borra con su liquidación, al aplicarla o al cancelar.
--   4. `liquidacion_correo_config.recordatorio_retenidas`: el recordatorio semanal de retenidas sin decidir. Nace apagado en toda flota.
--
-- Solo cambian las filas que ya tenían una corrección guardada: su versión anterior queda 'reemplazada'.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.liquidacion_externa add column if not exists fuera_de_totales text;
alter table public.liquidacion_externa add column if not exists cancelada_en timestamptz;
alter table public.liquidacion_correo_config add column if not exists recordatorio_retenidas boolean not null default false;
alter table public.liquidacion_externa drop constraint if exists liquidacion_externa_fuera_de_totales_dominio;
alter table public.liquidacion_externa add constraint liquidacion_externa_fuera_de_totales_dominio
  check ((fuera_de_totales is null or fuera_de_totales in ('reemplazada', 'cancelada'))
    and ((fuera_de_totales is not distinct from 'cancelada') = (cancelada_en is not null)));

comment on column public.liquidacion_externa.fuera_de_totales is
  'NULL = cuenta en sumas y exportaciones. reemplazada = una corrección tomó su lugar. cancelada = una persona la canceló (quién y motivo, en su evento accion=cancelar).';

create index if not exists liquidacion_externa_canceladas_idx
  on public.liquidacion_externa (tenant_id, cancelada_en) where fuera_de_totales = 'cancelada';

-- Correcciones guardadas antes de esta migración.
update public.liquidacion_externa anterior
   set fuera_de_totales = 'reemplazada'
  from public.liquidacion_externa correccion
  join public.liquidacion_desglose d on d.liquidacion_externa_id = correccion.id and d.tenant_id = correccion.tenant_id
 where d.correccion_n > 0
   and anterior.tenant_id = correccion.tenant_id
   and anterior.fuera_de_totales is null
   and anterior.clave_externa = any (
     array[regexp_replace(correccion.clave_externa, '-R[0-9]+$', '')]
     || array(select regexp_replace(correccion.clave_externa, '-R[0-9]+$', '') || '-R' || k from generate_series(1, d.correccion_n - 1) k));

-- ── La corrección reemplaza a las anteriores ────────────────────────────────

create or replace function public.liquidacion_desglose_reemplaza_anteriores()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_base text;
  v_ids uuid[];
begin
  select regexp_replace(l.clave_externa, '-R[0-9]+$', '') into v_base
    from public.liquidacion_externa l where l.id = new.liquidacion_externa_id and l.tenant_id = new.tenant_id;
  if v_base is null then return new; end if;

  -- `for update` en orden de id: espera a una cancelación en curso y la ve; una cancelación posterior nos espera a nosotros.
  select array_agg(x.id) into v_ids from (
    select l.id from public.liquidacion_externa l
     where l.tenant_id = new.tenant_id and l.id <> new.liquidacion_externa_id
       and l.clave_externa = any (array[v_base] || array(select v_base || '-R' || k from generate_series(1, new.correccion_n - 1) k))
     order by l.id for update) x;
  if v_ids is null then return new; end if;

  if exists (select 1 from public.liquidacion_externa l where l.id = any (v_ids) and l.fuera_de_totales = 'cancelada') then
    raise exception 'liquidacion_cancelada: una bitácora cancelada no se corrige ni se reactiva' using errcode = 'P1040';
  end if;

  update public.liquidacion_externa l set fuera_de_totales = 'reemplazada', updated_at = now()
   where l.id = any (v_ids) and l.fuera_de_totales is null;
  update public.liquidacion_entrega_correo e
     set estado = 'omitida', ultimo_error = 'omitida: reemplazada por una corrección', claim_token = null, claim_expira_en = null, updated_at = now()
   where e.tenant_id = new.tenant_id and e.liquidacion_externa_id = any (v_ids) and e.estado = 'pendiente';
  return new;
end $$;
revoke all on function public.liquidacion_desglose_reemplaza_anteriores() from public, anon, authenticated;

drop trigger if exists liquidacion_desglose_reemplaza_anteriores on public.liquidacion_desglose;
create trigger liquidacion_desglose_reemplaza_anteriores
  after insert on public.liquidacion_desglose
  for each row when (new.correccion_n > 0)
  execute function public.liquidacion_desglose_reemplaza_anteriores();

-- ── Nada pendiente en una fuera de totales ──────────────────────────────────

create or replace function public.liquidacion_entrega_correo_fuera_de_totales()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fuera text;
begin
  -- `for key share`: si se está cancelando o corrigiendo, espera el resultado en vez de leer el valor viejo.
  select l.fuera_de_totales into v_fuera from public.liquidacion_externa l
   where l.id = new.liquidacion_externa_id and l.tenant_id = new.tenant_id for key share;
  if v_fuera is not null then
    new.estado := 'omitida';
    new.ultimo_error := case v_fuera when 'cancelada' then 'omitida: bitácora cancelada' else 'omitida: reemplazada por una corrección' end;
    new.claim_token := null;
    new.claim_expira_en := null;
  end if;
  return new;
end $$;
revoke all on function public.liquidacion_entrega_correo_fuera_de_totales() from public, anon, authenticated;

drop trigger if exists liquidacion_entrega_correo_fuera_de_totales on public.liquidacion_entrega_correo;
create trigger liquidacion_entrega_correo_fuera_de_totales
  before insert or update of estado on public.liquidacion_entrega_correo
  for each row when (new.estado = 'pendiente')
  execute function public.liquidacion_entrega_correo_fuera_de_totales();

-- ── La versión propuesta (privada) ──────────────────────────────────────────

create table if not exists public.liquidacion_correccion_propuesta (
  liquidacion_externa_id uuid primary key,
  tenant_id uuid not null references public.tenant (id) on delete cascade,
  huella text not null,
  desglose jsonb not null,
  sistema_origen text,
  recibida_en timestamptz not null default now(),
  constraint liquidacion_correccion_propuesta_liq_fkey foreign key (liquidacion_externa_id, tenant_id)
    references public.liquidacion_externa (id, tenant_id) on delete cascade,
  constraint liquidacion_correccion_propuesta_huella_forma check (huella ~ '^[0-9a-f]{64}$'),
  constraint liquidacion_correccion_propuesta_forma check (jsonb_typeof(desglose) = 'object' and pg_column_size(desglose) <= 262144),
  constraint liquidacion_correccion_propuesta_origen_largo check (sistema_origen is null or char_length(sistema_origen) <= 60)
);
create index if not exists liquidacion_correccion_propuesta_tenant_idx on public.liquidacion_correccion_propuesta (tenant_id);
alter table public.liquidacion_correccion_propuesta enable row level security;
revoke all on table public.liquidacion_correccion_propuesta from public, anon, authenticated;
grant select, insert, update, delete on table public.liquidacion_correccion_propuesta to service_role;
comment on table public.liquidacion_correccion_propuesta is
  'La versión distinta de una bitácora que reenvió el sistema de origen, en espera de que quien administra la confirme. Trae importes: solo service_role, sin políticas.';

-- ── Cancelar ────────────────────────────────────────────────────────────────

create or replace function public.cancelar_liquidacion_externa(
  p_tenant uuid, p_liquidacion uuid, p_actor text, p_motivo text, p_ahora timestamptz default now()
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_clave text;
  v_fuera text;
  v_omitidas integer;
  v_salieron integer;
  v_en_curso integer;
begin
  if p_tenant is null or p_liquidacion is null or coalesce(btrim(p_actor), '') = '' or coalesce(btrim(p_motivo), '') = '' then
    raise exception 'cancelar_liquidacion_externa: faltan flota, liquidación, quién o motivo' using errcode = '22023';
  end if;
  select l.clave_externa, l.fuera_de_totales into v_clave, v_fuera
    from public.liquidacion_externa l
   where l.tenant_id = p_tenant and l.id = p_liquidacion
     and exists (select 1 from public.liquidacion_desglose d where d.liquidacion_externa_id = l.id and d.tenant_id = l.tenant_id)
   for update of l;
  if v_clave is null then return jsonb_build_object('resultado', 'no_encontrada'); end if;
  if v_fuera is not null then return jsonb_build_object('resultado', case v_fuera when 'cancelada' then 'ya_cancelada' else 'reemplazada' end); end if;

  update public.liquidacion_externa set fuera_de_totales = 'cancelada', cancelada_en = p_ahora, updated_at = p_ahora
   where tenant_id = p_tenant and id = p_liquidacion;

  update public.liquidacion_entrega_correo
     set estado = 'omitida', ultimo_error = 'omitida: bitácora cancelada', claim_token = null, claim_expira_en = null, updated_at = p_ahora
   where tenant_id = p_tenant and liquidacion_externa_id = p_liquidacion and estado = 'pendiente';
  get diagnostics v_omitidas = row_count;
  select count(*) filter (where e.estado in ('enviada', 'entregada', 'queja')), count(*) filter (where e.estado = 'enviando')
    into v_salieron, v_en_curso
    from public.liquidacion_entrega_correo e where e.tenant_id = p_tenant and e.liquidacion_externa_id = p_liquidacion;

  update public.liquidacion_excepcion set resuelta_en = greatest(p_ahora, ultima_vez)
   where tenant_id = p_tenant and resuelta_en is null
     and clave_externa in (v_clave, regexp_replace(v_clave, '-R[0-9]+$', ''));
  delete from public.liquidacion_correccion_propuesta p
   using public.liquidacion_externa l
   where p.tenant_id = p_tenant and l.id = p.liquidacion_externa_id and l.tenant_id = p_tenant
     and l.clave_externa in (v_clave, regexp_replace(v_clave, '-R[0-9]+$', ''));

  insert into public.liquidacion_externa_evento (liquidacion_externa_id, tenant_id, tipo, detalle, created_at)
  values (p_liquidacion, p_tenant, 'reintento_manual', jsonb_build_object(
    'accion', 'cancelar', 'canal', 'correo', 'actor', left(p_actor, 120), 'nota', left(btrim(p_motivo), 500),
    'omitidas', v_omitidas, 'salieron', v_salieron, 'enCurso', v_en_curso), p_ahora);

  return jsonb_build_object('resultado', 'cancelada', 'omitidas', v_omitidas, 'salieron', v_salieron, 'enCurso', v_en_curso);
end $$;
revoke all on function public.cancelar_liquidacion_externa(uuid, uuid, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.cancelar_liquidacion_externa(uuid, uuid, text, text, timestamptz) to service_role;
