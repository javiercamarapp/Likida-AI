import type { ReactNode } from 'react';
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
import { Bloque, vigilar } from '../bloque';
import { trVisCuenta } from './vis-cuenta-tr';
import { HuecoActividad, HuecoAgente, HuecoCifra } from './huecos-portada';
import './portada.css';

/** El objeto que representa a cada agente en su tarjeta. */
const RENDER_AGENTE: Readonly<Record<string, NombreRender>> = {
  liquidacion: 'liquidacion', peajes: 'caseta', carta_porte: 'expediente', vigia: 'diadema', conductor: 'telefono', comprobantes: 'comprobantes',
};
const RUTA_ATENCION = '/dashboard/agentes/liquidacion/atencion';
const RUTA_CONEXIONES = '/dashboard/conexiones';

async function seguro<R>(f: () => Promise<R>): Promise<R | null> {
  try { return await f(); } catch { return null; }
}

/** Una cifra de la tarjeta: `null` = no hay lectura o no hay dato («sin dato», nunca 0). `espera` = casos de esa cifra que tocan a una persona. */
type Medida = [valor: string | null, rotulo: string, espera?: number | null];

const NADA = Promise.resolve(null);
/** Lo que se pinta cuando llega su lectura; vive dentro de un `Bloque`. */
async function Diferido({ pinta }: { pinta: () => Promise<ReactNode> }) { return pinta(); }

/**
 * La pantalla «Agentes» del prototipo con datos de ESTA flota: arriba, cuántos agentes operan, lo enviado esta semana y lo que espera una
 * decisión; una tarjeta por agente activo con sus cifras medidas y, aparte, los que siguen en «Próximamente» (candado, «sin dato» y qué hará).
 */
