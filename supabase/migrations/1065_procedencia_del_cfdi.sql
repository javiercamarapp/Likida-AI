-- REVERSA: drop trigger if exists cfdi_xml_conserva_version on public.cfdi_xml; drop function if exists public.cfdi_xml_conserva_version(); drop function if exists public.cfdi_consolidado_reiniciar(uuid, uuid); drop function if exists public.enriquecer_gasto_codigo_sat(uuid, uuid, jsonb, text, text, boolean, boolean, text, text); drop function if exists public.reclamar_cfdi_por_confirmar(integer, integer); drop function if exists public.cfdi_aplicar_veredicto(uuid, text, text, boolean, boolean, text, boolean); drop function if exists public.cfdi_por_atender(uuid); volver a aplicar enriquecer_gasto_codigo (0017 + search_path de la 0035) y gasto_ligar_cfdi_campos (0858). Las columnas y las tablas cfdi_xml_version y cfdi_reconsulta se quedan (son rastro fiscal): el código anterior las ignora.
-- ═══════════════════════════════════════════════════════════════════════════
-- 1065 · PROCEDENCIA DEL CFDI (escaneo de seguridad 24-dic-2026: F2, F3, F47, F54, F79, F118, F160)
--
-- El XML de un CFDI llega por cuatro puertas (descarga del SAT, oficina, correo y chofer) y la base guardaba el
-- primero —o el último— sin saber de dónde salió. Aquí queda escrito:
--   · cfdi_xml.origen / confianza / estado_sat. confianza: 4 = bajó del SAT; 3 y 2 = el SAT lo dio por vigente con ese
--     UUID, RFC y total (3 si lo entregó la oficina, 2 si fue el chofer o el correo); 1 = lo entregó la oficina, sin
--     confirmar; 0 = sin comprobar (chofer, correo y lo anterior a 1065).
--   · Un XML guardado solo lo sustituye uno de MÁS confianza, y la versión anterior se conserva en cfdi_xml_version.
--     Lo impone un disparador: vale para el código desplegado hoy (que no manda estas columnas) y para el nuevo.
--   · cfdi_consolidado_linea.confiable: las líneas que mandó alguien sin comprobar no ligan solas ni son evidencia.
--   · cfdi_pago.verificado: qué complementos de pago pueden sellar un gasto.
--   · cfdi_reconsulta y reclamar_cfdi_por_confirmar: lo que el SAT no contestó se le vuelve a preguntar solo.
--   · codigo_pendiente y enriquecer_gasto_codigo_sat: el UUID de un acercamiento viaja con lo que dijo el SAT.
--
-- Aditiva e idempotente. No borra datos; de los existentes solo marca los folios que Likida ya había emitido.
-- ═══════════════════════════════════════════════════════════════════════════
begin;
-- Si alguien tiene tomada una de estas tablas se rinde pronto y se repite: en espera, formaría detrás a todo lo que escribe.
set local lock_timeout = '5s';

-- ── 1. De dónde salió cada XML ──────────────────────────────────────────────
alter table public.cfdi_xml add column if not exists origen text;
alter table public.cfdi_xml add column if not exists confianza smallint not null default 0;
alter table public.cfdi_xml add column if not exists estado_sat text;

alter table public.cfdi_xml drop constraint if exists cfdi_xml_origen_dominio;
alter table public.cfdi_xml add constraint cfdi_xml_origen_dominio
  check (origen is null or origen in ('sat', 'oficina', 'correo', 'chofer'));
alter table public.cfdi_xml drop constraint if exists cfdi_xml_confianza_dominio;
alter table public.cfdi_xml add constraint cfdi_xml_confianza_dominio check (confianza between 0 and 4);
alter table public.cfdi_xml drop constraint if exists cfdi_xml_estado_sat_dominio;
alter table public.cfdi_xml add constraint cfdi_xml_estado_sat_dominio
  check (estado_sat is null or estado_sat in ('vigente', 'cancelado', 'no_encontrado', 'pendiente'));

comment on column public.cfdi_xml.origen is
  '1065: por dónde llegó el XML guardado: sat (descarga masiva) | oficina | correo | chofer. NULL = anterior a la 1065, no se sabe.';
comment on column public.cfdi_xml.confianza is
  '1065: 4 = descarga del SAT; 3 (oficina) y 2 (chofer o correo) = el SAT contestó vigente para ese UUID, RFC emisor, RFC receptor y total (el CONTENIDO —litros, conceptos, líneas— sigue siendo declarado); 1 = oficina sin confirmar; 0 = sin comprobar. Un XML solo se sustituye por otro de más confianza.';
comment on column public.cfdi_xml.estado_sat is
  '1065: lo que contestó el SAT al consultar este CFDI. NULL = no se ha consultado.';

