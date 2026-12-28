import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { mxn } from '@/lib/formato';
import { requireSuperadmin } from '@/lib/auth/guard';
import { anotarAccionAdmin, pasoExtraSuperadmin, AVISO_SIN_BITACORA } from '@/lib/admin/acciones_riesgo';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { leerONull } from '@/lib/observability/leer_o_null';
import { getPlanes, guardarPriceDePlan, listarSuscripcionesVivas, type Plan, type Suscripcion } from '@/lib/saas/suscripcion';
import { stripeConfigurado, modoStripe, webhookConfigurado } from '@/lib/saas/stripe';
import { datosBancarios } from '@/lib/saas/transferencia';
import { facturapiConfigurado, modoFacturapi } from '@/lib/saas/facturapi';
import { Franja, type TonoParte } from '@/app/ui-proto/visual/graficas-visual';
import { Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Campo, CampoOpciones, FormaBo } from '../bo/campos';
import { BotonCapa } from '../bo/capas-bo';
import { conParams, PestanasBo, uno, type ParamsPagina } from '../bo/piezas-bo';
import { mensajeDeFalla } from '../mensaje-falla';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { accionGestionarPlan } from '../flotas/acciones-plan';
import '../bo/bo.css';
import { LogoMarca } from '@/app/ui-proto/logo-marca';

export const dynamic = 'force-dynamic';

const BASE = '/admin/costos-facturacion';

/**
 * Liga un plan con su price de Stripe.
 *
 * EL MONTO NO SE TECLEA AQUÍ, y esa es la decisión de diseño de esta pantalla.
 * Si el precio de la base y el de Stripe se capturaran por separado, el panel
 * podría decir "$2,400/mes" mientras Stripe cobra otra cosa — y esa diferencia
 * la descubre el cliente en su estado de cuenta, con toda la razón de reclamar.
 * `guardarPriceDePlan` LEE el monto de Stripe y lo espeja en la base.
 */
async function accionPrecio(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
  'use server';
  const { t } = await getT('admin_dinero');
  const s = await requireSuperadmin();
  // Confirmación extra (step-up reutilizado; apagada mientras no se encienda LIKIDA_TOTP_ESCALONADO): cambiar el price mueve lo que se cobra.
  const pasoMfa = await pasoExtraSuperadmin('dinero_saas', s);
  if (pasoMfa) return { error: pasoMfa };
  const clave = String(fd.get('plan') ?? '');
  const price = String(fd.get('price') ?? '');
  try {
    const { montoMensual, moneda, ivaIncluido } = await guardarPriceDePlan(clave, price);
    revalidatePath('/admin/costos-facturacion');
    revalidatePath('/dashboard/suscripcion');
    // Huella del acto (plan.price_guardado): quién ligó qué price a qué plan. El monto y el criterio de IVA son los LEÍDOS de Stripe.
    const anotado = await anotarAccionAdmin({
      actor: s, tenantId: null, accion: 'plan.price_guardado', entidad: 'plan', entidadId: clave,
      detalle: { price_id: price.trim(), monto_mensual: montoMensual, moneda, iva_incluido: ivaIncluido },
    });
    const nota = anotado ? '' : AVISO_SIN_BITACORA;
    // El criterio del IVA se dice en el mismo mensaje que el monto: son la misma
    // pregunta ("cuánto se cobra") y verlos juntos es lo que permite notar que
    // falta uno. Sin criterio no se puede emitir, y eso se dice aquí y no
    // cuando alguien apriete "Emitir" y no entienda por qué se negó.
    if (ivaIncluido === null) {
      return { ok: t('neg5.cf_precio_sin_iva', { clave, monto: mxn(montoMensual), moneda, nota }) };
    }
    return { ok: t('neg5.cf_precio_ok', { clave, monto: mxn(montoMensual), moneda, iva: ivaIncluido ? t('neg5.cf_iva_incluido') : t('neg5.cf_mas_iva'), nota }) };
  } catch (e) {
    return { error: await mensajeDeFalla(e, 'verbo.costos_guardar_precio') };
  }
}

