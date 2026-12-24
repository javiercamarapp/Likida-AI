-- ═══════════════════════════════════════════════════════════════════════════
-- 1061 — PROSPECTOS POR REVISAR Y CITAS POR CONFIRMAR (escaneo de seguridad 24-dic-2026: F68, F72, F77, F78, F81, F112, F113, F180).
--
-- 1) `prospecto.por_revisar` / `coincide_con`: un envío público repetido, o que llegó con el cupo diario lleno, se guarda como fila
--    propia, VISIBLE y marcada. A diferencia de `duplicado_de`, no la oculta; solo la deja fuera de la redacción automática hasta que
--    una persona la mueva de etapa.
-- 2) `prospecto.cita_por_confirmar`: una reserva de Cal.com cuyo único vínculo es el correo tecleado se anota aquí y no cambia la
--    etapa ni la reserva vigente. Al mover la ficha a «cita» una persona la confirma y el código liga la reserva.
-- 3) El barrido de Cal.com deja de enlazar por correo: solo por una reserva que ya es del prospecto.
-- 4) Las marcas de texto «DUPLICADO:» de `notas` (solo filas sin vendedor asignado) pasan a la columna `duplicado_de` cuando nombran un
--    prospecto visible; las que no, quedan visibles y por revisar. El texto de la nota no se toca.
--
-- Compatible con el código desplegado (columnas nulas y misma firma de función). No borra filas.
-- REVERSA: volver a crear la función de la 0327 y quitar las tres columnas.
-- APLICACIÓN DOBLE: idempotente.
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.prospecto add column if not exists por_revisar text;
alter table public.prospecto add column if not exists coincide_con uuid references public.prospecto(id) on delete set null;
alter table public.prospecto add column if not exists cita_por_confirmar jsonb;

alter table public.prospecto drop constraint if exists prospecto_por_revisar_dominio;
alter table public.prospecto add constraint prospecto_por_revisar_dominio
  check (por_revisar is null or por_revisar in ('repetido', 'empresa_repetida', 'sobre_cupo'));
alter table public.prospecto drop constraint if exists prospecto_cita_por_confirmar_objeto;
alter table public.prospecto add constraint prospecto_cita_por_confirmar_objeto
  check (cita_por_confirmar is null or jsonb_typeof(cita_por_confirmar) = 'object');

create index if not exists prospecto_por_revisar_idx on public.prospecto (created_at desc) where por_revisar is not null;
create index if not exists prospecto_coincide_con_idx on public.prospecto (coincide_con) where coincide_con is not null;
create index if not exists prospecto_calcom_aliases_idx on public.prospecto using gin (calcom_booking_aliases) where duplicado_de is null;

comment on column public.prospecto.por_revisar is
  'Por qué una persona debe revisar esta fila antes de que un agente la use (1061): repetido, empresa_repetida o sobre_cupo. La fila sigue visible; NULL = nada pendiente.';
comment on column public.prospecto.coincide_con is
  'El prospecto con el que coincide una fila por revisar (1061). No la oculta: eso solo lo hace duplicado_de.';
comment on column public.prospecto.cita_por_confirmar is
  'Reserva de Cal.com ligada solo por el correo tecleado (1061): {reserva, aliases, inicio, en}. No cambia la etapa hasta que una persona la confirma.';

-- ── Las marcas de texto pasan a la columna ─────────────────────────────────
do $$
declare
  f record;
  v_destino uuid;
begin
  for f in
    select p.id, p.notas
      from public.prospecto p
     where p.duplicado_de is null and p.por_revisar is null
       and p.vendedor_id is null and p.notas like '%DUPLICADO:%'
     order by p.created_at, p.id
  loop
    v_destino := null;
    begin
      v_destino := substring(f.notas from 'DUPLICADO:[^\n]*?([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})')::uuid;
    exception when others then v_destino := null;
    end;
    if v_destino is not null and v_destino <> f.id
       and exists (select 1 from public.prospecto d where d.id = v_destino and d.duplicado_de is null) then
      update public.prospecto set duplicado_de = v_destino where id = f.id;
    else
      update public.prospecto set por_revisar = 'repetido' where id = f.id;
    end if;
  end loop;
end $$;