-- ── 2. La versión que se sustituye no se pierde (CFF 30) ────────────────────
create table if not exists public.cfdi_xml_version (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references public.tenant(id) on delete cascade,
  cfdi_xml_id    uuid not null,
  cfdi_uuid      text not null,
  xml            text not null,
  origen         text,
  confianza      smallint not null,
  lineas         jsonb,
  reemplazado_en timestamptz not null default now(),
  constraint cfdi_xml_version_xml_tenant_fkey
    foreign key (cfdi_xml_id, tenant_id) references public.cfdi_xml(id, tenant_id) on delete cascade
);
create index if not exists cfdi_xml_version_xml_idx on public.cfdi_xml_version (cfdi_xml_id, tenant_id);
create index if not exists cfdi_xml_version_tenant_idx on public.cfdi_xml_version (tenant_id);
comment on table public.cfdi_xml_version is
  '1065: los XML que fueron sustituidos por uno de más confianza, tal como estaban (y las líneas del consolidado que se rehicieron). Rastro fiscal: solo service_role.';
alter table public.cfdi_xml_version enable row level security;
revoke all on table public.cfdi_xml_version from public, anon, authenticated;
grant select, insert on table public.cfdi_xml_version to service_role;

create or replace function public.cfdi_xml_conserva_version()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if new.confianza < old.confianza then
    new.confianza  := old.confianza;
    new.origen     := old.origen;
    new.estado_sat := old.estado_sat;
    new.xml        := old.xml;
    new.tiene_multiples_conceptos := old.tiene_multiples_conceptos;
    new.total_conceptos           := old.total_conceptos;
  end if;

  if new.xml is distinct from old.xml then
    if new.confianza > old.confianza then
      insert into public.cfdi_xml_version (tenant_id, cfdi_xml_id, cfdi_uuid, xml, origen, confianza)
      values (old.tenant_id, old.id, old.cfdi_uuid, old.xml, old.origen, old.confianza);
    else
      -- Misma confianza y otro contenido: se queda el que ya estaba, con todo lo que lo describe.
      new.xml                       := old.xml;
      new.origen                    := old.origen;
      new.estado_sat                := old.estado_sat;
      new.tiene_multiples_conceptos := old.tiene_multiples_conceptos;
      new.total_conceptos           := old.total_conceptos;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.cfdi_xml_conserva_version() from public, anon, authenticated;

drop trigger if exists cfdi_xml_conserva_version on public.cfdi_xml;
create trigger cfdi_xml_conserva_version
  before update of xml, confianza, origen, estado_sat on public.cfdi_xml
  for each row execute function public.cfdi_xml_conserva_version();

-- ── 3. Líneas de consolidado: cuáles pueden ligar y servir de evidencia ─────
alter table public.cfdi_consolidado_linea add column if not exists confiable boolean not null default true;
comment on column public.cfdi_consolidado_linea.confiable is
  '1065: false = la mandó un chofer (o no se pudo comprobar): espera a que la oficina la confirme, no liga sola ni prueba una carga de monedero. true = oficina o descarga del SAT (y lo anterior a la 1065).';

