-- 1026 — Candado de la decisión final en «Necesitan atención» (re-auditoría 1-dic-2026, N7).
--
-- `decidirAtencion` leía los eventos, veía que no había decisión final y actuaba: un «Liberar y enviar» y un «Descartar»
-- simultáneos pasaban los dos (uno creaba entregas y el otro las omitía, y quedaban dos decisiones finales). Las dos columnas
-- nuevas son el candado: la decisión final se TOMA con un UPDATE condicionado (`decision_final is null`) antes de cualquier efecto;
-- quien no la toma recibe «ya decidida». Si la acción tomada no se completa (p. ej. liberar rechazado), se suelta.
--
-- ADITIVA E IDEMPOTENTE (add column if not exists, check con drop/add). Las filas existentes nacen con NULL: su estado sigue
-- saliendo de los eventos, como antes. El código funciona sin la migración (sin candado, igual que hoy).
-- NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- REVERSA (manual):
--   alter table public.liquidacion_desglose drop constraint if exists liquidacion_desglose_decision_final_dominio,
--     drop column if exists decision_final, drop column if exists decision_final_en;
begin;

alter table public.liquidacion_desglose
  add column if not exists decision_final text,
  add column if not exists decision_final_en timestamptz;

alter table public.liquidacion_desglose drop constraint if exists liquidacion_desglose_decision_final_dominio;
alter table public.liquidacion_desglose add constraint liquidacion_desglose_decision_final_dominio check (
  (decision_final is null and decision_final_en is null)
  or (decision_final in ('liberar', 'descartar') and decision_final_en is not null)
);

comment on column public.liquidacion_desglose.decision_final is
  '1026 (N7): la decisión FINAL de «Necesitan atención» (liberar/descartar), tomada con un UPDATE condicionado antes de actuar. NULL = sin decisión final.';

commit;
