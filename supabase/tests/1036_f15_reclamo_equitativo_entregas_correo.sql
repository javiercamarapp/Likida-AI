\set ON_ERROR_STOP on
-- 1036 — F15 (escaneo Claude Security, 2-dic-2026): reclamo EQUITATIVO de la cola de entregas por correo.
-- Contra Postgres real. Prueba lo que solo la base garantiza:
--   (a) con una flota que inunda la cola con filas más viejas, el reclamo equitativo SÍ toma las de las demás flotas
--       (control: el reclamo por antigüedad de la 0787 las deja sin turno con los mismos datos);
--   (b) dentro de cada flota se respeta la antigüedad; el turno se reparte «primero la más vieja de cada flota»;
--   (c) con una sola flota con filas listas el orden y el resultado son los del reclamo de la 0787 (no desperdicia capacidad);
--   (d) la capacidad que una flota con poco no usa la aprovechan las demás;
--   (e) lo no listo (futuro, lease vigente, terminales) no se reclama; el lease vencido sí, y cuenta en el reparto;
--   (f) dos reclamos consecutivos nunca devuelven la misma fila; el límite se respeta; el lease y updated_at quedan puestos;
--   (g) argumentos inválidos se rechazan;
--   (h) solo service_role ejecuta la función (security definer, search_path vacío), y la de la 0787 sigue igual.
-- Datos sintéticos (sin personas ni empresas reales).
begin;

insert into public.tenant (id, nombre) values
  ('10360000-0000-4000-8000-0000000000a1', 'Flota A 1036 (inunda)'),
  ('10360000-0000-4000-8000-0000000000b1', 'Flota B 1036'),
  ('10360000-0000-4000-8000-0000000000c1', 'Flota C 1036');

insert into public.operador (id, tenant_id, nombre, telefono) values
  ('10360000-0000-4000-8000-0000000000a2', '10360000-0000-4000-8000-0000000000a1', 'Operador A', '5215500001036'),
  ('10360000-0000-4000-8000-0000000000b2', '10360000-0000-4000-8000-0000000000b1', 'Operador B', '5215500002036'),
  ('10360000-0000-4000-8000-0000000000c2', '10360000-0000-4000-8000-0000000000c1', 'Operador C', '5215500003036');

set local role service_role;

insert into public.liquidacion_externa
  (id, tenant_id, clave_externa, huella, operador_id, periodo_desde, periodo_hasta, conceptos, total, moneda, pdf_origen, estado, acuse_tipo, created_at)
values
  ('10360000-0000-4000-8000-0000000000d1', '10360000-0000-4000-8000-0000000000a1', 'R1', repeat('a',64), '10360000-0000-4000-8000-0000000000a2', '2026-09-01','2026-09-07',
    '[{"descripcion":"x","tipo":"percepcion","monto":1}]'::jsonb, 1, 'MXN', 'generado', 'pendiente', null, now()),
  ('10360000-0000-4000-8000-0000000000d2', '10360000-0000-4000-8000-0000000000b1', 'R1', repeat('b',64), '10360000-0000-4000-8000-0000000000b2', '2026-09-01','2026-09-07',
    '[{"descripcion":"x","tipo":"percepcion","monto":1}]'::jsonb, 1, 'MXN', 'generado', 'pendiente', null, now()),
  ('10360000-0000-4000-8000-0000000000d3', '10360000-0000-4000-8000-0000000000c1', 'R1', repeat('c',64), '10360000-0000-4000-8000-0000000000c2', '2026-09-01','2026-09-07',
    '[{"descripcion":"x","tipo":"percepcion","monto":1}]'::jsonb, 1, 'MXN', 'generado', 'pendiente', null, now());

do $$
declare
  A  constant uuid := '10360000-0000-4000-8000-0000000000a1';
  B  constant uuid := '10360000-0000-4000-8000-0000000000b1';
  C  constant uuid := '10360000-0000-4000-8000-0000000000c1';
  LA constant uuid := '10360000-0000-4000-8000-0000000000d1';
  LB constant uuid := '10360000-0000-4000-8000-0000000000d2';
  LC constant uuid := '10360000-0000-4000-8000-0000000000d3';
  T0 constant timestamptz := '2026-10-01 12:00:00+00';
  v_falla boolean; n int; na int; nb int; nc int;
  v_correos text[];
  v_ids uuid[];
  r1 public.liquidacion_entrega_correo;
  tok1 uuid;
