import { LogoMarca } from '@/app/ui-proto/logo-marca';
import type { ReactNode } from 'react';
import { mxn, numero, fechaCorta, fechaHoraMx } from '@/lib/formato';
import type { FichaCliente } from '@/lib/admin/ficha-cliente';
import type { InterruptorPipelineTenant } from '@/lib/admin/negocio';
import type { CasillaArranque } from '@/lib/admin/arranque';
import type { Persona } from '@/lib/admin/personas';
import { NOMBRE_AGENTE, nombreDeRol, type AgenteCliente } from '@/lib/auth/roles';
import {
  BotonEnlace, FilaLista, Insignia, Lista, Rejilla, SinDato, Tabla, Tarjeta, Vacio, type TonoInsignia,
} from '@/app/ui-proto/piezas';
import { Anillo } from '@/app/ui-proto/visual/graficas-visual';
import type { AccionDeForma } from '@/app/ui-proto/logica/resultado';
import { CampoTexto, FormaConAviso } from '../../bo/formas-compat';
import { SeccionInterruptores } from '../../observabilidad/interruptores-ui';
import { BotonCapa } from '../../bo/capas-bo';
import { VacioCorto } from '../../bo/por-mes';
import { pillTicket } from '../../../dashboard/soporte/estatus';
import { SeccionesFicha } from './secciones';
import { AgentesProximamente } from './agentes-proximamente';

import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trAdminFlotasEs } from '@/lib/i18n/tr_admin';
import { crearTraductor } from '@/lib/i18n/traducir';
import { vis_admin } from '@/lib/i18n/es/vis_admin';

const TV_ES: TrDe<'vis_admin'> = crearTraductor('es', vis_admin, vis_admin).t;
// ═══════════════════════════════════════════════════════════════════════════
// LA FICHA 360 — el contenido, exportado (patrón page+contenido para poder mirarlo en preview sin sesión). Seis secciones:
// Resumen · Equipo · Plan y cobro · Arranque y fiscal · Controles · Baja. Cada sección degrada POR SU LADO a «no se pudo leer»:
// jamás un cero con cara de medición (los null vienen del lector, sección por sección).
// ═══════════════════════════════════════════════════════════════════════════

const TONO_SUSCRIPCION: Record<string, TonoInsignia> = { activa: 'ok', prueba: 'alerta', morosa: 'critico', pausada: 'gris', cancelada: 'gris' };
const TONO_CORRIDA: Record<string, TonoInsignia> = { ok: 'ok', parcial: 'alerta', fallo: 'critico' };
const TONO_CASILLA: Record<CasillaArranque['estado'], TonoInsignia> = { ok: 'ok', pendiente: 'alerta', sin_medir: 'gris' };
const rotuloCasilla = (t: TrDe<'admin_flotas'>): Record<CasillaArranque['estado'], string> => ({ ok: t('ficha.hecho'), pendiente: t('ficha.pendiente'), sin_medir: t('flotas_ficha.sin_dato') });
// Fase 4f: cinco secciones; la baja vive dentro de Equipo (es persona por persona).
export const SECCIONES_FICHA = ['resumen', 'equipo', 'plan', 'arranque', 'controles'] as const;

export interface DatosArranque {
  casillas: CasillaArranque[];
  /** Slot de la declaración del 15 % (formulario con su acción). `undefined` = no se monta (previews). */
  declaracion?: ReactNode;
}

