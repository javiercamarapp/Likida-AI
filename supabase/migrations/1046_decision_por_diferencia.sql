-- REVERSA (se pierden las decisiones guardadas; la bitácora de auditoría las conserva):
--   drop function if exists public.decisiones_diferencia_periodo(uuid, timestamptz, timestamptz, bigint, integer);
--   drop function if exists public.decidir_diferencia(uuid, uuid, text, text, text, uuid, uuid);
--   drop function if exists public.leer_decisiones_diferencia(uuid, uuid);
--   drop function if exists public.diferencias_de_liquidacion(uuid, uuid);
--   drop function if exists public.descuento_de_diferencia(jsonb, text, boolean);
--   drop table if exists public.liquidacion_diferencia_decision;
--   drop function if exists public.liquidacion_diferencia_decision_solo_agregar();
-- APLICACION DOBLE: idempotente (create ... if not exists, create or replace, drop trigger if exists antes de crearlo).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1046 — Decidir cada diferencia del cuadre: la flota la absorbe, o se PROPONE para descuento.
--
-- Es un registro aparte. No recalcula ni toca `liquidacion`, sus totales, su firma (0299) ni el PDF. Una propuesta de descuento no
-- descuenta nada de la nómina: es para el contador (LFT 110-I, `normas/lft-110-111-263.yaml`).
--
--   · `liquidacion_diferencia_decision`: libro de solo agregar. Cada fila sella quién, cuándo, por qué, qué se decidió y la diferencia
--     tal como estaba, con su huella. Revertir es otra fila. Cuelga del VIAJE y no de la liquidación: reabrir el viaje borra la
--     liquidación (0159) y lo decidido tiene que sobrevivir.
--   · La HUELLA cubre la diferencia completa, el operador del viaje y si la demora le es imputable. Si el recálculo cambia la
--     diferencia, si el viaje pasa a otro operador o si se declara la demora ajena, la huella cambia y la decisión anterior deja de
--     aplicar: se muestra como tomada sobre un cálculo anterior. Una sola definición, aquí; la app no la calcula por su cuenta.
--   · `descuento_de_diferencia`: solo admiten propuesta el excedente sobre la política y el sobrante del anticipo, con monto a favor de
--     la empresa. Lo que tiene monto por razones fiscales no: que un gasto no sea deducible no autoriza descontarlo. Una copia ya salió
--     del total. Hospedaje y alimentación con demora no imputable al operador los paga el patrón (LFT 263-I).
--   · `decidir_diferencia`: única puerta de escritura. Candado del viaje y luego de la liquidación (mismo orden que la 0299), compara la
--     huella y la última decisión que vio la pantalla, y deja bitácora en la misma transacción.
--
-- Ninguna flota cambia al aplicarla: la tabla nace vacía. RLS sin políticas y solo service_role.
-- ═══════════════════════════════════════════════════════════════════════════

create table if not exists public.liquidacion_diferencia_decision (
  id              uuid primary key default gen_random_uuid(),
  n               bigint generated always as identity,
  tenant_id       uuid not null references public.tenant(id) on delete cascade,
  viaje_id        uuid not null,
  liquidacion_id  uuid not null,
  operador_id     uuid not null,
  huella          text not null,
  accion          text not null,
  motivo          text not null,
  tipo            text not null,
  monto           numeric(14,2) not null,
  diferencia      jsonb not null,
  previa_id       uuid,
  actor_id        uuid references public.app_user(id) on delete set null,
  actor_email     text not null,
  creado_en       timestamptz not null default now(),
  constraint liquidacion_diferencia_decision_n_unica unique (n),
  constraint liquidacion_diferencia_decision_viaje_fkey
    foreign key (viaje_id, tenant_id) references public.viaje (id, tenant_id),
  constraint liquidacion_diferencia_decision_accion_dominio check (accion in ('aprobar', 'descuento', 'revertir')),
  constraint liquidacion_diferencia_decision_huella_forma check (huella ~ '^[0-9a-f]{64}$'),
  constraint liquidacion_diferencia_decision_motivo_largo check (char_length(btrim(motivo)) between 1 and 500),
  constraint liquidacion_diferencia_decision_descuento_monto check (accion <> 'descuento' or monto > 0),
  constraint liquidacion_diferencia_decision_revertir_previa check (accion <> 'revertir' or previa_id is not null)
);
comment on table public.liquidacion_diferencia_decision is
  'Decisión de una persona sobre cada diferencia del cuadre (1046): absorber, proponer para descuento o revertir. Solo agregar. No modifica la liquidación ni descuenta nómina.';

