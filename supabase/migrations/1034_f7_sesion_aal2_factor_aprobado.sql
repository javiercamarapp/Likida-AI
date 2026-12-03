-- 1034 — F7 (escaneo Claude Security, 2-dic-2026): `sesion_aal2()` exige además que el factor que subió la sesión a AAL2 sea un factor RECONOCIDO.
--
-- HUECO. La 1030 cerró la RLS de superadmin (`is_superadmin()`, `ve_finanzas()`, `administra_flota()`, `ve_operacion()`; ~174 políticas)
-- a las sesiones con `aal = 'aal2'`, pero su helper `sesion_aal2()` solo lee ese claim del JWT, y el JWT no dice con qué factor se subió. Quien
-- tenga una sesión AAL1 del superadmin (enlace mágico u OTP robado) puede inscribir y verificar un TOTP PROPIO directo contra la API de Auth:
-- la consola lo rechaza (`veredictoMfaSuperadmin` → `factor_no_autorizado`, regla N1, 1021), pero esa sesión ya es aal2 y, con la llave anon
-- pública y ese JWT, PostgREST abre la RLS. Hoy `authenticated` solo conserva SELECT sobre `public.app_user` (0947 §4) y su política
-- `app_user_self` (0320) tiene la rama `is_superadmin()`: lo expuesto es la lista completa de usuarios (correo, rol, flota) de todas las flotas.
--
-- QUÉ HACE. `sesion_aal2()` conserva la exigencia de la 1030 (`aal = 'aal2'`) y exige TAMBIÉN:
--   · el JWT trae `session_id` y esa sesión existe en `auth.sessions` a nombre de `auth.uid()` (una sesión cerrada en Auth deja de abrir la
--     RLS sin esperar a que caduque el JWT);
--   · `auth.sessions.factor_id` (el factor cuyo TOTP subió la sesión a AAL2; Auth lo fija al verificar el TOTP) está en
--     `public.superadmin_factor_aprobado` (1021) a nombre de esa misma cuenta: la MISMA verdad que ya usa la consola.
-- Un factor inscrito con una sesión robada no está en esa tabla (solo Mi perfil con autorización fuera de banda y el respaldo de la 1021
-- escriben ahí, ambos con service_role), así que su sesión deja de abrir la RLS. Los cuatro wrappers NO cambian: siguen llamando al helper
-- solo en su rama de superadmin; las ramas de flota_admin, contador y encargado no cambian.
--
-- DEPENDENCIAS (explícitas).
--   · `public.superadmin_factor_aprobado`: nace en la 1021 (aplicada en producción, igual que la 1030). NO depende de la 1031.
--   · En ejecución, `auth.sessions (id, user_id, factor_id)` de Supabase Auth, legible por el dueño de la función (`postgres`), como ya lo
--     lee `revocar_sesiones_usuario` (0840). Orden: después de la 1030, cuyo helper redefine.
--
-- DIFERENCIAS CON EL HELPER DE LA 1030 (por qué).
--   · SECURITY DEFINER (antes INVOKER): la tabla de factores reconocidos es deny-all para authenticated y `auth.sessions` no es legible por
--     él; los wrappers (que ya eran DEFINER) la llaman con los privilegios de su dueño. `set search_path = ''`, todo calificado.
--   · EXECUTE solo para service_role (antes también authenticated): ninguna política lo nombra, solo los wrappers; así no es una DEFINER
--     ejecutable por authenticated (capa0 bloque F, capa1 B2 y el banco multi-tenant lo vigilan) y nadie puede sondearlo por RPC.
--   · plpgsql con manejador de error: cualquier fallo al consultar (columna ausente, permiso) cierra (false) y avisa con un WARNING en el
--     log; nunca lanza dentro de una política, donde un error rompería también la lectura de la propia fila de `app_user` (session.ts).
--     La subtransacción solo se abre con aal2 en el claim: las sesiones AAL1 y sin claims salen antes, sin tocar ninguna tabla.
--   · Una base SIN `auth.sessions` (el andamio de ci-postgres no trae el esquema de Auth; Supabase siempre lo trae) no puede decir qué factor
--     subió la sesión: ahí queda el claim aal como en la 1030, igual que la 1021 omite su respaldo sin las tablas de Auth. En producción esa
--     rama no se ejecuta; supabase/tests/1034_f7_sesion_aal2_factor_aprobado.sql prueba las dos.
--
-- LO QUE NO SE ROMPE (probado en supabase/tests/1034_f7_sesion_aal2_factor_aprobado.sql):
--   · superadmin con factor reconocido + aal2 + su sesión: las cuatro funciones siguen en true y ve las flotas.
--   · aal1, sin aal, sin claims, sin `session_id`, `session_id` inexistente o mal formado, sesión de otra cuenta, factor no reconocido,
--     factor reconocido a nombre de otra cuenta y sesión sin factor: todo false, sin error.
--   · `app_user_self`: un superadmin sin sesión reconocida sigue leyendo SU fila (`id = auth.uid() and activo`), que es lo que usa session.ts.
--   · flota_admin / contador / encargado: sin cambio (con o sin aal2). service_role, el worker y los cron: bypass de RLS, sin cambio.
--   · La consola (mfa.ts) no cambia: exige que TODOS los factores verificados estén reconocidos; la RLS exige el de la SESIÓN. El tope de
--     antigüedad del TOTP (C17, 12 h) sigue siendo solo de la consola.
-- RIESGO RESIDUAL: quien conserve una sesión AAL2 ya subida con un factor reconocido (sesión completa robada) sigue abriendo la RLS; eso no
-- es F7. Para cortar la RLS de una cuenta sin tocar la app: borrar su fila de `superadmin_factor_aprobado` (service_role) o cerrar sus sesiones.
--
-- ANTES DE APLICAR EN PRODUCCIÓN (solo lectura, correr los dos y revisar a mano; si alguno falla, NO aplicar y avisar):
--   select to_regclass('auth.sessions') is not null as hay_sesiones, has_table_privilege('postgres', 'auth.sessions', 'select') as dueno_lee;
--   select s.id, s.factor_id, exists (select 1 from public.superadmin_factor_aprobado a where a.factor_id = s.factor_id and a.user_id = s.user_id) as reconocido
--     from auth.sessions s join public.app_user u on u.id = s.user_id
--    where u.rol = 'superadmin' and u.activo and s.aal::text = 'aal2';   -- las sesiones AAL2 vivas del superadmin deben salir reconocido = true
-- DESPUÉS: como el superadmin real, con su sesión AAL2 vigente `select public.is_superadmin()` = true, y con una sesión AAL1 = false.
-- Builds de Vercel que provoca aplicar esto: 0. NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN: una por una, con `supabase db query` + registro; nunca `db push`.
-- ADITIVA E IDEMPOTENTE (create or replace + revoke/grant repetibles). La reversa exacta (cuerpo de la 1030) va al final del archivo.
begin;