export function Ficha360({
  f, seccionInicial = 'resumen', personas, accesoLegible, arranque, interruptoresPipeline, accionInterruptorPipeline,
  agenteChofer, accionAgenteChofer, agentesProximamente, accionAgenteProximamente, gestionPlan, t = trAdminFlotasEs, tv = TV_ES,
}: {
  f: FichaCliente;
  seccionInicial?: string;
  /** Personas de ESTA flota. `null` = no se pudo leer. */
  personas?: Persona[] | null;
  /** `false` = no se pudo leer el último acceso (Auth): se pinta «sin dato», nunca «nunca entró». */
  accesoLegible?: boolean;
  /** `undefined` = la ficha no la monta (previews); `null` = la lectura falló. */
  arranque?: DatosArranque | null;
  /** El bloque «Plan de esta flota» (`GestionPlan`). `undefined` = no se monta (previews). */
  gestionPlan?: ReactNode;
  /** ADM-6: las palancas del pipeline del chofer de ESTA flota (mig. 0297). `null` = no se pudo leer. */
  interruptoresPipeline?: InterruptorPipelineTenant[] | null;
  accionInterruptorPipeline?: AccionDeForma;
  /** A5-01: la compuerta `agente_chofer_habilitado` (0859) de esta flota. */
  agenteChofer?: { habilitado: boolean; razon: 'habilitado' | 'apagado' | 'compuerta_ilegible' };
  accionAgenteChofer?: AccionDeForma;
  /** Los agentes que esta flota ve como «Próximamente» (1038). `undefined` = no se monta (previews); `null` = la lectura falló. */
  agentesProximamente?: readonly AgenteCliente[] | null;
  accionAgenteProximamente?: AccionDeForma; t?: TrDe<'admin_flotas'>; tv?: TrDe<'vis_admin'>;
}) {

  const error = (texto: string) => <Vacio titulo={texto} icono="alert" />;
  const senales = f.pmf === null ? null : [
    { clave: 'pdf', medida: f.pmf.descargas.medida, texto: f.pmf.descargas.medida
      ? t('flotas_ficha.pdf_de_liquidaciones_descargadas', { porCliente: numero(f.pmf.descargas.porCliente), liquidaciones: numero(f.pmf.descargas.liquidaciones), soloDemo: f.pmf.descargas.soloDemo > 0 ? t('px.solo_demo', { n: numero(f.pmf.descargas.soloDemo) }) : '' })
      : t('flotas_ficha.pdf_sin_liquidaciones_que') },
    { clave: 'sola', medida: f.pmf.comprobacionSola.medida, texto: f.pmf.comprobacionSola.medida
      ? t('flotas_ficha.comprobacion_sola_de_viajes', { sinRecordatorio: numero(f.pmf.comprobacionSola.sinRecordatorio), liquidados: numero(f.pmf.comprobacionSola.liquidados) })
      : t('flotas_ficha.comprobacion_sola_sin_viajes') },
    { clave: 'tickets', medida: f.pmf.tickets.medida, texto: f.pmf.tickets.medida
      ? t('flotas_ficha.tickets_abiertos_por_la', { delCliente: numero(f.pmf.tickets.delCliente), deLikida: numero(f.pmf.tickets.deLikida) })
      : t('flotas_ficha.tickets_ninguno_todavia_a') },
  ];

  const resumen = (
    <>
      <Rejilla cols="g2">
        <Tarjeta titulo={t('flotas_ficha.senales_de_uso')}>
          {senales === null ? error(t('flotas_ficha.no_se_pudieron_leer_4')) : (
            <Lista>{senales.map((x) => <FilaLista key={x.clave} titulo={x.texto} fin={x.medida ? null : <SinDato texto={t('flotas_ficha.sin_dato')} />} />)}</Lista>
          )}
        </Tarjeta>
        <Tarjeta titulo={t('flotas_ficha.soporte')} accion={<BotonEnlace href="/admin/soporte" variante="g" tam="sm">{t('flotas_ficha.ver_soporte')}</BotonEnlace>}>
          {f.tickets === null ? error(t('flotas_ficha.no_se_pudieron_leer')) : f.tickets.length === 0 ? <Vacio titulo={t('flotas_ficha.sin_tickets_de_esta')} icono="help" /> : (
            <Lista>
              {f.tickets.slice(0, 5).map((x) => (
                <FilaLista key={x.id} titulo={x.asunto}
                  fin={<Insignia tono={x.estado === 'resuelto' ? 'ok' : x.horasRestantes !== null && x.horasRestantes < 0 ? 'critico' : 'gris'}>{pillTicket(x.estado).etiqueta}</Insignia>} />
              ))}
            </Lista>
          )}
        </Tarjeta>
      </Rejilla>
      <div className="mt">
        <Tarjeta titulo={t('flotas_ficha.ultimas_corridas_de_agentes')} variante="flush">
          {f.corridas === null ? error(t('flotas_ficha.no_se_pudieron_leer_2')) : (
            <Tabla
              etiqueta={t('flotas_ficha.corridas_de_agentes_de')} vacio={{ titulo: t('flotas_ficha.sin_corridas_de_agentes'), icono: 'agent' }}
              columnas={[{ titulo: t('flotas_ficha.agente'), movil: 'a' }, { titulo: t('flotas_ficha.estado'), movil: 'b' }, { titulo: t('flotas_ficha.cuando') }]}
              filas={f.corridas.map((c, i) => ({ clave: `${c.agente}-${c.fin}-${i}`, celdas: [<b key="a">{c.agente}</b>, <Insignia key="e" tono={TONO_CORRIDA[c.estado] ?? 'gris'}>{c.estado}</Insignia>, `${c.disparo} · ${fechaCorta(c.fin)}`] }))}
            />
          )}
        </Tarjeta>
      </div>
      <p className="muted sm mt">
        {!f.origenLegible ? t('flotas_ficha.origen_ilegible_ahora_mismo')
          : f.origen ? `${t('flotas_ficha.nacio_del_pipeline')} ${f.origen.empresa} (${f.origen.fuente}${f.origen.cerradoEn ? ` · ${fechaCorta(f.origen.cerradoEn)}` : ''}).`
            : t('flotas_ficha.no_nacio_del_pipeline')}
      </p>
    </>
  );

  const equipo = (
    <>
      <Tarjeta variante="flush" etiqueta={t('flotas_ficha.personas_de_esta_flota')}>
        {personas === null || personas === undefined ? error(t('flotas_ficha.no_se_pudo_leer')) : (
          <Tabla
            etiqueta={t('flotas_ficha.personas_de_la_flota')}
            vacio={{ titulo: t('flotas_ficha.nadie_puede_entrar_todavia'), sub: t('flotas_ficha.da_de_alta_a'), icono: 'users' }}
            columnas={[{ titulo: t('flotas_ficha.persona'), movil: 'a' }, { titulo: t('flotas_ficha.rol'), movil: 'c' }, { titulo: t('flotas_ficha.estado'), movil: 'b' }, { titulo: t('flotas_ficha.ultimo_acceso'), movil: 'd' }]}
            filas={personas.map((p) => ({
              clave: p.id,
              celdas: [
                <span key="p"><b>{p.nombre ?? t('px.sin_nombre')}</b> <span className="muted sm">{p.email}</span></span>, nombreDeRol(p.rol),
                <Insignia key="e" tono={p.estado === 'activa' ? 'ok' : p.estado === 'baja' ? 'gris' : 'critico'}>
                  {p.estado === 'activa' ? t('px.activa') : p.estado === 'baja' ? t('flotas_ficha.de_baja') : t('flotas_ficha.sin_cuenta_de_acceso')}
                </Insignia>,
                !accesoLegible ? <SinDato texto={t('flotas_ficha.sin_dato')} /> : p.nuncaEntro ? t('flotas_ficha.nunca_entro') : p.ultimoAcceso ? fechaHoraMx(p.ultimoAcceso) : '—',
              ],
            }))}
          />
        )}
      </Tarjeta>
      <p className="muted sm mt">{t('f4f.fi_baja')}</p>
    </>
  );

  const plan = (
    <Rejilla cols="g2">
      <Tarjeta titulo={t('flotas_ficha.plan_de_esta_flota')}
        accion={gestionPlan !== undefined ? <BotonCapa texto={t('flotas_ficha.administrar_el_plan')} titulo={t('flotas_ficha.administrar_el_plan')} tam="sm" icono="settings">{gestionPlan}</BotonCapa> : null}>
        {!f.suscripcionLegible ? error(t('flotas_ficha.no_se_pudo_leer_2')) : f.suscripcion ? (
          <dl className="kv">
            <dt>{t('flotas.plan')}</dt><dd>{f.suscripcion.planNombre}</dd>
            <dt>{t('flotas_ficha.estado')}</dt><dd><Insignia tono={TONO_SUSCRIPCION[f.suscripcion.estado] ?? 'gris'}>{f.suscripcion.estado}</Insignia></dd>
            <dt>{t('px.desde')}</dt><dd>{fechaCorta(f.suscripcion.inicio)}</dd>
          </dl>
        ) : <p>{t('flotas_ficha.sin_suscripcion_todavia_no')} {f.tenant.plan}.</p>}
      </Tarjeta>
      <Tarjeta titulo={t('flotas_ficha.facturas_saas')} accion={<BotonEnlace href="/admin/facturas" variante="g" tam="sm">{t('px.ver_facturas')}</BotonEnlace>}>
        {f.facturasSaas === null ? error(t('flotas_ficha.no_se_pudieron_leer_3')) : f.facturasSaas.length === 0 ? <VacioCorto titulo={t('flotas_ficha.sin_facturas_emitidas')} icono="invoice" /> : (
          <Tabla
            etiqueta={t('flotas_ficha.facturas_saas_de_la')}
            columnas={[{ titulo: t('flotas_ficha.periodo') }, { titulo: t('flotas_ficha.monto'), num: true }, { titulo: t('flotas_ficha.estado') }]}
            filas={f.facturasSaas.map((x) => ({ clave: x.id, celdas: [`${fechaCorta(x.periodoInicio)} – ${fechaCorta(x.periodoFin)}`, mxn(x.monto), x.estado] }))}
          />
        )}
      </Tarjeta>
    </Rejilla>
  );

  // Las mismas casillas de la tabla. Una que no se pudo leer se dice aparte: ni cuenta como hecha ni como faltante.
  const casillas = arranque?.casillas ?? [];
  const hechas = casillas.filter((c) => c.estado === 'ok').length;
  const faltan = casillas.filter((c) => c.estado === 'pendiente').length;
  const sinLeer = casillas.length - hechas - faltan;

  const arranqueSec = (
    <Tarjeta variante="flush" etiqueta={t('flotas_ficha.arranque_de_la_flota')}>
      {arranque === null ? error(t('flotas_ficha.no_se_pudo_leer_3')) : (
        <>
        {casillas.length > 0 ? (
          <div className="bo-pie">
            <Anillo
              hecho={hechas} total={casillas.length} lado={112} aria={t('flotas_ficha.arranque_de_la_flota')}
              sub={<><b>{tv('ficha.listas', { n: numero(hechas), total: numero(casillas.length) })}</b><p className="muted sm">{faltan === 0 ? (sinLeer > 0 ? '' : tv('ficha.nada_pendiente')) : faltan === 1 ? tv('ficha.pendiente') : tv('ficha.pendientes', { n: numero(faltan) })}{sinLeer > 0 ? ` ${tv('ficha.sin_leer', { n: numero(sinLeer) })}` : ''}</p></>}
            />
          </div>
        ) : null}
        <Tabla
          etiqueta={t('flotas_ficha.casillas_de_arranque')}
          columnas={[{ titulo: t('flotas_ficha.casilla'), movil: 'a' }, { titulo: t('flotas_ficha.estado'), movil: 'b' }, { titulo: t('flotas_ficha.resolver'), num: true }]}
          filas={casillas.map((c) => ({
            clave: c.clave,
            celdas: [
              <b key="c">{c.texto}</b>, <Insignia key="e" tono={TONO_CASILLA[c.estado]}>{rotuloCasilla(t)[c.estado]}</Insignia>,
              c.estado === 'ok' ? '' : <BotonEnlace key="i" href={c.href} tam="sm">{c.accion.charAt(0).toLocaleUpperCase('es') + c.accion.slice(1)}</BotonEnlace>,
            ],
          }))}
        />
        </>
      )}
    </Tarjeta>
  );

  const hayControles = (interruptoresPipeline !== undefined && accionInterruptorPipeline) || (agenteChofer !== undefined && accionAgenteChofer) || (agentesProximamente !== undefined && accionAgenteProximamente) || arranque?.declaracion !== undefined;
  const apagados = interruptoresPipeline?.filter((i) => i.apagado).length ?? 0;
  const controles = !hayControles ? null : (
    <Tarjeta etiqueta={t('flotas_ficha.controles')}>
      <Lista>
        {arranque?.declaracion !== undefined ? (
          <FilaLista icono="doc" titulo={t('flotas_ficha.declaracion_del_15_rfa')}
            fin={<BotonCapa texto={t('px.editar')} titulo={t('flotas_ficha.declaracion_del_15_rfa')} tam="sm">{arranque.declaracion}</BotonCapa>} />
        ) : null}
        {agentesProximamente !== undefined && accionAgenteProximamente ? (
          <FilaLista icono="agent" titulo={t('prox.titulo')}
            sub={agentesProximamente === null ? t('px.no_se_pudo_leer') : agentesProximamente.length === 0 ? t('prox.ninguno') : agentesProximamente.map((a) => NOMBRE_AGENTE[a]).join(', ')}
            fin={agentesProximamente ? (
              <BotonCapa texto={t('px.cambiar')} titulo={t('prox.titulo')} tam="sm">
                <AgentesProximamente tenantId={f.tenant.id} marcados={agentesProximamente} accion={accionAgenteProximamente} />
              </BotonCapa>
            ) : null} />
        ) : null}
        {interruptoresPipeline !== undefined && accionInterruptorPipeline ? (
          <FilaLista icono="sliders" titulo={t('flotas_ficha.pipeline_del_chofer_palancas')}
            sub={interruptoresPipeline === null ? t('flotas_ficha.no_se_pudieron_leer_5') : apagados > 0 ? t('px.palancas_apagadas', { n: apagados }) : t('px.palancas_encendidas')}
            fin={interruptoresPipeline ? (
              <BotonCapa texto={t('px.abrir')} titulo={t('flotas_ficha.pipeline_del_chofer_palancas')} tam="sm" ancho={620}>
                <SeccionInterruptores
                  interruptores={interruptoresPipeline.map((i) => ({
                    id: `pipeline:${i.pipeline}`, apagado: i.apagado, motivo: i.motivo, cambiadoPorNombre: i.cambiadoPorNombre, cambiadoEn: i.cambiadoEn,
                  }))}
                  accion={accionInterruptorPipeline}
                />
              </BotonCapa>
            ) : null} />
        ) : null}
        {agenteChofer !== undefined && accionAgenteChofer ? (
          <FilaLista logo={<LogoMarca id="whatsapp" tam="m" />} titulo={t('flotas_ficha.agente_5_escribirle_a')} sub={t('flotas_ficha.mientras_este_apagado_el')}
            fin={(
              <>
                <Insignia tono={agenteChofer.habilitado ? 'ok' : agenteChofer.razon === 'compuerta_ilegible' ? 'critico' : 'gris'}>
                  {agenteChofer.habilitado ? t('px.habilitado') : agenteChofer.razon === 'compuerta_ilegible' ? t('flotas_ficha.no_se_pudo_leer_4') : t('flotas_ficha.apagado')}
                </Insignia>
                <BotonCapa texto={t('px.cambiar')} titulo={t('flotas_ficha.agente_5_escribirle_a')} tam="sm">
                  <FormaConAviso
                    accion={accionAgenteChofer} boton={agenteChofer.habilitado ? t('flotas_ficha.deshabilitar_el_agente_5') : t('flotas_ficha.habilitar_el_agente_5')}
                    confirmar={agenteChofer.habilitado ? undefined : {
                      titulo: t('flotas_ficha.habilitar_el_agente_5_2'),
                      descripcion: t('flotas_ficha.desde_ahora_el_agente'),
                      etiquetaConfirmar: t('flotas_ficha.si_habilitar'),
                    }}
                  >
                    <input type="hidden" name="operacion" value={agenteChofer.habilitado ? 'deshabilitar' : 'habilitar'} />
                    <CampoTexto etiqueta={t('flotas_ficha.motivo_queda_en_la')} name="motivo" required ayuda={t('flotas_ficha.ej_piloto_autorizado_por')} />
                  </FormaConAviso>
                </BotonCapa>
              </>
            )} />
        ) : null}
      </Lista>
    </Tarjeta>
  );

  return (
    <SeccionesFicha
      inicial={seccionInicial}
      secciones={[
        { valor: 'resumen', etiqueta: t('flotas_ficha.resumen'), contenido: resumen },
        { valor: 'arranque', etiqueta: t('flotas_ficha.arranque_y_fiscal'), contenido: arranqueSec },
        { valor: 'equipo', etiqueta: t('flotas_ficha.equipo'), contenido: equipo },
        { valor: 'plan', etiqueta: t('flotas_ficha.plan_y_cobro'), contenido: plan },
        { valor: 'controles', etiqueta: t('flotas_ficha.controles'), contenido: controles },
      ]}
    />
  );
}