-- Una sola decisión puede seguir a otra: dos envíos del mismo formulario no producen dos filas ni aunque se salten el candado.
create unique index if not exists liquidacion_diferencia_decision_sucesion_uidx
  on public.liquidacion_diferencia_decision (tenant_id, viaje_id, huella, (coalesce(previa_id, '00000000-0000-0000-0000-000000000000'::uuid)));
create index if not exists liquidacion_diferencia_decision_viaje_idx on public.liquidacion_diferencia_decision (viaje_id, tenant_id, n);
create index if not exists liquidacion_diferencia_decision_periodo_idx on public.liquidacion_diferencia_decision (tenant_id, n);
create index if not exists liquidacion_diferencia_decision_actor_idx on public.liquidacion_diferencia_decision (actor_id) where actor_id is not null;

alter table public.liquidacion_diferencia_decision enable row level security;
revoke all on table public.liquidacion_diferencia_decision from public, anon, authenticated;
grant select, insert, update, delete on table public.liquidacion_diferencia_decision to service_role;

-- Solo agregar (como la 1023). Se admite únicamente lo que hace la propia base: actor_id a NULL al dar de baja una cuenta, y el borrado
-- en cascada cuando la flota completa ya no existe (el freno de la 1019/1025 decide si puede borrarse).
create or replace function public.liquidacion_diferencia_decision_solo_agregar()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.tenant t where t.id = old.tenant_id) then
    return old;
  end if;
  if tg_op = 'UPDATE' and new.actor_id is null and (to_jsonb(new) - 'actor_id') = (to_jsonb(old) - 'actor_id') then
    return new;
  end if;
  raise exception using errcode = 'P1046',
    message = 'liquidacion_diferencia_decision es de solo agregar: una decisión no se reescribe ni se borra (1046)',
    hint = 'Para dejarla sin efecto se agrega una fila «revertir».';
end $$;
revoke all on function public.liquidacion_diferencia_decision_solo_agregar() from public, anon, authenticated;

drop trigger if exists liquidacion_diferencia_decision_solo_agregar on public.liquidacion_diferencia_decision;
create trigger liquidacion_diferencia_decision_solo_agregar
  before update or delete on public.liquidacion_diferencia_decision
  for each row execute function public.liquidacion_diferencia_decision_solo_agregar();
drop trigger if exists liquidacion_diferencia_decision_sin_truncate on public.liquidacion_diferencia_decision;
create trigger liquidacion_diferencia_decision_sin_truncate
  before truncate on public.liquidacion_diferencia_decision
  for each statement execute function public.liquidacion_diferencia_decision_solo_agregar();

-- ¿Esta diferencia admite proponerse para descuento? 'posible' o la razón por la que no. Lista positiva: un tipo nuevo no se admite solo.
create or replace function public.descuento_de_diferencia(p_dif jsonb, p_concepto text, p_demora_no_imputable boolean)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_dif -> 'monto') is distinct from 'number' or round((p_dif ->> 'monto')::numeric, 2) = 0 then 'sin_monto'
    when (p_dif ->> 'monto')::numeric < 0 then 'a_favor_operador'
    when p_dif ->> 'tipo' = 'anticipo' then 'posible'
    when p_dif ->> 'tipo' = 'sobre_politica' then
      case when coalesce(p_demora_no_imputable, false)
                and coalesce(p_dif ->> 'concepto', p_concepto, 'viaticos') in ('hospedaje', 'alimentacion', 'viaticos')
           then 'obligacion_patron' else 'posible' end
    when p_dif ->> 'tipo' = 'duplicado' then 'ya_excluido'
    else 'solo_fiscal'
  end;
$$;
revoke all on function public.descuento_de_diferencia(jsonb, text, boolean) from public, anon, authenticated;
grant execute on function public.descuento_de_diferencia(jsonb, text, boolean) to service_role;