const ESTADOS_SUSCRIPCION = ['prueba', 'activa', 'morosa', 'pausada'] as const;
const TONO_SUSCRIPCION: Record<Suscripcion['estado'], TonoInsignia> = { prueba: 'gris', activa: 'ok', morosa: 'critico', pausada: 'alerta', cancelada: 'gris' };
/** El color de cada estado en la franja; el estado siempre va escrito al lado. */
const TONO_FRANJA: Record<Suscripcion['estado'], TonoParte> = { activa: 'ok', prueba: 'medio', morosa: 'critico', pausada: 'alerta', cancelada: 'claro' };
const rotuloSuscripcion = (t: TrDe<'admin_dinero'>): Record<Suscripcion['estado'], string> => ({
  prueba: t('costos_facturacion.en_prueba'), activa: t('neg5.cf_s_activa'), morosa: t('neg5.cf_s_morosa'), pausada: t('neg5.cf_s_pausada'), cancelada: t('neg5.cf_s_cancelada'),
});
/** El criterio de IVA de un precio, en palabras (mismo criterio que `etiquetaIva`). */
const rotuloIva = (criterio: boolean | null, t: TrDe<'admin_dinero'>): string => (criterio === true ? t('neg5.cf_iva_incluido_min') : criterio === false ? '+ IVA' : t('costos_facturacion.iva_sin_declarar'));

/**
 * Facturas · Planes y precios: el plan de cada flota (asignar, activar, pausar, cancelar) y el precio de Stripe de cada plan. Emitir la
 * mensualidad y marcar un pago viven en Facturas. `null` es «no se pudo leer», `[]` es «no hay nada»: cada lectura cae por su lado y se dice.
 */
