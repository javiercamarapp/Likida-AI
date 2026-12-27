-- ═══════════════════════════════════════════════════════════════════════════
-- 1059 — FACTURAS DE PROVEEDOR: FOLIO CON FORMA DE UUID, IMPORTES NO NEGATIVOS Y DOS XML CON EL MISMO FOLIO
-- (escaneo de seguridad 24-dic-2026: F35, F125, F73).
--
-- 1) `xml_conflicto`: llegó un segundo XML con el mismo folio fiscal y cifras o RFC distintos. NULL = nada por decidir. Mientras tenga texto,
--    la app no aprueba la factura ni la manda al ERP o al contador; una persona elige cuál es el bueno.
-- 2) Un disparador pasa el folio a minúsculas y exige forma de UUID e importes no negativos en lo que se ESCRIBE. No es un CHECK a propósito: uno sobre filas
--    viejas que no cumplan impediría hasta rechazarlas. El disparador solo mira cuando se escriben esas columnas.
--
-- 3) `pdf_sin_comprobar`: el PDF adjunto no llegó con su XML, solo cita los mismos datos (F74). Se ve al aprobar y viaja rotulado hasta que una
--    persona lo revise. Los PDF que ya estaban quedan en false: no se sabe cómo llegaron y nada los remarca.
--
-- Compatible con el código desplegado: columnas con valor por omisión y ninguna firma cambia. No modifica ni borra filas.
-- REVERSA: drop trigger factura_proveedor_valida on public.factura_proveedor; drop function public.factura_proveedor_valida();
--          alter table public.factura_proveedor drop column xml_conflicto, drop column pdf_sin_comprobar;
-- APLICACIÓN DOBLE: idempotente.
-- ═══════════════════════════════════════════════════════════════════════════
begin;

alter table public.factura_proveedor add column if not exists xml_conflicto text;
alter table public.factura_proveedor drop constraint if exists factura_proveedor_xml_conflicto_texto;
alter table public.factura_proveedor add constraint factura_proveedor_xml_conflicto_texto
  check (xml_conflicto is null or char_length(xml_conflicto) between 1 and 300);
comment on column public.factura_proveedor.xml_conflicto is
  '1059: otro XML con el mismo folio fiscal trae datos distintos; dice cuáles. NULL = nada por decidir. Con texto, la factura no se aprueba ni se entrega.';

alter table public.factura_proveedor add column if not exists pdf_sin_comprobar boolean not null default false;
comment on column public.factura_proveedor.pdf_sin_comprobar is
  '1059: el PDF adjunto no llegó junto con su XML y nadie lo ha revisado. No se entrega como comprobado.';

create or replace function public.factura_proveedor_valida() returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  -- En minúsculas: el mismo folio escrito de dos formas burlaría el único por flota.
  new.cfdi_uuid := lower(btrim(new.cfdi_uuid));
  if new.cfdi_uuid !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'factura_proveedor: el folio fiscal no tiene forma de UUID' using errcode = '23514';
  end if;
  if new.sub_total < 0 or new.iva < 0 then
    raise exception 'factura_proveedor: subtotal o IVA negativo' using errcode = '23514';
  end if;
  return new;
end;
$$;
comment on function public.factura_proveedor_valida() is
  '1059: folio en minúsculas con forma de UUID e importes no negativos en lo que se escribe en factura_proveedor.';
revoke all on function public.factura_proveedor_valida() from public, anon, authenticated;

drop trigger if exists factura_proveedor_valida on public.factura_proveedor;
create trigger factura_proveedor_valida
  before insert or update of cfdi_uuid, sub_total, iva on public.factura_proveedor
  for each row execute function public.factura_proveedor_valida();

commit;
