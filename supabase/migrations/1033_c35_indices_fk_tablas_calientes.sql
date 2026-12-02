-- REVERSA (solo índices; no cambian datos ni esquema lógico):
--   drop index if exists public.liquidacion_entrega_correo_liq_externa_fk_idx;
--   drop index if exists public.factura_proveedor_entrega_fk_idx;
--   drop index if exists public.vigia_conversacion_cliente_fk_idx;
--   drop index if exists public.vigia_conversacion_contacto_fk_idx;
--   drop index if exists public.vigia_conversacion_viaje_fk_idx;
--   drop index if exists public.vigia_aviso_correo_conversacion_fk_idx;
--   drop index if exists public.vigia_aviso_correo_director_fk_idx;
--   drop index if exists public.incidencia_operador_fk_idx;
--   drop index if exists public.orquestador_escalacion_viaje_fk_idx;
-- ═══════════════════════════════════════════════════════════════════════════
-- 1033 — ÍNDICES EN CLAVES FORÁNEAS POR TENANT DE LAS TABLAS CALIENTES (re-auditoría 1-dic-2026, C35).
--
-- La re-auditoría contó 246 FKs sin índice; arreglarlas todas a ciegas añadiría escritura a cientos de tablas frías. Aquí SOLO las de
-- las tablas calientes de liquidaciones, entregas y atención, medidas contra la cadena completa de migraciones: una FK compuesta
-- (columna, tenant_id) sin ningún índice utilizable (sin predicado, que arranque en una de sus columnas) obliga a un recorrido
-- secuencial cada vez que se borra o cambia la fila padre y en los joins por la clave. Las que ya tenían índice (liquidacion_desglose,
-- liquidacion_externa_evento, liquidacion_copia_jefe, liquidacion_aviso_discrepancia, buzon_entrega_evento, wa_conversacion,
-- bitacora_auditoria, etc.) no se tocan.
--
--   liquidacion_entrega_correo (liquidacion_externa_id, tenant_id)   entregas de liquidación por correo (único parcial no sirve)
--   factura_proveedor (entrega_id, tenant_id) donde no es nulo        entrega de facturas del buzón (parcial: casi todas son nulas)
--   vigia_conversacion (cliente_id | contacto_id | viaje_id, tenant_id)   atención: conversaciones del Vigía
--   vigia_aviso_correo (conversacion_id | director_id, tenant_id)     atención: avisos por correo de esas conversaciones
--   incidencia (operador_id, tenant_id)                               atención de emergencias (la única de operador es parcial)
--   orquestador_escalacion (viaje_id, tenant_id)                      escalaciones del orquestador
--
-- Sin CONCURRENTLY a propósito (el apply transaccional lo prohíbe; mismo criterio que la 0684): son tablas que hoy pesan KB-MB. Si
-- alguna llegara a ser enorme en producción, crear ANTES el mismo índice con CONCURRENTLY en autocommit y `if not exists` lo da por bueno.
-- ADITIVA E IDEMPOTENTE. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create index if not exists liquidacion_entrega_correo_liq_externa_fk_idx
  on public.liquidacion_entrega_correo (liquidacion_externa_id, tenant_id);
create index if not exists factura_proveedor_entrega_fk_idx
  on public.factura_proveedor (entrega_id, tenant_id) where entrega_id is not null;
create index if not exists vigia_conversacion_cliente_fk_idx
  on public.vigia_conversacion (cliente_id, tenant_id);
create index if not exists vigia_conversacion_contacto_fk_idx
  on public.vigia_conversacion (contacto_id, tenant_id);
create index if not exists vigia_conversacion_viaje_fk_idx
  on public.vigia_conversacion (viaje_id, tenant_id);
create index if not exists vigia_aviso_correo_conversacion_fk_idx
  on public.vigia_aviso_correo (conversacion_id, tenant_id);
create index if not exists vigia_aviso_correo_director_fk_idx
  on public.vigia_aviso_correo (director_id, tenant_id);
create index if not exists incidencia_operador_fk_idx
  on public.incidencia (operador_id, tenant_id);
create index if not exists orquestador_escalacion_viaje_fk_idx
  on public.orquestador_escalacion (viaje_id, tenant_id);

commit;
