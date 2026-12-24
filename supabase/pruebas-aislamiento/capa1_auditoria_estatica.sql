-- ═══════════════════════════════════════════════════════════════════════════
-- CAPA 1 · AUDITORÍA ESTÁTICA DEL ESQUEMA — AUTO-DESCUBRIENTE.
--
-- `supabase/verificaciones.sql` ya tiene 88 bloques que atacan el aislamiento
-- caso por caso (un tenant B intentando leer al A) y un bloque 18
-- ("AISLAMIENTO") que ya barre el catálogo buscando (a) tablas sin RLS y
-- (b) políticas literalmente `true`. Ese archivo NO SE TOCA desde aquí —vive
-- fuera de este archivo, y el runner de CI corre los dos.
--
-- Este archivo cubre los huecos que quedaban entre esos dos mecanismos, todos
-- con la misma forma: algo que solo se nota si alguien SE ACUERDA de escribir
-- un bloque a mano para la tabla/vista/función nueva. Aquí no hace falta
-- acordarse — se lee del catálogo en cada corrida:
--
--   1. VISTAS sin `security_invoker = true`. Es la regresión más cara que ha
--      tenido este repo (0054: `factura_saldo` sin `security_invoker` leía las
--      facturas de TODAS las flotas — bloque 33 de verificaciones.sql). Ese
--      bloque prueba la vista QUE YA EXISTE; esto prueba que NINGUNA vista,
--      presente o futura, se quede sin la marca. Hoy hay una sola vista en
--      `public` (`factura_saldo`) y ya la tiene — este bloque pasa en verde
--      hoy y se pone rojo el día que exista una segunda sin la opción.
--
--   2. Funciones SECURITY DEFINER ejecutables por `anon`, leídas de
--      `pg_proc` — NO de una lista escrita a mano. El bloque 18 de
--      verificaciones.sql ya hace este chequeo, pero contra un array fijo de
--      9 nombres (`try_lock_viaje`, `unlock_viaje`, …): una función nueva
--      (hoy hay 14 SECURITY DEFINER en `public`; sólo 9 están en esa lista)
--      no entra a esa comprobación aunque naciera abierta a `anon`. Aquí se
--      leen TODAS, y se exceptúan automáticamente las que las propias
--      políticas RLS usan como ayudante —`get_user_tenant_ids()` e
--      `is_superadmin()`, hoy referenciadas por 38 y 42 políticas
--      respectivamente— porque ÉSAS tienen que poder ejecutarse bajo
--      `anon`/`authenticated`: el motor de RLS las llama con el rol de quien
--      pregunta, y revocarlas rompería el aislamiento en vez de cerrarlo
--      (ver el comentario del propio bloque 18). La excepción se detecta
--      sola —una función nueva que otra política empiece a usar se exceptúa
--      sin tocar este archivo— buscando el nombre dentro de `pg_policies`.
--
--   3. Tablas con `tenant_id` que SÍ tienen alguna política, pero NINGUNA de
--      esas políticas menciona `tenant_id` en su expresión. El bloque 18 ya
--      atrapa la política que dice literalmente `true`; esto atrapa el caso
--      más silencioso — una política que sí filtra por ALGO (`created_by =
--      auth.uid()`, por ejemplo) pero no por el tenant, que se ve tan
--      "protegida" en `pg_policies` como una correcta.
--
--   4. Funciones NUESTRAS de `public` sin `search_path` fijo. El linter de
--      Supabase también lo ve, pero lo ve DESPUÉS de aplicar la migración a
--      producción; esto lo ve en CI, sobre base virgen. Aquí las funciones
--      son cuerpo de CHECK y de trigger —reglas de integridad—, y una regla
--      cuyo veredicto depende del `search_path` de quien inserta no
--      significa lo mismo para todo el que escribe en la tabla. Las de
--      extensiones se exceptúan solas por `pg_depend`, no por lista de
--      nombres.
--
-- LO QUE NO CUBRE (y por qué no hace falta un cuarto bloque): una tabla con
-- `tenant_id` y CERO políticas no es un hallazgo — con RLS activo, cero
-- políticas es DENIEGA TODO a `anon`/`authenticated`, que es el lado seguro
-- (`codigo_pendiente`, `comprobante_huerfano`, `api_idempotencia` y otra
-- media docena viven así a propósito: solo el service-role las toca). El
-- riesgo de aislamiento nunca está en "de más restrictivo", está en "de más
-- permisivo" — que es exactamente lo que los tres bloques de arriba, más el
-- 18, persiguen entre los cuatro.
-- ═══════════════════════════════════════════════════════════════════════════

-- ── A. Toda vista nueva nace con `security_invoker = true` ─────────────────
do $$
declare
  sin_invoker text;
  n int;
