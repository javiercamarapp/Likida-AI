-- 1022 — Las liquidaciones cuyo desglose ya salió a RH dejan `pendiente` (re-auditoría 1-dic-2026, C07).
--
-- Desde la rama del 30-nov, el lote de RH pasa la liquidación a `enviada` al salir el correo (entrega_correo.ts, canal `correo`).
-- Las que salieron ANTES se quedaron `pendiente` para siempre: el panel las cuenta como trabajo vivo y la purga 0562 (solo
-- estados terminales) nunca las alcanza. Esta migración hace UNA vez la misma transición para el histórico, con las mismas reglas:
--
--   · Flotas con canal `correo` en `liquidacion_correo_config`, y en canal `ambos` SOLO las liquidaciones sin PDF. En `ambos` la
--     liquidación `pendiente` CON PDF es el trabajo de WhatsApp al operador (`trabajoPendiente`): cerrarla aquí lo dejaría sin su
--     desglose (revisión 30-nov-2026). La que no tiene PDF (nace del flujo de desgloses) WhatsApp la aparta sin mandar nada
--     (`intentarEntrega`, A37-S49-03) y solo la cerraba el correo al operador. `whatsapp` o sin configuración: no hay lote de RH.
--   · Solo `pendiente` (la transición del código también admite `fallida`; aquí no se reinterpreta lo que una persona ya vio).
--   · Solo si existe una entrega `rh` de esa liquidación en `enviada` o `entregada` (rebotada/queja no cuentan como salida
--     confirmada). `enviada_en` = la primera de esas entregas.
--   · Cada fila que cambia deja su evento `enviada` con `origen = '1022'` (la bitácora de la liquidación es append-only).
--
-- IDEMPOTENTE: la segunda corrida no encuentra `pendiente` que cumplan y no inserta eventos. Acotada por las condiciones de
-- arriba (en la piloto, unas 679 filas según la auditoría del 30-nov). NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano).
-- Antes de aplicar, el conteo que va a cambiar:
--   select count(*) from public.liquidacion_externa le join public.liquidacion_correo_config c on c.tenant_id = le.tenant_id
--    where le.estado = 'pendiente' and (c.canal = 'correo' or (c.canal = 'ambos' and le.pdf_ruta is null)) and exists (select 1 from public.liquidacion_entrega_correo e
--      where e.liquidacion_externa_id = le.id and e.tenant_id = le.tenant_id and e.rol = 'rh' and e.estado in ('enviada','entregada'));
-- REVERSA (manual, solo de lo que tocó esta migración):
--   update public.liquidacion_externa le set estado = 'pendiente', enviada_en = null, updated_at = now()
--    where le.estado = 'enviada' and exists (select 1 from public.liquidacion_externa_evento ev where ev.liquidacion_externa_id = le.id
--      and ev.tenant_id = le.tenant_id and ev.tipo = 'enviada' and ev.detalle->>'origen' = '1022');
--   delete from public.liquidacion_externa_evento where tipo = 'enviada' and detalle->>'origen' = '1022';
-- Una sola sentencia (atómica por sí misma) y sin begin/commit propios: la prueba la reaplica dentro de su transacción.

with salidas as (
  select e.tenant_id, e.liquidacion_externa_id as id, c.canal, min(coalesce(e.enviada_en, e.entregada_en, e.updated_at)) as salio_en
    from public.liquidacion_entrega_correo e
    join public.liquidacion_correo_config c on c.tenant_id = e.tenant_id and c.canal in ('correo', 'ambos')
   where e.rol = 'rh' and e.estado in ('enviada', 'entregada')
   group by e.tenant_id, e.liquidacion_externa_id, c.canal
), movidas as (
  update public.liquidacion_externa le
     set estado = 'enviada', enviada_en = coalesce(le.enviada_en, s.salio_en), updated_at = now()
    from salidas s
   where le.id = s.id and le.tenant_id = s.tenant_id and le.estado = 'pendiente'
     and (s.canal = 'correo' or le.pdf_ruta is null)
  returning le.id, le.tenant_id, le.generacion
)
insert into public.liquidacion_externa_evento (liquidacion_externa_id, tenant_id, tipo, detalle)
select id, tenant_id, 'enviada', jsonb_build_object('canal', 'correo', 'rol', 'rh', 'generacion', generacion, 'origen', '1022')
  from movidas;
