import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { logger } from '@/lib/logger';
import { usd, numero } from '@/lib/formato';
import { sentryActivo } from '@/lib/observability/sentry';
import { correoConfigurado } from '@/lib/correo/enviar';
import { hookDeCorreoConfigurado } from '@/lib/correo/auth';
import { envHealth, faltantes } from '@/lib/env';
import { BarrasH } from '@/app/ui-proto/graficas';
import { EncabezadoPagina, Rejilla, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { PestanasBo } from '../bo/piezas-bo';
import { TablaServicios, type RenglonSistema } from '../bo/renglones';
import '../bo/bo.css';
import { getT } from '@/lib/i18n/servidor';
import { ConLogo } from '@/app/ui-proto/logo-marca';

export const dynamic = 'force-dynamic';

/**
 * Integraciones — los conectores REALES de los que depende Likida hoy. Su estado está MEDIDO (variables de entorno y configuración de
 * cada servicio, las mismas mediciones que usa Salud: `sentryActivo()`, `correoConfigurado()`, `envHealth()`/`faltantes()`), o dice que
 * no se mide desde aquí. «Configurado» no es «vivo»: el rótulo dice exactamente lo medido; la prueba viva de la base está en Salud.
 *
 * Los proveedores de modelos no son una tarjeta genérica: se listan los modelos que YA corrieron (`resumen.porModelo`, la misma fuente
 * que usa el Inicio), no los que se PODRÍAN usar.
 */
export default async function IntegracionesPage() {
  const { t, idioma } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  // Si la lectura de costos cae, los conectores siguen en pie: solo la lista de modelos se queda sin dato (y lo dice).
  const r = await getResumenNegocio().catch((e: unknown) => { logger.error('admin.integraciones.negocio', { err: e instanceof Error ? e.message : String(e) }); return null; });
  const salud = envHealth();
  const falta = faltantes();

  const conectores: RenglonSistema[] = [
    {
      titulo: t('integraciones.supabase'), link: { href: 'https://supabase.com/dashboard', texto: t('salud_sistema.abrir_el_panel_de_supabase') },
      ...(salud.supabase
        ? { tono: 'ok' as const, etiqueta: t('integraciones.llaves_completas'), detalle: t('integraciones.la_base_de_datos_y_el') }
        : { tono: 'bad' as const, etiqueta: t('integraciones.faltan_llaves'), detalle: t('integraciones.la_base_de_datos_y_el_2'), arreglo: t('salud_sistema.faltan_variables', { lista: (falta.supabase ?? []).join(', ') }) }),
    },
    {
      titulo: t('integraciones.resend'), link: { href: 'https://resend.com/emails', texto: t('integraciones.abrir_resend') },
      ...(correoConfigurado()
        ? { tono: 'ok' as const, etiqueta: t('salud_sistema.configurado'), detalle: t('integraciones.correo_transaccional_avisos_invitaciones_y_con') }
        : { tono: 'warn' as const, etiqueta: t('salud_sistema.sin_configurar'), detalle: t('integraciones.ningun_correo_sale_esperado_en_local'), arreglo: t('salud_sistema.faltan_resend_api_key_o_resend') }),
    },
    {
      // EL CORREO DE ACCESO. Se mide el SECRETO, que es lo único que se puede medir desde aquí; que el enlace esté encendido vive en el panel
      // de Supabase. El caso caro es el inverso —encendido allá, sin secreto acá—: responde con error y nadie entra, así que se pinta en ámbar.
      titulo: t('integraciones.correo_de_acceso'), link: { href: 'https://supabase.com/dashboard/project/_/auth/hooks', texto: t('integraciones.abrir_los_enlaces_de_acceso_en') },
      ...(hookDeCorreoConfigurado()
        ? { tono: 'ok' as const, etiqueta: t('integraciones.secreto_configurado'), detalle: t('integraciones.el_enlace_de_acceso_sale_por') }
        : { tono: 'warn' as const, etiqueta: t('integraciones.sin_secreto'), detalle: t('integraciones.si_el_enlace_esta_encendido_en'), arreglo: t('integraciones.ver_docs_correo_de_acceso') }),
    },
    {
      titulo: t('integraciones.sentry'), link: { href: 'https://sentry.io', texto: t('salud_sistema.abrir_sentry') },
      ...(sentryActivo()
        ? { tono: 'ok' as const, etiqueta: t('integraciones.dsn_configurado'), detalle: t('integraciones.registro_de_errores_en_produccion_que') }
        : { tono: 'bad' as const, etiqueta: tb('sal.sin_rastreo'), detalle: t('integraciones.los_errores_solo_quedan_en_el'), arreglo: t('salud_sistema.falta_el_dsn_de_sentry_en') }),
    },
    {
      // Desde adentro no hay nada que medir de Vercel: si esta página renderiza, Vercel ya contestó. Neutral honesto, nunca verde fijo.
      titulo: t('integraciones.vercel'), link: { href: 'https://vercel.com/dashboard', texto: t('salud_sistema.abrir_el_panel_de_vercel') },
      tono: 'neutral', etiqueta: t('integraciones.sin_medir'), detalle: t('integraciones.hosting_y_despliegues_vercel_ya_lo'),
    },
    {
      titulo: t('integraciones.whatsapp_business_meta'), link: { href: '/admin/soporte?conversaciones=1', texto: t('integraciones.ir_a_whatsapp') },
      ...(salud.whatsapp
        ? { tono: 'ok' as const, etiqueta: t('integraciones.variables_completas'), detalle: t('integraciones.el_numero_sigue_siendo_el_de') }
        : { tono: 'bad' as const, etiqueta: t('integraciones.faltan_variables'), detalle: t('integraciones.la_conexion_con_whatsapp_no_tiene'), arreglo: t('salud_sistema.faltan_variables', { lista: (falta.whatsapp ?? []).join(', ') }) }),
    },
  ];

  const modelos = r === null ? [] : [...r.porModelo].sort((a, b) => b.costoUsd - a.costoUsd);
  return (
    <>
      <EncabezadoPagina titulo={t('integraciones.integraciones')} sub={t('f4f.integraciones_frase', { ok: conectores.filter((c) => c.tono === 'ok').length, total: conectores.length })} />
      <PestanasBo grupo="salud" activa="/admin/integraciones" t={tb} />
      <Tarjeta titulo={t('integraciones.conectores')} variante="flush">
        <TablaServicios
          renglones={conectores} etiqueta={t('integraciones.conectores')} comoArreglar={t('crons_vista.como_arreglarlo')} sinDato={tb('comun.sin_dato')}
          columnas={{ servicio: t('salud_sistema.col_servicio'), estado: t('salud_sistema.estado'), enlace: t('salud_sistema.col_enlace') }}
        />
      </Tarjeta>
      {modelos.length === 0 ? (
        <Tarjeta titulo={t('integraciones.proveedores_de_modelos_de_ia')} clase="mt">
          {r === null
            ? <Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('integraciones.no_se_pudo_leer_el_gasto')} icono="alert" />
            : <Vacio titulo={t('integraciones.sin_llamadas_registradas_todavia')} sub={t('integraciones.aparecen_aqui_los_modelos_en_cuanto')} icono="brain" />}
        </Tarjeta>
      ) : (
        <Rejilla cols="g2" clase="mt">
          <Tarjeta titulo={t('integraciones.grafica_gasto')}>
            <BarrasH filas={modelos.slice(0, 6).map((m) => ({ etiqueta: m.modelo, valor: m.costoUsd }))} formato={(v) => usd(v)} />
          </Tarjeta>
          <Tarjeta titulo={t('integraciones.proveedores_de_modelos_de_ia')} variante="flush">
            <Tabla
              etiqueta={t('integraciones.modelos_que_ya_corrieron')}
              columnas={[{ titulo: t('integraciones.modelo') }, { titulo: t('integraciones.llamadas'), num: true }, { titulo: t('integraciones.costo'), num: true }]}
              filas={modelos.map((m) => ({ clave: m.modelo, celdas: [<ConLogo key="m" nombre={m.modelo} />, numero(m.n, idioma), usd(m.costoUsd)] }))}
            />
          </Tarjeta>
        </Rejilla>
      )}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('integraciones.integraciones') };
}