begin
  select coalesce(string_agg(c.relname, ', ' order by c.relname), '—'), count(*)
    into sin_invoker, n
    from pg_class c
    join pg_namespace nsp on nsp.oid = c.relnamespace
   where nsp.nspname = 'public'
     and c.relkind = 'v'
     and not (
       -- `reloptions` es un array `text[]` tipo `{security_invoker=true}`.
       -- `unnest` + `=` es exacto; un `ilike` sobre el array concatenado se
       -- confundiría con una vista futura que tuviera OTRA opción cuyo
       -- nombre contenga la palabra.
       exists (
         select 1 from unnest(coalesce(c.reloptions, array[]::text[])) o
          where o = 'security_invoker=true'
       )
     );

  if n > 0 then
    raise notice 'vistas sin security_invoker: %', sin_invoker;
  end if;

  raise exception E'VISTAS_INVOKER  sin_security_invoker=%   (esperado 0)', n;
end $$;

-- ── B. Ninguna función SECURITY DEFINER de `public` queda abierta a `anon`,
--       salvo las que las propias políticas RLS necesitan como ayudante ─────
do $$
declare
  abiertas text;
  n int;
begin
  select coalesce(string_agg(p.proname, ', ' order by p.proname), '—'), count(*)
    into abiertas, n
    from pg_proc p
    join pg_namespace nsp on nsp.oid = p.pronamespace
   where nsp.nspname = 'public'
     and p.prosecdef                                   -- SECURITY DEFINER
     and has_function_privilege('anon', p.oid, 'EXECUTE')
     and not exists (
       -- La excepción se detecta sola: si alguna política RLS de `public` la nombra en su
       -- USING o su WITH CHECK, es un ayudante de RLS y TIENE que poder
       -- correr como `anon` — el motor evalúa la política con el rol de
       -- quien pregunta, sesión anónima incluida.
       select 1 from pg_policies pol
        where pol.schemaname = 'public'
          -- A37-S63-05: por PALABRA COMPLETA (\m…\M), no por subcadena: `ve_op` quedaba exenta si cualquier política
          -- nombraba `ve_operacion`.
          and (coalesce(pol.qual, '') ~ ('\m' || p.proname || '\M')
               or coalesce(pol.with_check, '') ~ ('\m' || p.proname || '\M'))
     );

  if n > 0 then
    raise notice 'SECURITY DEFINER abiertas a anon y sin usar en ninguna política: %', abiertas;
  end if;

  raise exception E'DEFINER_ANON  abiertas_sin_exencion=%   (esperado 0)', n;
end $$;

-- ── B2. (A37-S63-05) Lo mismo para `authenticated`: una función SECURITY DEFINER con `revoke` a public y anon pero
--       `grant` a authenticated deja a CUALQUIER sesión llamarla con el tenant de otra flota (el tenant llega por
--       parámetro, no por sesión) y el bloque B salía en verde. Se exceptúan solo los ayudantes que una política RLS
--       nombra (por palabra completa): ésos tienen que poder correr bajo el rol de quien pregunta ─────────────────
do $$
declare
  abiertas text;
  n int;
begin
  select coalesce(string_agg(p.proname, ', ' order by p.proname), '—'), count(*)
    into abiertas, n
    from pg_proc p
    join pg_namespace nsp on nsp.oid = p.pronamespace
   where nsp.nspname = 'public'
     and p.prosecdef
     and has_function_privilege('authenticated', p.oid, 'EXECUTE')
     and not exists (
       select 1 from pg_policies pol
        where pol.schemaname = 'public'
          and (coalesce(pol.qual, '') ~ ('\m' || p.proname || '\M')
               or coalesce(pol.with_check, '') ~ ('\m' || p.proname || '\M'))
     );

  if n > 0 then
    raise notice 'SECURITY DEFINER abiertas a authenticated y sin usar en ninguna política: %', abiertas;
  end if;

  raise exception E'DEFINER_AUTHENTICATED  abiertas_sin_exencion=%   (esperado 0)', n;
end $$;

-- ── B3. (A37-S63-05) Toda política de ESCRITURA (`for all`, insert, update, delete) de `public` está en la lista
--       blanca, por nombre exacto. Una policy `for all` nueva —como la de la 0805— abre la escritura directa por
--       PostgREST con el JWT del usuario, sin pasar por la app ni por la bitácora, y hasta hoy nada la vigilaba.
--       Para añadir una a propósito: ponerla aquí, con la razón en la migración que la crea ─────────────────────────
do $$
declare
  fuera text;
  n int;
begin
  select coalesce(string_agg(pol.tablename || '.' || pol.policyname, ', ' order by pol.tablename, pol.policyname), '—'), count(*)
    into fuera, n
    from pg_policies pol
   where pol.schemaname = 'public'
     and pol.cmd in ('ALL', 'INSERT', 'UPDATE', 'DELETE')
     and (pol.tablename, pol.policyname) not in (
       ('insight_linea_base', 'administra_flota'),  -- 0805: el administrador recaptura su línea base (decisión de diseño)
       ('ticket_mensaje', 'hilo_escritura')         -- 0268: el cliente responde en su propio hilo de soporte
     );

  if n > 0 then
    raise notice 'políticas de escritura fuera de la lista blanca: %', fuera;
  end if;

  raise exception E'POLITICAS_ESCRITURA  fuera_de_lista_blanca=%   (esperado 0)', n;