create or replace function public.sesion_aal2()
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_sesion text;
  v_usuario uuid;
begin
  -- (1) Lo que ya exigía la 1030. AAL1, sin aal o sin claims: cerrado sin consultar ninguna tabla.
  if coalesce(v_claims ->> 'aal', '') <> 'aal2' then
    return false;
  end if;

  begin
    -- (2) Sin el esquema de sesiones de Auth (solo el andamio de CI) no hay forma de saber qué factor subió la sesión: queda el claim.
    if to_regclass('auth.sessions') is null then
      return true;
    end if;

    -- (3) La sesión del JWT existe, es de esta cuenta y la subió un factor reconocido de esta cuenta. `session_id` se valida antes de
    --     convertirlo para que un valor mal formado cierre sin lanzar.
    v_sesion := v_claims ->> 'session_id';
    if v_sesion is null or v_sesion !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return false;
    end if;
    v_usuario := auth.uid();
    if v_usuario is null then
      return false;
    end if;
    return exists (
      select 1
        from auth.sessions s
        join public.superadmin_factor_aprobado a on a.factor_id = s.factor_id and a.user_id = s.user_id
       where s.id = v_sesion::uuid
         and s.user_id = v_usuario
    );
  exception when others then
    raise warning 'sesion_aal2: cerrada por error (% %)', sqlstate, sqlerrm;
    return false;
  end;
end;
$$;

revoke all on function public.sesion_aal2() from public, anon, authenticated;
grant execute on function public.sesion_aal2() to service_role;

comment on function public.sesion_aal2() is
  '1034 (F7): true solo si el JWT trae aal2 y la sesión (session_id en auth.sessions, de auth.uid()) fue subida por un factor de superadmin_factor_aprobado (1021) de esa misma cuenta. Cierra sin lanzar ante cualquier error. En una base sin auth.sessions (andamio de CI) vale solo el claim aal. Solo la llaman los wrappers is_superadmin, ve_finanzas, administra_flota y ve_operacion (DEFINER); EXECUTE solo para service_role.';

commit;

-- ═══════════════════════════════════════════════════════════════════════════
-- REVERSA EXACTA (válvula; pegar y ejecutar con service_role/SQL editor; no hay pérdida de datos). Devuelve el helper al cuerpo de la 1030:
-- solo lee el claim `aal`, INVOKER, ejecutable por authenticated. Los cuatro wrappers no cambian en la 1034, así que no hace falta tocarlos.
-- Con la reversa puesta, un TOTP propio inscrito con una sesión AAL1 robada vuelve a abrir la RLS (F7).
--   create or replace function public.sesion_aal2()
--   returns boolean language sql stable set search_path = '' as $$
--     select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2';
--   $$;
--   revoke all on function public.sesion_aal2() from public, anon;
--   grant execute on function public.sesion_aal2() to authenticated, service_role;