begin
  -- ── Escenario 1: la flota A inunda la cola con 12 filas MÁS VIEJAS que las de B (2) y C (1) ───────────────────────────────────────────
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en)
    select A, LA, 'operador', 'a' || lpad(g::text, 2, '0') || '@ejemplo.test', T0 - interval '10 hours' + g * interval '1 minute'
    from generate_series(1, 12) g;
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en) values
    (B, LB, 'operador', 'b1@ejemplo.test', T0 - interval '1 hour'),
    (B, LB, 'coordinador', 'b2@ejemplo.test', T0 - interval '50 minutes'),
    (C, LC, 'operador', 'c1@ejemplo.test', T0 - interval '30 minutes');

  -- Control: el reclamo por antigüedad de la 0787 llena el tope con A y deja a B y C sin turno (así de adversarios son los datos).
  select count(*) filter (where tenant_id = A), count(*) filter (where tenant_id = B), count(*) filter (where tenant_id = C)
    into na, nb, nc from public.reclamar_entregas_correo(6, T0, 120);
  if na <> 6 or nb <> 0 or nc <> 0 then
    raise exception 'FALLO control: el reclamo por antigüedad de la 0787 debía dar 6/0/0 y dio %/%/% (los datos ya no demuestran el hueco)', na, nb, nc;
  end if;
  -- Se devuelven a la cola para repetir con el reclamo equitativo.
  update public.liquidacion_entrega_correo set estado = 'pendiente', claim_token = null, claim_expira_en = null;

  -- (a) Reclamo equitativo: A pone su parte, pero B y C también tienen turno.
  select array_agg(x.correo order by x.correo), count(*) filter (where x.tenant_id = A), count(*) filter (where x.tenant_id = B), count(*) filter (where x.tenant_id = C)
    into v_correos, na, nb, nc from public.reclamar_entregas_correo_equitativo(6, T0, 120) x;
  if nb <> 2 or nc <> 1 or na <> 3 then
    raise exception 'FALLO a1: con tope 6 se esperaba 3 de A, 2 de B y 1 de C y hubo %/%/%', na, nb, nc;
  end if;
  -- (b) Dentro de A, las tres más antiguas; y B y C completas (sus filas más viejas y nuevas).
  if v_correos <> array['a01@ejemplo.test', 'a02@ejemplo.test', 'a03@ejemplo.test', 'b1@ejemplo.test', 'b2@ejemplo.test', 'c1@ejemplo.test'] then
    raise exception 'FALLO b1: las filas reclamadas no son las esperadas (%)', v_correos;
  end if;
  -- Quedan en `enviando` con token y lease; lo demás sigue `pendiente`.
  select count(*) into n from public.liquidacion_entrega_correo
    where estado = 'enviando' and claim_token is not null and claim_expira_en = T0 + interval '120 seconds' and updated_at = T0;
  if n <> 6 then raise exception 'FALLO a2: las 6 reclamadas no quedaron enviando con lease (%)', n; end if;
  select count(*) into n from public.liquidacion_entrega_correo where estado = 'pendiente' and claim_token is null and tenant_id = A;
  if n <> 9 then raise exception 'FALLO a3: de las 12 de A debían quedar 9 pendientes y hay %', n; end if;

  -- (f) Reclamo consecutivo: jamás repite las ya tomadas; el límite se respeta; sigue el turno por antigüedad dentro de A.
  select array_agg(x.correo order by x.correo) into v_correos from public.reclamar_entregas_correo_equitativo(4, T0, 120) x;
  if v_correos <> array['a04@ejemplo.test', 'a05@ejemplo.test', 'a06@ejemplo.test', 'a07@ejemplo.test'] then
    raise exception 'FALLO f1: el segundo reclamo (tope 4) no tomó las siguientes de A por antigüedad (%)', v_correos;
  end if;
  select count(*) into n from public.reclamar_entregas_correo_equitativo(100, T0, 120);
  if n <> 5 then raise exception 'FALLO f2: el tercer reclamo debía llevarse las 5 que faltaban y devolvió %', n; end if;
  select count(*) into n from public.reclamar_entregas_correo_equitativo(100, T0, 120);
  if n <> 0 then raise exception 'FALLO f3: con la cola vacía se reclamaron % filas', n; end if;

  -- ── Escenario 2 (c): una sola flota con filas listas ⇒ mismo orden que la 0787 ────────────────────────────────────────────────────────
  delete from public.liquidacion_entrega_correo;
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en)
    select A, LA, 'operador', 'a' || lpad(g::text, 2, '0') || '@ejemplo.test', T0 - interval '10 hours' + g * interval '1 minute'
    from generate_series(1, 12) g;
  -- B y C tienen filas, pero FUTURAS: no cuentan.
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en) values
    (B, LB, 'operador', 'b1@ejemplo.test', T0 + interval '1 hour'),
    (C, LC, 'operador', 'c1@ejemplo.test', T0 + interval '2 hours');
  select array_agg(x.correo order by x.correo) into v_correos from public.reclamar_entregas_correo_equitativo(5, T0, 120) x;
  if v_correos <> array['a01@ejemplo.test', 'a02@ejemplo.test', 'a03@ejemplo.test', 'a04@ejemplo.test', 'a05@ejemplo.test'] then
    raise exception 'FALLO c1: con una sola flota lista el reclamo debía tomar las 5 más antiguas (%)', v_correos;
  end if;
  select count(*) into n from public.liquidacion_entrega_correo where tenant_id in (B, C) and estado <> 'pendiente';
  if n <> 0 then raise exception 'FALLO c2: se reclamaron filas futuras de otras flotas'; end if;

  -- ── Escenario 3 (d): lo que B no usa lo aprovechan A y C ────────────────────────────────────────────────────────────────────────────
  delete from public.liquidacion_entrega_correo;
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en)
    select A, LA, 'operador', 'a' || lpad(g::text, 2, '0') || '@ejemplo.test', T0 - interval '10 hours' + g * interval '1 minute'
    from generate_series(1, 10) g;
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en)
    select C, LC, 'operador', 'c' || lpad(g::text, 2, '0') || '@ejemplo.test', T0 - interval '9 hours' + g * interval '1 minute'
    from generate_series(1, 10) g;
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en) values
    (B, LB, 'operador', 'b1@ejemplo.test', T0 - interval '1 hour');
  select count(*) filter (where x.tenant_id = A), count(*) filter (where x.tenant_id = B), count(*) filter (where x.tenant_id = C)
    into na, nb, nc from public.reclamar_entregas_correo_equitativo(9, T0, 120) x;
  -- Turnos: 1 → a01, c01, b1 (3 filas); 2 → a02, c02; 3 → a03, c03; 4 → a04, c04 (9 en total: 4 + 1 + 4).
  if nb <> 1 or na <> 4 or nc <> 4 then
    raise exception 'FALLO d1: con tope 9 se esperaba 4/1/4 (A/B/C) y hubo %/%/%', na, nb, nc;
  end if;

  -- ── Escenario 4 (e): estados y leases ───────────────────────────────────────────────────────────────────────────────────────────────
  delete from public.liquidacion_entrega_correo;
  insert into public.liquidacion_entrega_correo (id, tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en, estado, claim_token, claim_expira_en) values
    -- A: tres con lease VENCIDO (cuentan, y son las más viejas) …
    ('10360000-0000-4000-8000-00000000e001', A, LA, 'operador', 'a01@ejemplo.test', T0 - interval '5 hours', 'enviando', gen_random_uuid(), T0 - interval '1 minute'),
    ('10360000-0000-4000-8000-00000000e002', A, LA, 'operador', 'a02@ejemplo.test', T0 - interval '4 hours', 'enviando', gen_random_uuid(), T0 - interval '1 minute'),
    ('10360000-0000-4000-8000-00000000e003', A, LA, 'operador', 'a03@ejemplo.test', T0 - interval '3 hours', 'enviando', gen_random_uuid(), T0 - interval '1 minute'),
    -- … una con lease VIGENTE (no), una futura (no) y tres terminales (no).
    ('10360000-0000-4000-8000-00000000e004', A, LA, 'operador', 'a04@ejemplo.test', T0 - interval '6 hours', 'enviando', gen_random_uuid(), T0 + interval '5 minutes'),
    ('10360000-0000-4000-8000-00000000e005', A, LA, 'operador', 'a05@ejemplo.test', T0 + interval '1 hour', 'pendiente', null, null);
  insert into public.liquidacion_entrega_correo (tenant_id, liquidacion_externa_id, rol, correo, estado, proximo_intento_en) values
    (A, LA, 'rh', 'ent@ejemplo.test', 'entregada', T0 - interval '9 hours'),
    (A, LA, 'rh', 'reb@ejemplo.test', 'rebotada',  T0 - interval '9 hours'),
    (A, LA, 'rh', 'omi@ejemplo.test', 'omitida',   T0 - interval '9 hours');
  -- B: una sola, más NUEVA que las de A.
  insert into public.liquidacion_entrega_correo (id, tenant_id, liquidacion_externa_id, rol, correo, proximo_intento_en) values
    ('10360000-0000-4000-8000-00000000e006', B, LB, 'operador', 'b1@ejemplo.test', T0 - interval '1 minute');
  select claim_token into tok1 from public.liquidacion_entrega_correo where id = '10360000-0000-4000-8000-00000000e001';
  -- Con tope 2: turno 1 de A (a01, la más vieja con lease vencido) y turno 1 de B; a02 y a03 esperan su turno.
  select array_agg(x.correo order by x.correo) into v_correos from public.reclamar_entregas_correo_equitativo(2, T0, 300) x;
  if v_correos <> array['a01@ejemplo.test', 'b1@ejemplo.test'] then
    raise exception 'FALLO e1: el lease vencido de A cuenta en el reparto y B tiene su turno (%)', v_correos;
  end if;
  select * into r1 from public.liquidacion_entrega_correo where id = '10360000-0000-4000-8000-00000000e001';
  if r1.claim_token = tok1 then raise exception 'FALLO e2: el token no cambió al re-reclamar un lease vencido'; end if;
  if r1.estado <> 'enviando' or r1.claim_expira_en <> T0 + interval '300 seconds' or r1.updated_at <> T0 then
    raise exception 'FALLO e3: lease mal renovado (%, %, %)', r1.estado, r1.claim_expira_en, r1.updated_at;
  end if;
  -- El resto: solo las dos de A con lease vencido; no el lease vigente (a04), ni la futura (a05), ni lo terminal.
  select array_agg(x.correo order by x.correo) into v_correos from public.reclamar_entregas_correo_equitativo(50, T0, 120) x;
  if v_correos <> array['a02@ejemplo.test', 'a03@ejemplo.test'] then
    raise exception 'FALLO e4: el reclamo tomó lo que no estaba listo o dejó lo que sí (%)', v_correos;
  end if;
  select count(*) into n from public.liquidacion_entrega_correo where estado in ('entregada', 'rebotada', 'omitida');
  if n <> 3 then raise exception 'FALLO e5: se tocaron filas terminales'; end if;
  select estado into r1.estado from public.liquidacion_entrega_correo where correo = 'a05@ejemplo.test';
  if r1.estado <> 'pendiente' then raise exception 'FALLO e6: se reclamó una entrega futura'; end if;
  -- Un segundo antes de que venza el primer lease (T0 + 120 s) no hay nada listo; con el de a04 (T0 + 300 s) vencido, se reclama.
  select count(*) into n from public.reclamar_entregas_correo_equitativo(10, T0 + interval '119 seconds', 120);
  if n <> 0 then raise exception 'FALLO e7: se re-reclamó un lease vigente (%)', n; end if;
  select count(*) into n from public.reclamar_entregas_correo_equitativo(10, T0 + interval '301 seconds', 120) x where x.correo = 'a04@ejemplo.test';
  if n <> 1 then raise exception 'FALLO e8: el lease vencido de a04 no se re-reclamó (%)', n; end if;

  -- ── (g) Argumentos inválidos (los mismos que rechaza la 0787) ───────────────────────────────────────────────────────────────────────
  begin perform public.reclamar_entregas_correo_equitativo(0, T0, 120); v_falla := false; exception when others then v_falla := true; end;
  if not v_falla then raise exception 'FALLO g1: limite 0 aceptado'; end if;
  begin perform public.reclamar_entregas_correo_equitativo(501, T0, 120); v_falla := false; exception when others then v_falla := true; end;
  if not v_falla then raise exception 'FALLO g2: limite 501 aceptado'; end if;
  begin perform public.reclamar_entregas_correo_equitativo(null, T0, 120); v_falla := false; exception when others then v_falla := true; end;
  if not v_falla then raise exception 'FALLO g3: limite nulo aceptado'; end if;
  begin perform public.reclamar_entregas_correo_equitativo(5, T0, 0); v_falla := false; exception when others then v_falla := true; end;
  if not v_falla then raise exception 'FALLO g4: lease 0 aceptado'; end if;
  begin perform public.reclamar_entregas_correo_equitativo(5, T0, 3601); v_falla := false; exception when others then v_falla := true; end;
  if not v_falla then raise exception 'FALLO g5: lease 3601 aceptado'; end if;
  begin perform public.reclamar_entregas_correo_equitativo(5, null, 120); v_falla := false; exception when others then v_falla := true; end;
  if not v_falla then raise exception 'FALLO g6: ahora nulo aceptado'; end if;
