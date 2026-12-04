\set ON_ERROR_STOP on
-- 1035 — F34 (escaneo Claude Security, 2-dic-2026): LA CANCELACIÓN ARCO DE UNA CUENTA DE OFICINA REVOCA SUS LLAVES DE API.
--
-- Antes: `ejecutar_arco_cancelacion_cuenta` (0442/0849/0902) seudonimizaba la cuenta, la daba de baja y revocaba sus tokens MCP, pero no
-- tocaba `tenant_api_key`: una llave que esa cuenta emitió (una `dinero` que lee liquidaciones, una `ingesta_liquidaciones` que escribe
-- desgloses) seguía viva tras la cancelación, porque `resolverLlave` solo mira `revocada_en` y la vigencia, nunca a quien la creó.
-- Se demuestra, contra Postgres real y con datos sintéticos propios (rollback):
--   (a) cancelar a un dueño (habiendo otro) por la RPC de siempre revoca TODAS las llaves vivas que creó en esa flota, de cualquier área
--       (administracion, dinero, ingesta_liquidaciones), y la constancia (solicitud_arco.evidencia) cuenta cuántas;
--   (b) lo que NO es de esa cuenta no se toca: la llave de otro dueño de la misma flota, la de otra flota, la sin creador y, aunque el
--       dato fuera anómalo, una llave de OTRA flota con `creada_por` de esta cuenta (la función solo actúa dentro del tenant que recibe);
--       una llave que ya estaba revocada conserva su fecha original;
--   (c) una cancelación NEGADA no revoca nada: con el tenant equivocado, con el único dueño activo y con un superadmin (la sentencia
--       nueva va después de esos rechazos);
--   (d) cancelar a una cuenta sin llaves sigue funcionando (la constancia cuenta 0) y no toca las llaves de otros usuarios de la flota;
--   (e) idempotencia: la segunda ejecución se niega («ya estaba cerrada») y no mueve ninguna fecha;
--   (f) la función conserva sus atributos (invoker, search_path) y solo service_role la ejecuta.
-- Lo demás de la función (conversaciones, MCP, aislamiento, candado del último dueño) lo sigue probando 0442.
begin;

insert into public.tenant (id, nombre) values
  ('10350000-0000-4000-8000-0000000000a1', 'Flota A 1035'),
  ('10350000-0000-4000-8000-0000000000b1', 'Flota B 1035'),
  ('10350000-0000-4000-8000-0000000000c1', 'Flota C 1035');
insert into public.app_user (id, tenant_id, email, nombre, rol, telefono) values
  ('10350000-0000-4000-8000-000000001001', '10350000-0000-4000-8000-0000000000a1', 'dueno1-1035@test.invalid',  'Dueña Uno',      'flota_admin', '529999910351'),
  ('10350000-0000-4000-8000-000000001002', '10350000-0000-4000-8000-0000000000a1', 'dueno2-1035@test.invalid',  'Dueño Dos',      'flota_admin', '529999910352'),
  ('10350000-0000-4000-8000-000000001003', '10350000-0000-4000-8000-0000000000a1', 'conta-1035@test.invalid',   'Contador Tres',  'contador',    '529999910353'),
  ('10350000-0000-4000-8000-000000001004', '10350000-0000-4000-8000-0000000000b1', 'dueno-b-1035@test.invalid', 'Dueño B',        'flota_admin', '529999910354'),
  ('10350000-0000-4000-8000-000000001005', '10350000-0000-4000-8000-0000000000c1', 'dueno-c-1035@test.invalid', 'Dueño C (único)', 'flota_admin', '529999910355');
insert into public.app_user (id, tenant_id, email, nombre, rol) values
  ('10350000-0000-4000-8000-000000001006', '10350000-0000-4000-8000-0000000000a1', 'sa-1035@test.invalid', 'Super', 'superadmin');

