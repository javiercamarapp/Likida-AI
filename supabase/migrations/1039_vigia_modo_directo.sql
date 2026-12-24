-- REVERSA (las flotas en «directo» vuelven a «siempre»: nada sale sin aprobación):
--   update public.vigia_config set modo_aprobacion = 'siempre' where modo_aprobacion = 'directo';
--   alter table public.vigia_config drop constraint if exists vigia_config_modo_dominio;
--   alter table public.vigia_config add constraint vigia_config_modo_dominio check (modo_aprobacion in ('siempre', 'autoenviar_bajo_riesgo'));
-- APLICACION DOBLE: idempotente (drop constraint if exists antes de crearla).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1039 — Servicio al cliente por NÚMERO DIRECTO.
--
-- El cliente le escribe al número del agente. Con `modo_aprobacion = 'directo'` el agente contesta solo lo que tiene confirmado y, en lo
-- demás, le pide que lo solicite en su grupo de servicio al cliente y avisa al coordinador.
--
-- NINGUNA FLOTA CAMBIA al aplicarla: solo se admite un valor nuevo. El código anterior lee cualquier valor desconocido como «siempre».
-- `solo_avisar` (0798) no se toca: en «directo» el código no la aplica, y vuelve a regir si la flota sale de ese modo.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.vigia_config drop constraint if exists vigia_config_modo_dominio;
alter table public.vigia_config add constraint vigia_config_modo_dominio
  check (modo_aprobacion in ('siempre', 'autoenviar_bajo_riesgo', 'directo'));

comment on column public.vigia_config.modo_aprobacion is
  'siempre = el gerente aprueba cada respuesta. autoenviar_bajo_riesgo = el agente envía solo las intenciones de bajo riesgo que el gerente ya validó autoenviar_min_aprobaciones veces sin editar. directo (1039) = contesta solo lo confirmado; lo demás lo deriva al grupo del cliente y avisa al coordinador.';