end $$;

-- ── (h) permisos de la función nueva y la 0787 intacta ──────────────────────────
do $$
begin
  if has_function_privilege('anon', 'public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer)', 'execute') then
    raise exception 'FALLO h1: anon o authenticated pueden ejecutar reclamar_entregas_correo_equitativo';
  end if;
  if not has_function_privilege('service_role', 'public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer)', 'execute') then
    raise exception 'FALLO h2: service_role no puede ejecutar reclamar_entregas_correo_equitativo';
  end if;
  -- security definer con search_path vacío.
  if not exists (
    select 1 from pg_proc p
    where p.oid = 'public.reclamar_entregas_correo_equitativo(integer, timestamptz, integer)'::regprocedure
      and p.prosecdef and 'search_path=""' = any (p.proconfig)
  ) then
    raise exception 'FALLO h3: reclamar_entregas_correo_equitativo no es security definer con search_path vacío';
  end if;
  -- Es una función APARTE (no una sobrecarga con valores por omisión, que rompería a PostgREST): hay exactamente una con ese nombre.
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'reclamar_entregas_correo_equitativo') <> 1 then
    raise exception 'FALLO h4: hay más de una función reclamar_entregas_correo_equitativo (sobrecarga)';
  end if;
  -- La de la 0787 sigue con su firma, sus permisos y su orden por antigüedad (nada la redefine).
  if (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'reclamar_entregas_correo') <> 1 then
    raise exception 'FALLO h5: la función de la 0787 cambió de firma o se duplicó';
  end if;
  if has_function_privilege('anon', 'public.reclamar_entregas_correo(integer, timestamptz, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.reclamar_entregas_correo(integer, timestamptz, integer)', 'execute')
     or not has_function_privilege('service_role', 'public.reclamar_entregas_correo(integer, timestamptz, integer)', 'execute') then
    raise exception 'FALLO h6: los permisos de reclamar_entregas_correo (0787) cambiaron';
  end if;
end $$;

-- ── authenticated no puede ejecutar el reclamo ──────────────────────────────────
reset role;
set local role authenticated;
do $$
declare v_falla boolean;
begin
  begin
    perform public.reclamar_entregas_correo_equitativo(1, now(), 120);
    v_falla := false;
  exception when insufficient_privilege then v_falla := true; end;
  if not v_falla then raise exception 'FALLO h7: authenticated pudo ejecutar el reclamo equitativo'; end if;
end $$;
reset role;

do $$ begin raise notice '1036: ok'; end $$;
rollback;