/** Las cuatro cifras de la ficha, de operación y costo; personas y arranque se cuentan en sus secciones. `null` = la lectura falló: «sin dato», nunca 0. */
export interface CifraFicha { clave: string; etiqueta: string; valor: number | null; formato: 'num' | 'money' | 'usd'; sub?: string }
export function cifrasFicha(f: FichaCliente, t: TrDe<'admin_flotas'> = trAdminFlotasEs): CifraFicha[] {
  const caida = t('px.no_se_pudo_leer');
  return [
    { clave: 'viajes', etiqueta: t('flotas_ficha.viajes_liquidados'), valor: f.operacion?.viajesLiquidados ?? null, formato: 'num', sub: f.operacion ? undefined : caida },
    { clave: 'monto', etiqueta: t('flotas_ficha.monto_comprobado'), valor: f.operacion?.montoComprobado ?? null, formato: 'money', sub: f.operacion ? undefined : caida },
    { clave: 'revisar', etiqueta: t('flotas_ficha.liquidaciones_por_revisar'), valor: f.operacion?.porRevisar ?? null, formato: 'num', sub: f.operacion ? undefined : caida },
    {
      clave: 'ia', etiqueta: t('flotas_ficha.costo_de_ia_30'), valor: f.consumoIa?.d30Usd ?? null, formato: 'usd',
      sub: f.consumoIa ? t('flotas_ficha.usd_historico', { historicoUsd: numero(f.consumoIa.historicoUsd) }) : caida,
    },
  ];
}

/** El encabezado de la ficha (lo monta `page.tsx`). «Entrar como esta flota» es la puerta firmada de Flotas, no un enlace. */
export function encabezadoFicha(f: FichaCliente, t: TrDe<'admin_flotas'> = trAdminFlotasEs) {
  return {
    titulo: f.tenant.nombre,
    apoyo: t('flotas_ficha.plan', { plan: f.suscripcion?.planNombre ?? f.tenant.plan, creadoEn: f.tenant.creadoEn ? t('ficha.alta_fecha', { fecha: fechaCorta(f.tenant.creadoEn) }) : '' }) + (f.suscripcion ? ` · ${f.suscripcion.estado}` : ''),
    acciones: (
      <>
        <BotonEnlace href="/admin/flotas" variante="g">{t('flotas_ficha.volver_a_clientes')}</BotonEnlace>
        <BotonEnlace href={`/admin/equipo?flota=${f.tenant.id}`} icono="users">{t('flotas_ficha.gestionar_en_equipo')}</BotonEnlace>
        <BotonEnlace href={`/dashboard?tenant=${f.tenant.id}&rol=flota_admin`} variante="p" icono="eye">{t('flotas_ficha.ver_su_panel')}</BotonEnlace>
      </>
    ),
  };
}
