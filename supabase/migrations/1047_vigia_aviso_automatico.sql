-- REVERSA:
--   drop table if exists public.vigia_cliente_alias;
--   drop table if exists public.vigia_aviso_automatico;
--   -- Sin las tablas, el código lee las dos llaves como apagadas: no se arma ni sale ningún aviso solo.
-- APLICACION DOBLE: idempotente (create ... if not exists, revoke/grant).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1047 — Vigía: las dos llaves del aviso de viaje automático y la liga nombre del programa → cliente.
--
--   1. `vigia_aviso_automatico`: UNA fila por flota con dos llaves independientes, ambas apagadas al nacer (sin fila = apagadas):
--        armar_desde   se arman los avisos y quedan en la bandeja para que una persona los revise;
--        enviar_desde  los que ganaron el modo autónomo salen sin revisión. No puede existir sin la primera.
--      Cada llave es la HORA en que alguien la encendió (y quién). `vigia_aviso_config.habilitado` y `modo` (0797) pudieron quedar
--      encendidos cuando todavía no hacían nada: por eso NO sirven de permiso y esta migración no copia nada de ahí. La hora sirve
--      además de corte: lo anterior a ella no se arma ni sale.
--   2. `vigia_cliente_alias`: qué cliente es cada texto del programa de despacho. El cliente nunca se adivina del texto.
--
-- Nacen vacías: aplicar esto no arma ni envía nada en ninguna flota.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.vigia_aviso_automatico (
  tenant_id      uuid primary key references public.tenant(id) on delete cascade,
  armar_desde    timestamptz,
  armar_por      uuid,
  enviar_desde   timestamptz,
  enviar_por     uuid,
  actualizado_en timestamptz not null default now(),
  constraint vigia_aviso_automatico_armar_con_autor check ((armar_desde is null) = (armar_por is null)),
  constraint vigia_aviso_automatico_enviar_con_autor check ((enviar_desde is null) = (enviar_por is null)),
  constraint vigia_aviso_automatico_enviar_exige_armar check (enviar_desde is null or armar_desde is not null)
);
create index if not exists vigia_aviso_automatico_armar_idx
  on public.vigia_aviso_automatico (tenant_id) where armar_desde is not null;
comment on table public.vigia_aviso_automatico is
  '1047: las dos llaves del aviso de viaje automático por flota. SIN FILA = APAGADAS. No heredan nada de vigia_aviso_config.';
comment on column public.vigia_aviso_automatico.armar_desde is '1047: cuándo se encendió el armado automático a la bandeja; null = apagado. Lo anterior no se arma.';
comment on column public.vigia_aviso_automatico.enviar_desde is '1047: cuándo se encendió el envío sin revisión; null = apagado. Solo aplica a avisos nacidos después.';

create table if not exists public.vigia_cliente_alias (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references public.tenant(id) on delete cascade,
  cliente_id        uuid not null,
  campo             text not null default 'cliente',
  texto_normalizado text not null,
  creado_por        uuid,
  creado_en         timestamptz not null default now(),
  constraint vigia_cliente_alias_cliente_fkey
    foreign key (cliente_id, tenant_id) references public.cliente (id, tenant_id) on delete cascade,
  constraint vigia_cliente_alias_campo check (campo in ('cliente', 'consignatario')),
  constraint vigia_cliente_alias_texto check (
    char_length(texto_normalizado) between 1 and 200 and texto_normalizado = btrim(texto_normalizado)),
  constraint vigia_cliente_alias_unico unique (tenant_id, campo, texto_normalizado)
);
create index if not exists vigia_cliente_alias_cliente_idx on public.vigia_cliente_alias (cliente_id, tenant_id);
comment on table public.vigia_cliente_alias is
  '1047: a qué cliente corresponde cada nombre del programa de despacho. Único por flota, columna y texto: un mismo nombre no puede ser de dos clientes.';
comment on column public.vigia_cliente_alias.texto_normalizado is '1047: el texto sin acentos, en mayúsculas y con espacios colapsados (lo normaliza el código).';

alter table public.vigia_aviso_automatico enable row level security;
alter table public.vigia_cliente_alias    enable row level security;

-- Sin políticas ni grant a authenticated: el panel lee y escribe con service_role después de verificar flota y rol.
do $$
declare v text;
begin
  foreach v in array array['public.vigia_aviso_automatico', 'public.vigia_cliente_alias'] loop
    execute format('revoke all on table %s from public, anon, authenticated', v);
    execute format('grant select, insert, update, delete on table %s to service_role', v);
  end loop;
end $$;
