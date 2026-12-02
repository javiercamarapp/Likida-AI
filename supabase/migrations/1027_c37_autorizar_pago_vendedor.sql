-- 1027 — C37 / R07-07 (re-auditoría 1-dic-2026): autorizar un pago a vendedor sin pasar del saldo, serializado por vendedor.
--
-- El compare-and-set de autorizarPago cuidaba el estado de UN pago, no el saldo del vendedor: dos pagos de periodos distintos
-- autorizados a la vez leían el mismo saldo y los dos pasaban. La verificación optimista (leer el saldo después y revertir) se
-- revirtió en d2a255d4a porque el disparador bo_pago_vendedor_transiciones (1010) prohíbe autorizado → borrador.
--
-- Esta función hace TODO dentro de una transacción: bloquea `for update` los pagos del vendedor (en orden de id, sin interbloqueos),
-- vuelve a leer el pago, calcula el saldo con bo_saldo_comision y solo entonces autoriza. Una segunda autorización del mismo vendedor
-- espera al candado y ve el saldo ya descontado. No revierte nada, así que no choca con el disparador.
--
-- Devuelve jsonb { resultado, saldo_cent, monto_cent }. resultado ∈ ok | no_existe | ya_autorizado | cfdi_honorarios |
-- saldo_no_positivo | monto_invalido | monto_excede_saldo (mismo orden que listoParaAutorizar en comisiones.ts).
--
-- ADITIVA E IDEMPOTENTE (create or replace, sin tocar tablas). NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN.
-- REVERSA (manual): drop function if exists public.bo_autorizar_pago_vendedor(uuid, bigint, uuid);
begin;

create or replace function public.bo_autorizar_pago_vendedor(p_pago uuid, p_monto_cent bigint, p_actor uuid)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_vendedor uuid;
  v_pago record;
  v_saldo_cent bigint;
  v_monto_cent bigint;
begin
  select vendedor_id into v_vendedor from public.bo_pago_vendedor where id = p_pago;
  if not found then
    return jsonb_build_object('resultado', 'no_existe', 'saldo_cent', null, 'monto_cent', null);
  end if;

  -- El candado: todos los pagos del vendedor, en orden estable. Dos autorizaciones del mismo vendedor se forman aquí.
  perform 1 from public.bo_pago_vendedor where vendedor_id = v_vendedor order by id for update;

  select id, estado, monto_autorizado, cfdi_honorarios_uuid into v_pago from public.bo_pago_vendedor where id = p_pago;
  if v_pago.estado <> 'borrador' then
    return jsonb_build_object('resultado', 'ya_autorizado', 'saldo_cent', null, 'monto_cent', null);
  end if;

  v_saldo_cent := round(public.bo_saldo_comision(v_vendedor) * 100)::bigint;
  v_monto_cent := coalesce(p_monto_cent, round(v_pago.monto_autorizado * 100)::bigint);

  if v_pago.cfdi_honorarios_uuid is null then
    return jsonb_build_object('resultado', 'cfdi_honorarios', 'saldo_cent', v_saldo_cent, 'monto_cent', v_monto_cent);
  end if;
  if v_saldo_cent <= 0 then
    return jsonb_build_object('resultado', 'saldo_no_positivo', 'saldo_cent', v_saldo_cent, 'monto_cent', v_monto_cent);
  end if;
  if v_monto_cent is null or v_monto_cent <= 0 then
    return jsonb_build_object('resultado', 'monto_invalido', 'saldo_cent', v_saldo_cent, 'monto_cent', v_monto_cent);
  end if;
  if v_monto_cent > v_saldo_cent then
    return jsonb_build_object('resultado', 'monto_excede_saldo', 'saldo_cent', v_saldo_cent, 'monto_cent', v_monto_cent);
  end if;

  update public.bo_pago_vendedor
     set estado = 'autorizado', autorizado_por = p_actor, autorizado_en = now(), monto_autorizado = v_monto_cent / 100.0
   where id = p_pago and estado = 'borrador';

  return jsonb_build_object('resultado', 'ok', 'saldo_cent', v_saldo_cent, 'monto_cent', v_monto_cent);
end;
$$;

comment on function public.bo_autorizar_pago_vendedor(uuid, bigint, uuid) is
  '1027 (C37/R07-07): autoriza un pago a vendedor con los pagos del vendedor bloqueados for update y el saldo recalculado en la misma transacción. Solo service_role.';

revoke all on function public.bo_autorizar_pago_vendedor(uuid, bigint, uuid) from public, anon, authenticated;
grant execute on function public.bo_autorizar_pago_vendedor(uuid, bigint, uuid) to service_role;

commit;
