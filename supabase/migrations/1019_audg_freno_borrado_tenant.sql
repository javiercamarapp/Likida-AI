-- 1019 — Freno en la base al borrado de un tenant con evidencia fiscal (auditoría 30-nov-2026, C35 / R08-04).
--
-- `delete from tenant` borra en cascada 221 tablas, incluidos `cfdi_xml` (XML crudo del CFDI) y `factura_emitida`, que el
-- CFF (art. 30) obliga a conservar 5 años. La única protección era `exigirTenantZZZ` en el código del motor de QA: un DELETE
-- manual o un script con service_role borraba la flota piloto completa sin que la base dijera nada.
--
-- Regla (BEFORE DELETE por fila en `tenant`):
--   · Sin evidencia fiscal → se borra como antes. Evidencia = alguna fila en `cfdi_xml`, o una `factura_emitida` que no sea
--     borrador (un borrador no es un comprobante).
--   · Tenant de QA (`nombre` que empieza con 'ZZZ ', la misma convención de `exigirTenantZZZ`) → se borra como antes.
--   · Baja deliberada → la transacción lo dice por tenant: `select set_config('likida.baja_tenant_autorizada', '<id>', true);`
--     antes del DELETE (local a la transacción: no queda encendido para la siguiente).
--   · En cualquier otro caso rebota con P0001 y el tenant queda intacto.
--
-- No es un control contra un atacante con service_role (puede autorizarse a sí mismo): es un freno contra el error.
-- ADITIVA E IDEMPOTENTE. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (se aplica a mano, ver APLICAR-EN-PRODUCCION.md).
-- REVERSA (manual):
--   drop trigger if exists tenant_freno_borrado_fiscal on public.tenant;
--   drop function if exists public.tenant_freno_borrado_fiscal();
begin;

create or replace function public.tenant_freno_borrado_fiscal()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if old.nombre like 'ZZZ %' then
    return old;
  end if;
  if coalesce(current_setting('likida.baja_tenant_autorizada', true), '') = old.id::text then
    return old;
  end if;
  if exists (select 1 from public.cfdi_xml where tenant_id = old.id)
     or exists (select 1 from public.factura_emitida where tenant_id = old.id and estatus <> 'borrador') then
    raise exception using
      errcode = 'P0001',
      message = format('el tenant %s tiene evidencia fiscal (CFDI o facturas emitidas, CFF art. 30): no se borra', old.id),
      hint = 'Para una baja deliberada, en la misma transacción: select set_config(''likida.baja_tenant_autorizada'', '''
             || old.id::text || ''', true);';
  end if;
  return old;
end;
$$;

comment on function public.tenant_freno_borrado_fiscal() is
  '1019 (C35/R08-04): BEFORE DELETE en tenant. Rebota el borrado de un tenant con cfdi_xml o factura_emitida no borrador, salvo tenants de QA (nombre ''ZZZ '') o set_config(''likida.baja_tenant_autorizada'', id, true) en la transacción.';

revoke all on function public.tenant_freno_borrado_fiscal() from public;
revoke all on function public.tenant_freno_borrado_fiscal() from anon, authenticated;

drop trigger if exists tenant_freno_borrado_fiscal on public.tenant;
create trigger tenant_freno_borrado_fiscal
  before delete on public.tenant
  for each row execute function public.tenant_freno_borrado_fiscal();

commit;
