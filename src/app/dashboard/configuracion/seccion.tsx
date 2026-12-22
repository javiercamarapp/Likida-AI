import { getConfig } from '@/lib/likida/config';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { revalidatePath } from 'next/cache';
import {
  guardarAjustesOperativos, guardarRfcsAdicionales, parsearRfcsAdicionales,
  MAX_RFCS_ADICIONALES, mensajeParaPantalla,
} from '@/lib/likida/administracion';
import { validarAjustes } from '@/lib/likida/ajustes_operativos';
import { cuentasDeclaradas } from '@/lib/likida/contabilidad/catalogo';
import { FormaAjustes, type ResultadoGuardar } from './forma';
import { ajustesIniciales, type EstadoCatalogo } from './inicial';
import { Tabla } from '@/app/ui-proto/piezas';
import { CampoTextarea, EstadoError, FormaConAviso, Tarjeta, type ResultadoAccion } from '../agentes/piezas';
import '../agentes/liquidacion/proto.css';
import { getT } from '@/lib/i18n/servidor';
/**
 * Configuración — los parámetros con los que el motor cuadra los viajes de
 * ESTA flota, y desde el 14-ago-2026 EDITABLES.
 *
 * Antes eran 168 líneas sin un solo formulario. Un contralor cuyos
 * tractocamiones rinden 2.4 km/L y no 3.0 tenía el motor calculando mal el
 * diésel esperado de CADA viaje, y su única salida era escribirle a Javier —
 * o sea, Likida era el cuello de botella de su propia operación. El cliente
 * ya puede tunear a sus agentes sin código; esto es lo mismo para el motor.
 *
 * QUÉ SIGUE SIENDO DE LECTURA, Y POR QUÉ:
 *  · El RFC — es identidad fiscal, se captura en el alta y cambiarlo apaga la
 *    validación de receptor de TODOS los CFDI históricos.
 *  · Las unidades calibradas — es un editor de lista (alta/baja por placa) y
 *    merece su propia pantalla en el Registro, no un textarea aquí.
 *  · Los topes de la LEY (estímulos, claves del SAT) — ver `ajustes_operativos.ts`.
 */