-- Las diferencias de HOY de una liquidación, con su huella. Dos diferencias idénticas se distinguen por su orden entre iguales.
create or replace function public.diferencias_de_liquidacion(p_tenant uuid, p_liquidacion uuid)
returns table (indice integer, diferencia jsonb, huella text, descuento text, viaje_id uuid, operador_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select (e.pos - 1)::integer,
         e.dif,
         encode(sha256(convert_to(jsonb_build_object(
           'v', 1, 'diferencia', e.dif, 'operador', v.operador_id, 'demora_no_imputable', coalesce(v.demora_no_imputable, false),
           'repeticion', row_number() over (partition by e.dif order by e.pos))::text, 'UTF8')), 'hex'),
         public.descuento_de_diferencia(e.dif, g.concepto, v.demora_no_imputable),
         v.id, v.operador_id
    from public.liquidacion l
    join public.viaje v on v.id = l.viaje_id and v.tenant_id = l.tenant_id
    cross join lateral jsonb_array_elements(case when jsonb_typeof(l.diferencias) = 'array' then l.diferencias else '[]'::jsonb end)
      with ordinality as e(dif, pos)
    left join public.gasto g on g.id::text = e.dif ->> 'gastoId' and g.viaje_id = v.id and g.tenant_id = l.tenant_id
   where l.id = p_liquidacion and l.tenant_id = p_tenant
   order by e.pos;
$$;
revoke all on function public.diferencias_de_liquidacion(uuid, uuid) from public, anon, authenticated;
grant execute on function public.diferencias_de_liquidacion(uuid, uuid) to service_role;

-- Lo que pinta el detalle: las diferencias de hoy y TODO el historial de decisiones del viaje.
create or replace function public.leer_decisiones_diferencia(p_tenant uuid, p_liquidacion uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'decidible', v.estatus = 'liquidado' and l.revision <> 'rechazada',
    'diferencias', coalesce((
      select jsonb_agg(jsonb_build_object('indice', d.indice, 'tipo', d.diferencia ->> 'tipo', 'monto', d.diferencia -> 'monto',
                                          'huella', d.huella, 'descuento', d.descuento) order by d.indice)
        from public.diferencias_de_liquidacion(p_tenant, p_liquidacion) d), '[]'::jsonb),
    'decisiones', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'huella', x.huella, 'accion', x.accion, 'motivo', x.motivo, 'tipo', x.tipo,
                                          'monto', x.monto, 'nota', x.diferencia ->> 'nota', 'previa', x.previa_id,
                                          'quien', coalesce(nullif(btrim(u.nombre), ''), x.actor_email), 'en', x.creado_en) order by x.n)
        from public.liquidacion_diferencia_decision x
        left join public.app_user u on u.id = x.actor_id
       where x.tenant_id = p_tenant and x.viaje_id = v.id), '[]'::jsonb))
    from public.liquidacion l
    join public.viaje v on v.id = l.viaje_id and v.tenant_id = l.tenant_id
   where l.id = p_liquidacion and l.tenant_id = p_tenant;
$$;
revoke all on function public.leer_decisiones_diferencia(uuid, uuid) from public, anon, authenticated;
grant execute on function public.leer_decisiones_diferencia(uuid, uuid) to service_role;

