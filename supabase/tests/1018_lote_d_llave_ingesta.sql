\set ON_ERROR_STOP on
-- 1018 (lote D, auditoría 30-nov-2026, C12) — el área «solo ingesta» de las llaves de API.
--
-- La migración 1018 AMPLÍA el dominio del CHECK de la 0093 para admitir `ingesta_liquidaciones`,
-- el área que abre UNA sola ruta (POST /api/v1/liquidaciones-externas/desgloses) en vez de darle a
-- la credencial que vive en el TMS de un tercero el poder de `administracion`.
--
-- Por qué existe esta prueba (auditoría 65, A65-TEST-08): la 1018 era la ÚNICA de las 18
-- migraciones nuevas (1016→1033) sin prueba SQL. `src/lib/calidad/sql_cableado.test.ts` lo cazó
-- sólo después de que la ronda 51 (A51-PRU-03) endureciera esa guarda: su versión anterior daba
-- por probada una migración si sus cuatro dígitos aparecían en CUALQUIER sitio de cualquier
-- prueba —dentro de un teléfono sintético, de una clave del SAT o de un importe—, y por eso
-- `master` pasa la guarda débil con este hueco abierto.
--
-- Corre en ci-postgres tras todas las migraciones y termina en rollback. Es introspección pura
-- (no inserta filas), igual que 1017: no depende de que exista un tenant ni de ninguna FK.
begin;
do $$
declare
  def text;
  faltan text[] := '{}';
  area text;
begin
  select pg_get_constraintdef(c.oid) into def
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
   where n.nspname = 'public' and t.relname = 'tenant_api_key'
     and c.conname = 'tenant_api_key_area_dominio' and c.contype = 'c';

  if def is null then
    raise exception '1018: falta el CHECK tenant_api_key_area_dominio en public.tenant_api_key';
  end if;

  -- Las tres áreas de la 0093 siguen admitidas (la 1018 es ADITIVA: no puede quitar ninguna,
  -- o las llaves vivas de las flotas dejarían de cumplir su propio CHECK), y la nueva entró.
  foreach area in array array['operacion', 'dinero', 'administracion', 'ingesta_liquidaciones'] loop
    if position('''' || area || '''' in def) = 0 then
      faltan := faltan || area;
    end if;
  end loop;

  if cardinality(faltan) > 0 then
    raise exception '1018: el dominio de tenant_api_key.area no admite %; definición actual: %',
      array_to_string(faltan, ', '), def;
  end if;
end $$;
rollback;