-- Las llaves. El hash es de 64 hex (md5 || md5) y único por llave; el área recorre el dominio completo.
insert into public.tenant_api_key (id, tenant_id, nombre, prefijo, hash, area, creada_por, revocada_en) values
  -- de la cuenta que se cancela (dueña uno, flota A): tres vivas de áreas distintas y una que YA estaba revocada hace dos días
  ('10350000-0000-4000-8000-000000002001', '10350000-0000-4000-8000-0000000000a1', 'TMS propio',        'lk_live_1035a', md5('1035-1') || md5('1035-1x'), 'administracion',        '10350000-0000-4000-8000-000000001001', null),
  ('10350000-0000-4000-8000-000000002002', '10350000-0000-4000-8000-0000000000a1', 'Tablero de dinero', 'lk_live_1035b', md5('1035-2') || md5('1035-2x'), 'dinero',                '10350000-0000-4000-8000-000000001001', null),
  ('10350000-0000-4000-8000-000000002003', '10350000-0000-4000-8000-0000000000a1', 'Ingesta del TMS',   'lk_live_1035c', md5('1035-3') || md5('1035-3x'), 'ingesta_liquidaciones', '10350000-0000-4000-8000-000000001001', null),
  ('10350000-0000-4000-8000-000000002004', '10350000-0000-4000-8000-0000000000a1', 'Ya revocada',       'lk_live_1035d', md5('1035-4') || md5('1035-4x'), 'operacion',             '10350000-0000-4000-8000-000000001001', now() - interval '2 days'),
  -- que NO deben moverse: la de la otra dueña de la flota A, la de la flota B, una sin creador, y una anómala de la flota B con creador de A
  ('10350000-0000-4000-8000-000000002005', '10350000-0000-4000-8000-0000000000a1', 'De la otra dueña',  'lk_live_1035e', md5('1035-5') || md5('1035-5x'), 'administracion',        '10350000-0000-4000-8000-000000001002', null),
  ('10350000-0000-4000-8000-000000002006', '10350000-0000-4000-8000-0000000000b1', 'De otra flota',     'lk_live_1035f', md5('1035-6') || md5('1035-6x'), 'administracion',        '10350000-0000-4000-8000-000000001004', null),
  ('10350000-0000-4000-8000-000000002007', '10350000-0000-4000-8000-0000000000a1', 'Sin creador',       'lk_live_1035g', md5('1035-7') || md5('1035-7x'), 'operacion',             null,                                   null),
  ('10350000-0000-4000-8000-000000002008', '10350000-0000-4000-8000-0000000000b1', 'Anómala B con creador de A', 'lk_live_1035h', md5('1035-8') || md5('1035-8x'), 'operacion', '10350000-0000-4000-8000-000000001001', null),
  -- las de cuentas cuya cancelación se NEGARÁ: el único dueño de la flota C y el superadmin
  ('10350000-0000-4000-8000-000000002009', '10350000-0000-4000-8000-0000000000c1', 'Del único dueño',   'lk_live_1035i', md5('1035-9') || md5('1035-9x'), 'dinero',                '10350000-0000-4000-8000-000000001005', null),
  ('10350000-0000-4000-8000-00000000200a', '10350000-0000-4000-8000-0000000000a1', 'Del superadmin',    'lk_live_1035j', md5('1035-a') || md5('1035-ax'), 'administracion',        '10350000-0000-4000-8000-000000001006', null);

insert into public.solicitud_arco (id, tenant_id, operador_id, titular_user_id, titular_ref, tipo, vence_en, canal) values
  ('10350000-0000-4000-8000-000000003001', '10350000-0000-4000-8000-0000000000a1', null, '10350000-0000-4000-8000-000000001001', '529999910351', 'cancelacion', current_date + 20, 'whatsapp'),
  ('10350000-0000-4000-8000-000000003002', '10350000-0000-4000-8000-0000000000a1', null, '10350000-0000-4000-8000-000000001003', '529999910353', 'cancelacion', current_date + 20, 'whatsapp'),
  ('10350000-0000-4000-8000-000000003003', '10350000-0000-4000-8000-0000000000c1', null, '10350000-0000-4000-8000-000000001005', '529999910355', 'cancelacion', current_date + 20, 'whatsapp'),
  ('10350000-0000-4000-8000-000000003004', '10350000-0000-4000-8000-0000000000a1', null, '10350000-0000-4000-8000-000000001006', 'sa',           'cancelacion', current_date + 20, 'whatsapp');

