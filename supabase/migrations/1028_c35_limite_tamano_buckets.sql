-- 1028 — C35 / R08-08 (re-auditoría 1-dic-2026, segunda ronda): tope de TAMAÑO en los buckets de Storage que no lo tenían.
--
-- Sin `file_size_limit` la única defensa contra una carga desmedida estaba en el código de la app. El tope de cada bucket queda
-- por ENCIMA del mayor archivo que el código sube hoy, para no romper ninguna subida existente:
--   · agente-insumos  10 MB  (TOPE_BYTES_INSUMO = 8 MB, agentes/insumos.ts)
--   · bus             10 MB  (TOPE_MEDIA = 3 MB y lotes de catálogo bajo 4.5 MB, api/worker/bus)
--   · buzon-facturas  25 MB  (PDF ≤ 10 MB, ZIP ≤ 12 MB, XML ≤ 4 MB, buzon/*.ts)
--   · qa-fotos, qa-evidencia 20 MB (qa-storage.ts rechaza más de 15 MB)
--   · liquidaciones, cartaporte-docs 50 MB: reciben Excel y PDF de nómina, cuerpos del webhook del TMS y documentos de Carta Porte
--     por correo o WhatsApp sin un tope único en el código; 50 MB es el tope global por omisión de Supabase, así que no cambia
--     ninguna subida de hoy y deja el límite escrito en el bucket aunque el global se suba.
-- NO se fijan tipos MIME: esos buckets mezclan xlsx, pdf, json, zip, xml e imágenes, y una lista incompleta rompería subidas.
-- Solo toca buckets SIN tope (`file_size_limit is null`): no pisa lo que ya fijaron la 0147, la 0155 o la 0266.
--
-- ADITIVA E IDEMPOTENTE. Un bucket que no exista en esa base no se crea. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN.
-- REVERSA (manual): update storage.buckets set file_size_limit = null
--   where id in ('agente-insumos', 'bus', 'buzon-facturas', 'qa-fotos', 'qa-evidencia', 'liquidaciones', 'cartaporte-docs');
begin;

update storage.buckets b
   set file_size_limit = t.tope
  from (values
    ('agente-insumos',  10 * 1024 * 1024),
    ('bus',             10 * 1024 * 1024),
    ('buzon-facturas',  25 * 1024 * 1024),
    ('qa-fotos',        20 * 1024 * 1024),
    ('qa-evidencia',    20 * 1024 * 1024),
    ('liquidaciones',   50 * 1024 * 1024),
    ('cartaporte-docs', 50 * 1024 * 1024)
  ) as t(id, tope)
 where b.id = t.id
   and b.file_size_limit is null;

commit;
