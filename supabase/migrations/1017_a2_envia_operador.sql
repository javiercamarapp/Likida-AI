-- REVERSA: alter table public.liquidacion_correo_config drop column if exists envia_operador;
-- ═══════════════════════════════════════════════════════════════════════════
-- 1017 — A1: MODO «SOLO RH» POR FLOTA (auditoría 30-nov-2026, C09).
-- Aditiva e idempotente. true = comportamiento de siempre (el desglose va también al operador y su falta de correo abre
-- `operador_sin_correo`). false = la flota NO manda el desglose al operador (acuerdo de no pedir correos de operador): no hay
-- entrega al operador, no se abre la excepción y el panel dice «No aplica: solo RH» en gris. El código tolera la ausencia de esta
-- columna (vale true).
-- ═══════════════════════════════════════════════════════════════════════════
alter table public.liquidacion_correo_config add column if not exists envia_operador boolean not null default true;
comment on column public.liquidacion_correo_config.envia_operador is
  '1016: false = modo «solo RH»: el desglose no se manda al operador ni se abre operador_sin_correo. Encendida (true) por omisión.';
