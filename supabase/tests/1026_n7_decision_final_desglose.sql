\set ON_ERROR_STOP on
-- 1026 (N7, re-auditoría 1-dic-2026) — candado de la decisión final de «Necesitan atención», contra Postgres REAL
-- (datos sintéticos, rollback). Contrato:
--   (1) el primer UPDATE condicionado (`decision_final is null`) toma la decisión; el segundo, con otra acción, no toca filas;
--   (2) soltar solo libera si la decisión sigue siendo la propia;
--   (3) el CHECK rechaza acciones fuera del dominio y la decisión sin fecha.
begin;
set local session_replication_role = replica; -- sin FKs: el encabezado no necesita liquidación real

do $$
declare
  t constant uuid := '10260000-0000-4000-8000-0000000000a1';
  l constant uuid := '10260000-0000-4000-8000-0000000000b1';
  n int;
begin
  insert into public.liquidacion_desglose (tenant_id, liquidacion_externa_id, bitacora, total_origen, retenida_motivo)
  values (t, l, '1026', 'tms', 'El neto es negativo.');

  -- (1) liberar toma; descartar ya no puede.
  update public.liquidacion_desglose set decision_final = 'liberar', decision_final_en = now()
   where tenant_id = t and liquidacion_externa_id = l and decision_final is null;
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1026(1): la primera decisión debía tomarse (%)', n; end if;
  update public.liquidacion_desglose set decision_final = 'descartar', decision_final_en = now()
   where tenant_id = t and liquidacion_externa_id = l and decision_final is null;
  get diagnostics n = row_count;
  if n <> 0 then raise exception '1026(1): la segunda decisión no debía tomarse'; end if;

  -- (2) soltar con otra acción no libera; con la propia, sí.
  update public.liquidacion_desglose set decision_final = null, decision_final_en = null
   where tenant_id = t and liquidacion_externa_id = l and decision_final = 'descartar';
  get diagnostics n = row_count;
  if n <> 0 then raise exception '1026(2): soltar una decisión ajena no debía tocar la fila'; end if;
  update public.liquidacion_desglose set decision_final = null, decision_final_en = null
   where tenant_id = t and liquidacion_externa_id = l and decision_final = 'liberar';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '1026(2): soltar la propia debía liberar'; end if;

  -- (3) dominio.
  begin
    update public.liquidacion_desglose set decision_final = 'pendiente', decision_final_en = now() where tenant_id = t and liquidacion_externa_id = l;
    raise exception '1026(3): pendiente no es decisión final';
  exception when check_violation then null; end;
  begin
    update public.liquidacion_desglose set decision_final = 'liberar', decision_final_en = null where tenant_id = t and liquidacion_externa_id = l;
    raise exception '1026(3): la decisión sin fecha debía rebotar';
  exception when check_violation then null; end;
end $$;

rollback;