-- ── El barrido de Cal.com, sin enlazar por correo ──────────────────────────
create or replace function public.reconciliar_eventos_calcom_pendientes(
  p_limite integer default 250
)
returns table(revisados integer, recuperados integer, restantes integer, elegibles integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v record;
  v_prospecto uuid;
  v_coincidencias integer;
  v_resultado text;
  v_revisados integer := 0;
  v_recuperados integer := 0;
begin
  if p_limite < 1 or p_limite > 1000 then
    raise exception 'límite Cal.com fuera de rango' using errcode='CR003';
  end if;

  -- Claim no bloqueante. La fila permanece lockeada hasta resolverla; otro
  -- barrido la salta y no repite la misma transición.
  for v in
    select ce.*
      from public.comercial_evento ce
     where ce.fuente='calcom'
       and ce.estado_proceso in ('esperando_vinculo','sin_prospecto','cuarentena')
       and ce.reintentar_despues <= clock_timestamp()
       and (
         ce.estado_proceso in ('sin_prospecto','esperando_vinculo')
         or ce.orden_original_en is null
         or ce.orden_original_en <= clock_timestamp() + interval '5 minutes'
       )
     order by ce.reintentar_despues, ce.creado_en, ce.id
     limit p_limite
     for update skip locked
  loop
    v_revisados := v_revisados + 1;
    v_prospecto := null;
    v_coincidencias := 0;

    -- Defensa adicional para datos heredados ya anonimizados por una versión
    -- anterior: nunca se invoca el aplicador con identidad incompleta ni se
    -- derriba el lote entero por una sola poison pill.
    if nullif(btrim(v.clave_idempotencia), '') is null
       or nullif(btrim(v.externo_id), '') is null
       or cardinality(v.externo_aliases) = 0 then
      update public.comercial_evento
         set estado_proceso='ignorado', procesado_en=clock_timestamp(),
             error='identidad_irrecuperable_anonimizada'
       where id=v.id;
      v_recuperados := v_recuperados + 1;
      continue;
    end if;

    if v.prospecto_id is not null and exists (
      select 1 from public.prospecto p
       where p.id=v.prospecto_id and p.duplicado_de is null
    ) then
      v_prospecto := v.prospecto_id;
      v_coincidencias := 1;
    else
      -- 1061: el correo lo teclea quien agenda, así que no enlaza. Solo enlaza una reserva que ya es de ese prospecto.
      select count(*), min(p.id::text)::uuid
        into v_coincidencias, v_prospecto
        from public.prospecto p
       where p.duplicado_de is null
         and p.calcom_booking_aliases && (v.externo_aliases || v.externo_anterior_aliases);
    end if;

    if v_coincidencias <> 1 then
      update public.comercial_evento
         set vinculo_error = case when v_coincidencias > 1 then 'reserva_ambigua'
                                  else coalesce(v.vinculo_error, 'sin_prospecto') end,
             error = case when v_coincidencias > 1 then 'reserva_ambigua'
                          else coalesce(v.vinculo_error, 'sin_prospecto') end,
             reintentos = least(reintentos + 1, 32767)::smallint,
             reintentar_despues = clock_timestamp() + interval '15 minutes'
       where id=v.id;
      continue;
    end if;

    select a.resultado into v_resultado
      from public.aplicar_evento_calcom_tx(
        v.clave_idempotencia, v.tipo, v.externo_id, v_prospecto, v.payload,
        v.orden_original_en, null, v.externo_aliases,
        v.externo_anterior_aliases, v.calcom_no_show,
        v.vinculo_correo, null
      ) a;
    if v_resultado in ('aplicado','ignorado','repetido') then
      v_recuperados := v_recuperados + 1;
    elsif v_resultado = 'esperando_vinculo' then
      update public.comercial_evento
         set reintentos=least(reintentos+1,32767)::smallint,
             reintentar_despues=clock_timestamp()+interval '15 minutes'
       where id=v.id;
    end if;
  end loop;

  select count(*)::integer into restantes
    from public.comercial_evento ce
   where ce.fuente='calcom'
     and ce.estado_proceso in ('esperando_vinculo','sin_prospecto','cuarentena');
  select count(*)::integer into elegibles
    from public.comercial_evento ce
   where ce.fuente='calcom'
     and ce.estado_proceso in ('esperando_vinculo','sin_prospecto','cuarentena')
     and ce.reintentar_despues <= clock_timestamp()
     and (
       ce.estado_proceso in ('sin_prospecto','esperando_vinculo')
       or ce.orden_original_en is null
       or ce.orden_original_en <= clock_timestamp() + interval '5 minutes'
     );
  revisados := v_revisados;
  recuperados := v_recuperados;
  return next;
end;
$$;

revoke all on function public.reconciliar_eventos_calcom_pendientes(integer)
  from public, anon, authenticated;
grant execute on function public.reconciliar_eventos_calcom_pendientes(integer)
  to service_role;

comment on function public.reconciliar_eventos_calcom_pendientes(integer) is
  'Barrido durable de eventos Cal.com sin vínculo (0327). Desde la 1061 enlaza solo por una reserva que ya es del prospecto, nunca por el correo tecleado.';
