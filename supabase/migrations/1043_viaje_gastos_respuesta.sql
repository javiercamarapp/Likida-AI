-- REVERSA (borra las respuestas guardadas; el código vuelve a tratar la tabla como ausente):
--   drop function if exists public.responder_gastos_viaje(uuid, uuid, uuid, text, timestamptz);
--   drop table if exists public.viaje_gastos_respuesta;
-- APLICACION DOBLE: idempotente (create table/index if not exists, create or replace; RLS, revoke y grant repetibles).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1043 — La respuesta del chofer a «¿requieres gastos de viaje o ETC?» (plantilla `viaje_gastos_etc_v1`).
--
--   · UNA respuesta por viaje: la llave primaria es el viaje. La primera vale; repetir el botón devuelve 'ya_respondio'.
--   · `responder_gastos_viaje` comprueba en la base que el viaje sea de esa flota y de ese operador y que no esté liquidado.
--   · El aviso a la oficina se reclama UNA vez en la misma fila (`aviso_reclamado_en`), y ahí queda si salió.
--   · «Atendida» la marca una persona de la oficina, con su correo y su motivo (misma firma que `conductor_accion_oficina`, 0385).
--
-- Nace vacía y no enciende nada: la pregunta solo sale en la flota que prenda `gastos_etc_activa` (0927, apagada al nacer).
-- No guarda montos: el vale lo genera la oficina fuera de aquí.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.viaje_gastos_respuesta (
  viaje_id           uuid primary key,
  tenant_id          uuid not null references public.tenant (id) on delete cascade,
  operador_id        uuid not null,
  respuesta          text not null,
  respondido_en      timestamptz not null,
  -- El aviso a la oficina: NULL = nadie lo ha tomado. `aviso_ok` NULL con reclamo = en camino, o la corrida murió a media.
  aviso_reclamado_en timestamptz,
  aviso_ok           boolean,
  aviso_motivo       text,
  atendido_en        timestamptz,
  atendido_por       uuid,
  atendido_email     text,
  atendido_motivo    text,
  creado_en          timestamptz not null default now(),
  constraint viaje_gastos_respuesta_viaje_fkey foreign key (viaje_id, tenant_id)
    references public.viaje (id, tenant_id) on delete cascade,
  constraint viaje_gastos_respuesta_operador_fkey foreign key (operador_id, tenant_id)
    references public.operador (id, tenant_id) on delete cascade,
  constraint viaje_gastos_respuesta_dominio check (respuesta in ('si', 'no')),
  constraint viaje_gastos_respuesta_aviso check (
    (aviso_reclamado_en is null or respuesta = 'si') and (aviso_ok is null or aviso_reclamado_en is not null)
    and (aviso_motivo is null or char_length(aviso_motivo) <= 200)),
  -- Atendida = con firma completa. `atendido_por` es opcional: la cuenta puede dejar de existir y la firma no depende de ella.
  constraint viaje_gastos_respuesta_atencion check (
    (atendido_en is null and atendido_por is null and atendido_email is null and atendido_motivo is null)
    or (atendido_en is not null and respuesta = 'si'
        and atendido_email is not null and char_length(atendido_email) between 3 and 200
        and atendido_motivo is not null and char_length(btrim(atendido_motivo)) between 5 and 200))
);
create index if not exists viaje_gastos_respuesta_pendientes_idx
  on public.viaje_gastos_respuesta (tenant_id, respondido_en) where respuesta = 'si' and atendido_en is null;
create index if not exists viaje_gastos_respuesta_operador_idx on public.viaje_gastos_respuesta (operador_id);

alter table public.viaje_gastos_respuesta enable row level security;
revoke all on table public.viaje_gastos_respuesta from public, anon, authenticated;
grant select, insert, update, delete on table public.viaje_gastos_respuesta to service_role;
comment on table public.viaje_gastos_respuesta is
  '1043: lo que el chofer contestó a la pregunta de gastos/ETC (una por viaje), si se avisó a la oficina y quién la atendió. Solo service_role, sin políticas. Sin montos.';

-- Guarda la primera respuesta. 'guardado' | 'ya_respondio' | 'no_encontrado'.
create or replace function public.responder_gastos_viaje(
  p_tenant uuid, p_viaje uuid, p_operador uuid, p_respuesta text, p_ahora timestamptz default now()
) returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_tenant is null or p_viaje is null or p_operador is null or p_respuesta is null or p_respuesta not in ('si', 'no') then
    raise exception 'responder_gastos_viaje: faltan datos o la respuesta no es si/no' using errcode = '22023';
  end if;
  -- `for share`: si el viaje se está reasignando o liquidando, espera el resultado en vez de decidir con el valor viejo.
  perform 1 from public.viaje v
    where v.id = p_viaje and v.tenant_id = p_tenant and v.operador_id = p_operador and v.estatus <> 'liquidado'
    for share;
  if not found then return 'no_encontrado'; end if;

  insert into public.viaje_gastos_respuesta (viaje_id, tenant_id, operador_id, respuesta, respondido_en)
  values (p_viaje, p_tenant, p_operador, p_respuesta, coalesce(p_ahora, now()))
  on conflict (viaje_id) do nothing;
  return case when found then 'guardado' else 'ya_respondio' end;
end $$;
revoke all on function public.responder_gastos_viaje(uuid, uuid, uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.responder_gastos_viaje(uuid, uuid, uuid, text, timestamptz) to service_role;
