-- 1016 (lote D, auditoría 30-nov-2026, C12) — área de llave de API «solo ingesta».
--
-- La llave del TMS solo podía ser `administracion` porque el POST de desgloses la exige, y con eso la misma credencial que vive
-- en el sistema de un tercero también reescribía `/contactos`, daba de alta viajes y leía todo el dinero de la flota. El área
-- `ingesta_liquidaciones` abre UNA ruta (POST /api/v1/liquidaciones-externas/desgloses; la lista vive en `api/v1/_comun.ts`).
--
-- Solo AMPLÍA el dominio del CHECK de la 0093: ninguna fila existente cambia ni deja de cumplirlo. ADITIVA E IDEMPOTENTE
-- (drop if exists + add). Las migraciones NO se aplican a producción desde aquí: solo se escriben.
--
-- REVERSA (manual; solo si no hay llaves vivas con el área nueva, o el add falla):
--   update public.tenant_api_key set revocada_en = now() where area = 'ingesta_liquidaciones' and revocada_en is null; -- si hiciera falta
--   alter table public.tenant_api_key drop constraint if exists tenant_api_key_area_dominio;
--   alter table public.tenant_api_key add constraint tenant_api_key_area_dominio
--     check (area in ('operacion', 'dinero', 'administracion'));
--   (si quedan filas revocadas con el área nueva, la reversa exige borrarlas o conservar el dominio ampliado)

alter table public.tenant_api_key drop constraint if exists tenant_api_key_area_dominio;
alter table public.tenant_api_key add constraint tenant_api_key_area_dominio
  check (area in ('operacion', 'dinero', 'administracion', 'ingesta_liquidaciones'));

comment on column public.tenant_api_key.area is
  'Qué puede leer, con el vocabulario de lib/auth/visibilidad.ts. Una llave de operación no lee el margen. ingesta_liquidaciones (1016) no lee nada: solo abre el POST de desgloses.';
