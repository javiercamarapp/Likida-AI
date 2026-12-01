-- 1024 — Acción versionada para cerrar a mano filas de entrega que ya salieron, con constancia en bitacora_auditoria
-- (re-auditoría 1-dic-2026, C03 / H16-04).
--
-- El 30-nov, 90 filas `rh` se cerraron con SQL suelto: quedaron `enviada` con el texto del cierre en `ultimo_error`, sin
-- `resend_id` y sin registro de quién lo hizo. El runbook (liquidacion-desglose-correo.md, «Cerrar filas que ya salieron») pedía
-- un UPDATE a mano. Esta función es ese paso, versionado:
--
--   · Anota cada fila como `marcarEnviada`: `estado = 'enviada'`, `resend_id = <id del correo>/<fila>` (único por el índice de la
--     0787; el webhook casa el lote por el prefijo), `enviada_en` = la hora del correo, sin lease ni `ultimo_error`.
--   · Solo filas de ESA flota, de ESE rol, en `pendiente`/`enviando` sin `resend_id` (lo que pudo haber salido sin anotarse), o ya
--     `enviada` sin `resend_id` (las 90 del 30-nov: así quedan documentadas y rastreables al correo).
--   · Quien llama dice cuántas filas espera. Si no coinciden, NO cambia nada (lanza y la transacción se deshace).
--   · Escribe UNA fila en `bitacora_auditoria` (accion `liqcorreo.cierre_manual`) con quién, por qué, el id del correo y las filas.
--     Sin datos personales: ni correos ni nombres, solo ids.
--
-- Solo service_role (la corre una persona, nunca un agente ni la app). ADITIVA E IDEMPOTENTE (create or replace).
-- NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- REVERSA (manual): drop function if exists public.cerrar_entregas_correo_a_mano(uuid, text, uuid[], integer, text, timestamptz, text, text);
begin;

create or replace function public.cerrar_entregas_correo_a_mano(
  p_tenant uuid,
  p_rol text,
  p_ids uuid[],
  p_esperadas integer,
  p_resend_id text,
  p_enviada_en timestamptz,
  p_actor text,
  p_motivo text
) returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_ids uuid[];
  v_n integer;
begin
  if p_tenant is null then raise exception 'cerrar_entregas_correo_a_mano: falta la flota' using errcode = '22023'; end if;
  if p_rol is null or p_rol not in ('operador', 'coordinador', 'rh', 'archivo') then
    raise exception 'cerrar_entregas_correo_a_mano: rol inválido (%)', p_rol using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_ids) as x where x is not null;
  if v_ids is null or cardinality(v_ids) = 0 or cardinality(v_ids) > 500 then
    raise exception 'cerrar_entregas_correo_a_mano: entre 1 y 500 filas' using errcode = '22023';
  end if;
  if p_esperadas is null or p_esperadas <> cardinality(v_ids) then
    raise exception 'cerrar_entregas_correo_a_mano: esperadas (%) no coincide con las filas pedidas (%)', p_esperadas, cardinality(v_ids)
      using errcode = '22023';
  end if;
  if p_resend_id is null or p_resend_id !~ '^[A-Za-z0-9_.:-]{1,120}$' then
    raise exception 'cerrar_entregas_correo_a_mano: id del correo mal formado (sin «/», 1 a 120 caracteres)' using errcode = '22023';
  end if;
  if p_enviada_en is null or p_enviada_en > now() + interval '5 minutes' then
    raise exception 'cerrar_entregas_correo_a_mano: falta la hora del correo o está en el futuro' using errcode = '22023';
  end if;
  if p_actor is null or char_length(btrim(p_actor)) < 3 or char_length(p_actor) > 254 then
    raise exception 'cerrar_entregas_correo_a_mano: falta quién cierra' using errcode = '22023';
  end if;
  if p_motivo is null or char_length(btrim(p_motivo)) < 10 or char_length(p_motivo) > 500 then
    raise exception 'cerrar_entregas_correo_a_mano: el motivo debe tener entre 10 y 500 caracteres' using errcode = '22023';
  end if;

  update public.liquidacion_entrega_correo e
     set estado = 'enviada', resend_id = p_resend_id || '/' || e.id::text, enviada_en = p_enviada_en,
         ultimo_error = null, claim_token = null, claim_expira_en = null, updated_at = now()
   where e.tenant_id = p_tenant and e.rol = p_rol and e.id = any(v_ids) and e.resend_id is null
     and e.estado in ('pendiente', 'enviando', 'enviada');
  get diagnostics v_n = row_count;

  if v_n <> p_esperadas then
    raise exception 'cerrar_entregas_correo_a_mano: se esperaban % filas cerrables y hay %; no se cambió nada', p_esperadas, v_n
      using errcode = 'P0001',
            hint = 'Revisa con un select que las filas sean de esa flota y ese rol, sin resend_id y en pendiente/enviando/enviada.';
  end if;

  insert into public.bitacora_auditoria (tenant_id, actor_email, accion, entidad, entidad_id, detalle)
  values (p_tenant, btrim(p_actor), 'liqcorreo.cierre_manual', 'liquidacion_entrega_correo', p_resend_id,
          jsonb_build_object('filas', v_n, 'rol', p_rol, 'ids', to_jsonb(v_ids), 'enviada_en', p_enviada_en,
                             'motivo', btrim(p_motivo), 'origen', '1024'));
  return v_n;
end;
$$;

comment on function public.cerrar_entregas_correo_a_mano(uuid, text, uuid[], integer, text, timestamptz, text, text) is
  '1024 (C03/H16-04): cierra a mano filas de entrega que ya salieron (resend_id = <id>/<fila>), solo si coinciden con las esperadas, y deja una fila liqcorreo.cierre_manual en bitacora_auditoria. Solo service_role.';

revoke all on function public.cerrar_entregas_correo_a_mano(uuid, text, uuid[], integer, text, timestamptz, text, text) from public;
revoke all on function public.cerrar_entregas_correo_a_mano(uuid, text, uuid[], integer, text, timestamptz, text, text) from anon, authenticated;
grant execute on function public.cerrar_entregas_correo_a_mano(uuid, text, uuid[], integer, text, timestamptz, text, text) to service_role;

commit;