-- Un XML de más confianza rehace las líneas: guarda las anteriores, suelta los gastos que ellas sellaron y las borra.
-- Un gasto de un viaje ya liquidado no se toca (CU001): se cuenta y lo revisa una persona.
create or replace function public.cfdi_consolidado_reiniciar(p_tenant uuid, p_cfdi_xml uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uuid     text;
  v_lineas   jsonb;
  v_sueltos  integer := 0;
  v_trabados integer := 0;
  r          record;
begin
  select cfdi_uuid into v_uuid from cfdi_xml where id = p_cfdi_xml and tenant_id = p_tenant for update;
  if not found then
    raise exception 'el CFDI % no es de la flota %', p_cfdi_xml, p_tenant using errcode = 'CU002';
  end if;

  select jsonb_agg(to_jsonb(l) order by l.indice) into v_lineas
    from cfdi_consolidado_linea l where l.cfdi_xml_id = p_cfdi_xml and l.tenant_id = p_tenant;
  if v_lineas is null then
    return jsonb_build_object('lineas', 0, 'gastos_sueltos', 0, 'gastos_trabados', 0);
  end if;

  for r in
    select g.id, l.litros, l.clave_prod_serv
      from gasto g
      join cfdi_consolidado_linea l
        on l.tenant_id = g.tenant_id and l.cfdi_xml_id = p_cfdi_xml and l.indice = coalesce(g.cfdi_orden, 1)
     where g.tenant_id = p_tenant and g.cfdi_uuid = v_uuid
     order by g.id
  loop
    begin
      update gasto g
         set cfdi_uuid = null,
             cfdi_orden = 1,
             xml_verificado = null,
             estado_sat = null,
             clave_prod_serv = case when r.clave_prod_serv is not null and g.clave_prod_serv = r.clave_prod_serv
                                    then null else g.clave_prod_serv end,
             ocr_extra = case
               when r.litros is null or g.ocr_extra is null then g.ocr_extra
               when jsonb_typeof(g.ocr_extra->'litrosTicket') = 'number'
                 then (g.ocr_extra - 'litrosTicket') || jsonb_build_object('litros', g.ocr_extra->'litrosTicket')
               else g.ocr_extra - 'litros' end
       where g.id = r.id and g.tenant_id = p_tenant;
      v_sueltos := v_sueltos + 1;
    exception when sqlstate 'CU001' then
      v_trabados := v_trabados + 1;
    end;
  end loop;

  insert into cfdi_xml_version (tenant_id, cfdi_xml_id, cfdi_uuid, xml, origen, confianza, lineas)
  select x.tenant_id, x.id, x.cfdi_uuid, x.xml, x.origen, x.confianza, v_lineas
    from cfdi_xml x where x.id = p_cfdi_xml and x.tenant_id = p_tenant;

  delete from cfdi_consolidado_linea where cfdi_xml_id = p_cfdi_xml and tenant_id = p_tenant;
  return jsonb_build_object('lineas', jsonb_array_length(v_lineas), 'gastos_sueltos', v_sueltos, 'gastos_trabados', v_trabados);
end;
$$;
comment on function public.cfdi_consolidado_reiniciar(uuid, uuid) is
  '1065 (F47): cuando llega un consolidado de más confianza con el mismo UUID, guarda en cfdi_xml_version las líneas anteriores, suelta los gastos que sellaron (salvo los de viajes liquidados, que cuenta aparte) y borra esas líneas para que se rehagan. Solo service_role.';
revoke all on function public.cfdi_consolidado_reiniciar(uuid, uuid) from public, anon, authenticated;
grant execute on function public.cfdi_consolidado_reiniciar(uuid, uuid) to service_role;

-- ── 4. Complementos de pago ─────────────────────────────────────────────────
alter table public.cfdi_pago add column if not exists verificado boolean;
comment on column public.cfdi_pago.verificado is
  '1065 (F2): true = el SAT confirmó el complemento y venía a nombre de la flota; false = registrado, espera a una persona y no sella; NULL = anterior a la 1065.';
-- En qué moneda está imp_pagado: sumar o comparar importes de monedas distintas daría por cubierta una factura que no lo está.
alter table public.cfdi_pago add column if not exists moneda text;
alter table public.cfdi_pago add column if not exists imp_pagado_mxn numeric(14,2);
comment on column public.cfdi_pago.moneda is
  '1065: MonedaDR, la moneda de imp_pagado. XXX = el complemento no la declaró o mezcla varias (no se compara); NULL = anterior a la 1065.';
comment on column public.cfdi_pago.imp_pagado_mxn is
  '1065: imp_pagado en pesos con la equivalencia y el tipo de cambio del propio complemento. NULL = no trae con qué convertirlo.';

-- ── 5. El acercamiento trae también lo que dijo el SAT ──────────────────────
alter table public.codigo_pendiente add column if not exists estado_sat text;
alter table public.codigo_pendiente add column if not exists efos boolean;
alter table public.codigo_pendiente add column if not exists efos_revisar boolean;
alter table public.codigo_pendiente add column if not exists rfc_emisor text;
alter table public.codigo_pendiente add column if not exists rfc_receptor text;
alter table public.codigo_pendiente drop constraint if exists codigo_pendiente_estado_sat_dominio;
alter table public.codigo_pendiente add constraint codigo_pendiente_estado_sat_dominio
  check (estado_sat is null or estado_sat in ('vigente', 'cancelado', 'no_encontrado', 'pendiente'));

-- La firma de la 0017 se conserva (la usa el código desplegado y la revisa el arranque). Único cambio: un UUID que
-- entra por aquí sin veredicto del SAT nace 'pendiente', no en blanco.
create or replace function public.enriquecer_gasto_codigo(
  p_gasto uuid, p_tenant uuid, p_extra jsonb, p_cfdi_uuid text default null
) returns boolean
language plpgsql
set search_path = public, pg_catalog
as $$
declare tocadas int;
begin
  update gasto
     set ocr_extra  = coalesce(ocr_extra, '{}'::jsonb) || p_extra,
         estado_sat = case when cfdi_uuid is null and p_cfdi_uuid is not null
                           then coalesce(estado_sat, 'pendiente') else estado_sat end,
         cfdi_uuid  = coalesce(cfdi_uuid, p_cfdi_uuid)
   where id = p_gasto and tenant_id = p_tenant
     and (ocr_extra->>'folioPortal') is null;
  get diagnostics tocadas = row_count;
  return tocadas > 0;
end $$;
revoke all on function public.enriquecer_gasto_codigo(uuid, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.enriquecer_gasto_codigo(uuid, uuid, jsonb, text) to service_role;

-- Nombre nuevo y no una sobrecarga: PostgREST no sabría cuál de las dos llamar.
create or replace function public.enriquecer_gasto_codigo_sat(
  p_gasto uuid, p_tenant uuid, p_extra jsonb, p_cfdi_uuid text,
  p_estado_sat text, p_efos boolean, p_efos_revisar boolean, p_rfc_emisor text, p_rfc_receptor text
) returns boolean
language plpgsql
security invoker
set search_path = public, pg_catalog
as $$
declare tocadas int;
begin
  update gasto g
     set ocr_extra    = coalesce(g.ocr_extra, '{}'::jsonb) || p_extra,
         estado_sat   = case when n.nuevo then coalesce(p_estado_sat, 'pendiente') else g.estado_sat end,
         efos         = case when n.nuevo then p_efos else g.efos end,
         efos_revisar = case when n.nuevo then p_efos_revisar else g.efos_revisar end,
         rfc_emisor   = case when n.nuevo then coalesce(p_rfc_emisor, g.rfc_emisor) else g.rfc_emisor end,
         rfc_receptor = case when n.nuevo then coalesce(p_rfc_receptor, g.rfc_receptor) else g.rfc_receptor end,
         cfdi_uuid    = coalesce(g.cfdi_uuid, p_cfdi_uuid)
    from (select id, (cfdi_uuid is null and p_cfdi_uuid is not null) as nuevo
            from gasto where id = p_gasto and tenant_id = p_tenant for update) n
   where g.id = n.id and g.tenant_id = p_tenant
     and (g.ocr_extra->>'folioPortal') is null;
  get diagnostics tocadas = row_count;
  return tocadas > 0;
end $$;
comment on function public.enriquecer_gasto_codigo_sat(uuid, uuid, jsonb, text, text, boolean, boolean, text, text) is
  '1065 (F118): como enriquecer_gasto_codigo (0017), pero el UUID del acercamiento se escribe junto con lo que contestó el SAT (estado, EFOS) y los RFC del código. Si el gasto ya tenía UUID no se toca nada de eso. Solo service_role.';
revoke all on function public.enriquecer_gasto_codigo_sat(uuid, uuid, jsonb, text, text, boolean, boolean, text, text) from public, anon, authenticated;
grant execute on function public.enriquecer_gasto_codigo_sat(uuid, uuid, jsonb, text, text, boolean, boolean, text, text) to service_role;

-- ── 6. La liga del SAT rechaza lo que no es un gasto (cuerpo de la 0858 + una guarda) ──
create or replace function public.gasto_ligar_cfdi_campos(
  p_tenant    uuid,
  p_gasto     uuid,
  p_cfdi_uuid text,
  p_campos    jsonb
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uuid        text := lower(btrim(p_cfdi_uuid));
  v_monto       numeric;
  v_rfc_emisor  text;
  v_fecha       date;
  v_ocr         jsonb;
  v_motivo      text := null;
  v_total       numeric;
  v_rfc_xml     text;
  v_ocr_nuevo   jsonb;
  v_fecha_xml   date;
begin
  -- El gasto TRABADO, de esta flota y TODAVÍA sin comprobante (la guardia
  -- optimista que antes era `.is('cfdi_uuid', null)` en TypeScript).
  select monto, rfc_emisor, fecha, ocr_extra
    into v_monto, v_rfc_emisor, v_fecha, v_ocr
    from gasto
   where id = p_gasto and tenant_id = p_tenant and cfdi_uuid is null
     for update;

  if not found then
    return jsonb_build_object('ligado', false, 'campos_copiados', false, 'motivo', 'gasto_no_disponible');
  end if;

  -- 1065 (F160): un complemento de pago (P), un traslado (T) o una nómina (N)
  -- nunca respaldan un gasto: no se copian campos NI se liga.
  if upper(coalesce(p_campos->>'tipo_comprobante', '')) in ('P', 'T', 'N') then
    return jsonb_build_object('ligado', false, 'campos_copiados', false, 'motivo', 'tipo_no_ligable');
  end if;

  -- ── Las guardas: ante la duda NO se copia nada (se liga, sin campos) ─────
  if p_campos is null or jsonb_typeof(p_campos) <> 'object' then
    v_motivo := 'sin_xml';
  elsif lower(btrim(coalesce(p_campos->>'uuid', ''))) <> v_uuid then
    v_motivo := 'folio_distinto';
  elsif upper(coalesce(p_campos->>'tipo_comprobante', '')) = 'E' then
    v_motivo := 'nota_de_credito';
  elsif jsonb_typeof(p_campos->'total') is distinct from 'number'
        or (p_campos->>'total')::numeric <= 0 then
    v_motivo := 'total_ilegible';
  elsif abs(v_monto - (p_campos->>'total')::numeric) > 0.01 then
    v_motivo := 'total_no_coincide';
  elsif jsonb_typeof(p_campos->'sub_total') is distinct from 'number'
        or (p_campos->>'sub_total')::numeric < 0 then
    v_motivo := 'sin_subtotal';
  else
    v_rfc_xml := upper(nullif(btrim(coalesce(p_campos->>'rfc_emisor', '')), ''));
    if v_rfc_emisor is not null and btrim(v_rfc_emisor) <> ''
       and v_rfc_xml is not null and upper(btrim(v_rfc_emisor)) <> v_rfc_xml then
      v_motivo := 'emisor_distinto';
    end if;
  end if;

  if v_motivo is not null then
    -- Solo la liga, idéntica a la 0263: ningún campo fiscal se toca.
    update gasto
       set cfdi_uuid = v_uuid, cfdi_orden = 1, xml_verificado = true
     where id = p_gasto and tenant_id = p_tenant;
    return jsonb_build_object('ligado', true, 'campos_copiados', false, 'motivo', v_motivo);
  end if;

  -- ── Los campos, validados uno por uno: lo que no es válido queda NULL ────
  v_total := (p_campos->>'total')::numeric;

  -- ocr_extra: se MERGEA (no se reemplaza el jsonb: ahí viven producto,
  -- estación, fechaImpresa…), igual que `updateGastoCfdiXml`.
  v_ocr_nuevo := coalesce(v_ocr, '{}'::jsonb);
  if p_campos->>'clave_unidad' = 'LTR'
     and jsonb_typeof(p_campos->'cantidad') = 'number'
     and (p_campos->>'cantidad')::numeric > 0 then
    v_ocr_nuevo := v_ocr_nuevo || jsonb_build_object('litros', (p_campos->>'cantidad')::numeric);
  end if;
  if nullif(btrim(coalesce(p_campos->>'moneda', '')), '') is not null then
    v_ocr_nuevo := v_ocr_nuevo || jsonb_build_object('moneda', btrim(p_campos->>'moneda'));
  end if;
  if jsonb_typeof(p_campos->'tipo_cambio') = 'number' then
    v_ocr_nuevo := v_ocr_nuevo || jsonb_build_object('tipoCambio', (p_campos->>'tipo_cambio')::numeric);
  end if;

  -- La fecha del XML SOLO llena un hueco: no se mueve el día de un ticket que
  -- ya traía fecha (cambiaría el tope diario y el periodo del gasto).
  if v_fecha is null and (p_campos->>'fecha') ~ '^\d{4}-\d{2}-\d{2}' then
    v_fecha_xml := left(p_campos->>'fecha', 10)::date;
    if v_fecha_xml < date '2000-01-01' then v_fecha_xml := null; end if;
  end if;

  update gasto set
    cfdi_uuid      = v_uuid,
    cfdi_orden     = 1,
    xml_verificado = true,
    monto          = round(v_total, 2),
    fecha          = coalesce(fecha, v_fecha_xml),
    rfc_emisor     = coalesce(nullif(btrim(coalesce(rfc_emisor, '')), ''), v_rfc_xml),
    rfc_receptor   = upper(nullif(btrim(coalesce(p_campos->>'rfc_receptor', '')), '')),
    forma_pago     = nullif(btrim(coalesce(p_campos->>'forma_pago', '')), ''),
    metodo_pago    = nullif(btrim(coalesce(p_campos->>'metodo_pago', '')), ''),
    clave_prod_serv = nullif(btrim(coalesce(p_campos->>'clave_prod_serv', '')), ''),
    clave_unidad   = nullif(btrim(coalesce(p_campos->>'clave_unidad', '')), ''),
    tipo_comprobante = nullif(btrim(coalesce(p_campos->>'tipo_comprobante', '')), ''),
    complemento_hidrocarburos = case when jsonb_typeof(p_campos->'complemento_hidrocarburos') = 'boolean'
                                     then (p_campos->>'complemento_hidrocarburos')::boolean end,
    cfdi_esquema_alterno = case when jsonb_typeof(p_campos->'esquema_alterno') = 'boolean'
                                then (p_campos->>'esquema_alterno')::boolean end,
    sub_total      = round((p_campos->>'sub_total')::numeric, 2),
    descuento      = case when jsonb_typeof(p_campos->'descuento') = 'number' and (p_campos->>'descuento')::numeric >= 0
                          then round((p_campos->>'descuento')::numeric, 2) end,
    ieps_traslado  = case when jsonb_typeof(p_campos->'ieps_traslado') = 'number' and (p_campos->>'ieps_traslado')::numeric >= 0
                          then round((p_campos->>'ieps_traslado')::numeric, 2) end,
    iva_traslado   = case when jsonb_typeof(p_campos->'iva_traslado') = 'number' and (p_campos->>'iva_traslado')::numeric >= 0
                          then round((p_campos->>'iva_traslado')::numeric, 2) end,
    iva_retenido   = case when jsonb_typeof(p_campos->'iva_retenido') = 'number' and (p_campos->>'iva_retenido')::numeric >= 0
                          then round((p_campos->>'iva_retenido')::numeric, 2) end,
    isr_retenido   = case when jsonb_typeof(p_campos->'isr_retenido') = 'number' and (p_campos->>'isr_retenido')::numeric >= 0
                          then round((p_campos->>'isr_retenido')::numeric, 2) end,
    ocr_extra      = case when v_ocr_nuevo = '{}'::jsonb and v_ocr is null then null else v_ocr_nuevo end
  where id = p_gasto and tenant_id = p_tenant;

  return jsonb_build_object('ligado', true, 'campos_copiados', true, 'motivo', null);
end;
$$;

revoke execute on function public.gasto_ligar_cfdi_campos(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant  execute on function public.gasto_ligar_cfdi_campos(uuid, uuid, text, jsonb) to service_role;

-- ── 7. Reconsulta automática al SAT ─────────────────────────────────────────
-- Lo que el SAT no contestó (o a lo que nunca se le preguntó) no puede esperar a que alguien se acuerde: el cron
-- buzon-entrega lo vuelve a preguntar por turnos entre flotas. Aquí vive el turno, la espera y el plazo.
alter table public.gasto add column if not exists cfdi_emision_propia boolean;
comment on column public.gasto.cfdi_emision_propia is
  '1065: true = el folio fiscal lo devolvió el portal al facturar Likida por cuenta de la flota. Mientras el SAT no conteste es «por confirmar», no un folio que alguien tecleó. NULL = otro origen.';
-- Los que ya se habían emitido quedaron en la bitácora (0542): sin esto, el primer cuadre los daría por no comprobados.
update public.gasto g set cfdi_emision_propia = true
  from public.bitacora_auditoria b
 where b.accion = 'autofactura.emitido' and b.entidad = 'gasto' and b.entidad_id = g.id::text and b.tenant_id = g.tenant_id
   and lower(b.detalle->>'cfdi_uuid') = g.cfdi_uuid
   and g.cfdi_emision_propia is null and (g.estado_sat is null or g.estado_sat = 'pendiente')
   and not exists (select 1 from public.liquidacion l where l.viaje_id = g.viaje_id and l.revision <> 'rechazada');

alter table public.cfdi_xml add column if not exists descartado_en timestamptz;
alter table public.cfdi_xml add column if not exists descartado_por uuid;
comment on column public.cfdi_xml.descartado_en is
  '1065: la oficina descartó este archivo de un chofer. No se borra (CFF 30): deja de ofrecerse y de reconsultarse.';

create table if not exists public.cfdi_reconsulta (
  tenant_id  uuid not null references public.tenant(id) on delete cascade,
  cfdi_uuid  text not null,
  intentos   integer not null default 0,
  primero_en timestamptz not null default now(),
  ultimo_en  timestamptz not null default now(),
  proximo_en timestamptz not null default now(),
  estado     text not null default 'espera',
  detalle    text,
  constraint cfdi_reconsulta_pkey primary key (tenant_id, cfdi_uuid),
  constraint cfdi_reconsulta_estado_dominio check (estado in ('espera', 'resuelto', 'agotado')),
  constraint cfdi_reconsulta_detalle_largo check (detalle is null or char_length(detalle) <= 200)
);
create index if not exists cfdi_reconsulta_turno_idx on public.cfdi_reconsulta (tenant_id, ultimo_en desc);
comment on table public.cfdi_reconsulta is
  '1065: los folios fiscales que se le vuelven a preguntar al SAT. espera = toca en proximo_en; resuelto = contestó; agotado = venció el plazo y lo ve una persona. Solo service_role.';
alter table public.cfdi_reconsulta enable row level security;
revoke all on table public.cfdi_reconsulta from public, anon, authenticated;
grant select, insert, update on table public.cfdi_reconsulta to service_role;

create index if not exists gasto_cfdi_sin_vigente_idx on public.gasto (tenant_id, cfdi_uuid)
  where cfdi_uuid is not null and (estado_sat is null or estado_sat <> 'vigente');
create index if not exists cfdi_xml_sin_confirmar_idx on public.cfdi_xml (tenant_id, created_at)
  where origen is not null and confianza < 2;

-- Reclama los que tocan y los aparta `p_arriendo_seg` para que otra pasada no los repita. Un turno por flota antes del
-- segundo de cualquiera, y primero la flota que lleva más sin ser atendida. Los gastos de viajes liquidados no entran.
create or replace function public.reclamar_cfdi_por_confirmar(p_limite integer, p_arriendo_seg integer)
returns table (
  tenant_id uuid, cfdi_uuid text, intentos integer, primero_en timestamptz,
  gastos integer, abiertos integer, gasto_id uuid, viaje_id uuid, total numeric, rfc_emisor text, rfc_receptor text,
  emision_propia boolean, ya_verificado boolean, tiene_xml boolean, xml_origen text
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  return query
  with candidatos as (
    select c.tenant_id, c.cfdi_uuid, min(c.desde) as desde, bool_or(c.urge) as urge
      from (
        select g.tenant_id, g.cfdi_uuid, g.created_at as desde, (g.xml_verificado is not true) as urge
          from gasto g
         where g.cfdi_uuid is not null and (g.estado_sat is null or g.estado_sat = 'pendiente')
           and not exists (select 1 from liquidacion l where l.viaje_id = g.viaje_id and l.revision <> 'rechazada')
           and (nullif(btrim(coalesce(g.rfc_emisor, '')), '') is not null
                or exists (select 1 from cfdi_xml x where x.tenant_id = g.tenant_id and x.cfdi_uuid = g.cfdi_uuid))
           -- Lo que bajó del SAT ya está comprobado: verificado y sin estado es su forma normal.
           and (g.xml_verificado is not true
                or (exists (select 1 from cfdi_xml x where x.tenant_id = g.tenant_id and x.cfdi_uuid = g.cfdi_uuid and x.origen is distinct from 'sat')
                    and not exists (select 1 from sat_cfdi_descargado s where s.tenant_id = g.tenant_id and s.cfdi_uuid = g.cfdi_uuid)))
        union all
        select x.tenant_id, x.cfdi_uuid, x.created_at, false
          from cfdi_xml x
         where x.origen in ('oficina', 'correo', 'chofer') and x.confianza < 2
           and (x.estado_sat is null or x.estado_sat = 'pendiente')
           and x.descartado_en is null and x.created_at > now() - interval '60 days'
      ) c
     group by c.tenant_id, c.cfdi_uuid
  ), atendidas as (
    select r.tenant_id, max(r.ultimo_en) as ultima from cfdi_reconsulta r group by r.tenant_id
  ), debidos as (
    select c.tenant_id, c.cfdi_uuid, a.ultima,
           row_number() over (partition by c.tenant_id order by c.urge desc, coalesce(r.proximo_en, c.desde), c.cfdi_uuid) as turno
      from candidatos c
      left join cfdi_reconsulta r on r.tenant_id = c.tenant_id and r.cfdi_uuid = c.cfdi_uuid
      left join atendidas a on a.tenant_id = c.tenant_id
     where r.tenant_id is null or (r.estado <> 'agotado' and r.proximo_en <= now())
  ), elegidos as (
    select d.tenant_id, d.cfdi_uuid from debidos d
     order by d.turno, d.ultima nulls first, d.tenant_id
     limit least(greatest(coalesce(p_limite, 0), 0), 200)
  ), tomados as (
    insert into cfdi_reconsulta as q (tenant_id, cfdi_uuid, intentos, proximo_en)
    select e.tenant_id, e.cfdi_uuid, 1, now() + make_interval(secs => greatest(coalesce(p_arriendo_seg, 0), 30))
      from elegidos e order by e.tenant_id, e.cfdi_uuid
    on conflict on constraint cfdi_reconsulta_pkey do update
       set intentos   = case when q.estado = 'resuelto' then 1 else q.intentos + 1 end,
           primero_en = case when q.estado = 'resuelto' then now() else q.primero_en end,
           ultimo_en  = now(),
           proximo_en = excluded.proximo_en,
           estado     = 'espera'
     -- Otra pasada pudo tomarlo mientras esta esperaba el candado.
     where q.estado <> 'agotado' and q.proximo_en <= now()
    returning q.tenant_id, q.cfdi_uuid, q.intentos, q.primero_en
  )
  select t.tenant_id, t.cfdi_uuid, t.intentos, t.primero_en,
         coalesce(d.gastos, 0), coalesce(d.abiertos, 0), d.gasto_id, d.viaje_id, d.total, d.rfc_emisor, d.rfc_receptor,
         coalesce(d.emision_propia, false), coalesce(d.ya_verificado, false), (x.id is not null), x.origen
    from tomados t
    left join cfdi_xml x on x.tenant_id = t.tenant_id and x.cfdi_uuid = t.cfdi_uuid
    left join lateral (
      select count(*)::integer as gastos,
             (count(*) filter (where z.abierto))::integer as abiertos,
             (array_agg(z.id order by z.id) filter (where z.abierto))[1] as gasto_id,
             (array_agg(z.viaje_id order by z.id) filter (where z.abierto))[1] as viaje_id,
             sum(z.monto) as total,
             case when count(distinct z.re) = 1 then max(z.re) end as rfc_emisor,
             case when count(distinct z.rr) = 1 then max(z.rr) end as rfc_receptor,
             bool_or(z.cfdi_emision_propia is true) as emision_propia,
             bool_or(z.xml_verificado is true) as ya_verificado
        from (
          select g.*, nullif(upper(btrim(coalesce(g.rfc_emisor, ''))), '') as re, nullif(upper(btrim(coalesce(g.rfc_receptor, ''))), '') as rr,
                 not exists (select 1 from liquidacion l where l.viaje_id = g.viaje_id and l.revision <> 'rechazada') as abierto
            from gasto g where g.tenant_id = t.tenant_id and g.cfdi_uuid = t.cfdi_uuid
        ) z
    ) d on true;
end;
$$;
comment on function public.reclamar_cfdi_por_confirmar(integer, integer) is
  '1065: aparta hasta p_limite folios fiscales sin veredicto del SAT, por turnos entre flotas, y devuelve lo necesario para preguntar por ellos. Excluye los gastos de viajes ya liquidados. Solo service_role.';
revoke all on function public.reclamar_cfdi_por_confirmar(integer, integer) from public, anon, authenticated;
grant execute on function public.reclamar_cfdi_por_confirmar(integer, integer) to service_role;

-- Escribe lo que contestó el SAT en los gastos con ese folio, MENOS los de viajes ya liquidados: su papel ya salió y sus
-- cifras no se mueven (se cuentan aparte). El candado del viaje serializa contra el cierre, como en gasto_no_tras_liquidar.
create or replace function public.cfdi_aplicar_veredicto(
  p_tenant uuid, p_cfdi_uuid text, p_estado text, p_efos boolean default null, p_efos_revisar boolean default null,
  p_rfc_receptor text default null, p_xml_verificado boolean default null
) returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_uuid     text := lower(btrim(p_cfdi_uuid));
  v_tocados  integer := 0;
  v_trabados integer := 0;
begin
  if p_estado is null or p_estado not in ('vigente', 'cancelado', 'no_encontrado') then
    raise exception 'veredicto no aplicable: %', p_estado using errcode = '22023';
  end if;
  perform 1 from viaje v
    where v.id in (select g.viaje_id from gasto g where g.tenant_id = p_tenant and g.cfdi_uuid = v_uuid)
    order by v.id for update;

  select count(*) into v_trabados from gasto g
   where g.tenant_id = p_tenant and g.cfdi_uuid = v_uuid
     and exists (select 1 from liquidacion l where l.viaje_id = g.viaje_id and l.revision <> 'rechazada');

  update gasto g
     set estado_sat     = p_estado,
         efos           = coalesce(p_efos, g.efos),
         efos_revisar   = coalesce(p_efos_revisar, g.efos_revisar),
         rfc_receptor   = coalesce(nullif(btrim(coalesce(g.rfc_receptor, '')), ''), p_rfc_receptor),
         xml_verificado = case when p_xml_verificado is true then true else g.xml_verificado end
   where g.tenant_id = p_tenant and g.cfdi_uuid = v_uuid
     and not exists (select 1 from liquidacion l where l.viaje_id = g.viaje_id and l.revision <> 'rechazada')
     and case p_estado
           when 'cancelado' then g.estado_sat is distinct from 'cancelado'
           when 'vigente' then g.xml_verificado is not true or g.estado_sat is null or g.estado_sat in ('pendiente', 'no_encontrado')
           else g.estado_sat is null or g.estado_sat = 'pendiente' end;
  get diagnostics v_tocados = row_count;

  update cfdi_xml x set estado_sat = p_estado
   where x.tenant_id = p_tenant and x.cfdi_uuid = v_uuid and x.origen is distinct from 'sat'
     and (x.estado_sat is null or x.estado_sat = 'pendiente');
  return jsonb_build_object('gastos', v_tocados, 'liquidados', v_trabados);
end;
$$;
comment on function public.cfdi_aplicar_veredicto(uuid, text, text, boolean, boolean, text, boolean) is
  '1065: escribe el veredicto del SAT en los gastos con ese folio que siguen sin liquidar y en el XML guardado. Nunca toca montos ni gastos de viajes ya liquidados (los cuenta). Solo service_role.';
revoke all on function public.cfdi_aplicar_veredicto(uuid, text, text, boolean, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.cfdi_aplicar_veredicto(uuid, text, text, boolean, boolean, text, boolean) to service_role;

-- El aviso de la oficina: comprobantes de viajes sin liquidar que el SAT canceló o no reconoce, o que no contestó en el plazo.
create or replace function public.cfdi_por_atender(p_tenant uuid)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with malos as (
    select g.id, g.viaje_id
      from gasto g
      left join cfdi_reconsulta r on r.tenant_id = g.tenant_id and r.cfdi_uuid = g.cfdi_uuid and r.estado = 'agotado'
     where g.tenant_id = p_tenant and g.cfdi_uuid is not null and (g.estado_sat is null or g.estado_sat <> 'vigente')
       and (g.estado_sat in ('cancelado', 'no_encontrado') or r.cfdi_uuid is not null)
       and not exists (select 1 from liquidacion l where l.viaje_id = g.viaje_id and l.revision <> 'rechazada')
  )
  select jsonb_build_object(
    'n', (select count(*) from malos),
    'viajes', coalesce((select jsonb_agg(f.folio order by f.folio) from (
        select distinct v.folio from malos m join viaje v on v.id = m.viaje_id where v.folio is not null order by v.folio limit 5) f), '[]'::jsonb));
$$;
comment on function public.cfdi_por_atender(uuid) is
  '1065: cuántos comprobantes de viajes sin liquidar tienen un CFDI cancelado, no reconocido o sin respuesta del SAT en el plazo, y hasta cinco folios de viaje. Solo service_role.';
revoke all on function public.cfdi_por_atender(uuid) from public, anon, authenticated;
grant execute on function public.cfdi_por_atender(uuid) to service_role;

commit;
