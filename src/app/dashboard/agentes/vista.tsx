import { ahoraMs } from '@/lib/saludo';
import { hoyMx, mxnEntero, numero, porcentaje } from '@/lib/formato';
import { contarAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { leerCasetasMes, leerSemanasLiquidadas } from '@/lib/likida/inicio_lecturas';
import { cartaPorteCompletas } from '../resumen-modelo';
import { getEstadoCartaPorte } from '@/lib/likida/carta_porte_datos';
import { getSuscripcion } from '@/lib/saas/suscripcion';
import { agenteProximamenteDeRuta, moduloProximamenteDeRuta, puedeVerArea, puedeVerRuta, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, SinDato, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { Ilustracion, type NombreRender } from '@/app/ui-proto/visual/ilustracion';
import { Barras, Spark } from '@/app/ui-proto/graficas';
import { Cifra } from '@/app/ui-proto/cifra';
import { Icono } from '@/app/ui-proto/iconos';
import { fichasVisiblesInicio } from '../inicio-agentes-estado';
import { leerUltimasCorridas } from '../inicio-cinco-lectores';
import { estadoDeAgente } from '../inicio-cinco-modelo';
import { ICONO_AGENTE } from '../marco/menu-dashboard';
import { textoProximamente } from '../proximamente/contenido';
import { conSufijo } from '../resumen-modelo';
import { leerActividadPortada, leerComprobantesPortada, leerConductoresPortada, leerVigiaPortada } from './cifras-portada';
import { leerEncendidos } from '@/lib/likida/agentes/encendido';
import { QueHara } from './que-hara';

/** El objeto que representa a cada agente en su tarjeta. */
const RENDER_AGENTE: Readonly<Record<string, NombreRender>> = {
  liquidacion: 'liquidacion', peajes: 'caseta', carta_porte: 'expediente', vigia: 'diadema', conductor: 'telefono', comprobantes: 'comprobantes',
};
const RUTA_ATENCION = '/dashboard/agentes/liquidacion/atencion';
const RUTA_CONEXIONES = '/dashboard/conexiones';

async function seguro<R>(f: () => Promise<R>): Promise<R | null> {
  try { return await f(); } catch { return null; }
}

/** Una cifra de la tarjeta: `null` = no hay lectura o no hay dato («sin dato», nunca 0). */
type Medida = [valor: string | null, rotulo: string];

/**
 * La pantalla «Agentes» del prototipo con datos de ESTA flota: arriba, cuántos agentes operan, lo enviado esta semana y lo que espera una
 * decisión; una tarjeta por agente activo con sus cifras medidas y, aparte, los que siguen en «Próximamente» (candado, «sin dato» y qué hará).
 */
export async function VistaAgentes({ tenantId, rol, perfil, proximos, sufijo }: {
  tenantId: string; rol: string; perfil: PerfilTenant | null; proximos: readonly AgenteCliente[]; sufijo: string;
}) {
  const [{ t, idioma }, { t: tr }, { t: ta }] = await Promise.all([getT('proto'), getT('resto'), getT('dashboard_a')]);
  const ahora = ahoraMs();
  const hoy = hoyMx(new Date(ahora));
  const n = (v: number) => numero(v, idioma);
  const veDinero = puedeVerArea(rol, 'dinero');
  const moduloDe = (href: string): AgenteCliente | null => {
    const m = perfil ? moduloProximamenteDeRuta(perfil, href) : null;
    return m && m !== 'base' ? m : agenteProximamenteDeRuta(href, proximos);
  };
  const fichas = fichasVisiblesInicio(rol, perfil, tr).map((f) => ({ ...f, modulo: moduloDe(f.href) }));
  const activas = fichas.filter((f) => f.modulo === null);
  const enEspera = fichas.filter((f) => f.modulo !== null);
  const opera = (clave: string) => activas.some((f) => f.clave === clave);
  const veAtencion = opera('liquidacion') && puedeVerRuta(rol, RUTA_ATENCION, perfil);

  // Los agentes que este usuario abre y que anotan corridas: la gráfica cuenta solo las suyas.
  const conCorridas = activas.flatMap((f) => (f.corridas ? [{ nombre: f.nombre, clave: f.corridas }] : []));

  const [semanas, porDecidir, casetas, cp, corridas, plan, vigia, conductores, comprobantes, actividad, encendidos] = await Promise.all([
    opera('liquidacion') ? leerSemanasLiquidadas(tenantId, hoy) : Promise.resolve(null),
    veAtencion ? contarAtencion(tenantId) : Promise.resolve(null),
    opera('peajes') ? leerCasetasMes(tenantId, hoy) : Promise.resolve(null),
    opera('carta_porte') ? seguro(async () => cartaPorteCompletas(await getEstadoCartaPorte(tenantId))) : Promise.resolve(null),
    leerUltimasCorridas(tenantId),
    // El plan contratado se dice aquí (la pantalla de planes se retiró). Solo a quien ve el dinero de una flota sin perfil.
    veDinero && !perfil ? seguro(() => getSuscripcion(tenantId)) : Promise.resolve(null),
    opera('vigia') ? leerVigiaPortada(tenantId, ahora) : Promise.resolve(null),
    opera('conductor') ? leerConductoresPortada(tenantId) : Promise.resolve(null),
    opera('comprobantes') && veDinero ? leerComprobantesPortada(tenantId, hoy) : Promise.resolve(null),
    conCorridas.length ? leerActividadPortada(tenantId, conCorridas.map((c) => c.clave), hoy) : Promise.resolve([]),
    leerEncendidos(tenantId, activas.map((f) => f.clave)),
  ]);
  const semana = semanas?.[semanas.length - 1] ?? null;
  const apagados = activas.filter((f) => encendidos[f.clave] === 'apagado').length;
  const totalActividad = (actividad ?? []).reduce((s, d) => s + d.corridas, 0);

  const medidas = (clave: string): Medida[] | null => {
    if (clave === 'liquidacion') {
      return [
        [semana ? n(semana.enviadas) : null, t('ag.m.enviadas')], [semana ? n(semana.acusadas) : null, t('ag.m.acuse')],
        ...(veAtencion ? [[porDecidir === null ? null : n(porDecidir), t('ag.m.decidir')] as Medida] : []),
      ];
    }
    if (clave === 'peajes') {
      const hay = casetas !== null && casetas.cruces > 0;
      return [
        [casetas ? n(casetas.cruces) : null, t('ag.m.cruces')], [hay ? porcentaje((casetas.conciliadas / casetas.cruces) * 100, 0, idioma) : null, t('ag.m.conciliado')],
        casetas && veDinero ? [mxnEntero(casetas.montoSinConciliar, idioma), t('ag.m.revisar')] : [casetas ? n(casetas.sinRespaldo + casetas.porVerificar) : null, t('ag.m.revisar')],
      ];
    }
    if (clave === 'carta_porte') return [[cp ? n(cp.total) : null, t('ag.m.viajes')], [cp ? n(cp.completas) : null, t('ag.m.listas')], [cp ? n(cp.total - cp.completas) : null, t('ag.m.pendiente')]];
    if (clave === 'vigia') {
      const v = (x: number | undefined) => (x === undefined ? null : `${n(x)}${vigia?.hayMas ? '+' : ''}`);
      return [[v(vigia?.abiertas), t('ag.m.abiertas')], [v(vigia?.sinResponder), t('ag.m.sin_responder')], [v(vigia?.porAprobar), t('ag.m.por_aprobar')]];
    }
    if (clave === 'conductor') {
      const v = (x: number | null | undefined) => (x === null || x === undefined ? null : n(x));
      return [[v(conductores?.enCurso), t('ag.m.en_curso')], [v(conductores?.aceptados), t('ag.m.aceptados')], [v(conductores?.sinAceptar), t('ag.m.sin_aceptar')]];
    }
    if (clave === 'comprobantes' && veDinero) {
      return [
        [comprobantes ? n(comprobantes.porFacturar) : null, t('ag.m.por_facturar')], [comprobantes ? mxnEntero(comprobantes.monto, idioma) : null, t('ag.m.monto')],
        [comprobantes ? n(comprobantes.vencidos) : null, t('ag.m.vencidos')],
      ];
    }
    return null;
  };

  // Las dos cifras de arriba son de agentes que ESTE rol abre: primero Liquidación; sin ella, lo que sí trabaja. Que el rol no abra un
  // agente no dice nada del agente, así que nunca se pinta como apagado ni como «sin dato».
  const cifras = [
    opera('liquidacion') ? <Kpi key="enviadas" icono="send" grafica={semanas && semanas.length > 3 ? <Spark valores={semanas.map((s) => s.enviadas)} /> : undefined} etiqueta={t('ag.k.enviadas')} valor={<Cifra valor={semana?.enviadas ?? null} info="resumen.desgloses_enviados" />}
      sub={semana ? t('ini.k.enviadas_sub', { n: n(semana.acusadas) }) : t('ini.no_se_leyo')} /> : null,
    veAtencion ? <Kpi key="decidir" icono="flag" etiqueta={t('ag.k.decidir')} valor={<Cifra valor={porDecidir} info="resumen.desgloses_atencion" />} href={conSufijo(RUTA_ATENCION, sufijo)}
      sub={porDecidir === null ? t('ini.no_se_leyo') : t('ag.k.decidir_sub')} /> : null,
    opera('carta_porte') ? <Kpi key="cp" icono="doc" etiqueta={t('ini.k.cp')} valor={<Cifra valor={cp ? cp.total - cp.completas : null} info="resumen.carta_porte_completas" />} href={conSufijo('/dashboard/agentes/carta-porte', sufijo)}
      sub={cp ? t('ini.k.cp_sub', { listas: n(cp.completas), total: n(cp.total) }) : t('ini.no_se_leyo')} /> : null,
    opera('vigia') ? <Kpi key="vigia" icono="chat" etiqueta={t('ag.k.sin_responder')} valor={<Cifra valor={vigia?.sinResponder ?? null} info="agentes.sin_responder" />} href={conSufijo('/dashboard/agentes/vigia', sufijo)}
      sub={vigia ? t(vigia.hayMas ? 'ag.k.sin_responder_tope' : 'ag.k.sin_responder_sub', { n: n(vigia.abiertas) }) : t('ini.no_se_leyo')} /> : null,
    opera('conductor') ? <Kpi key="conductor" icono="alert" etiqueta={t('ini.k.escalados')} valor={<Cifra valor={conductores?.sinAceptar ?? null} info="resumen.viajes_escalados" />} href={conSufijo('/dashboard/agentes/conductores', sufijo)}
      sub={conductores?.sinAceptar == null ? t('ini.no_se_leyo') : t('ini.k.escalados_sub')} /> : null,
  ].filter((k) => k !== null).slice(0, 2);

  return (
    <>
      <EncabezadoPagina titulo={t('ag.titulo')} sub={t(enEspera.length ? 'ag.sub_espera' : 'ag.sub')}
        acciones={puedeVerRuta(rol, RUTA_CONEXIONES, perfil) ? <BotonEnlace href={conSufijo(RUTA_CONEXIONES, sufijo)} icono="plug">{t('ag.conexiones')}</BotonEnlace> : null} />
      <FilaKpi columnas={3}>
        <Kpi icono="agent" etiqueta={t('ag.k.activos')} valor={<Cifra valor={activas.length - apagados} info="agentes.activos" />}
          sub={[apagados ? t('ag.k.apagados', { n: n(apagados) }) : '', enEspera.length ? t('ag.k.activos_sub', { n: n(enEspera.length) }) : '', !apagados && !enEspera.length ? t('ag.k.activos_todos') : '', plan ? t('ag.k.plan', { plan: plan.planNombre }) : ''].filter(Boolean).join(' · ')} />
        {cifras}
      </FilaKpi>
      <div className="mt">
        <Rejilla cols="g3">
          {activas.map((f) => {
            const m = medidas(f.clave);
            const e = estadoDeAgente(corridas[f.clave], ahora, { registraCorridas: f.corridas !== null }, tr);
            return (
              <article key={f.clave} className="card agente">
                <div className="top">
                  {RENDER_AGENTE[f.clave] ? <span className="ico ico-r"><Ilustracion nombre={RENDER_AGENTE[f.clave]} lado={64} /></span> : <span className="ico"><Icono nombre={ICONO_AGENTE[f.clave] ?? 'agent'} /></span>}
                  <div className="sp"><h2>{f.nombre}</h2></div>
                  {encendidos[f.clave] === 'apagado' ? <Insignia>{t('ini.ag.apagado')}</Insignia>
                    : encendidos[f.clave] === 'sin_lectura' ? <Insignia tono="alerta">{t('ini.no_se_leyo')}</Insignia>
                    : e.punto === 'bad' ? <Insignia tono="critico">{t('ini.ag.error')}</Insignia> : <Insignia tono="ok">{t('ini.ag.activo')}</Insignia>}
                </div>
                <p>{f.descripcion}</p>
                <div className="met">
                  {m ? m.map(([valor, rotulo]) => <div key={rotulo}><b>{valor ?? <SinDato texto={t('ag.sin_dato')} />}</b><span>{rotulo}</span></div>)
                    : <div><b><SinDato texto={t('ag.sin_dato')} /></b><span>{e.texto}</span></div>}
                </div>
                <BotonEnlace href={conSufijo(f.href, sufijo)} variante={encendidos[f.clave] === 'apagado' ? 's' : 'p'} etiqueta={t('ag.abrir_a', { nombre: f.nombre })}>{t('ag.abrir')}<Icono nombre="arrow" /></BotonEnlace>
              </article>
            );
          })}
        </Rejilla>
      </div>
      {/* Sin una sola corrida en 14 días la tarjeta no informa nada (y contradice las cifras de arriba): no se pinta. */}
      {conCorridas.length && (actividad === null || totalActividad > 0) ? (
        <Tarjeta titulo={t('ag.act.titulo')} clase="mt">
          {actividad === null ? <Vacio titulo={t('ini.no_se_leyo')} icono="chartbar" />
              : <Barras valores={actividad.map((d) => d.corridas)} etiquetas={actividad.map((d) => d.dia.slice(8))} hi={actividad.length - 1} ancho={820}
                aria={t('ag.act.aria', { n: n(totalActividad) })} formato={n} />}
          <p className="muted sm">{t(actividad?.at(-1)?.corridas === 0 ? 'ag.act.nota_sin_hoy' : 'ag.act.nota', { agentes: conCorridas.map((c) => c.nombre).join(', ') })}</p>
        </Tarjeta>
      ) : null}
      {enEspera.length ? (
        <>
          <h2 className="agente-t">{t('ini.ag.prox')}</h2>
          <Rejilla cols="g2">
            {enEspera.map((f) => {
              const texto = textoProximamente(f.modulo as AgenteCliente, ta);
              return (
                <article key={f.clave} className="card agente bloq">
                  <div className="top">
                    <span className="ico"><Icono nombre="lock" /></span>
                    <div className="sp"><h3>{f.nombre}</h3></div>
                    <Insignia>{t('ini.ag.prox')}</Insignia>
                  </div>
                  <p>{texto.queHara}</p>
                  <div className="met"><div><b><SinDato texto={t('ag.sin_dato')} /></b><span>{t('ag.bloqueado')}</span></div></div>
                  <div className="row"><QueHara nombre={f.nombre} queHara={texto.queHara} puntos={texto.puntos} /></div>
                </article>
              );
            })}
          </Rejilla>
        </>
      ) : null}
    </>
  );
}
