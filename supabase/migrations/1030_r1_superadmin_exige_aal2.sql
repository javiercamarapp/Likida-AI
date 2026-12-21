-- 1030 — R1 (re-auditoría 2, 1-dic-2026): la RLS de superadmin exige AAL2.
--
-- COMPUERTA: BORRADOR (ver supabase/APLICAR-EN-PRODUCCION.md:304 y :318)
--
-- Esta línea la lee `prefijosBorrador()` en `scripts/ci/compuerta-deploy.mjs`: mientras esté aquí, la compuerta de
-- despliegue NO exige esta migración aplicada en la base, y lo DICE en su salida. Sin ella, `faltantes` quedaba en
-- `['1030']` para siempre —porque el documento ordena no aplicarla— y TODO `[deploy]` quedaba bloqueado (A65-OP-01,
-- auditoría 65, CRÍTICO). Cuando el dueño decida aplicarla siguiendo la lista de ese documento, SE BORRA esta línea.
--
-- HUECO. La guarda de MFA del superadmin (mfa.ts, 1021) cierra la CONSOLA, no los DATOS: `is_superadmin()` (0294) es solo
-- `rol = 'superadmin' and activo`, y ~174 políticas RLS cuelgan de ella. Con una sesión AAL1 de un superadmin (enlace mágico u OTP)
-- se puede llamar a PostgREST con la llave anon pública y ese JWT y leer todas las flotas sin pasar por ninguna guarda de la app.
--
-- QUÉ HACE. Las ramas de SUPERADMIN de `is_superadmin()`, `ve_finanzas()`, `administra_flota()` y `ve_operacion()` exigen que el JWT
-- traiga `aal = 'aal2'` (helper nuevo `public.sesion_aal2()`, lee `request.jwt.claims`, igual que `auth.uid()`). Las ramas de los
-- demás roles (flota_admin, contador, encargado) NO cambian: ellos no tienen MFA obligatorio.
-- LO QUE NO SE ROMPE (probado en supabase/tests/1030_r1_superadmin_exige_aal2.sql):
--   · service_role, el worker y los cron: bypass de RLS; además `auth.uid()` es null ahí y estas funciones ya daban false. Sin cambio.
--   · `app_user_self`: un superadmin AAL1 sigue leyendo SU fila (`id = auth.uid() and activo`), que es lo que usa `session.ts`.
--   · Mi perfil (inscribir el primer factor, verificarlo, subir a AAL2): usa la API de Auth, no RLS de datos; y tras verificar, el
--     JWT nuevo trae aal2.
--   · «ver como» / flota elegida: la consola y `tenant-api.ts` ya exigen AAL2 antes de leer (exigirAal2); con la base cerrada
--     el comportamiento visible no cambia.
-- RIESGO RESIDUAL (por eso NO se aplica sola): cualquier camino de la app que lea con el cliente de USUARIO (RLS) como superadmin
-- en AAL1 dejaría de ver datos. Con el interruptor de emergencia `desactivado-temporal` (mfa.ts) la consola abre en AAL1 y, con
-- esta migración, mostraría vacío: si se usa ese interruptor, aplicar también la REVERSA.
--
-- ADITIVA E IDEMPOTENTE (create or replace). Mismos atributos (security definer, stable, search_path) y mismos grants que 0294/0324.
-- NO SE APLICA A PRODUCCIÓN SIN AUTORIZACIÓN: ver el orden en supabase/APLICAR-EN-PRODUCCION.md.
--
-- REVERSA EXACTA (válvula; pegar y ejecutar con service_role/SQL editor; no hay pérdida de datos):
--   create or replace function public.is_superadmin() returns boolean language sql security definer stable set search_path = public, pg_temp as $f$
--     select exists (select 1 from public.app_user where id = auth.uid() and rol = 'superadmin' and activo); $f$;
--   create or replace function public.ve_finanzas() returns boolean language sql security definer stable set search_path = public, pg_temp as $f$
--     select exists (select 1 from public.app_user where id = auth.uid() and rol in ('superadmin', 'flota_admin', 'contador') and activo); $f$;
--   create or replace function public.administra_flota() returns boolean language sql security definer stable set search_path = public, pg_temp as $f$
--     select exists (select 1 from public.app_user where id = auth.uid() and rol in ('superadmin', 'flota_admin') and activo); $f$;
--   create or replace function public.ve_operacion() returns boolean language sql stable security definer set search_path = '' as $f$
--     select exists (select 1 from public.app_user where id = (select auth.uid()) and rol in ('superadmin', 'flota_admin', 'encargado') and activo); $f$;
--   (el helper public.sesion_aal2() puede quedarse: nada más lo usa.)
-- GRANTS-ABIERTOS-OK: solo EXECUTE de funciones ayudantes de RLS a authenticated (lo mismo que 0294/0324); ninguna tabla se abre.
begin;

create or replace function public.sesion_aal2()
returns boolean language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2';
$$;
revoke all on function public.sesion_aal2() from public, anon;
grant execute on function public.sesion_aal2() to authenticated, service_role;

create or replace function public.is_superadmin()
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select public.sesion_aal2()
     and exists (select 1 from public.app_user where id = auth.uid() and rol = 'superadmin' and activo);
$$;

create or replace function public.ve_finanzas()
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.app_user
    where id = auth.uid() and activo
      and (rol in ('flota_admin', 'contador') or (rol = 'superadmin' and public.sesion_aal2()))
  );
$$;

create or replace function public.administra_flota()
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.app_user
    where id = auth.uid() and activo
      and (rol = 'flota_admin' or (rol = 'superadmin' and public.sesion_aal2()))
  );
$$;

create or replace function public.ve_operacion()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.app_user
     where id = (select auth.uid()) and activo
       and (rol in ('flota_admin', 'encargado') or (rol = 'superadmin' and public.sesion_aal2()))
  );
$$;

revoke execute on function public.is_superadmin() from anon, public;
revoke execute on function public.ve_finanzas() from anon, public;
revoke execute on function public.administra_flota() from anon, public;
revoke all on function public.ve_operacion() from public, anon;
grant execute on function public.is_superadmin() to authenticated, service_role;
grant execute on function public.ve_finanzas() to authenticated, service_role;
grant execute on function public.administra_flota() to authenticated, service_role;
grant execute on function public.ve_operacion() to authenticated, service_role;

commit;