set local role service_role;
do $$
declare r jsonb;
begin
  -- (c) con el tenant EQUIVOCADO la solicitud de la flota A no se ejecuta y no se revoca nada
  r := public.ejecutar_arco_cancelacion('10350000-0000-4000-8000-0000000000b1', '10350000-0000-4000-8000-000000003001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '1035: ejecutó la solicitud de otra flota'; end if;
  if exists (select 1 from public.tenant_api_key
              where id in ('10350000-0000-4000-8000-000000002001', '10350000-0000-4000-8000-000000002002', '10350000-0000-4000-8000-000000002003', '10350000-0000-4000-8000-000000002008')
                and revocada_en is not null) then
    raise exception '1035: una cancelación con el tenant equivocado revocó llaves';
  end if;

  -- (c) el ÚNICO dueño activo no se cancela, y su llave sigue viva
  r := public.ejecutar_arco_cancelacion('10350000-0000-4000-8000-0000000000c1', '10350000-0000-4000-8000-000000003003');
  if coalesce((r->>'ok')::boolean, false) then raise exception '1035: canceló al único dueño activo'; end if;
  if r->>'motivo' not like 'es el único dueño activo%' then raise exception '1035: motivo inesperado con único dueño: %', r; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002009') is not null then
    raise exception '1035: una cancelación negada (único dueño activo) revocó su llave';
  end if;

  -- (c) una cuenta de plataforma no se cancela por esta vía, y su llave sigue viva
  r := public.ejecutar_arco_cancelacion('10350000-0000-4000-8000-0000000000a1', '10350000-0000-4000-8000-000000003004');
  if coalesce((r->>'ok')::boolean, false) then raise exception '1035: canceló una cuenta de plataforma'; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-00000000200a') is not null then
    raise exception '1035: una cancelación negada (superadmin) revocó su llave';
  end if;

  -- (a) cancelar a la dueña uno (hay otra dueña activa) por la RPC de siempre
  r := public.ejecutar_arco_cancelacion('10350000-0000-4000-8000-0000000000a1', '10350000-0000-4000-8000-000000003001');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1035: no ejecutó la cancelación del dueño habiendo otro: %', r; end if;
  if exists (select 1 from public.tenant_api_key
              where id in ('10350000-0000-4000-8000-000000002001', '10350000-0000-4000-8000-000000002002', '10350000-0000-4000-8000-000000002003')
                and revocada_en is null) then
    raise exception '1035: sobrevivió una llave viva de la cuenta cancelada (administracion, dinero o ingesta_liquidaciones)';
  end if;
  if (r->'evidencia'->>'llaves_api_revocadas') is distinct from '3' then
    raise exception '1035: la respuesta no cuenta las 3 llaves revocadas: %', r;
  end if;
  if not exists (select 1 from public.solicitud_arco where id = '10350000-0000-4000-8000-000000003001' and estado = 'resuelta'
                  and evidencia->>'llaves_api_revocadas' = '3' and evidencia->>'titular' = 'cuenta_de_oficina') then
    raise exception '1035: la constancia no quedó resuelta con el conteo de llaves revocadas';
  end if;
  -- lo de siempre se conserva: la cuenta queda seudonimizada y dada de baja
  if not exists (select 1 from public.app_user where id = '10350000-0000-4000-8000-000000001001'
                  and nombre like 'Usuario %' and email like 'cancelado-%@arco.invalid' and telefono is null and not activo) then
    raise exception '1035: la cuenta cancelada no quedó seudonimizada y dada de baja';
  end if;

  -- (b) lo que NO es de esa cuenta no se tocó, y lo que ya estaba revocado conserva su fecha
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002004') is distinct from (now() - interval '2 days') then
    raise exception '1035: pisó la fecha de revocación de una llave que ya estaba revocada';
  end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002005') is not null then raise exception '1035: revocó la llave de OTRO dueño de la misma flota'; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002006') is not null then raise exception '1035: revocó la llave de otra flota'; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002007') is not null then raise exception '1035: revocó una llave sin creador'; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002008') is not null then raise exception '1035: revocó una llave de OTRA flota por su creada_por (la función debe actuar solo dentro del tenant que recibe)'; end if;

  -- (d) cancelar a una cuenta SIN llaves (el contador) por la función directa: sigue funcionando, cuenta 0 y no toca las de nadie más
  r := public.ejecutar_arco_cancelacion_cuenta('10350000-0000-4000-8000-0000000000a1', '10350000-0000-4000-8000-000000003002');
  if not coalesce((r->>'ok')::boolean, false) then raise exception '1035: no ejecutó la cancelación de una cuenta sin llaves: %', r; end if;
  if (r->'evidencia'->>'llaves_api_revocadas') is distinct from '0' then raise exception '1035: la constancia de una cuenta sin llaves no cuenta 0: %', r; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002005') is not null then
    raise exception '1035: cancelar a una cuenta sin llaves revocó la llave de la otra dueña';
  end if;

  -- (e) idempotencia: la segunda ejecución se niega y no mueve ninguna fecha
  r := public.ejecutar_arco_cancelacion('10350000-0000-4000-8000-0000000000a1', '10350000-0000-4000-8000-000000003001');
  if coalesce((r->>'ok')::boolean, false) then raise exception '1035: ejecutó dos veces la misma solicitud'; end if;
  if r->>'motivo' <> 'ya estaba cerrada' then raise exception '1035: motivo inesperado en la segunda corrida: %', r; end if;
  if (select revocada_en from public.tenant_api_key where id = '10350000-0000-4000-8000-000000002004') is distinct from (now() - interval '2 days') then
    raise exception '1035: la segunda corrida movió la fecha de una llave revocada';
  end if;
end $$;
reset role;

-- (f) atributos y permisos: la 1035 no cambia nada de eso
do $$
declare v_definer boolean; v_config text[];
begin
  select prosecdef, proconfig into v_definer, v_config
    from pg_proc where oid = 'public.ejecutar_arco_cancelacion_cuenta(uuid,uuid)'::regprocedure;
  if v_definer then raise exception '1035: la función pasó a security definer (la 0902 la dejó invoker y la 1035 no cambia atributos)'; end if;
  if not exists (select 1 from unnest(coalesce(v_config, '{}'::text[])) c where c like 'search_path=%public%extensions%pg_catalog%') then
    raise exception '1035: la función perdió su search_path: %', v_config;
  end if;
  if has_function_privilege('anon', 'public.ejecutar_arco_cancelacion_cuenta(uuid,uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.ejecutar_arco_cancelacion_cuenta(uuid,uuid)', 'execute') then
    raise exception '1035: RPC ejecutable por un rol no autorizado';
  end if;
  if not has_function_privilege('service_role', 'public.ejecutar_arco_cancelacion_cuenta(uuid,uuid)', 'execute') then
    raise exception '1035: service_role perdió el EXECUTE de la RPC';
  end if;
end $$;

rollback;
\echo '1035 OK'
