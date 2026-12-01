\set ON_ERROR_STOP on
-- 1017 (lote A2, auditoría 30-nov-2026) — modo «solo RH»: la columna existe, es booleana, no nula y vale true por omisión.
-- Corre en ci-postgres tras todas las migraciones y termina en rollback.
begin;
do $$
declare
  r record;
begin
  select data_type, is_nullable, column_default into r
    from information_schema.columns
   where table_schema = 'public' and table_name = 'liquidacion_correo_config' and column_name = 'envia_operador';
  if not found then raise exception '1017: falta la columna liquidacion_correo_config.envia_operador'; end if;
  if r.data_type <> 'boolean' then raise exception '1017: envia_operador debe ser boolean, es %', r.data_type; end if;
  if r.is_nullable <> 'NO' then raise exception '1017: envia_operador no debe aceptar nulos'; end if;
  if coalesce(r.column_default, '') <> 'true' then raise exception '1017: envia_operador debe valer true por omisión, vale %', r.column_default; end if;
end $$;
rollback;