export async function VistaAgentes({ tenantId, rol, perfil, proximos, sufijo }: {
  tenantId: string; rol: string; perfil: PerfilTenant | null; proximos: readonly AgenteCliente[]; sufijo: string;
}) {
  const [{ t, idioma }, { t: tr }, { t: ta }] = await Promise.all([getT('proto'), getT('resto'), getT('dashboard_a')]);
  const tv = trVisCuenta(idioma);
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

  // Todas las lecturas salen a la vez; cada tarjeta y cada cifra espera SOLO la suya (`Bloque`), así lo barato no espera a lo más lento.
  const L = {
    semanas: vigilar(opera('liquidacion') ? leerSemanasLiquidadas(tenantId, hoy) : NADA),
    porDecidir: vigilar(veAtencion ? contarAtencion(tenantId) : NADA),
    casetas: vigilar(opera('peajes') ? leerCasetasMes(tenantId, hoy) : NADA),
    cp: vigilar(opera('carta_porte') ? seguro(async () => cartaPorteCompletas(await getEstadoCartaPorte(tenantId))) : NADA),
    corridas: vigilar(leerUltimasCorridas(tenantId)),
    // El plan contratado se dice aquí (la pantalla de planes se retiró). Solo a quien ve el dinero de una flota sin perfil.
    plan: vigilar(veDinero && !perfil ? seguro(() => getSuscripcion(tenantId)) : NADA),
    vigia: vigilar(opera('vigia') ? leerVigiaPortada(tenantId, ahora) : NADA),
    conductores: vigilar(opera('conductor') ? leerConductoresPortada(tenantId) : NADA),
    comprobantes: vigilar(opera('comprobantes') && veDinero ? leerComprobantesPortada(tenantId, hoy) : NADA),
    actividad: vigilar(conCorridas.length ? leerActividadPortada(tenantId, conCorridas.map((c) => c.clave), hoy) : Promise.resolve([])),
    encendidos: vigilar(leerEncendidos(tenantId, activas.map((f) => f.clave))),
  };

  /** Las cifras de la ficha de un agente. El tercer dato dice cuántos casos esperan a una persona. */
  const medidas = async (clave: string): Promise<Medida[] | null> => {
    if (clave === 'liquidacion') {
      const [semanas, porDecidir] = await Promise.all([L.semanas, L.porDecidir]);
      const semana = semanas?.[semanas.length - 1] ?? null;
      return [
        [semana ? n(semana.enviadas) : null, t('ag.m.enviadas')], [semana ? n(semana.acusadas) : null, t('ag.m.acuse')],
        ...(veAtencion ? [[porDecidir === null ? null : n(porDecidir), t('ag.m.decidir'), porDecidir] as Medida] : []),
      ];
    }
    if (clave === 'peajes') {
      const casetas = await L.casetas;
      const hay = casetas !== null && casetas.cruces > 0;
      const revisar = casetas ? casetas.sinRespaldo + casetas.porVerificar : null;
      return [
        [casetas ? n(casetas.cruces) : null, t('ag.m.cruces')], [hay ? porcentaje((casetas.conciliadas / casetas.cruces) * 100, 0, idioma) : null, t('ag.m.conciliado')],
        [casetas && veDinero ? mxnEntero(casetas.montoSinConciliar, idioma) : revisar === null ? null : n(revisar), t('ag.m.revisar'), revisar],
      ];
    }
    if (clave === 'carta_porte') {
      const cp = await L.cp;
      return [[cp ? n(cp.total) : null, t('ag.m.viajes')], [cp ? n(cp.completas) : null, t('ag.m.listas')], [cp ? n(cp.total - cp.completas) : null, t('ag.m.pendiente'), cp ? cp.total - cp.completas : null]];
    }
    if (clave === 'vigia') {
      const vigia = await L.vigia;
      const v = (x: number | undefined) => (x === undefined ? null : `${n(x)}${vigia?.hayMas ? '+' : ''}`);
      return [[v(vigia?.abiertas), t('ag.m.abiertas')], [v(vigia?.sinResponder), t('ag.m.sin_responder'), vigia?.sinResponder ?? null], [v(vigia?.porAprobar), t('ag.m.por_aprobar'), vigia?.porAprobar ?? null]];
    }
    if (clave === 'conductor') {
      const conductores = await L.conductores;
      const v = (x: number | null | undefined) => (x === null || x === undefined ? null : n(x));
      return [[v(conductores?.enCurso), t('ag.m.en_curso')], [v(conductores?.aceptados), t('ag.m.aceptados')], [v(conductores?.sinAceptar), t('ag.m.sin_aceptar'), conductores?.sinAceptar ?? null]];
    }
    if (clave === 'comprobantes' && veDinero) {
      const c = await L.comprobantes;
      return [[c ? n(c.porFacturar) : null, t('ag.m.por_facturar')], [c ? mxnEntero(c.monto, idioma) : null, t('ag.m.monto')], [c ? n(c.vencidos) : null, t('ag.m.vencidos'), c ? c.vencidos : null]];
    }
    return null;
  };

  // Las dos cifras de arriba son de agentes que ESTE rol abre: primero Liquidación; sin ella, lo que sí trabaja. Que el rol no abra un
  // agente no dice nada del agente, así que nunca se pinta como apagado ni como «sin dato».
  const cifras: Array<[string, () => Promise<ReactNode>]> = ([
    opera('liquidacion') ? ['enviadas', async () => {
      const semanas = await L.semanas;
      const semana = semanas?.[semanas.length - 1] ?? null;
      return <Kpi icono="send" grafica={semanas && semanas.length > 3 ? <Spark valores={semanas.map((s) => s.enviadas)} /> : undefined} etiqueta={t('ag.k.enviadas')} valor={<Cifra valor={semana?.enviadas ?? null} info="resumen.desgloses_enviados" />}
        sub={semana ? t('ini.k.enviadas_sub', { n: n(semana.acusadas) }) : t('ini.no_se_leyo')} />;
    }] : null,
    veAtencion ? ['decidir', async () => {
      const porDecidir = await L.porDecidir;
      return <Kpi icono="flag" etiqueta={t('ag.k.decidir')} valor={<Cifra valor={porDecidir} info="resumen.desgloses_atencion" />} href={conSufijo(RUTA_ATENCION, sufijo)}
        sub={porDecidir === null ? t('ini.no_se_leyo') : t('ag.k.decidir_sub')} />;
    }] : null,
    opera('carta_porte') ? ['cp', async () => {
      const cp = await L.cp;
      return <Kpi icono="doc" etiqueta={t('ini.k.cp')} valor={<Cifra valor={cp ? cp.total - cp.completas : null} info="resumen.carta_porte_completas" />} href={conSufijo('/dashboard/agentes/carta-porte', sufijo)}
        sub={cp ? t('ini.k.cp_sub', { listas: n(cp.completas), total: n(cp.total) }) : t('ini.no_se_leyo')} />;
    }] : null,
    opera('vigia') ? ['vigia', async () => {
      const vigia = await L.vigia;
      return <Kpi icono="chat" etiqueta={t('ag.k.sin_responder')} valor={<Cifra valor={vigia?.sinResponder ?? null} info="agentes.sin_responder" />} href={conSufijo('/dashboard/agentes/vigia', sufijo)}
        sub={vigia ? t(vigia.hayMas ? 'ag.k.sin_responder_tope' : 'ag.k.sin_responder_sub', { n: n(vigia.abiertas) }) : t('ini.no_se_leyo')} />;
    }] : null,
    opera('conductor') ? ['conductor', async () => {
      const conductores = await L.conductores;
      return <Kpi icono="alert" etiqueta={t('ini.k.escalados')} valor={<Cifra valor={conductores?.sinAceptar ?? null} info="resumen.viajes_escalados" />} href={conSufijo('/dashboard/agentes/conductores', sufijo)}
        sub={conductores?.sinAceptar == null ? t('ini.no_se_leyo') : t('ini.k.escalados_sub')} />;
    }] : null,
  ] as Array<[string, () => Promise<ReactNode>] | null>).filter((k) => k !== null).slice(0, 2);

  const pintaActivos = async () => {
    const [encendidos, plan] = await Promise.all([L.encendidos, L.plan]);
    const apagados = activas.filter((f) => encendidos[f.clave] === 'apagado').length;
    return <Kpi icono="agent" etiqueta={t('ag.k.activos')} valor={<Cifra valor={activas.length - apagados} info="agentes.activos" />}
      sub={[apagados ? t('ag.k.apagados', { n: n(apagados) }) : '', enEspera.length ? t('ag.k.activos_sub', { n: n(enEspera.length) }) : '', !apagados && !enEspera.length ? t('ag.k.activos_todos') : '', plan ? t('ag.k.plan', { plan: plan.planNombre }) : ''].filter(Boolean).join(' · ')} />;
  };

  const pintaAgente = async (f: (typeof activas)[number]) => {
    const [m, corridas, encendidos] = await Promise.all([medidas(f.clave), L.corridas, L.encendidos]);
    const e = estadoDeAgente(corridas[f.clave], ahora, { registraCorridas: f.corridas !== null }, tr);
    const esperan = (m ?? []).flatMap(([, , espera]) => (espera === undefined ? [] : [espera]));
    const hayEspera = esperan.some((x) => x !== null && x > 0);
    return (
      <article className="card agente ag">
        <div className="ag-esc">
          <div className="ag-t">
            {encendidos[f.clave] === 'apagado' ? <Insignia>{t('ini.ag.apagado')}</Insignia>
              : encendidos[f.clave] === 'sin_lectura' ? <Insignia tono="alerta">{t('ini.no_se_leyo')}</Insignia>
              : e.punto === 'bad' ? <Insignia tono="critico">{t('ini.ag.error')}</Insignia> : <Insignia tono="ok">{t('ini.ag.activo')}</Insignia>}
            <h2>{f.nombre}</h2>
            <p>{f.descripcion}</p>
          </div>
          {RENDER_AGENTE[f.clave] ? <Ilustracion nombre={RENDER_AGENTE[f.clave]} lado={128} clase="ag-r" /> : <span className="ico"><Icono nombre={ICONO_AGENTE[f.clave] ?? 'agent'} /></span>}
        </div>
        <div className="met">
          {m ? m.map(([valor, rotulo, espera]) => <div key={rotulo} data-espera={espera ? '' : undefined}><b>{valor ?? <SinDato texto={t('ag.sin_dato')} />}</b><span>{rotulo}</span></div>)
            : <div><b><SinDato texto={t('ag.sin_dato')} /></b><span>{e.texto}</span></div>}
        </div>
        <div className="agp-pie">
          <div>
            {/* «Nada espera» solo se afirma si se leyeron todas las cifras que lo dicen. */}
            {hayEspera ? <b>{tv('ag.espera')}</b> : esperan.length && esperan.every((x) => x === 0) ? <span>{tv('ag.al_dia')}</span> : null}
            {f.corridas !== null ? <span>{e.texto}</span> : null}
          </div>
          <BotonEnlace href={conSufijo(f.href, sufijo)} variante={hayEspera && encendidos[f.clave] !== 'apagado' ? 'p' : 's'} etiqueta={t('ag.abrir_a', { nombre: f.nombre })}>{t('ag.abrir')}<Icono nombre="arrow" /></BotonEnlace>
        </div>
      </article>
    );
  };

  const pintaActividad = async () => {
    const actividad = await L.actividad;
    const total = (actividad ?? []).reduce((s, d) => s + d.corridas, 0);
    // Sin una sola corrida en 14 días la tarjeta no informa nada (y contradice las cifras de arriba): no se pinta.
    if (actividad !== null && total === 0) return null;
    if (actividad === null) return <Tarjeta titulo={t('ag.act.titulo')} clase="mt"><Vacio titulo={t('ini.no_se_leyo')} icono="chartbar" /></Tarjeta>;
    return (
      <section className="card mt ag-act">
        <div>
          <h3>{t('ag.act.titulo')}</h3>
          <p className="ag-act-n"><b>{n(total)}</b> {tv('ag.act.total')} · {tv('ag.act.dias', { n: n(actividad.filter((d) => d.corridas > 0).length) })}</p>
          <p className="muted sm">{t(actividad.at(-1)?.corridas === 0 ? 'ag.act.nota_sin_hoy' : 'ag.act.nota', { agentes: conCorridas.map((c) => c.nombre).join(', ') })}</p>
        </div>
        <Barras valores={actividad.map((d) => d.corridas)} etiquetas={actividad.map((d) => d.dia.slice(8))} hi={actividad.length - 1} ancho={480} alto={92}
          aria={t('ag.act.aria', { n: n(total) })} formato={n} />
      </section>
    );
  };

  return (
    <>
      <EncabezadoPagina titulo={t('ag.titulo')} sub={t(enEspera.length ? 'ag.sub_espera' : 'ag.sub')}
        acciones={puedeVerRuta(rol, RUTA_CONEXIONES, perfil) ? <BotonEnlace href={conSufijo(RUTA_CONEXIONES, sufijo)} icono="plug">{t('ag.conexiones')}</BotonEnlace> : null} />
      <FilaKpi columnas={3}>
        <Bloque mensaje={t('ini.no_se_leyo')} esqueleto={<HuecoCifra />}><Diferido pinta={pintaActivos} /></Bloque>
        {cifras.map(([clave, pinta]) => <Bloque key={clave} mensaje={t('ini.no_se_leyo')} esqueleto={<HuecoCifra />}><Diferido pinta={pinta} /></Bloque>)}
      </FilaKpi>
      <div className="mt">
        <Rejilla cols="g3">
          {activas.map((f) => <Bloque key={f.clave} mensaje={t('ini.no_se_leyo')} esqueleto={<HuecoAgente />}><Diferido pinta={() => pintaAgente(f)} /></Bloque>)}
        </Rejilla>
      </div>
      {conCorridas.length ? <Bloque mensaje={t('ini.no_se_leyo')} esqueleto={<HuecoActividad />}><Diferido pinta={pintaActividad} /></Bloque> : null}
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