end $$;

-- ── C. Toda tabla con `tenant_id` y AL MENOS una política tiene, entre sus
--       políticas, una que de verdad mencione `tenant_id` ──────────────────
do $$
declare
  huerfanas text;
  n int;
begin
  select coalesce(string_agg(t.table_name, ', ' order by t.table_name), '—'), count(*)
    into huerfanas, n
    from (select distinct table_name from information_schema.columns
           where table_schema = 'public' and column_name = 'tenant_id') t
   where exists (
           select 1 from pg_policies p
            where p.schemaname = 'public' and p.tablename = t.table_name
         )
     and not exists (
           select 1 from pg_policies p
            where p.schemaname = 'public' and p.tablename = t.table_name
              and (coalesce(p.qual, '') ilike '%tenant_id%'
                   or coalesce(p.with_check, '') ilike '%tenant_id%')
         )
     -- `app_user` (1052) es más estrecha que la flota: cada cuenta lee solo SU fila. Se admite por nombre, y solo mientras siga anclada a auth.uid()
     -- y sea su única política.
     and not (t.table_name = 'app_user'
              and (select count(*) = 1 and bool_and(p.policyname = 'app_user_self' and p.cmd = 'SELECT' and p.qual ilike '%id = ( select auth.uid()%' and p.qual ilike '%activo%')
                     from pg_policies p where p.schemaname = 'public' and p.tablename = 'app_user'));

  if n > 0 then
    raise notice 'tablas con tenant_id, con política, pero ninguna filtra por tenant_id: %', huerfanas;
  end if;

  raise exception E'POLITICA_SIN_TENANT  tablas=%   (esperado 0)', n;
end $$;

-- ── D. Las cinco tablas que la ronda de auditoría nombró explícitamente
--       siguen siendo deniega-todo (RLS activa, cero políticas) ────────────
-- No es redundante con el bloque 18 de verificaciones.sql (ese mira TODA
-- tabla sin RLS; esto fija la lista nombrada en el encargo y avisa si alguna
-- de esas cinco cambia de forma — de deniega-todo a algo con política, que
-- sería el momento de escribirle su propio ataque dinámico).
do $$
declare
  esperadas text[] := array['prospecto','interruptor','impersonacion_dia','factura_proveedor','desglose_peaje'];
  sin_rls text; con_politica text;
begin
  select coalesce(string_agg(t, ', ' order by t), '—') into sin_rls
    from unnest(esperadas) t
   where not coalesce((select relrowsecurity from pg_class where relname = t), false);

  select coalesce(string_agg(t, ', ' order by t), '—') into con_politica
    from unnest(esperadas) t
   where exists (select 1 from pg_policies where schemaname = 'public' and tablename = t);

  raise exception E'DENY_ALL_NOMBRADAS  sin_rls=%  con_alguna_politica=%   (esperado — / —)',
    sin_rls, con_politica;
end $$;

-- ── E. Ninguna función NUESTRA de `public` con el `search_path` heredado ───
-- El linter de Supabase lo levanta como `function_search_path_mutable`, pero
-- lo levanta DESPUÉS de aplicar la migración a producción — cuando ya está
-- puesto. Esto lo atrapa en CI, sobre base virgen, antes de que salga.
--
-- El riesgo clásico (escalar privilegios plantando un objeto que una función
-- privilegiada llame sin calificar) sólo aplica a `SECURITY DEFINER`, y ésas
-- ya las cubre el bloque B. Este bloque va por TODAS, DEFINER o no, por una
-- razón distinta: en este esquema las funciones se usan como cuerpo de CHECK
-- y de trigger, o sea como REGLAS DE INTEGRIDAD. Una regla cuyo resultado
-- depende del `search_path` de quien inserta no significa lo mismo para todo
-- el que escribe en la tabla, y eso la descalifica como regla. Fue el caso de
-- `qa_verdad_terreno_valida` (0239, arreglada en la 0247).
--
-- Las funciones de EXTENSIONES quedan fuera y no por comodidad: no son
-- nuestras, no las podemos alterar sin pelearnos con el `create extension`, y
-- volverían este bloque rojo para siempre por algo que no está en nuestras
-- manos. Se detectan solas por `pg_depend` (deptype 'e'), no por una lista de
-- nombres — una extensión nueva se exceptúa sin tocar este archivo, que es la
-- misma disciplina del bloque B.
do $$
declare
  sueltas text;
  n int;
begin
  select coalesce(string_agg(p.proname, ', ' order by p.proname), '—'), count(*)
    into sueltas, n
    from pg_proc p
    join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.prokind = 'f'
     and not exists (
           select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) c
            where c like 'search_path=%'
         )
     and not exists (
           select 1 from pg_depend d
            where d.objid = p.oid
              and d.classid = 'pg_proc'::regclass
              and d.deptype = 'e'
         );

  if n > 0 then
    raise notice 'funciones de public sin search_path fijo (excluidas las de extensiones): %', sueltas;
  end if;

  raise exception E'SEARCH_PATH_SUELTO  funciones=%   (esperado 0)', n;
end $$;
