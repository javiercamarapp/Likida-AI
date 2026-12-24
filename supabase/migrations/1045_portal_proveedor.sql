-- ═══════════════════════════════════════════════════════════════════════════
-- 1045 — PORTAL DEL PROVEEDOR: acceso propio para talleres, casetas, diésel y transportistas de una flota.
--
-- Hoy el proveedor manda su factura al buzón y no vuelve a saber de ella. Esta migración pone el acceso: a quién invitó la flota
-- (`proveedor_acceso`), los códigos de un solo uso que se le mandan por correo (`proveedor_codigo`) y sus sesiones (`proveedor_sesion`).
--
--   · NO son usuarios: ni `app_user` ni Supabase Auth. Un proveedor no tiene rol ni entra al panel.
--   · EL ALCANCE vive en la fila: una flota (`tenant_id`) y un RFC emisor. Todo lo que el portal lee se ancla a esos dos valores.
--   · NADA EN CLARO: el enlace y la sesión se guardan como sha256; el código, como HMAC con la llave del servidor (un sha256 de seis
--     dígitos se adivina en un segundo con un volcado de la tabla).
--   · UN SOLO USO de verdad: el código se comprueba y se consume en `verificar_codigo_proveedor`, bajo el candado de su fila, con tope de
--     cinco intentos. Solo vale el ÚLTIMO código emitido para ese correo.
--   · `factura_proveedor.motivo_rechazo_proveedor`: el motivo que quien rechaza escribe PARA el proveedor. Va aparte de
--     `revision_motivo` (nota interna) para que una nota interna nunca pueda llegar al portal.
--
-- Publicar esto no manda nada ni abre nada: las tablas nacen vacías y un acceso solo nace cuando el dueño de la flota invita.
--
-- APLICACIÓN DOBLE: idempotente (if not exists / or replace).
-- REVERSA:
--   drop function if exists public.verificar_codigo_proveedor(text, text, text, timestamptz);
--   drop table if exists public.proveedor_sesion, public.proveedor_codigo, public.proveedor_acceso;
--   alter table public.factura_proveedor drop column if exists motivo_rechazo_proveedor;
-- ═══════════════════════════════════════════════════════════════════════════

-- ── 1. A quién invitó la flota ─────────────────────────────────────────────
create table if not exists public.proveedor_acceso (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenant(id) on delete cascade,
  rfc                   text not null check (rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  nombre                text check (nombre is null or (nombre = btrim(nombre) and char_length(nombre) between 1 and 120)),
  correo                text not null check (correo = lower(btrim(correo)) and char_length(correo) between 6 and 254 and position('@' in correo) > 1),
  idioma                text not null default 'es' check (idioma in ('es', 'en')),
  invitado_por          uuid references public.app_user(id) on delete set null,
  creado_en             timestamptz not null default now(),
  invitacion_hash       text not null check (invitacion_hash ~ '^[0-9a-f]{64}$'),
  invitacion_expira_en  timestamptz not null,
  -- NULL = el correo de la invitación no salió (o aún no sale): el panel lo dice.
  invitacion_enviada_en timestamptz,
  invitacion_usada_en   timestamptz,
  -- NULL = nunca aceptó: un acceso sin activar no recibe códigos ni abre sesión.
  activado_en           timestamptz,
  ultimo_acceso_en      timestamptz,
  revocado_en           timestamptz,
  revocado_por          uuid references public.app_user(id) on delete set null,
  constraint proveedor_acceso_id_tenant_key unique (id, tenant_id),
  -- Los RFC genéricos del SAT (público en general y extranjeros) los comparten muchos emisores: no identifican a UN proveedor.
  constraint proveedor_acceso_rfc_no_generico check (rfc not in ('XAXX010101000', 'XEXX010101000')),
  constraint proveedor_acceso_revocacion_coherente check (revocado_por is null or revocado_en is not null)
);

comment on table public.proveedor_acceso is
  'Acceso de un proveedor al portal (1045): UNA flota y UN RFC emisor. No es usuario ni rol. Sin activar o revocado no abre nada. Solo service_role.';
comment on column public.proveedor_acceso.invitacion_hash is
  'sha256 del enlace de invitación. El enlace en claro solo viaja en el correo; reenviar lo reemplaza y deja muerto el anterior.';

create unique index if not exists proveedor_acceso_invitacion_unica on public.proveedor_acceso (invitacion_hash);
-- Un acceso VIVO por flota, RFC y correo: invitar dos veces es reenviar, no duplicar.
create unique index if not exists proveedor_acceso_vivo_unico on public.proveedor_acceso (tenant_id, rfc, correo) where revocado_en is null;
create index if not exists proveedor_acceso_correo_idx on public.proveedor_acceso (correo) where revocado_en is null;
create index if not exists proveedor_acceso_invitado_por_idx on public.proveedor_acceso (invitado_por);
create index if not exists proveedor_acceso_revocado_por_idx on public.proveedor_acceso (revocado_por);

-- ── 2. El código que se manda por correo en cada acceso ────────────────────
create table if not exists public.proveedor_codigo (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenant(id) on delete cascade,
  acceso_id   uuid not null,
  codigo_hash text not null check (codigo_hash ~ '^[0-9a-f]{64}$'),
  creado_en   timestamptz not null default clock_timestamp(),
  expira_en   timestamptz not null,
  intentos    smallint not null default 0 check (intentos >= 0 and intentos <= 5),
  usado_en    timestamptz,
  constraint proveedor_codigo_acceso_tenant_fkey foreign key (acceso_id, tenant_id)
    references public.proveedor_acceso (id, tenant_id) on delete cascade
);
comment on table public.proveedor_codigo is
  'Códigos de verificación del portal del proveedor (1045), como HMAC. Un uso, cinco intentos, minutos de vida. Solo service_role.';
create index if not exists proveedor_codigo_acceso_idx on public.proveedor_codigo (acceso_id, creado_en desc);
create index if not exists proveedor_codigo_tenant_idx on public.proveedor_codigo (tenant_id);

-- ── 3. La sesión propia del portal ─────────────────────────────────────────
create table if not exists public.proveedor_sesion (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references public.tenant(id) on delete cascade,
  acceso_id   uuid not null,
  token_hash  text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  creada_en   timestamptz not null default now(),
  expira_en   timestamptz not null,
  revocada_en timestamptz,
  constraint proveedor_sesion_acceso_tenant_fkey foreign key (acceso_id, tenant_id)
    references public.proveedor_acceso (id, tenant_id) on delete cascade
);
comment on table public.proveedor_sesion is
  'Sesiones del portal del proveedor (1045): sha256 del token de la cookie, cortas y revocables. Independientes de la sesión del panel. Solo service_role.';
create unique index if not exists proveedor_sesion_token_unico on public.proveedor_sesion (token_hash);
create index if not exists proveedor_sesion_acceso_idx on public.proveedor_sesion (acceso_id);
create index if not exists proveedor_sesion_tenant_idx on public.proveedor_sesion (tenant_id);

-- ── 4. El motivo del rechazo escrito PARA el proveedor ─────────────────────
alter table public.factura_proveedor add column if not exists motivo_rechazo_proveedor text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'factura_proveedor_motivo_rechazo_forma' and conrelid = 'public.factura_proveedor'::regclass) then
    alter table public.factura_proveedor add constraint factura_proveedor_motivo_rechazo_forma
      check (motivo_rechazo_proveedor is null or (estado = 'rechazada' and char_length(btrim(motivo_rechazo_proveedor)) between 1 and 300));
  end if;
