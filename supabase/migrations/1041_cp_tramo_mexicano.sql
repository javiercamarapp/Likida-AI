-- REVERSA (los documentos vuelven a tomar el origen y el destino tal como vienen; se pierde lo capturado en las dos tablas):
--   drop table if exists public.cp_tramo_sitio;
--   drop table if exists public.cp_tramo_regla;
-- APLICACION DOBLE: idempotente (create table if not exists; RLS, revoke y grant repetibles).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1041 — Carta Porte: regla del TRAMO MEXICANO por cliente y los sitios que usa.
--
-- El complemento cubre solo el tramo mexicano: en una exportación el destino del libro casi nunca es el del documento, y en una
-- importación tampoco el origen. La flota declara una regla por cliente y, si la regla usa un sitio propio, captura su domicilio:
--
--   · cp_tramo_regla: una fila por cliente. Exportación termina en patio_propio | frontera | documento; importación empieza en
--                     patio_propio | documento. Una fila sin ninguna de las dos no se admite: quitar la regla es borrar la fila.
--   · cp_tramo_sitio: el domicilio del patio propio y el de la frontera de ese cliente (uno de cada tipo).
--
-- Ninguna flota cambia al aplicarla: las tablas nacen vacías y un cliente sin fila se comporta como hoy.
--
-- Reglas: deny-all + service_role (igual que 0792/0830). FK compuesta (cliente_id, tenant_id) → cliente (id, tenant_id): una fila no
-- cuelga de un cliente de otra flota. Borrar el cliente (o la flota) se lleva sus filas. Los límites de largo son los de cp_catalogo_parte.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.cp_tramo_regla (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references public.tenant(id) on delete cascade,
  cliente_id           uuid not null,
  destino_exportacion  text,
  origen_importacion   text,
  updated_by           uuid references public.app_user(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint cp_tramo_regla_cliente_fkey
    foreign key (cliente_id, tenant_id) references public.cliente (id, tenant_id) on delete cascade,
  constraint cp_tramo_regla_unica unique (tenant_id, cliente_id),
  constraint cp_tramo_regla_destino_dominio check (destino_exportacion is null or destino_exportacion in ('patio_propio', 'frontera', 'documento')),
  constraint cp_tramo_regla_origen_dominio check (origen_importacion is null or origen_importacion in ('patio_propio', 'documento')),
  constraint cp_tramo_regla_no_vacia check (destino_exportacion is not null or origen_importacion is not null)
);
comment on table public.cp_tramo_regla is
  'Regla del tramo mexicano por cliente (1041): dónde termina una exportación y dónde empieza una importación. Sin fila = se respeta el documento, como siempre.';

create table if not exists public.cp_tramo_sitio (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references public.tenant(id) on delete cascade,
  cliente_id            uuid not null,
  tipo                  text not null,
  alias                 text not null,
  razon_social          text,
  rfc                   text,
  id_fiscal_extranjero  text,
  calle                 text,
  num_ext               text,
  num_int               text,
  colonia_clave         text,
  colonia               text,
  cp                    text,
  localidad_clave       text,
  localidad             text,
  municipio_clave       text,
  municipio             text,
  estado                text,
  pais                  text,
  contacto              text,
  telefono              text,
  correo                text,
  updated_by            uuid references public.app_user(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint cp_tramo_sitio_cliente_fkey
    foreign key (cliente_id, tenant_id) references public.cliente (id, tenant_id) on delete cascade,
  constraint cp_tramo_sitio_unico unique (tenant_id, cliente_id, tipo),
  constraint cp_tramo_sitio_tipo_dominio check (tipo in ('patio_propio', 'frontera')),
  constraint cp_tramo_sitio_alias_largo check (char_length(btrim(alias)) between 1 and 120),
  constraint cp_tramo_sitio_razon_largo check (razon_social is null or char_length(razon_social) <= 254),
  constraint cp_tramo_sitio_rfc_forma check (rfc is null or rfc ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  constraint cp_tramo_sitio_idfiscal_largo check (id_fiscal_extranjero is null or char_length(id_fiscal_extranjero) <= 40),
  constraint cp_tramo_sitio_calle_largo check (calle is null or char_length(calle) <= 100),
  constraint cp_tramo_sitio_numext_largo check (num_ext is null or char_length(num_ext) <= 55),
  constraint cp_tramo_sitio_numint_largo check (num_int is null or char_length(num_int) <= 55),
  constraint cp_tramo_sitio_colonia_clave_largo check (colonia_clave is null or char_length(colonia_clave) <= 10),
  constraint cp_tramo_sitio_colonia_largo check (colonia is null or char_length(colonia) <= 120),
  constraint cp_tramo_sitio_cp_largo check (cp is null or char_length(cp) <= 12),
  constraint cp_tramo_sitio_localidad_clave_largo check (localidad_clave is null or char_length(localidad_clave) <= 10),
  constraint cp_tramo_sitio_localidad_largo check (localidad is null or char_length(localidad) <= 120),
  constraint cp_tramo_sitio_municipio_clave_largo check (municipio_clave is null or char_length(municipio_clave) <= 10),
  constraint cp_tramo_sitio_municipio_largo check (municipio is null or char_length(municipio) <= 120),
  constraint cp_tramo_sitio_estado_largo check (estado is null or char_length(estado) <= 60),
  constraint cp_tramo_sitio_pais_largo check (pais is null or char_length(pais) <= 60),
  constraint cp_tramo_sitio_contacto_largo check (contacto is null or char_length(contacto) <= 120),
  constraint cp_tramo_sitio_telefono_largo check (telefono is null or char_length(telefono) <= 40),
  constraint cp_tramo_sitio_correo_largo check (correo is null or char_length(correo) <= 254)
);
comment on table public.cp_tramo_sitio is
  'Patio propio y frontera de un cliente para el tramo mexicano (1041), uno de cada tipo. Domicilio y contacto viven y mueren con el cliente (cascada).';

alter table public.cp_tramo_regla enable row level security;
alter table public.cp_tramo_sitio enable row level security;
revoke all on public.cp_tramo_regla from public, anon, authenticated;
revoke all on public.cp_tramo_sitio from public, anon, authenticated;
grant select, insert, update, delete on public.cp_tramo_regla, public.cp_tramo_sitio to service_role;
