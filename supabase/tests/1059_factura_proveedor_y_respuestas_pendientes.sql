\set ON_ERROR_STOP on
-- 1059 y 1060 — facturas de proveedor y respuestas de campaña por confirmar (escaneo 24-dic-2026: F35, F125, F73, F92, F100).
-- Contra Postgres real, con datos sintéticos y rollback:
--   (a) entra un folio con forma de UUID; no entra uno sin ella ni un subtotal o IVA negativo, al crear o al corregir;
--   (b) una fila anterior que no cumple se puede seguir rechazando;
--   (c) `xml_conflicto` vacío no se admite;
--   (d) una respuesta pendiente por dirección, tipo y verificación; dominios y minúsculas;
--   (e) permisos.
begin;

insert into public.tenant (id, nombre) values ('10590000-0000-4000-8000-0000000000a1', 'Flota 1059');

create function pg_temp.f(p_uuid text, p_sub numeric, p_iva numeric) returns uuid language sql as $f$
  insert into public.factura_proveedor (tenant_id, cfdi_uuid, sub_total, iva, total, xml_crudo)
  values ('10590000-0000-4000-8000-0000000000a1', p_uuid, p_sub, p_iva, 116, '<x/>') returning id;
$f$;

do $$
declare v uuid; w uuid;
begin
  -- (a)
  v := pg_temp.f('10590000-0000-4000-8000-0000000000f1', 100, 16);
  begin perform pg_temp.f('folio-1059', 100, 16); raise exception '1059(a): entró un folio sin forma de UUID';
  exception when check_violation then null; end;
  begin perform pg_temp.f('10590000-0000-4000-8000-0000000000f2', -100, 16); raise exception '1059(a): entró un subtotal negativo';
  exception when check_violation then null; end;
  begin update public.factura_proveedor set iva = -1 where id = v; raise exception '1059(a): entró un IVA negativo';
  exception when check_violation then null; end;
  perform pg_temp.f('10590000-0000-4000-8000-0000000000f3', null, null);
  w := pg_temp.f('ABCDEF00-0000-4000-8000-00000000105A', 1, 0);
  if (select cfdi_uuid from public.factura_proveedor where id = w) <> 'abcdef00-0000-4000-8000-00000000105a' then raise exception '1059(a): el folio no quedó en minúsculas'; end if;
  begin perform pg_temp.f('abcdef00-0000-4000-8000-00000000105a', 1, 0); raise exception '1059(a): el mismo folio entró dos veces';
  exception when unique_violation then null; end;
  -- (c)
  begin update public.factura_proveedor set xml_conflicto = '' where id = v; raise exception '1059(c): entró un conflicto vacío';
  exception when check_violation then null; end;
  update public.factura_proveedor set xml_conflicto = 'el total es distinto' where id = v;
  if (select pdf_sin_comprobar from public.factura_proveedor where id = v) is distinct from false then raise exception '1059(c): pdf_sin_comprobar no nace en false'; end if;
end $$;

-- (b)
alter table public.factura_proveedor disable trigger factura_proveedor_valida;
select pg_temp.f('folio-viejo-1059', 100, 16);
alter table public.factura_proveedor enable trigger factura_proveedor_valida;
update public.factura_proveedor set estado = 'rechazada', decidido_por = 'prueba-1059', decidido_en = now() where cfdi_uuid = 'folio-viejo-1059';

-- (d)
set local role service_role;
do $$
declare n int;
begin
  insert into public.correo_respuesta_pendiente (correo, tipo, verificacion) values
    ('p1060@test.invalid', 'baja', 'sin_informacion'), ('p1060@test.invalid', 'respuesta', 'sin_informacion'), ('p1060@test.invalid', 'baja', 'rechazado'),
    ('i1060@test.invalid', 'ilegible', 'sin_informacion');
  insert into public.correo_respuesta_pendiente (correo, tipo, verificacion) values ('p1060@test.invalid', 'baja', 'sin_informacion')
    on conflict (correo, tipo, verificacion) do nothing;
  select count(*) into n from public.correo_respuesta_pendiente where correo = 'p1060@test.invalid';
  if n <> 3 then raise exception '1060(d): quedaron % filas', n; end if;
  begin insert into public.correo_respuesta_pendiente (correo, tipo, verificacion) values ('P1060@test.invalid', 'baja', 'rechazado');
    raise exception '1060(d): entró con mayúsculas';
  exception when check_violation then null; end;
  begin insert into public.correo_respuesta_pendiente (correo, tipo, verificacion) values ('q1060@test.invalid', 'otro', 'rechazado');
    raise exception '1060(d): entró un tipo desconocido';
  exception when check_violation then null; end;
end $$;
reset role;

-- (e)
do $$
declare q text; p text;
begin
  foreach q in array array['anon', 'authenticated'] loop
    foreach p in array array['select', 'insert', 'update', 'delete'] loop
      if has_table_privilege(q, 'public.correo_respuesta_pendiente', p) then raise exception '1060(e): % puede %', q, p; end if;
    end loop;
    if has_function_privilege(q, 'public.factura_proveedor_valida()', 'execute') then raise exception '1059(e): % ejecuta el disparador', q; end if;
  end loop;
  if not (select relrowsecurity from pg_class where oid = 'public.correo_respuesta_pendiente'::regclass) then raise exception '1060(e): sin RLS'; end if;
end $$;

rollback;