end $$;
comment on column public.factura_proveedor.motivo_rechazo_proveedor is
  'Motivo del rechazo que el PROVEEDOR lee en su portal (1045). NULL = no se escribió. Nunca se llena con notas internas (`revision_motivo`).';

-- ── 5. Comprobar y consumir el código, y abrir la sesión, en una sola transacción ──
create or replace function public.verificar_codigo_proveedor(
  p_correo text, p_codigo_hash text, p_sesion_hash text, p_sesion_expira timestamptz
) returns table (acceso_id uuid, tenant_id uuid)
language plpgsql
security invoker
set search_path = public
as $$
declare
  c record;
begin
  -- Solo el ÚLTIMO código emitido para ese correo, entre sus accesos vivos y activados. El candado serializa los intentos.
  select k.id, k.acceso_id, k.tenant_id, k.codigo_hash, k.expira_en, k.intentos, k.usado_en into c
    from public.proveedor_codigo k
    join public.proveedor_acceso a on a.id = k.acceso_id and a.tenant_id = k.tenant_id
   where a.correo = p_correo and a.revocado_en is null and a.activado_en is not null
   order by k.creado_en desc, k.id desc
   limit 1
   for update of k;
  if not found or c.usado_en is not null or c.expira_en <= now() or c.intentos >= 5 then
    return;
  end if;
  if c.codigo_hash <> p_codigo_hash then
    update public.proveedor_codigo k set intentos = k.intentos + 1 where k.id = c.id;
    return;
  end if;
  update public.proveedor_codigo k set usado_en = now() where k.id = c.id;
  insert into public.proveedor_sesion (tenant_id, acceso_id, token_hash, expira_en)
    values (c.tenant_id, c.acceso_id, p_sesion_hash, p_sesion_expira);
  update public.proveedor_acceso a set ultimo_acceso_en = now() where a.id = c.acceso_id and a.tenant_id = c.tenant_id;
  return query select c.acceso_id, c.tenant_id;
end;
$$;

-- ── 6. Cerrado: RLS sin políticas y sin privilegios; solo el servidor ──────
alter table public.proveedor_acceso enable row level security;
alter table public.proveedor_codigo enable row level security;
alter table public.proveedor_sesion enable row level security;

revoke all on public.proveedor_acceso from public, anon, authenticated;
revoke all on public.proveedor_codigo from public, anon, authenticated;
revoke all on public.proveedor_sesion from public, anon, authenticated;
grant select, insert, update, delete on public.proveedor_acceso to service_role;
grant select, insert, update, delete on public.proveedor_codigo to service_role;
grant select, insert, update, delete on public.proveedor_sesion to service_role;

revoke all on function public.verificar_codigo_proveedor(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.verificar_codigo_proveedor(text, text, text, timestamptz) to service_role;
