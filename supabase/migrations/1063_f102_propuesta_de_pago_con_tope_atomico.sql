-- ═══════════════════════════════════════════════════════════════════════════
-- 1063 — Portal de pago: TOPES Y ALTA DE LA PROPUESTA EN UNA TRANSACCIÓN (escaneo de seguridad 24-dic-2026, F102).
--
-- El código contaba y después insertaba: varias peticiones a la vez leían el mismo conteo y todas entraban, cada una con su correo a la
-- flota. `portal_pago_propuesta_registrar` toma un candado por flota, cuenta los tres topes (enlace y flota en la última hora, pendientes
-- de la factura) e inserta dentro de la misma transacción.
--
-- Contesta jsonb {codigo, id?}: creada | repetida (índice único de la 0237) | tope_hora | tope_factura.
-- Los topes llegan como parámetros: los fija portal_pago_propuesta.ts.
--
-- No toca filas al aplicarse. Compatible con el código desplegado, que no la llama. APLICACIÓN DOBLE: idempotente.
-- REVERSA: drop function public.portal_pago_propuesta_registrar(uuid, uuid, uuid, date, numeric, text, text, integer, integer, integer);
--          (con el código nuevo desplegado, el portal deja de registrar propuestas hasta reponerla).
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.portal_pago_propuesta_registrar(
  p_tenant uuid, p_liga uuid, p_factura uuid,
  p_fecha date, p_monto numeric, p_referencia text, p_metodo text,
  p_tope_liga_hora integer, p_tope_flota_hora integer, p_tope_factura integer
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_desde timestamptz;
  v_liga integer;
  v_flota integer;
  v_factura integer;
  v_id uuid;
begin
  if p_tenant is null or p_liga is null or p_factura is null then
    raise exception 'flota, enlace y factura requeridos' using errcode = '22023';
  end if;
  if coalesce(p_tope_liga_hora, 0) < 1 or coalesce(p_tope_flota_hora, 0) < 1 or coalesce(p_tope_factura, 0) < 1 then
    raise exception 'los topes deben ser enteros positivos' using errcode = '22023';
  end if;
  -- El enlace manda: tiene que ser de esa flota y de esa factura.
  if not exists (select 1 from public.portal_pago_liga l where l.id = p_liga and l.tenant_id = p_tenant and l.factura_id = p_factura) then
    raise exception 'el enlace no corresponde a esa factura' using errcode = '23503';
  end if;

  -- Por FLOTA y no por enlace: el tope más ancho es de la flota.
  perform pg_advisory_xact_lock(hashtextextended('portal_pago_propuesta:' || p_tenant::text, 0));

  v_desde := clock_timestamp() - interval '1 hour';
  select count(*) filter (where p.liga_id = p_liga), count(*) into v_liga, v_flota
    from public.portal_pago_propuesta p
   where p.tenant_id = p_tenant and p.registrada_en >= v_desde;
  if v_liga >= p_tope_liga_hora or v_flota >= p_tope_flota_hora then
    return jsonb_build_object('codigo', 'tope_hora');
  end if;

  select count(*) into v_factura
    from public.portal_pago_propuesta p
   where p.tenant_id = p_tenant and p.factura_id = p_factura and p.estado = 'pendiente';
  if v_factura >= p_tope_factura then
    return jsonb_build_object('codigo', 'tope_factura');
  end if;

  begin
    insert into public.portal_pago_propuesta (tenant_id, liga_id, factura_id, fecha, monto, referencia, metodo, estado)
    values (p_tenant, p_liga, p_factura, p_fecha, p_monto, p_referencia, p_metodo, 'pendiente')
    returning id into v_id;
  exception when unique_violation then
    -- El segundo clic del cliente: el mismo depósito ya está pendiente.
    return jsonb_build_object('codigo', 'repetida');
  end;
  return jsonb_build_object('codigo', 'creada', 'id', v_id);
end;
$$;

comment on function public.portal_pago_propuesta_registrar(uuid, uuid, uuid, date, numeric, text, text, integer, integer, integer) is
  '1063: registra lo que el cliente dice que pagó, contando los topes e insertando bajo un candado por flota. Solo service_role.';

revoke all on function public.portal_pago_propuesta_registrar(uuid, uuid, uuid, date, numeric, text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.portal_pago_propuesta_registrar(uuid, uuid, uuid, date, numeric, text, text, integer, integer, integer) to service_role;
