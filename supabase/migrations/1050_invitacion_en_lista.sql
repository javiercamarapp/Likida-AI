-- REVERSA: alter table public.invitacion drop column if exists nombre; alter table public.invitacion alter column token_hash drop default;
--   -- y volver a poner invitacion_rol_dominio con la lista de la 0053 (antes hay que borrar las filas con roles posteriores).
-- APLICACION DOBLE: idempotente.
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1050 — La lista del equipo enseña cada invitación como renglón pendiente.
--
-- La lista salía solo de `app_user`: la invitación a un correo que ya tenía cuenta no dejaba renglón y la diferencia se veía. La
-- tabla `invitacion` (0053) existía sin uso; aquí se pone al día para anotar TODA invitación, tenga el correo cuenta previa o no.
--   · el dominio de roles se iguala al de `app_user` (0949, 1037);
--   · `nombre`, el que escribió quien invita;
--   · `token_hash` con valor por omisión aleatorio: el acceso sigue siendo el correo de Auth, no un enlace propio, y la columna es NOT NULL.
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.invitacion add column if not exists nombre text;
alter table public.invitacion alter column token_hash
  set default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));

alter table public.invitacion drop constraint if exists invitacion_rol_dominio;
alter table public.invitacion add constraint invitacion_rol_dominio check (rol in (
  'flota_admin', 'contador', 'encargado', 'operador', 'nomina',
  'finanzas', 'captura_cp', 'servicio_cliente', 'monitoreo', 'comprobantes'));

comment on column public.invitacion.nombre is '1050: nombre que escribió quien invita; solo para la lista del equipo.';
