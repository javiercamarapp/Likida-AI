\set ON_ERROR_STOP on
-- 1028 (C35/R08-08, re-auditoría 1-dic-2026) — topes de tamaño en los buckets de Storage, contra Postgres REAL (solo lectura).
-- Contrato:
--   (1) los buckets que crean las migraciones y no tenían tope ya lo tienen, igual al de la 1028;
--   (2) el tope de cada uno queda por encima del mayor archivo que el código sube hoy (no rompe subidas);
--   (3) lo que ya fijaron la 0147 (avatares) y la 0155 (comprobantes) no cambia.
do $$
declare
  r record;
  esperado bigint;
begin
  for r in select id, file_size_limit from storage.buckets
            where id in ('agente-insumos', 'bus', 'buzon-facturas', 'liquidaciones', 'cartaporte-docs', 'qa-fotos', 'qa-evidencia') loop
    esperado := case r.id
      when 'agente-insumos' then 10 when 'bus' then 10 when 'buzon-facturas' then 25
      when 'qa-fotos' then 20 when 'qa-evidencia' then 20 else 50 end * 1024 * 1024;
    if r.file_size_limit is distinct from esperado then
      raise exception '1028(1): % debía quedar en % bytes (tiene %)', r.id, esperado, r.file_size_limit;
    end if;
  end loop;
  if (select count(*) from storage.buckets where id in ('agente-insumos', 'bus', 'buzon-facturas', 'liquidaciones', 'cartaporte-docs')) <> 5 then
    raise exception '1028(1): faltan buckets que crean las migraciones';
  end if;

  -- (2) margen sobre los topes del código: insumos 8 MB, buzón 12 MB (ZIP), bus 4.5 MB.
  if (select file_size_limit from storage.buckets where id = 'agente-insumos') <= 8 * 1024 * 1024
     or (select file_size_limit from storage.buckets where id = 'buzon-facturas') <= 12 * 1024 * 1024
     or (select file_size_limit from storage.buckets where id = 'bus') <= 4.5 * 1024 * 1024 then
    raise exception '1028(2): un tope quedó por debajo de lo que el código ya sube';
  end if;

  -- (3) no pisa topes previos.
  if (select file_size_limit from storage.buckets where id = 'avatares') <> 2 * 1024 * 1024 then
    raise exception '1028(3): avatares debía seguir en 2 MB (0147)';
  end if;
  if (select file_size_limit from storage.buckets where id = 'comprobantes') <> 8 * 1024 * 1024 then
    raise exception '1028(3): comprobantes debía seguir en 8 MB (0155)';
  end if;
end $$;