-- La única escritura. Un rechazo de negocio se devuelve en `resultado`; datos incompletos o un actor sin permiso son error.
create or replace function public.decidir_diferencia(
  p_tenant uuid, p_liquidacion uuid, p_huella text, p_accion text, p_motivo text, p_actor uuid, p_previa uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_viaje    uuid;
  v_folio    text;
  v_estatus  text;
  v_revision text;
  v_email    text;
  v_motivo   text := btrim(coalesce(p_motivo, ''));
  v_dif      record;
  v_ultima   record;
  v_id       uuid;
begin
  if p_tenant is null or p_liquidacion is null or p_actor is null or coalesce(p_huella, '') !~ '^[0-9a-f]{64}$'
     or p_accion is null or p_accion not in ('aprobar', 'descuento', 'revertir') or char_length(v_motivo) not between 1 and 500 then
    raise exception 'decidir_diferencia: faltan flota, liquidación, diferencia, decisión, quién o motivo' using errcode = '22023';
  end if;
  -- Mismos roles que `puedeFirmarLiquidacion` (revision.ts); el servidor ya lo comprobó, la base no se fía.
  select u.email into v_email from public.app_user u
   where u.id = p_actor and u.activo and (u.rol = 'superadmin' or (u.tenant_id = p_tenant and u.rol in ('flota_admin', 'contador')));
  if v_email is null then
    raise exception 'decidir_diferencia: esa cuenta no decide el dinero de esta flota' using errcode = '42501';
  end if;

  select v.id, v.folio, v.estatus into v_viaje, v_folio, v_estatus
    from public.viaje v join public.liquidacion l on l.viaje_id = v.id
   where l.id = p_liquidacion and l.tenant_id = p_tenant and v.tenant_id = p_tenant
   for update of v;
  if v_viaje is null then return jsonb_build_object('resultado', 'no_encontrada'); end if;
  select l.revision into v_revision from public.liquidacion l where l.id = p_liquidacion and l.tenant_id = p_tenant for update;
  if v_revision is null then return jsonb_build_object('resultado', 'no_encontrada'); end if;
  if v_estatus <> 'liquidado' or v_revision = 'rechazada' then return jsonb_build_object('resultado', 'no_vigente'); end if;

  select * into v_dif from public.diferencias_de_liquidacion(p_tenant, p_liquidacion) d where d.huella = p_huella;
  if not found then return jsonb_build_object('resultado', 'cambio'); end if;

  select x.id, x.accion into v_ultima from public.liquidacion_diferencia_decision x
   where x.tenant_id = p_tenant and x.viaje_id = v_viaje and x.huella = p_huella order by x.n desc limit 1;
  if v_ultima.id is distinct from p_previa then return jsonb_build_object('resultado', 'ya_decidida'); end if;
  if p_accion = 'revertir' then
    if v_ultima.id is null or v_ultima.accion = 'revertir' then return jsonb_build_object('resultado', 'nada_que_revertir'); end if;
  elsif v_ultima.id is not null and v_ultima.accion <> 'revertir' then
    return jsonb_build_object('resultado', 'ya_decidida');
  end if;
  if p_accion = 'descuento' and v_dif.descuento <> 'posible' then
    return jsonb_build_object('resultado', 'descuento_no_procede', 'razon', v_dif.descuento);
  end if;

  insert into public.liquidacion_diferencia_decision
    (tenant_id, viaje_id, liquidacion_id, operador_id, huella, accion, motivo, tipo, monto, diferencia, previa_id, actor_id, actor_email)
  values (p_tenant, v_viaje, p_liquidacion, v_dif.operador_id, p_huella, p_accion, v_motivo, coalesce(v_dif.diferencia ->> 'tipo', ''),
          case when jsonb_typeof(v_dif.diferencia -> 'monto') = 'number' then round((v_dif.diferencia ->> 'monto')::numeric, 2) else 0 end,
          v_dif.diferencia, p_previa, p_actor, v_email)
  returning id into v_id;

  insert into public.bitacora_auditoria (tenant_id, actor_id, actor_email, accion, entidad, entidad_id, detalle)
  values (p_tenant, p_actor, v_email,
          case p_accion when 'aprobar' then 'liquidacion.diferencia_aprobada' when 'descuento' then 'liquidacion.diferencia_propuesta_descuento'
                        else 'liquidacion.diferencia_revertida' end,
          'liquidacion', p_liquidacion::text,
          jsonb_build_object('viaje_id', v_viaje, 'folio', v_folio, 'decision_id', v_id, 'previa_id', p_previa, 'huella', p_huella,
                             'motivo', v_motivo, 'diferencia', v_dif.diferencia));

  return jsonb_build_object('resultado', 'guardada', 'id', v_id);
end $$;
revoke all on function public.decidir_diferencia(uuid, uuid, text, text, text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.decidir_diferencia(uuid, uuid, text, text, text, uuid, uuid) to service_role;

-- El archivo del contador: las decisiones tomadas en un periodo y si siguen en pie HOY. Cursor por `n`.
create or replace function public.decisiones_diferencia_periodo(
  p_tenant uuid, p_desde timestamptz, p_hasta timestamptz, p_despues bigint default 0, p_limite integer default 500
) returns table (
  n bigint, decidida_en timestamptz, folio text, operador text, accion text, tipo text, nota text, monto numeric, motivo text, decidio text,
  estado text, revertida_en timestamptz, revertida_por text, motivo_reversion text
)
language sql
stable
security definer
set search_path = ''
as $$
  select x.n, x.creado_en, v.folio, o.nombre, x.accion, x.tipo, x.diferencia ->> 'nota', x.monto, x.motivo, x.actor_email,
         case when r.id is not null then 'revertida'
              when l.id is null or v.estatus <> 'liquidado' or l.revision = 'rechazada' then 'viaje_reabierto'
              when exists (select 1 from public.diferencias_de_liquidacion(p_tenant, l.id) d where d.huella = x.huella) then 'vigente'
              else 'calculo_anterior' end,
         r.creado_en, r.actor_email, r.motivo
    from public.liquidacion_diferencia_decision x
    join public.viaje v on v.id = x.viaje_id and v.tenant_id = x.tenant_id
    left join public.operador o on o.id = x.operador_id and o.tenant_id = x.tenant_id
    left join public.liquidacion l on l.viaje_id = x.viaje_id and l.tenant_id = x.tenant_id
    left join public.liquidacion_diferencia_decision r on r.previa_id = x.id and r.tenant_id = x.tenant_id and r.viaje_id = x.viaje_id
                                                       and r.accion = 'revertir'
   where x.tenant_id = p_tenant and x.accion <> 'revertir' and x.creado_en >= p_desde and x.creado_en < p_hasta and x.n > coalesce(p_despues, 0)
   order by x.n
   limit least(greatest(coalesce(p_limite, 500), 1), 500);
$$;
revoke all on function public.decisiones_diferencia_periodo(uuid, timestamptz, timestamptz, bigint, integer) from public, anon, authenticated;
grant execute on function public.decisiones_diferencia_periodo(uuid, timestamptz, timestamptz, bigint, integer) to service_role;
