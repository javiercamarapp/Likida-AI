-- 1052 — `app_user` POR LA API DE DATOS: CADA CUENTA VE SOLO SU FILA (escaneo de seguridad 24-dic-2026, F97).
--
-- La política `app_user_self` (0320) dejaba que cualquier cuenta activa leyera las filas de toda su flota (correo, teléfono, rol, bajas),
-- sin mirar el rol. El panel limita ese directorio al dueño. La única lectura del producto con el JWT de la persona es la de su propia fila
-- (`src/lib/auth/session.ts`); el equipo, los avisos y lo demás se leen en el servidor con service_role, que no pasa por RLS.
-- Se retira el brazo de la flota. Se conserva el de superadmin (`is_superadmin()`, que ya exige su segundo factor).
--
-- Compatible con el código desplegado. Idempotente. No toca datos.
-- REVERSA: volver a crear la política con el cuerpo de la 0320.

drop policy if exists app_user_self on public.app_user;
create policy app_user_self on public.app_user
  for select
  using (
    (id = (select auth.uid()) and activo)
    or (select public.is_superadmin())
  );

comment on policy app_user_self on public.app_user is
  '1052: por la API de datos cada cuenta activa lee solo su propia fila (y el superadmin, todas). El directorio del equipo se lee en el servidor con service_role.';
