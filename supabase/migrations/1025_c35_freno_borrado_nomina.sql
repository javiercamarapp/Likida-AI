-- 1025 — El freno al borrado de un tenant también cubre la nómina, y renombrar a «ZZZ » no lo salta
-- (re-auditoría 1-dic-2026, C35 / N9).
--
-- La 1019 frena `delete from tenant` solo con evidencia FISCAL (cfdi_xml, factura_emitida no borrador). La flota piloto guarda
-- nómina (`liquidacion_externa`, `liquidacion_desglose`: desgloses de pago a operadores) y no emite CFDI: seguía borrable en
-- cascada. Y como un tenant de QA (`nombre` 'ZZZ ...') se borra sin freno, bastaba renombrarlo para saltarlo.
--
--   · `tenant_freno_borrado_fiscal()` (misma función y disparador de la 1019) cuenta además como evidencia cualquier fila en
--     `liquidacion_externa` o `liquidacion_desglose`. Las salidas no cambian: QA ('ZZZ ') y baja autorizada en la transacción.
--   · Disparador NUEVO `tenant_freno_renombre_zzz` (BEFORE UPDATE OF nombre): un tenant con evidencia no puede pasar a llamarse
--     'ZZZ ...' salvo con la misma baja autorizada (`set_config('likida.baja_tenant_autorizada', '<id>', true)`).
--   · Las funciones son SECURITY DEFINER: el freno ve la evidencia aunque quien borra no la pueda leer (RLS o grants), y quien
--     borra no necesita permiso sobre la función auxiliar (revocada a public, anon y authenticated).
--   · Índice parcial en `liquidacion.revisada_por` (FK a app_user, on delete set null): era la única FK de las tablas de
--     liquidaciones sin un índice que la encabece; borrar una cuenta recorría la tabla. Parcial (casi todas las filas son nulas).
--
-- No es un control contra service_role (puede autorizarse): es un freno contra el error, como la 1019.
-- ADITIVA E IDEMPOTENTE. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN (a mano, ver APLICAR-EN-PRODUCCION.md; después de la 1019).
-- REVERSA (manual): reaplicar la función de la 1019;
--   drop trigger if exists tenant_freno_renombre_zzz on public.tenant; drop function if exists public.tenant_freno_renombre_zzz();
--   drop function if exists public.tenant_tiene_evidencia(uuid); drop index if exists public.liquidacion_revisada_por_idx;
begin;

create or replace function public.tenant_tiene_evidencia(p_tenant uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from public.cfdi_xml where tenant_id = p_tenant)
      or exists (select 1 from public.factura_emitida where tenant_id = p_tenant and estatus <> 'borrador')
      then 'evidencia fiscal (CFDI o facturas emitidas, CFF art. 30)'
    when exists (select 1 from public.liquidacion_externa where tenant_id = p_tenant)
      or exists (select 1 from public.liquidacion_desglose where tenant_id = p_tenant)
      then 'evidencia fiscal o de nómina (liquidaciones y desgloses de pago a operadores)'
    else null
  end;
$$;

comment on function public.tenant_tiene_evidencia(uuid) is
  '1025 (C35/N9): motivo por el que un tenant no se borra ni se renombra a ZZZ sin baja autorizada (fiscal o nómina); null si no tiene evidencia.';
revoke all on function public.tenant_tiene_evidencia(uuid) from public;
revoke all on function public.tenant_tiene_evidencia(uuid) from anon, authenticated;

create or replace function public.tenant_freno_borrado_fiscal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_motivo text;
begin
  if old.nombre like 'ZZZ %' then
    return old;
  end if;
  if coalesce(current_setting('likida.baja_tenant_autorizada', true), '') = old.id::text then
    return old;
  end if;
  v_motivo := public.tenant_tiene_evidencia(old.id);
  if v_motivo is not null then
    raise exception using
      errcode = 'P0001',
      message = format('el tenant %s tiene %s: no se borra', old.id, v_motivo),
      hint = 'Para una baja deliberada, en la misma transacción: select set_config(''likida.baja_tenant_autorizada'', '''
             || old.id::text || ''', true);';
  end if;
  return old;
end;
$$;

comment on function public.tenant_freno_borrado_fiscal() is
  '1019+1025 (C35/R08-04/N9): BEFORE DELETE en tenant. Rebota el borrado de un tenant con evidencia fiscal (cfdi_xml, factura_emitida no borrador) o de nómina (liquidacion_externa, liquidacion_desglose), salvo tenants de QA (nombre ''ZZZ '') o set_config(''likida.baja_tenant_autorizada'', id, true) en la transacción.';

create or replace function public.tenant_freno_renombre_zzz()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_motivo text;
begin
  if new.nombre like 'ZZZ %' and old.nombre not like 'ZZZ %'
     and coalesce(current_setting('likida.baja_tenant_autorizada', true), '') <> old.id::text then
    v_motivo := public.tenant_tiene_evidencia(old.id);
    if v_motivo is not null then
      raise exception using
        errcode = 'P0001',
        message = format('el tenant %s tiene %s: no se renombra como tenant de QA (''ZZZ '')', old.id, v_motivo);
    end if;
  end if;
  return new;
end;
$$;

comment on function public.tenant_freno_renombre_zzz() is
  '1025 (N9): BEFORE UPDATE OF nombre en tenant. Un tenant con evidencia fiscal o de nómina no pasa a ''ZZZ ...'' (eso saltaría el freno al borrado) sin baja autorizada en la transacción.';

revoke all on function public.tenant_freno_borrado_fiscal() from public;
revoke all on function public.tenant_freno_borrado_fiscal() from anon, authenticated;
revoke all on function public.tenant_freno_renombre_zzz() from public;
revoke all on function public.tenant_freno_renombre_zzz() from anon, authenticated;

drop trigger if exists tenant_freno_renombre_zzz on public.tenant;
create trigger tenant_freno_renombre_zzz
  before update of nombre on public.tenant
  for each row execute function public.tenant_freno_renombre_zzz();

create index if not exists liquidacion_revisada_por_idx
  on public.liquidacion (revisada_por) where revisada_por is not null;

commit;