export async function SeccionParametros({ sp, tenantId }: { sp: { vista?: string; tenant?: string; rol?: string }; tenantId: string }) {
  const { t } = await getT('resto');
  let config;
  try {
    config = await getConfig(tenantId);
  } catch {
    config = null;
  }

  // Un viaje REAL de la flota para la vista previa. Sin viajes con km
  // capturados NO se inventa uno: la pantalla lo dice y ya.
  // A37-S17-08: fallar cerrado y decirlo — una lectura caída NO es «no hay viajes»,
  // y una excepción aquí no debe tumbar toda la pantalla.
  let ejemploKm: number | null = null;
  let ejemploIlegible = false;
  try {
    const { data: viajeEjemplo, error: errViaje } = await supabaseAdmin()
      .from('viaje').select('km_recorridos')
      .eq('tenant_id', tenantId).not('km_recorridos', 'is', null)
      .order('created_at', { ascending: false }).order('id').limit(1).maybeSingle();
    if (errViaje) throw new Error(errViaje.message);
    ejemploKm = typeof viajeEjemplo?.km_recorridos === 'number' && viajeEjemplo.km_recorridos > 0
      ? viajeEjemplo.km_recorridos
      : null;
  } catch (e) {
    // PRU-02/OP40-10 (cierre100): antes el `catch` mudo culpaba a «nosotros» siempre (la columna estaba mal escrita y nadie lo supo).
    logger.warn('configuracion.viaje_ejemplo_no_leido', { tenantId, error: e instanceof Error ? e.message : String(e) });
    ejemploIlegible = true;
  }

  const unidades = config ? Object.entries(config.unidades) : [];

  // AUDITORÍA 24, ARQ-3: el catálogo se lee del OVERRIDE de la flota, no de
  // `config` (que trae las cuentas demo fusionadas). Fallar cerrado: una
  // lectura caída no es «no declaró nada», y por eso tiene su propio estado —
  // si se enseñara vacío, el siguiente «Guardar» borraría el catálogo real.
  let cuentas: Record<string, string> | null = null;
  let estadoCatalogo: EstadoCatalogo;
  try {
    cuentas = await cuentasDeclaradas(tenantId);
    estadoCatalogo = cuentas ? 'declarado' : 'sin_declarar';
  } catch {
    estadoCatalogo = 'ilegible';
  }

  async function guardar(_previo: ResultadoGuardar, fd: FormData): Promise<ResultadoGuardar> {
    'use server';
    const { t } = await getT('resto');
    // Re-gateo ADENTRO: el rol de arriba es del render, no de esta llamada, y
    // una server action es alcanzable sin pasar por la página.
    const s = await resolverTenantAtadoOLanza('/dashboard/configuracion', sp, tenantId);
    if (!puedeVerRuta(s.rol, '/dashboard/configuracion')) {
      return { ok: false, error: t('cfg.tu_rol_no_puede_cambiar_la') };
    }
    try {
      // A37-S17-02: vaciar el catálogo sigue prohibido, pero una flota que NUNCA lo declaró puede guardar su tabulador sin inventar
      // cuentas. Se relee del tenant efectivo; si no se puede leer, fail-closed (se exige catálogo, como siempre).
      let sinCatalogoDeclarado = false;
      try { sinCatalogoDeclarado = (await cuentasDeclaradas(s.tenantId)) === null; } catch { sinCatalogoDeclarado = false; }
      // La validación del cliente es para avisar; ÉSTA es la que manda.
      const ajustes = validarAjustes({
        rendimientoPorDefecto: String(fd.get('rendimientoPorDefecto') ?? ''),
        factorCarga: String(fd.get('factorCarga') ?? ''),
        precioDieselPorDefecto: String(fd.get('precioDieselPorDefecto') ?? ''),
        umbralDesviacionPct: String(fd.get('umbralDesviacionPct') ?? ''),
        salida: String(fd.get('salida') ?? ''),
        cuentas: String(fd.get('cuentas') ?? ''),
      }, { permitirCatalogoVacio: sinCatalogoDeclarado });
      await guardarAjustesOperativos(s.tenantId, ajustes, { id: s.userId });
      return { ok: true };
    } catch (e) {
      // Un DatoInvalido sale con su texto tal cual (es culpa de lo capturado);
      // cualquier otra cosa se loguea y sale como falla del sistema, para no
      // acusar al usuario de un error de base de datos.
      return { ok: false, error: mensajeParaPantalla(e, 'guardar los ajustes') };
    }
  }

  // AUDITORÍA 20, hallazgo 7 (MEDIO-BAJO): `rfcsAdicionales` se consumía en el
  // motor y se mostraba en esta misma pantalla, pero NADA en `src/` lo
  // escribía — la única forma de declarar la segunda razón social de la flota
  // era un UPDATE a mano sobre `tenant.config`. Éste es el campo que faltaba.
  const rfcPrincipal = config?.empresa.rfc ?? '';
  async function guardarRfcs(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('resto');
    // Re-gateo ADENTRO, igual que la acción de arriba: una server action es
    // alcanzable sin pasar por la página, y esto toca la validación fiscal de
    // TODOS los CFDI de gasto de la flota.
    const s = await resolverTenantAtadoOLanza('/dashboard/configuracion', sp, tenantId);
    if (!puedeVerRuta(s.rol, '/dashboard/configuracion')) {
      return { error: t('cfg.tu_rol_no_puede_cambiar_la') };
    }
    try {
      // El RFC principal se relee CONTRA EL TENANT EFECTIVO, no el del render:
      // un superadmin que abrió con ?tenant= tiene enfrente otra flota, y
      // compararlo contra el RFC de la del render dejaría pasar como
      // "adicional" el RFC principal de la que se está editando.
      const cfg = await getConfig(s.tenantId);
      const rfcs = parsearRfcsAdicionales(String(fd.get('rfcsAdicionales') ?? ''), cfg.empresa.rfc);
      await guardarRfcsAdicionales(s.tenantId, rfcs, { id: s.userId });
      revalidatePath('/dashboard/configuracion');
      revalidatePath('/dashboard/agentes/liquidacion/configuracion');
      return {
        ok: rfcs.length === 0
          ? t('cfg.listo_esta_flota_factura_con_un')
          : t('cfg.listo_el_motor_ya_acepta_cfdi', { rfcs: rfcs.join(', ') }),
      };
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'guardar los RFC adicionales') };
    }
  }

  const inicial = ajustesIniciales(config, cuentas);

  return (
    <section id="cuadre" className="stack liqp-sec">
      {config === null ? (
        <Tarjeta titulo={t('cfg.ajustes_de_tu_operacion')}><EstadoError reintentar>{t('cfg.no_se_pudo_leer_la_configuracion')}</EstadoError></Tarjeta>
      ) : (
        <>
          <FormaAjustes inicial={inicial} ejemploKm={ejemploKm} ejemploIlegible={ejemploIlegible} guardar={guardar} catalogo={estadoCatalogo} />
          <div className="grid g2">
            {/* Las OTRAS razones sociales, EDITABLES desde el 29-ago-2026. El RFC principal sigue sin formulario (cambiarlo apaga la
                validación de receptor sobre todo el histórico); éstos se SUMAN a él y por eso sí son del cliente. */}
            <Tarjeta titulo={t('cfg.la_empresa')} info="configuracion.empresa">
              <p><b>{config.empresa.rfc}</b><span className="muted sm liqp-ayuda">{t('cfg.rfc_contra_el_que_se_valida')}</span></p>
              <p className="muted sm">{t('cfg.si_tu_operacion_factura_con_mas', { MAX_RFCS_ADICIONALES })}</p>
              <FormaConAviso accion={guardarRfcs} boton={t('cfg.guardar_rfc_adicionales')} columnas="md:grid-cols-1">
                <CampoTextarea etiqueta={t('cfg.rfc_adicionales_uno_por_linea_o')} id="rfcsAdicionales" name="rfcsAdicionales" rows={3} spellCheck={false}
                  defaultValue={(config.empresa.rfcsAdicionales ?? []).join('\n')}
                  placeholder={`Distinto de ${rfcPrincipal}`}
                  ayuda={t('cfg.se_comprueban_forma_y_digito_verificador', { rfcPrincipal })} />
              </FormaConAviso>
            </Tarjeta>
            <Tarjeta titulo={t('cfg.unidades_calibradas')} info="configuracion.unidades">
              <p className="muted sm">{t('cfg.placas_con_consumo_propio_que_le')}</p>
              <Tabla etiqueta={t('cfg.rendimiento_base_por_placa')}
                columnas={[{ titulo: t('cfg.placa') }, { titulo: t('cfg.rendimiento_base'), num: true }, { titulo: t('cfg.capacidad_de_tanque'), num: true }]}
                filas={unidades.map(([placa, u]) => ({ clave: placa, celdas: [<b key="p">{placa}</b>, `${u.rendimientoBase} km/L`, `${u.capacidadTanque} L`] }))}
                vacio={{ titulo: t('cfg.ninguna_placa_calibrada'), sub: t('cfg.todas_usan_el_rendimiento_por_defecto') }} />
            </Tarjeta>
          </div>
        </>
      )}
    </section>
  );
}
