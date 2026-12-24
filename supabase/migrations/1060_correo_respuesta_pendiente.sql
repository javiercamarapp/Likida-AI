-- ═══════════════════════════════════════════════════════════════════════════
-- 1060 — RESPUESTAS DE CAMPAÑA POR CONFIRMAR (escaneo de seguridad 24-dic-2026: F92, F100)
--
-- El remitente de un correo no prueba quién lo escribió. Lo que no se pudo comprobar deja de escribirse en `prospecto_contacto` (ahí detiene
-- los seguimientos) y espera aquí a que una persona decida en /admin/aprobaciones. Una BAJA, o un correo cuyo cuerpo no se
-- pudo leer (`ilegible`: puede pedirla), con verificación `sin_informacion` pausa además
-- los envíos a esa dirección. Una fila por dirección, tipo y verificación; se borra al decidir.
--
-- Sin llave foránea a `prospecto`: la baja es de la persona, esté o no en la lista.
-- Compatible con el código desplegado: tabla nueva que hoy nadie lee. No mueve filas.
-- REVERSA: drop table public.correo_respuesta_pendiente; (se pierden las bajas sin decidir: atenderlas antes).
-- APLICACIÓN DOBLE: idempotente.
-- ═══════════════════════════════════════════════════════════════════════════
begin;

create table if not exists public.correo_respuesta_pendiente (
  id           uuid primary key default gen_random_uuid(),
  correo       text not null,
  tipo         text not null,
  verificacion text not null,
  -- El id del correo recibido en Resend, para leerlo ahí: del contenido no se guarda nada.
  email_id     text,
  recibida_en  timestamptz not null default now(),
  constraint correo_respuesta_pendiente_correo check (correo = lower(btrim(correo)) and char_length(correo) between 3 and 320),
  constraint correo_respuesta_pendiente_tipo check (tipo in ('baja', 'ilegible', 'respuesta')),
  constraint correo_respuesta_pendiente_verificacion check (verificacion in ('rechazado', 'sin_informacion')),
  constraint correo_respuesta_pendiente_email_id check (email_id is null or char_length(email_id) <= 200),
  constraint correo_respuesta_pendiente_unica unique (correo, tipo, verificacion)
);
create index if not exists correo_respuesta_pendiente_orden on public.correo_respuesta_pendiente (tipo, recibida_en, id);

comment on table public.correo_respuesta_pendiente is
  '1060: respuestas a la campaña cuyo remitente no se pudo comprobar, en espera de una persona. Una baja o un correo ilegible «sin_informacion» pausa los envíos a esa dirección. La fila se borra al decidir.';

alter table public.correo_respuesta_pendiente enable row level security;
revoke all on table public.correo_respuesta_pendiente from public, anon, authenticated;
grant select, insert, update, delete on table public.correo_respuesta_pendiente to service_role;

commit;
