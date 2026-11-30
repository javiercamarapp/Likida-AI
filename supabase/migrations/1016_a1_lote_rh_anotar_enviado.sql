-- ═══════════════════════════════════════════════════════════════════════════
-- 1016 (lote A1, auditoría 30-nov-2026, C02/C03): anotación ATÓMICA del correo de lote de RH.
--
-- Un correo de lote cubre N filas de `liquidacion_entrega_correo` (un desglose × un buzón cada una). Hasta hoy se anotaban una por
-- una después del envío: si la invocación moría a la mitad, las filas sin anotar volvían a la cola y el correo salía otra vez
-- (incidente del 30-nov). Esta función las anota en UNA sentencia: todas las filas que el trabajador todavía tiene (estado
-- `enviando` y SU token) pasan a `enviada` con `resend_id = <id del proveedor>/<id de la fila>`: único por fila (índice
-- `liquidacion_entrega_correo_resend_id_unico`) y con el prefijo `<id>/` por el que el webhook de Resend casa el lote completo.
--
-- Aditiva e idempotente (`create or replace`); no cambia tablas ni datos. Solo service_role.
--
-- Reversa:
--   drop function if exists public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz);
-- (El código cae a anotar fila por fila si la función no existe.)
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.marcar_lote_correo_enviado(
  p_tenant    uuid,
  p_ids       uuid[],
  p_tokens    uuid[],
  p_resend_id text,
  p_ahora     timestamptz default now()
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if p_tenant is null then
    raise exception 'p_tenant no puede ser nulo';
  end if;
  if p_resend_id is null or char_length(p_resend_id) < 1 or char_length(p_resend_id) > 160 or position('/' in p_resend_id) > 0 then
    raise exception 'p_resend_id fuera de forma (1..160, sin /)';
  end if;
  if p_ids is null or p_tokens is null or cardinality(p_ids) <> cardinality(p_tokens) or cardinality(p_ids) > 5000 then
    raise exception 'p_ids y p_tokens deben tener el mismo largo (≤ 5000)';
  end if;
  if p_ahora is null then
    raise exception 'p_ahora no puede ser nulo';
  end if;

  update public.liquidacion_entrega_correo t
     set estado          = 'enviada',
         resend_id       = p_resend_id || '/' || t.id::text,
         enviada_en      = p_ahora,
         ultimo_error    = null,
         claim_token     = null,
         claim_expira_en = null,
         updated_at      = p_ahora
    from unnest(p_ids, p_tokens) as x(id, token)
   where t.tenant_id = p_tenant
     and t.id = x.id
     and t.claim_token = x.token
     and t.estado = 'enviando';
  get diagnostics n = row_count;
  return n;
end;
$$;

comment on function public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz) is
  '1016: anota en UNA sentencia todas las filas de un correo de lote de RH aceptado por el proveedor (solo las que siguen en enviando con su token): estado enviada y resend_id = <id>/<fila>. Devuelve cuántas anotó. Solo service_role.';

revoke all on function public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.marcar_lote_correo_enviado(uuid, uuid[], uuid[], text, timestamptz)
  to service_role;