export default async function CostosFacturacionPage({ searchParams }: { searchParams: Promise<ParamsPagina> }) {
  const { t } = await getT('admin_dinero');
  const { t: tb } = await getT('admin_bo');
  const { t: tv } = await getT('vis_admin');
  // A39-S05-01/S06-01: puerta PROPIA en el render (el layout no se re-ejecuta en una petición RSC parcial).
  await requireSuperadmin();
  const sp = (await searchParams) ?? {};
  const filtroEstado = uno(sp.estado);
  const hayStripe = stripeConfigurado();
  const modo = modoStripe();
  // Sin Stripe no se piden los planes: la sección se reemplaza por el aviso de qué falta.
  const [r, planes, suscripciones] = await Promise.all([
    leerONull('admin.resumen_negocio', getResumenNegocio),
    hayStripe ? leerONull('admin.planes', getPlanes) : Promise.resolve<Plan[]>([]),
    leerONull('admin.suscripciones', listarSuscripcionesVivas),
  ]);
  const flotas = r ? r.flotas.map((f) => ({ id: f.id, nombre: f.nombre })) : null;
  const porTenant = new Map((suscripciones ?? []).map((s) => [s.tenantId, s]));
  const filasFlota = (flotas ?? []).map((f) => ({ ...f, suscripcion: porTenant.get(f.id) ?? null }))
    .filter((f) => (filtroEstado === 'sin' ? f.suscripcion === null : filtroEstado ? f.suscripcion?.estado === filtroEstado : true));
  const conSuscripcion = (flotas ?? []).filter((f) => porTenant.has(f.id)).length;
  // Todas las flotas por estado de su suscripción (sin el filtro de la tabla): las partes suman el total de flotas.
  const porEstado = (['activa', 'prueba', 'morosa', 'pausada', 'cancelada'] as const)
    .map((e) => ({ etiqueta: rotuloSuscripcion(t)[e], valor: (flotas ?? []).filter((f) => porTenant.get(f.id)?.estado === e).length, tono: TONO_FRANJA[e] }));
  const reparto = [...porEstado, { etiqueta: t('costos_facturacion.sin_plan_asignado'), valor: (flotas ?? []).length - conSuscripcion, tono: 'claro' as const }].filter((p) => p.valor > 0);
  const contables = planes ? planes.filter((p) => p.stripePriceId && p.precioIvaIncluido !== null).length : null;
  const legibles = flotas !== null && suscripciones !== null;
  const sd = tb('comun.sin_dato');
  const noLeido = tb('comun.no_se_pudo_leer');

  const faltas: Array<{ tono: 'alerta' | 'critico'; titulo: string; texto: string }> = [];
  if (!datosBancarios()) faltas.push({ tono: 'alerta', titulo: t('costos_facturacion.sin_cuenta_de_cobro'), texto: t('costos_facturacion.faltan_la_clabe_el') });
  if (!hayStripe) faltas.push({ tono: 'alerta', titulo: t('costos_facturacion.stripe_sin_conectar'), texto: t('costos_facturacion.sin_la_llave_de') });
  else if (!webhookConfigurado()) faltas.push({ tono: 'critico', titulo: t('costos_facturacion.falta_el_secreto_del'), texto: t('costos_facturacion.se_puede_mandar_a') });

  const timbra = facturapiConfigurado();
  const enProduccion = timbra && modoFacturapi() === 'produccion';
  const opcionesFlota = (flotas ?? []).map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>);
  const elige = <option value="">{t('neg5.elige')}</option>;

  return (
    <>
      <EncabezadoPagina
        titulo={tb('tab.planes')} sub={tb('pla.sub')}
        acciones={flotas && flotas.length > 0 ? (
          <>
            <BotonCapa texto={tb('pla.cambiar_estado')} titulo={tb('pla.cambiar_estado')}>
              <FormaBo accion={accionGestionarPlan} boton={t('neg5.cf_aplicar')}>
                <CampoOpciones etiqueta={t('costos_facturacion.flota')} name="tenantId" required defaultValue="">{elige}{opcionesFlota}</CampoOpciones>
                <CampoOpciones etiqueta={t('costos_facturacion.que_hacer')} name="operacion" required defaultValue="activar" ayuda={t('costos_facturacion.activar_la_cuenta_para')}>
                  <option value="activar">{t('costos_facturacion.activar_la_suscripcion')}</option>
                  <option value="pausar">{t('costos_facturacion.pausar_la_suscripcion')}</option>
                </CampoOpciones>
              </FormaBo>
              <hr className="bo-corte" />
              <FormaBo
                accion={accionGestionarPlan} boton={t('neg5.cf_cancelar_susc')} variante="d"
                confirmar={{
                  titulo: t('costos_facturacion.cancelar_la_suscripcion_de'), descripcion: t('costos_facturacion.la_suscripcion_queda_cancelada'),
                  etiquetaConfirmar: t('costos_facturacion.si_cancelar'),
                }}
              >
                <input type="hidden" name="operacion" value="cancelar" />
                <CampoOpciones etiqueta={t('costos_facturacion.flota')} name="tenantId" required defaultValue="">{elige}{opcionesFlota}</CampoOpciones>
              </FormaBo>
            </BotonCapa>
            <BotonCapa texto={tb('pla.asignar')} titulo={tb('pla.asignar')} variante="p" icono="plus">
              {planes === null ? <p role="alert">{t('costos_facturacion.no_se_pudieron_leer_2')}</p> : (
                <FormaBo accion={accionGestionarPlan} boton={t('neg5.cf_asignar_cambiar')}>
                  <p className="muted mb">{t('costos_facturacion.asignar_crea_la_suscripcion')}</p>
                  <input type="hidden" name="operacion" value="asignar" />
                  <CampoOpciones etiqueta={t('costos_facturacion.flota')} name="tenantId" required defaultValue="">{elige}{opcionesFlota}</CampoOpciones>
                  <CampoOpciones etiqueta={t('costos_facturacion.plan')} name="planClave" required defaultValue="" ayuda={t('costos_facturacion.solo_se_asignan_planes')}>
                    {elige}{planes.map((p) => <option key={p.clave} value={p.clave}>{p.nombre}</option>)}
                  </CampoOpciones>
                </FormaBo>
              )}
            </BotonCapa>
          </>
        ) : undefined}
      />
      <PestanasBo grupo="facturas" activa="/admin/costos-facturacion" t={tb} />

      {faltas.length > 0 ? (
        <div className="card soft mb" role="status"><div className="card-b stack">
          {faltas.map((f) => <p key={f.titulo}><Insignia tono={f.tono}>{f.titulo}</Insignia> <span className="muted">{f.texto}</span></p>)}
        </div></div>
      ) : null}

      <FilaKpi columnas={3}>
        <Kpi icono="building" etiqueta={t('costos_facturacion.flotas_con_plan_asignado')} valor={legibles ? t('neg5.n_de_m', { n: conSuscripcion, m: flotas.length }) : <span className="sd">{sd}</span>} sub={legibles ? t('costos_facturacion.sin_plan_asignado_no') : noLeido} />
        <Kpi icono="tag" etiqueta={t('costos_facturacion.planes_que_se_pueden')} valor={hayStripe && planes !== null ? t('neg5.n_de_m', { n: contables ?? 0, m: planes.length }) : <span className="sd">{sd}</span>}
          sub={!hayStripe ? t('costos_facturacion.stripe_sin_conectar') : planes === null ? noLeido : t('costos_facturacion.necesitan_precio_ligado_y')} />
        <Kpi icono="invoice" etiqueta={t('costos_facturacion.timbrado_de_cfdi')} valor={!timbra ? t('costos_facturacion.sin_conectar') : enProduccion ? t('costos_facturacion.produccion') : t('costos_facturacion.en_prueba')}
          sub={timbra ? t('costos_facturacion.se_timbra_al_marcar') : t('costos_facturacion.el_pago_queda_valido')} />
      </FilaKpi>

      <div className="toolbar mt">
        <Chips etiqueta={t('costos_facturacion.filtrar_flotas_por_estado')} items={[
          { href: conParams(BASE, {}, {}), nombre: tb('comun.todas'), activo: filtroEstado === '' },
          { href: conParams(BASE, {}, { estado: 'sin' }), nombre: t('costos_facturacion.sin_plan_asignado'), activo: filtroEstado === 'sin' },
          ...ESTADOS_SUSCRIPCION.map((e) => ({ href: conParams(BASE, {}, { estado: e }), nombre: rotuloSuscripcion(t)[e], activo: filtroEstado === e })),
        ]} />
      </div>
      <Tarjeta titulo={t('costos_facturacion.plan_de_cada_flota')} variante="flush">
        {legibles && filtroEstado === '' && reparto.length > 1 ? <div className="bo-pie"><Franja partes={reparto} total={flotas.length} aria={tv('planes.reparto')} /></div> : null}
        <Tabla
          etiqueta={t('costos_facturacion.plan_y_estado_de')}
          columnas={[
            { titulo: t('costos_facturacion.flota'), movil: 'a' }, { titulo: t('costos_facturacion.plan'), movil: 'c' }, { titulo: t('costos_facturacion.estado'), movil: 'b' },
            { titulo: t('costos_facturacion.corte_del_periodo') }, { titulo: t('costos_facturacion.se_gestiona'), movil: 'd' },
          ]}
          vacio={flotas === null ? { titulo: t('costos_facturacion.no_se_pudo_leer_4'), icono: 'alert' }
            : suscripciones === null ? { titulo: t('costos_facturacion.no_se_pudo_leer_5'), icono: 'alert' }
              : flotas.length === 0 ? { titulo: t('costos_facturacion.sin_flotas_dadas_de'), sub: t('costos_facturacion.cada_flota_aparece_aqui'), icono: 'truck' }
                : { titulo: t('costos_facturacion.ninguna_flota_con_ese'), sub: t('costos_facturacion.quita_el_filtro_para'), icono: 'truck' }}
          filas={!legibles ? [] : filasFlota.map((f) => ({
            clave: f.id, href: `/admin/flotas/${f.id}`,
            celdas: [
              <b key="n">{f.nombre}</b>, f.suscripcion?.planNombre ?? <span key="gp" className="bo-guion">—</span>,
              f.suscripcion ? <Insignia key="e" tono={TONO_SUSCRIPCION[f.suscripcion.estado]}>{rotuloSuscripcion(t)[f.suscripcion.estado]}</Insignia> : <Insignia key="e" tono="gris">{t('costos_facturacion.sin_plan_asignado')}</Insignia>,
              f.suscripcion?.periodoFin ? <span key="c">{f.suscripcion.periodoFin} {f.suscripcion.vencida ? <Insignia tono="alerta">{t('neg5.cf_vencido')}</Insignia> : null}</span> : <span key="gc" className="bo-guion">—</span>,
              f.suscripcion ? (f.suscripcion.stripeSubscriptionId ? t('costos_facturacion.en_stripe') : t('costos_facturacion.aqui')) : <span key="gs" className="bo-guion">—</span>,
            ],
          }))}
        />
      </Tarjeta>

      <h2 className="bo-h2">
        {t('costos_facturacion.planes_y_precios')}{' '}
        <Insignia tono={modo === null ? 'critico' : modo === 'prueba' ? 'alerta' : 'ok'}>{modo === null ? t('costos_facturacion.stripe_sin_conectar') : modo === 'prueba' ? t('costos_facturacion.llave_de_prueba') : t('costos_facturacion.produccion')}</Insignia>
      </h2>
      {!hayStripe ? <Tarjeta><Vacio titulo={t('costos_facturacion.falta_conectar_stripe')} sub={t('costos_facturacion.sin_la_llave_de_2')} logo={<LogoMarca id="stripe" tam="g" />} /></Tarjeta>
        : planes === null ? <Tarjeta><Vacio titulo={t('costos_facturacion.no_se_pudieron_leer_3')} icono="alert" /></Tarjeta> : (
          <>
            <Rejilla cols="g3">
              {planes.map((p) => (
                // El criterio del IVA gatea el cobro igual que el precio: un plan con precio y sin criterio NO se puede emitir, y «Se puede contratar» ahí sería falso.
                <Tarjeta key={p.clave} titulo={p.nombre} accion={!p.stripePriceId ? <Insignia tono="gris">{t('costos_facturacion.sin_precio')}</Insignia>
                  : p.precioIvaIncluido === null ? <Insignia tono="critico">{t('costos_facturacion.iva_sin_declarar')}</Insignia> : <Insignia tono="ok">{t('costos_facturacion.se_puede_contratar')}</Insignia>}>
                  <p className="mb">{p.precioMensual === null ? <span className="muted">{t('costos_facturacion.sin_configurar')}</span>
                    : <><b>{mxn(p.precioMensual)}</b> <span className="muted">{t('neg5.cf_al_mes', { iva: rotuloIva(p.precioIvaIncluido, t) })}</span></>}</p>
                  {p.precioMensual !== null && p.precioIvaIncluido === null ? <p className="muted sm mb">{t('neg5.cf_iva_nota', { a: mxn(p.precioMensual), b: mxn(p.precioMensual * 1.16) })}</p> : null}
                  <FormaBo accion={accionPrecio} boton={t('neg5.cf_guardar_price')} variante="s">
                    <input type="hidden" name="plan" value={p.clave} />
                    <Campo etiqueta={t('costos_facturacion.price_id_de_stripe')} name="price" required defaultValue={p.stripePriceId ?? ''} placeholder="price_1Abc..." />
                  </FormaBo>
                </Tarjeta>
              ))}
            </Rejilla>
            <p className="muted sm mt">{t('neg5.cf_monto_no_se_teclea')}</p>
          </>
        )}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.planes') };
}
