-- REVERSA (borra el interruptor de TODAS las flotas: los agentes marcados vuelven a abrirse en el panel en cuanto el código
-- deja de encontrar la tabla, que trata como «ninguno en Próximamente»):
--   drop trigger if exists tenant_agente_proximamente_bitacora_trg on public.tenant_agente_proximamente;
--   drop function if exists public.tenant_agente_proximamente_bitacora();
--   drop table if exists public.tenant_agente_proximamente;
--   (antes, si se quiere conservar el dato: copy (select * from public.tenant_agente_proximamente) to stdout with csv header;)
-- APLICACION DOBLE: idempotente (create ... if not exists, create or replace, drop ... if exists antes de cada trigger/política).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1038 — «Próximamente» POR FLOTA: qué agentes de una flota se ven en el menú pero todavía no se operan.
--
-- Hasta hoy la lista vivía en código (`MODULOS_PROXIMAMENTE_PERFIL`, global y vacía): encender o apagar un agente para UNA
-- flota exigía un despliegue y cambiaba a todas. Esta tabla es el dato por flota.
--
-- CONTRATO:
--   · UNA FILA = ese agente está en «Próximamente» para esa flota: el menú lo enseña con la etiqueta y sin enlace, su página
--     sirve la pantalla «Próximamente» (sin datos ni acciones) y el WhatsApp del módulo (vigía, conductor) no envía nada.
--   · SIN FILA = el agente opera como siempre. Ninguna flota cambia al aplicar esta migración (nace vacía; los valores reales
--     los pone el operador de Likida con SQL, una flota a la vez).
--   · Independiente del perfil `cinco_agentes` (0770): sirve con o sin perfil. El perfil sigue decidiendo QUÉ existe; esto
--     solo decide si lo que existe ya se opera.
--
-- Dominio cerrado de `agente` (CHECK): los seis agentes del cliente. Un nombre inventado rebota aquí.
--
-- RLS: activa, con UNA política de lectura: un usuario autenticado lee solo las filas de su flota (get_user_tenant_ids()).
-- Sin políticas de escritura: nadie escribe con JWT. Sin GRANT a anon/authenticated a propósito (0947, capa0 A): el panel
-- lee con service_role; la política es la segunda barrera si algún día se concede la lectura con JWT.
--
-- BITÁCORA: cada alta o baja se asienta en `bitacora_auditoria` (0053, append-only) por TRIGGER, como `tenant_perfil` (0770),
-- para que quede rastro aunque se escriba desde el SQL editor.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.tenant_agente_proximamente (
  tenant_id    uuid not null references public.tenant(id) on delete cascade,
  agente       text not null check (agente in ('liquidacion', 'peajes', 'carta_porte', 'vigia', 'conductor', 'comprobantes')),
  -- Quién lo marcó (null si fue un script o el SQL editor). `set null`: borrar la cuenta no quita la marca ni la evidencia.
  cambiado_por uuid references public.app_user(id) on delete set null,
  cambiado_en  timestamptz not null default now(),
  primary key (tenant_id, agente)
);

comment on table public.tenant_agente_proximamente is
  'Agentes en «Próximamente» por flota (1038). UNA FILA = ese agente se ve en el menú con la etiqueta y sin enlace, su página sirve la pantalla Próximamente y su WhatsApp no envía. SIN FILA = opera. Lee el servidor con service_role (visibilidad.ts / perfil_tenant.ts); RLS deja a una sesión leer solo su flota.';
comment on column public.tenant_agente_proximamente.agente is
  'Dominio cerrado: liquidacion, peajes, carta_porte, vigia (Servicio al cliente), conductor (Apoyo a conductores), comprobantes (Comprobantes y facturas).';

alter table public.tenant_agente_proximamente enable row level security;

drop policy if exists tenant_agente_proximamente_lee_su_flota on public.tenant_agente_proximamente;
create policy tenant_agente_proximamente_lee_su_flota on public.tenant_agente_proximamente
  for select to authenticated
  using (tenant_id = any (public.get_user_tenant_ids()));

-- 0947: ninguna tabla nace abierta. Explícito por si la base tuviera default privileges distintos. Por `format` y no como
-- literal, igual que la 0947: así la lista de `restringidas-desde-migraciones.mjs` y `grants-locales.sql` no cambia.
do $$ begin
  execute format('revoke all on table %s from anon, authenticated', 'public.tenant_agente_proximamente');
  -- El panel lee con service_role: explícito para no depender de los default privileges (si falla la lectura, el código
  -- trata a TODOS los agentes de la flota como «Próximamente»).
  execute format('grant select, insert, delete on table %s to service_role', 'public.tenant_agente_proximamente');
end $$;

-- ── Bitácora por trigger ───────────────────────────────────────────────────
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
    values (old.tenant_id, old.cambiado_por, 'agente_proximamente.quitar', 'tenant', old.tenant_id::text,
            jsonb_build_object('agente', old.agente));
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

revoke all on function public.tenant_agente_proximamente_bitacora() from public, anon, authenticated;

drop trigger if exists tenant_agente_proximamente_bitacora_trg on public.tenant_agente_proximamente;
create trigger tenant_agente_proximamente_bitacora_trg
  after insert or update or delete on public.tenant_agente_proximamente
  for each row execute function public.tenant_agente_proximamente_bitacora();
