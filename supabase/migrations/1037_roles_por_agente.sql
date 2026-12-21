-- REVERSA (sin usuarios con estos roles; si los hay, primero pasarlos a otro rol o darlos de baja y borrarlos):
--   alter table public.app_user drop constraint if exists app_user_rol_dominio;
--   alter table public.app_user add constraint app_user_rol_dominio
--     check (rol in ('superadmin', 'flota_admin', 'contador', 'encargado', 'vendedor', 'nomina'));
--   (la constraint de la 0949 falla si queda una fila con finanzas, captura_cp, servicio_cliente, monitoreo o comprobantes:
--    por eso el paso previo. Para ver cuántas: select rol, count(*) from public.app_user
--    where rol in ('finanzas','captura_cp','servicio_cliente','monitoreo','comprobantes') group by rol;)
-- APLICACION DOBLE: idempotente (suelta la constraint si existe y la recrea con la lista completa).
--
-- ═══════════════════════════════════════════════════════════════════════════
-- 1037 — Un rol por agente (Fase 3 del rediseño).
--
-- Solo AMPLIA el dominio de `app_user.rol` con un rol por cada agente que el cliente opera, además de `nomina` (0949,
-- Liquidación automática):
--   · finanzas          → Conciliación de peajes
--   · captura_cp        → Carta Porte automática
--   · servicio_cliente  → Servicio al cliente (Vigía)
--   · monitoreo         → Apoyo a conductores
--   · comprobantes      → Comprobantes y facturas
-- Conserva exactamente el dominio de la 0949: superadmin, flota_admin, contador, encargado, vendedor, nomina.
--
-- LO QUE NO CAMBIA (a propósito, verificado contra las migraciones y la base local):
--   · is_superadmin(), ve_finanzas(), administra_flota(), ve_operacion() y ve_atencion_cliente() filtran por listas
--     POSITIVAS (`rol in (...)`): los cinco roles nuevos dan false en todas sin tocarlas.
--   · Las funciones de dinero que deciden por rol (activar_emision_real, decidir_lote_emision, crear_vinculacion_portal,
--     registrar_aceptacion_legal, equipo_cambiar_rol...) usan `rol <> 'flota_admin'` o `rol not in ('flota_admin', 'contador'...)`
--     para NEGAR: un rol nuevo cae del lado negado. Ninguna política RLS decide por lista negativa de rol
--     (supabase/tests/1037_roles_por_agente.sql lo comprueba).
--   · La RLS de las tablas de negocio no cambia. En producción authenticated solo lee app_user (0947); el panel lee con
--     service_role y la visibilidad de cada rol (solo SU agente) la decide `visibilidad.ts` (RUTAS_POR_ROL_DE_AGENTE).
--   · Sin tablas ni funciones nuevas, por lo tanto sin grants nuevos.
--
-- Mientras esta migración no esté aplicada nadie puede tener estos roles (la constraint los rechaza), así que el código
-- que los reconoce es inerte para los demás roles.
-- ═══════════════════════════════════════════════════════════════════════════
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'app_user_rol_dominio' and conrelid = 'public.app_user'::regclass
  ) then
    alter table public.app_user drop constraint app_user_rol_dominio;
  end if;

  alter table public.app_user
    add constraint app_user_rol_dominio
    check (rol in (
      'superadmin', 'flota_admin', 'contador', 'encargado', 'vendedor', 'nomina',
      'finanzas', 'captura_cp', 'servicio_cliente', 'monitoreo', 'comprobantes'
    ));
end $$;

comment on constraint app_user_rol_dominio on app_user is
  'De este dominio depende is_superadmin() y por tanto la RLS de las tablas de negocio. operador retirado en 0086 (el chofer solo tiene WhatsApp); vendedor agregado en 0105 (rol de LIKIDA, tenant_id null, panel /vendedor); nomina agregado en 0949 (Nomina y RH: solo el Agente de Liquidacion); finanzas (Peajes), captura_cp (Carta Porte), servicio_cliente (Vigia), monitoreo (Apoyo a conductores) y comprobantes (Comprobantes y facturas) agregados en 1037: un rol por agente, cada uno ve solo su agente. is_superadmin/ve_finanzas/administra_flota/ve_operacion/ve_atencion_cliente son false para los seis roles de agente.';
