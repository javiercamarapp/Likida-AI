import type { ReactNode } from 'react';
import { saludo, ahoraMs } from '@/lib/saludo';
import { fechaConDiaMx, fechaCorta, fechaHoraMx, hoyMx, mxn, mxnEntero, numero, porcentaje, type IdiomaFormato } from '@/lib/formato';
import { getLiquidadoPorSemana, getViajes, type ViajeRow } from '@/lib/likida/analytics';
import { getNombreTenant } from '@/lib/likida/repo';
import { pideDecision } from '@/lib/likida/liquidacion_externa/atencion';
import { contarAtencion, leerItemsAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { contarRetenidas, leerCasetasMes, leerSemanasLiquidadas, leerSerieLiquidada, leerSerieViajes, leerViajesPorDia, type SemanaLiquidada } from '@/lib/likida/inicio_lecturas';
import { agenteProximamenteDeRuta, puedeVerArea, puedeVerRuta, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { AgenteInsight, Insight } from '@/lib/likida/insights/tipos';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { getT } from '@/lib/i18n/servidor';
import { MapaSeguimiento, type TextosMapa } from '@/app/ui-v2/mapa/mapa-seguimiento';
import {
  BotonEnlace, EncabezadoPagina, Etiqueta, FilaKpi, FilaLista, Insignia, Kpi, Lista, Pila, Rejilla, SinDato, Tabla, Tarjeta, Vacio,
} from '@/app/ui-proto/piezas';
import { Barras, Dona, Leyenda, Linea } from '@/app/ui-proto/graficas';
import { Periodos } from '@/app/ui-proto/graficas-cliente';
import type { DiaDeSerie } from '@/lib/likida/periodos_grafica';
import type { TrAgentes } from '@/app/dashboard/agentes/i18n-agentes';
import { panelesLiquidado, panelesViajes } from './periodos-liquidado';
import { CuadreLiquidaciones } from './agentes/liquidacion/cuadre';
import { leerCuadre, type CuadreAnalisis } from './agentes/liquidacion/analisis/lectura';
import { Cifra } from '@/app/ui-proto/cifra';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { AvisoSinFlota } from './sin-flota';
import { filasAtencion, lecturasCaidas, leerDatosResumen, conSufijo, type FilaAtencion } from './resumen-datos';
import { leerUltimasCorridas, leerViajesEnCurso } from './inicio-cinco-lectores';
import { fichasVisiblesInicio, proximamenteDeFicha } from './inicio-agentes-estado';
import { leerEncendidos } from '@/lib/likida/agentes/encendido';
import { estadoDeAgente } from './inicio-cinco-modelo';
import { tieneSenal } from '@/lib/likida/orquestador/enganche_gps';
import { HORAS_POSICION_VIGENTE, leerMapaInicio, rolVeMapa, type DatosMapaInicio } from './inicio-mapa-datos';
import { ANCLA_AGENTES, HREF_AGENTES, HREF_VIVO, ICONO_AGENTE } from './marco/menu-dashboard';

// ═══════════════════════════════════════════════════════════════════════════
// INICIO (Resumen), con la composición EXACTA de la imagen aprobada (`prototipo/capturas/01-base__resumen__1440.png`):
//   izquierda: 4 cifras · Viajes en ruta (con avance y GPS) · «Viajes por día» junto a la dona «Conciliación de casetas»;
//   derecha: tarjeta negra «Liquidado la semana pasada» · Requiere tu atención · Tus agentes;
//   el mapa en vivo cuando hay unidades con posición medida: a lo ancho debajo, o en la columna izquierda si la lista de
//   agentes es larga (así no queda un hueco junto a ella).
// Cada quien ve lo suyo con la misma composición: sin operación (contador) el centro son sus liquidaciones por decidir; sin acceso al dinero (jefe de tráfico) la tarjeta negra cuenta liquidaciones en vez de
// pesos, y sin Peajes la cifra y la dona de casetas pasan a viajes escalados y señal GPS. `null` = no se pudo leer → «sin dato», nunca 0.
// ═══════════════════════════════════════════════════════════════════════════

const RUTA_LIQ = '/dashboard/agentes/liquidacion';
const RUTA_ATENCION = `${RUTA_LIQ}/atencion`;
const RUTA_LIQ_OPERACION = '/dashboard/operadores';
const RUTA_PEAJES = '/dashboard/agentes/peajes';
const RUTA_CP = '/dashboard/agentes/carta-porte';
const RUTA_VIAJES = '/dashboard/viajes';
const FILAS_EN_RUTA = 6;

type T = TrDe<'proto'>;

async function seguro<R>(f: () => Promise<R>): Promise<R | null> {
  try { return await f(); } catch { return null; }
}

/** La señal GPS como la nombra Viajes en vivo; «Con señal» es su «En vivo». */
const ROTULO_SENAL = {
  en_vivo: { tono: 'ok', clave: 'ini.t.con_senal' }, atrasada: { tono: 'alerta', clave: 'ini.t.atrasada' }, obsoleta: { tono: 'critico', clave: 'ini.t.obsoleta' },
} as const;
const ICONO_FILA: Record<FilaAtencion['severidad'], NombreIcono> = { accion: 'alert', atencion: 'clock', info: 'list' };

/** La tarjeta negra de una flota que recibe sus bitácoras: el total de TODAS, repartido por estado (suma exacta), y su historia por la fecha en que terminan. */
function TarjetaTodas({ datos, hoy, veDinero, hrefs, idioma, t, tra }: { datos: CuadreAnalisis; hoy: string; veDinero: boolean; hrefs: { analisis: string | null; atencion: string | null }; idioma: IdiomaFormato; t: T; tra: TrAgentes }) {
  const paneles = panelesLiquidado({ serie: datos.serie, hoy, veDinero, idioma, t, conCifra: false });
  return (
    <Tarjeta variante="dark" titulo={t('ini.todas.titulo')} accion={hrefs.analisis ? <BotonEnlace href={hrefs.analisis} variante="g" tam="sm">{t('ini.todas.ver')}</BotonEnlace> : null}>
      <b className="kpi-v cifra-g">{veDinero ? mxn(datos.neto, idioma) : numero(datos.n, idioma)}</b>
      <p className="muted sm">{t('ini.todas.sub', { n: numero(datos.n, idioma) })}{veDinero && datos.otraMoneda > 0 ? ` · ${t('ini.l.otra_moneda', { n: numero(datos.otraMoneda, idioma) })}` : ''}</p>
      <CuadreLiquidaciones datos={datos} conMonto={veDinero} tr={tra} href={{ negativo: hrefs.atencion, otro: hrefs.atencion }} />
      {paneles.length > 0 ? <div className="mt"><Periodos paneles={paneles} inicial={paneles.some((p) => p.clave === 'semana') ? 'semana' : paneles[0].clave} etiqueta={t('ini.p.aria')} /></div> : null}
    </Tarjeta>
  );
}

/** La tarjeta negra: la cifra de la semana pasada y las tres semanas (la pasada, resaltada). Sin acceso al dinero, cuenta liquidaciones. */
function TarjetaLiquidado({ semanas, internas, serie, hoy, veDinero, idioma, t }: {
  serie: DiaDeSerie[] | null; hoy: string;
  semanas: SemanaLiquidada[] | null; internas: Array<{ dia: string; valor: number }> | null; veDinero: boolean; idioma: IdiomaFormato; t: T;
}) {
  const pasada = semanas?.[semanas.length - 2];
  const hayEnviadas = Boolean(semanas?.some((s) => s.enviadas > 0));
  // Una flota que liquida dentro de Likida (sin envíos al operador) enseña lo comprobado en sus viajes liquidados, y lo dice.
  if (!hayEnviadas && veDinero && internas && internas.some((s) => s.valor > 0)) {
    return (
      <Tarjeta variante="dark" titulo={t('ini.l.titulo')}>
        <b className="kpi-v cifra-g"><Cifra valor={internas[internas.length - 2]?.valor ?? null} formato="money" info="resumen.monto_comprobado" /></b>
        <p className="muted sm">{t('ini.l.cerradas')}</p>
        <div className="mt-s"><Barras valores={internas.map((s) => s.valor)} etiquetas={internas.map((s) => t('ini.l.semana', { n: Number(s.dia.slice(-2)) }))} hi={internas.length - 2} alto={120} aria={t('ini.l.aria')} formato={(v) => mxnEntero(v, idioma)} /></div>
      </Tarjeta>
    );
  }
  // Con historia para comparar, la tarjeta trae sus filtros de tiempo; sin ella (o si esa lectura falló) queda la de semanas de abajo.
  const paneles = serie ? panelesLiquidado({ serie, hoy, veDinero, idioma, t }) : [];
  if (paneles.length > 0) {
    return (
      <Tarjeta variante="dark" titulo={t(veDinero ? 'ini.p.titulo' : 'ini.p.titulo_n')}>
        <Periodos paneles={paneles} inicial="semana" etiqueta={t('ini.p.aria')} />
      </Tarjeta>
    );
  }
  const titulo = t(veDinero ? 'ini.l.titulo' : 'ini.l.titulo_n');
  if (!semanas || !pasada) return <Tarjeta variante="dark" titulo={titulo}><b className="kpi-v cifra-g"><SinDato /></b><p className="muted sm">{t('ini.l.error')}</p></Tarjeta>;
  const valores = semanas.map((s) => (veDinero ? s.monto : s.enviadas));
  const sub = pasada.enviadas === 0 ? t('ini.l.sub_cero')
    : t(pasada.enviadas === 1 ? 'ini.l.sub.uno' : 'ini.l.sub.otros', { n: numero(pasada.enviadas, idioma), pct: porcentaje((pasada.acusadas / pasada.enviadas) * 100, 0, idioma) });
  return (
    <Tarjeta variante="dark" titulo={titulo}>
      <b className="kpi-v cifra-g">{veDinero ? <Cifra valor={pasada.monto} formato="money" info="resumen.liquidado_semana" /> : <Cifra valor={pasada.enviadas} info="resumen.desgloses_enviados" />}</b>
      <p className="muted sm">{sub}{veDinero && pasada.otraMoneda > 0 ? ` · ${t('ini.l.otra_moneda', { n: numero(pasada.otraMoneda, idioma) })}` : ''}</p>
      <div className="mt-s">
        <Barras valores={valores} etiquetas={semanas.map((s) => t('ini.l.semana', { n: s.semana }))} hi={semanas.length - 2} alto={120} aria={t('ini.l.aria')}
          formato={(v) => (veDinero ? mxnEntero(v, idioma) : numero(v, idioma))} />
      </div>
    </Tarjeta>
  );
}

/** Dona con su leyenda al lado (`.dona-fila`). El centro es el porcentaje de la primera parte. */
function DonaConLeyenda({ partes, aria, idioma }: { partes: Array<{ etiqueta: string; valor: number }>; aria: string; idioma: IdiomaFormato }) {
  const total = partes.reduce((a, p) => a + p.valor, 0);
  return (
    <div className="row dona-fila">
      <Dona partes={partes} centro={porcentaje((partes[0].valor / total) * 100, 0, idioma)} aria={aria} />
      <Leyenda partes={partes} />
    </div>
  );
}

export async function InicioProto({
  tenantId, tenantNombre, nombre, tenantExiste, sufijo, rol, perfil = null, principales = [], fallidos = [], proximos = [], avisoFiscalPospuesto = false, tareas = [], extra = null,
}: {
  tenantId: string; tenantNombre: string | null; nombre: string | null; tenantExiste: boolean; sufijo: string; rol: string;
  perfil?: PerfilTenant | null; principales?: readonly Insight[]; fallidos?: readonly AgenteInsight[]; proximos?: readonly AgenteCliente[];
  avisoFiscalPospuesto?: boolean;
  /** Tareas abiertas que el asistente dejó a quien ve el dinero (solo se leen para el contador, que no abre Viajes en vivo). */
  tareas?: ReadonlyArray<{ id: string; titulo: string; sub: string }>;
  /** Una tarjeta más al final de la columna derecha (la configuración fiscal del contador). */
  extra?: ReactNode;
}) {
  const [{ t, idioma }, { t: tr }] = await Promise.all([getT('proto'), getT('resto')]);
  const ahora = ahoraMs();
  const hoy = hoyMx(new Date(ahora));
  const veDinero = puedeVerArea(rol, 'dinero');
  const puede = (ruta: string) => puedeVerRuta(rol, ruta.split('?')[0].split('#')[0], perfil);
  // Un enlace solo a lo que ese rol abre y esta flota ya opera (Viajes en vivo es de Apoyo a conductores: en «Próximamente» no se ofrece).
  const enlace = (ruta: string) => (puede(ruta) && !agenteProximamenteDeRuta(ruta, proximos) ? conSufijo(ruta, sufijo) : null);
  const veOperacion = puedeVerArea(rol, 'operacion');
  const hrefVivo = enlace(HREF_VIVO);
  const veMapa = rolVeMapa(rol) && puede(HREF_VIVO);
  const veAtencion = puede(RUTA_ATENCION);
  const vePeajes = puede(RUTA_PEAJES);
  const fichas = fichasVisiblesInicio(rol, perfil, tr);

  const [d, enRuta, corridas, viajes, mapa, porDia, porDecidir, retenidas, semanas, internas, casetas, flota, bandeja, encendidos, serie, viajesSerie, todas, tra] = await Promise.all([
    leerDatosResumen(tenantId, '30', veDinero),
    veOperacion ? leerViajesEnCurso(tenantId) : Promise.resolve(null),
    leerUltimasCorridas(tenantId),
    veOperacion ? seguro(() => getViajes(tenantId, 100)) : Promise.resolve(null),
    veMapa ? leerMapaInicio(tenantId, ahora, idioma) : Promise.resolve<DatosMapaInicio | null>(null),
    veOperacion ? leerViajesPorDia(tenantId, hoy) : Promise.resolve(null),
    // «Por decidir» es la bandeja de atención de Liquidación; quien no la abre ve sus liquidaciones «por revisar».
    veAtencion ? contarAtencion(tenantId) : Promise.resolve(null),
    veAtencion ? contarRetenidas(tenantId) : Promise.resolve(null),
    leerSemanasLiquidadas(tenantId, hoy),
    veDinero && !perfil ? seguro(() => getLiquidadoPorSemana(tenantId, 3, hoy)) : Promise.resolve(null),
    vePeajes ? leerCasetasMes(tenantId, hoy) : Promise.resolve(null),
    tenantNombre ? Promise.resolve(tenantNombre) : seguro(() => getNombreTenant(tenantId)),
    // Quien no ve operación (el contador) tiene en el centro lo suyo: las liquidaciones que esperan una decisión.
    !veOperacion && veAtencion ? seguro(() => leerItemsAtencion(tenantId)) : Promise.resolve(null),
    leerEncendidos(tenantId, fichas.filter((f) => proximamenteDeFicha(perfil, f.href, proximos) === null).map((f) => f.clave), tenantNombre),
    leerSerieLiquidada(tenantId, hoy),
    veOperacion ? leerSerieViajes(tenantId, hoy) : Promise.resolve(null),
    leerCuadre(tenantId),
    getT('agentes'),
  ]);
  const panelesV = viajesSerie ? panelesViajes({ viajes: viajesSerie, hoy, idioma, t }) : [];

  const n = (v: number) => numero(v, idioma);
  const porRevisar = d.kpis?.porRevisar ?? null;
  const cp = d.cartaPorte;
  const cpPorAtender = cp ? cp.total - cp.completas : null;
  const sinConciliar = casetas ? casetas.sinRespaldo + casetas.porVerificar : null;
  const conPosicion = mapa && mapa.estado === 'ok' ? mapa.conSenal : null;
  const sinSenal = mapa && mapa.estado === 'ok' ? mapa.conUnidad - mapa.conSenal : null;
  const semanaActual = semanas?.[semanas.length - 1] ?? null;

  // ── Encabezado ───────────────────────────────────────────────────────────
  const encabezado = (
    <EncabezadoPagina
      titulo={`${saludo(new Date(ahora))}, ${(nombre?.trim() || t('ini.equipo')).split(' ')[0]}`}
      sub={<>{fechaConDiaMx(new Date(ahora), idioma)}{flota ? ` · ${flota}` : ''}{tenantNombre ? <> <Etiqueta titulo={t('ini.superadmin_ayuda')}>{t('ini.superadmin')}</Etiqueta></> : null}</>}
      acciones={hrefVivo ? <BotonEnlace href={hrefVivo} variante="p" icono="live">{t('ini.ver_vivo')}</BotonEnlace> : null}
    />
  );

  // ── Cifras ───────────────────────────────────────────────────────────────
  const salidas = porDia ? porDia.reduce((a, x) => a + x.valor, 0) : null;
  const montoCasetas = casetas && veDinero ? t('ini.k.casetas_sub', { monto: mxnEntero(casetas.montoSinConciliar, idioma) }) : null;
  const kpis = (
    <FilaKpi>
      {!veOperacion ? (
        <Kpi tono="acc" etiqueta={t('ini.k.enviadas')} icono="mail" valor={<Cifra valor={semanaActual?.enviadas ?? null} info="resumen.desgloses_enviados" />} href={enlace(RUTA_LIQ)}
          sub={semanaActual ? t('ini.k.enviadas_sub', { n: n(semanaActual.acusadas) }) : t('ini.no_se_leyo')} />
      ) : <Kpi tono="acc" etiqueta={t('ini.k.ruta')} icono="truck" valor={<Cifra valor={enRuta} info="viajes.abiertos" />} href={enlace(HREF_VIVO)}
        sub={enRuta === null ? t('ini.no_se_leyo') : salidas !== null ? t('ini.k.ruta_sub', { n: n(salidas) }) : t('ini.k.ruta_ahora')} />}
      {veAtencion ? (
        <Kpi etiqueta={t('ini.k.decidir')} icono="receipt" valor={<Cifra valor={porDecidir} info="resumen.desgloses_atencion" />} href={enlace(RUTA_ATENCION)}
          sub={porDecidir === null ? t('ini.no_se_leyo') : semanaActual && retenidas !== null
            ? t('ini.k.decidir_sub', { enviadas: n(semanaActual.enviadas), retenidas: n(retenidas) }) : t('ini.k.decidir_solo')} />
      ) : (
        <Kpi etiqueta={t('ini.k.revisar')} icono="receipt" valor={<Cifra valor={porRevisar} info="resumen.por_firmar" />} href={enlace(RUTA_LIQ) ?? enlace(RUTA_LIQ_OPERACION)}
          sub={porRevisar === null ? t('ini.no_se_leyo') : t('ini.k.decidir_rev')} />
      )}
      {vePeajes ? (
        <Kpi etiqueta={t('ini.k.casetas')} icono="toll" valor={<Cifra valor={sinConciliar} info="resumen.casetas_sin_conciliar" />} href={enlace(RUTA_PEAJES)}
          sub={casetas === null ? t('ini.no_se_leyo') : casetas.cruces === 0 ? t('ini.k.casetas_vacio') : montoCasetas ?? t('ini.d.periodo')} />
      ) : (
        <Kpi etiqueta={t('ini.k.escalados')} icono="alert" valor={<Cifra valor={d.escalados} info="resumen.viajes_escalados" />} href={enlace(RUTA_VIAJES)}
          sub={d.escalados === null ? t('ini.no_se_leyo') : t('ini.k.escalados_sub')} />
      )}
      {!veOperacion ? (
        <Kpi etiqueta={t('ini.k.retenidas')} icono="clock" valor={<Cifra valor={retenidas} info="resumen.desgloses_atencion" />} href={enlace(RUTA_ATENCION)}
          sub={retenidas === null ? t('ini.no_se_leyo') : t('ini.k.retenidas_sub')} />
      ) : <Kpi etiqueta={t('ini.k.cp')} icono="doc" valor={<Cifra valor={cpPorAtender} info="resumen.carta_porte_completas" />} href={enlace(RUTA_CP)}
        sub={cp ? t('ini.k.cp_sub', { listas: n(cp.completas), total: n(cp.total) }) : t('ini.no_se_leyo')} />}
    </FilaKpi>
  );

  // ── Viajes en ruta ───────────────────────────────────────────────────────
  const senal = mapa && mapa.estado === 'ok' ? mapa.senal : {};
  const avance = mapa && mapa.estado === 'ok' ? mapa.avance : {};
  // Primero los que tienen señal: son los que la tabla puede explicar.
  const abiertos = (viajes ?? []).filter((v: ViajeRow) => v.estatus === 'abierto')
    .map((v, i) => ({ v, i, s: v.unidadId && tieneSenal(senal[v.unidadId]?.frescura) ? 0 : 1 })).sort((a, b) => a.s - b.s || a.i - b.i).slice(0, FILAS_EN_RUTA).map((x) => x.v);
  const gps = (v: ViajeRow) => {
    if (!mapa || mapa.estado === 'error') return <SinDato texto={t('ini.sin_dato').toLowerCase()} />;
    if (!v.unidadId) return <Insignia>{t('ini.t.sin_unidad')}</Insignia>;
    const s = senal[v.unidadId];
    if (!s) return <Insignia tono="alerta">{t('ini.t.sin_senal')}</Insignia>;
    const r = ROTULO_SENAL[s.frescura];
    return <span title={t('ini.t.ultima_posicion', { hora: fechaHoraMx(s.medidaEn, idioma) })}><Insignia tono={r.tono}>{t(r.clave)}</Insignia></span>;
  };
  const sd = <SinDato texto={t('ini.sin_dato').toLowerCase()} />;
  const porResolver = (bandeja ?? []).filter(pideDecision).slice(0, FILAS_EN_RUTA);
  const enVivo = !veOperacion ? (
    <Tarjeta titulo={t('ini.k.decidir')} accion={enlace(RUTA_ATENCION) ? <BotonEnlace href={conSufijo(RUTA_ATENCION, sufijo)} variante="g" tam="sm">{t('ini.b.abrir')}</BotonEnlace> : null}>
      {veAtencion && bandeja === null ? <Vacio titulo={t('ini.sin_dato')} sub={t('ini.l.error')} icono="receipt" /> : (
        <Tabla
          etiqueta={t('ini.k.decidir')}
          columnas={[{ titulo: t('ini.b.liq'), movil: 'c' }, { titulo: t('ini.t.operador'), movil: 'a' }, { titulo: t('ini.b.fecha'), movil: 'd' }, { titulo: t('ini.b.neto'), num: true, movil: 'b' }]}
          vacio={{ titulo: t('ini.a.vacio'), sub: t('ini.a.vacio_sub'), icono: 'checkc' }}
          filas={porResolver.map((i) => ({
            clave: i.clave, href: enlace(RUTA_ATENCION),
            celdas: [<b key="b">{i.bitacora}</b>, i.operadorNombre ?? sd, fechaCorta(i.fecha, idioma), i.neto === null ? sd : `${mxnEntero(i.neto, idioma)}${i.moneda === 'USD' ? ' USD' : ''}`],
          }))}
        />
      )}
    </Tarjeta>
  ) : (
    <Tarjeta titulo={t('ini.t.titulo')} accion={hrefVivo ? <BotonEnlace href={hrefVivo} variante="g" tam="sm">{t('ini.t.abrir_mapa')}</BotonEnlace> : null}>
      {viajes === null ? <Vacio titulo={t('ini.sin_dato')} sub={t('ini.t.error')} icono="truck" /> : (
        <Tabla
          etiqueta={t('ini.t.titulo')}
          columnas={[{ titulo: t('ini.t.viaje'), movil: 'c' }, { titulo: t('ini.t.ruta'), movil: 'a' }, { titulo: t('ini.t.operador') }, { titulo: <span title={t('ini.t.avance_ayuda')}>{t('ini.t.avance')}</span>, num: true, movil: 'b' }, { titulo: t('ini.t.gps'), movil: 'd' }]}
          vacio={{ titulo: t('ini.t.vacio'), sub: t('ini.t.vacio_sub'), icono: 'truck' }}
          filas={abiertos.map((v) => ({
            clave: v.id, href: enlace(RUTA_VIAJES) ? conSufijo(`${RUTA_VIAJES}?q=${encodeURIComponent(v.folio)}`, sufijo) : null,
            celdas: [
              <b key="f">{v.folio}</b>, v.origen && v.destino ? `${v.origen} → ${v.destino}` : v.origen ?? v.destino ?? sd, v.operadorNombre ?? sd,
              v.id in avance ? porcentaje(avance[v.id], 0, idioma) : sd, gps(v),
            ],
          }))}
        />
      )}
    </Tarjeta>
  );

  // ── Viajes por día · Conciliación de casetas (o señal GPS para quien no abre Peajes) ─────
  const pasada = semanas?.[semanas.length - 2] ?? null;
  const viajesDia = !veOperacion ? (
    <Tarjeta titulo={t('ini.c.titulo')} accion={<span className="muted sm">{t('ini.c.periodo')}</span>}>
      {pasada === null ? <Vacio titulo={t('ini.sin_dato')} sub={t('ini.l.error')} icono="receipt" />
        : pasada.enviadas === 0 ? <Vacio titulo={t('ini.l.sub_cero')} icono="receipt" />
          : <DonaConLeyenda idioma={idioma} aria={t('ini.c.titulo')} partes={[{ etiqueta: t('ini.c.con'), valor: pasada.acusadas }, { etiqueta: t('ini.c.sin'), valor: pasada.enviadas - pasada.acusadas }]} />}
    </Tarjeta>
  ) : (
    <Tarjeta titulo={t('ini.v.titulo')} accion={panelesV.length > 1 ? null : <span className="muted sm">{t('ini.v.periodo')}</span>}>
      {panelesV.length > 1 ? <Periodos paneles={panelesV} inicial="dia" etiqueta={t('ini.p.aria')} />
        : porDia === null ? <Vacio titulo={t('ini.sin_dato')} sub={t('ini.v.error')} icono="chartbar" />
        : salidas ? <Linea valores={porDia.map((x) => x.valor)} etiquetas={porDia.map((x) => x.dia.slice(8))} aria={t('ini.v.aria')} />
          : <Vacio titulo={t('ini.v.vacio')} sub={t('ini.v.vacio_sub')} icono="truck" />}
    </Tarjeta>
  );
  let dona = null;
  if (vePeajes) {
    dona = (
      <Tarjeta titulo={t('ini.d.titulo')} accion={<span className="muted sm">{t('ini.d.periodo')}</span>}>
        {casetas === null ? <Vacio titulo={t('ini.sin_dato')} sub={t('ini.d.error')} icono="toll" />
          : casetas.cruces === 0 ? <Vacio titulo={t('ini.d.vacio')} sub={t('ini.d.vacio_sub')} icono="toll" />
            : <DonaConLeyenda idioma={idioma} aria={t('ini.d.aria')} partes={[
              { etiqueta: t('ini.d.conciliadas'), valor: casetas.conciliadas }, { etiqueta: t('ini.d.sin_respaldo'), valor: casetas.sinRespaldo }, { etiqueta: t('ini.d.por_verificar'), valor: casetas.porVerificar },
            ]} />}
      </Tarjeta>
    );
  } else if (mapa) {
    dona = (
      <Tarjeta titulo={t('ini.g.titulo')} accion={<span className="muted sm">{t('ini.g.periodo')}</span>}>
        {conPosicion === null || sinSenal === null ? <Vacio titulo={t('ini.sin_dato')} sub={t('ini.g.error')} icono="live" />
          : conPosicion + sinSenal === 0 ? <Vacio titulo={t('ini.g.vacio')} sub={t('ini.g.vacio_sub')} icono="live" />
            : <DonaConLeyenda idioma={idioma} aria={t('ini.g.aria')} partes={[{ etiqueta: t('ini.t.con_senal'), valor: conPosicion }, { etiqueta: t('ini.t.sin_senal'), valor: sinSenal }]} />}
      </Tarjeta>
    );
  }

  // ── Mapa en vivo (solo con unidades con posición medida) ─────────────────
  const mapaEnColumna = fichas.length >= 5;
  let mapaCard = null;
  if (mapa && mapa.estado === 'error') {
    mapaCard = <Tarjeta titulo={tr('ini.mapa.titulo')}><Vacio titulo={t('ini.sin_dato')} sub={tr('ini.mapa.error')} icono="map" /></Tarjeta>;
  } else if (mapa && mapa.estado === 'ok' && mapa.camiones.length > 0) {
    const textos: TextosMapa = {
      estilos: { claro: tr('ini.mapa.claro'), mapa: tr('ini.mapa.mapa'), oscuro: tr('ini.mapa.oscuro'), satelite: tr('ini.mapa.satelite') },
      grupoEstilos: tr('ini.mapa.grupo_estilos'), grupoControles: tr('ini.mapa.grupo_controles'),
      acercar: tr('ini.mapa.acercar'), alejar: tr('ini.mapa.alejar'), norte: tr('ini.mapa.norte'), sinFondo: tr('ini.mapa.sin_fondo'), sinMapa: tr('ini.mapa.sin_mapa'),
    };
    const pie = tr('ini.mapa.pie', { n: n(mapa.camiones.length), total: n(mapa.conUnidad), horas: HORAS_POSICION_VIGENTE });
    mapaCard = (
      <Tarjeta titulo={tr('ini.mapa.titulo')} clase="sk-mapa-inicio">
        <MapaSeguimiento camiones={mapa.camiones} rutas={mapa.rutas} nota={tr('ini.mapa.nota', { n: n(mapa.camiones.length) })} etiqueta={tr('ini.mapa.etiqueta')} textos={textos} idioma={idioma}
          gestos={{ windows: tr('ini.mapa.gesto_windows'), mac: tr('ini.mapa.gesto_mac'), tactil: tr('ini.mapa.gesto_tactil') }} />
        <p className="muted sm mt">{mapa.rutas.length > 0 ? `${pie} ${tr('ini.mapa.trazo')}` : pie}</p>
      </Tarjeta>
    );
  } else if (mapa && mapa.estado === 'ok' && mapaEnColumna) {
    mapaCard = (
      <Tarjeta titulo={tr('ini.mapa.titulo')} clase="sk-mapa-inicio">
        <Vacio icono="map"
          titulo={mapa.conUnidad > 0 ? tr('ini.mapa.pie', { n: n(0), total: n(mapa.conUnidad), horas: HORAS_POSICION_VIGENTE }) : t('ini.g.vacio')}
          {...(mapa.conUnidad > 0 ? {} : { sub: t('ini.g.vacio_sub') })} />
      </Tarjeta>
    );
  }

  // ── Requiere tu atención ─────────────────────────────────────────────────
  const pendientes: Array<{ id: string; icono: NombreIcono; titulo: string; sub?: string; href: string | null }> = [];
  const agregar = (cuantos: number | null, id: string, icono: NombreIcono, clave: 'liq' | 'cas' | 'cp' | 'gps', sub: string | undefined, href: string | null) => {
    if (cuantos) pendientes.push({ id, icono, titulo: t(`ini.a.${clave}.${cuantos === 1 ? 'uno' : 'otros'}`, { n: n(cuantos) }), ...(sub ? { sub } : {}), href });
  };
  agregar(porDecidir, 'liq', 'receipt', 'liq', retenidas ? t('ini.a.liq_sub', { n: n(retenidas) }) : t('ini.a.liq_sub0'), enlace(RUTA_ATENCION));
  agregar(sinConciliar, 'cas', 'toll', 'cas', montoCasetas ?? undefined, enlace(RUTA_PEAJES));
  if (puede(RUTA_CP)) agregar(cpPorAtender, 'cp', 'doc', 'cp', t('ini.a.cp_sub'), enlace(RUTA_CP));
  if (veOperacion) agregar(sinSenal, 'gps', 'live', 'gps', t('ini.a.gps_sub'), enlace(HREF_VIVO));
  for (const x of tareas) pendientes.push({ id: x.id, icono: 'clock', titulo: x.titulo, sub: x.sub, href: null });
  // «Por revisar» es el estatus que dejó el agente; con decisiones pendientes ya contadas arriba, dos números de lo mismo solo confunden.
  for (const f of filasAtencion(d, principales, sufijo, 0, { puede, fallidos }, tr)) if (!f.sinPendiente && !(f.id === 'por-revisar' && porDecidir)) pendientes.push({ id: f.id, icono: ICONO_FILA[f.severidad], titulo: f.titulo, sub: f.detalle, href: f.href });
  // Una lectura caída no es un cero: se nombra, y mientras exista la tarjeta no afirma «Nada pendiente».
  const caidas = lecturasCaidas([
    { rotulo: t('ini.k.decidir'), aplica: veAtencion, valor: porDecidir },
    { rotulo: t('ini.k.revisar'), aplica: !veAtencion, valor: porRevisar },
    { rotulo: t('ini.k.casetas'), aplica: vePeajes, valor: sinConciliar },
    { rotulo: t('ini.k.cp'), aplica: puede(RUTA_CP), valor: cpPorAtender },
    { rotulo: t('ini.g.titulo'), aplica: veOperacion && mapa !== null, valor: sinSenal },
    { rotulo: t('ini.k.escalados'), aplica: true, valor: d.escalados },
  ]);
  const atencion = (
    <Tarjeta clase="ini-atencion" titulo={t('ini.a.titulo')} accion={pendientes.length ? <Insignia tono="alerta">{t(pendientes.length === 1 ? 'ini.a.n.uno' : 'ini.a.n.otros', { n: n(pendientes.length) })}</Insignia> : null}>
      {pendientes.length === 0 && caidas.length === 0 ? <Vacio titulo={t('ini.a.vacio')} sub={t('ini.a.vacio_sub')} icono="checkc" /> : (
        <Lista etiqueta={t('ini.a.lista')}>
          {pendientes.map((f) => <FilaLista key={f.id} href={f.href} icono={f.icono} titulo={f.titulo} sub={f.sub} chevron={Boolean(f.href)} />)}
          {caidas.length > 0 ? <FilaLista icono="alert" titulo={t('ini.a.caidas')} sub={t('ini.a.caidas_sub', { cuales: caidas.join(', ') })} href={null} /> : null}
        </Lista>
      )}
    </Tarjeta>
  );

  // ── Tus agentes ──────────────────────────────────────────────────────────
  const agentes = fichas.length ? (
    <Tarjeta id={ANCLA_AGENTES} clase="sk-agentes-inicio" titulo={t('ini.ag.titulo')} accion={enlace(HREF_AGENTES) ? <BotonEnlace href={conSufijo(HREF_AGENTES, sufijo)} variante="g" tam="sm">{t('ini.ag.ver_todos')}</BotonEnlace> : null}>
      <Lista etiqueta={t('ini.ag.titulo')}>
        {fichas.map((f) => {
          const prox = proximamenteDeFicha(perfil, f.href, proximos);
          const e = estadoDeAgente(corridas[f.clave], ahora, { registraCorridas: f.corridas !== null, proximamente: prox !== null, encendido: encendidos[f.clave] !== 'apagado' && encendidos[f.clave] !== 'sin_lectura' }, tr);
          // «Activo» = encendido para esta flota; la línea de abajo dice su última corrida real, y una corrida con fallo cambia la insignia.
          const insignia = prox ? <Insignia>{t('ini.ag.prox')}</Insignia>
            : encendidos[f.clave] === 'apagado' ? <Insignia>{t('ini.ag.apagado')}</Insignia>
            : encendidos[f.clave] === 'sin_lectura' ? <Insignia tono="alerta">{t('ini.no_se_leyo')}</Insignia>
            : e.punto === 'bad' ? <Insignia tono="critico">{t('ini.ag.error')}</Insignia>
              : e.punto === 'warn' ? <Insignia tono="alerta">{t('ini.ag.atencion')}</Insignia> : <Insignia tono="ok">{t('ini.ag.activo')}</Insignia>;
          return (
            <FilaLista key={f.clave} href={prox ?? conSufijo(f.href, sufijo)} icono={prox ? 'lock' : ICONO_AGENTE[f.clave] ?? 'agent'} titulo={f.nombre}
              sub={prox ? t('ini.ag.prox_sub') : e.texto} fin={insignia} />
          );
        })}
      </Lista>
    </Tarjeta>
  ) : null;

  return (
    <>
      {encabezado}
      {!tenantExiste ? <AvisoSinFlota tenantId={tenantId} /> : null}
      {avisoFiscalPospuesto ? (
        <div className="mb"><Tarjeta variante="soft"><b>{t('ini.f.titulo')}</b> <span className="muted">{t('ini.f.texto')}</span>{puede('/dashboard/onboarding') ? <> <BotonEnlace href={conSufijo('/dashboard/onboarding', sufijo)} tam="sm">{t('ini.f.boton')}</BotonEnlace></> : null}</Tarjeta></div>
      ) : null}
      <Rejilla cols="g21" clase="ini-orden">
        <Pila>
          {kpis}
          {enVivo}
          {dona ? <Rejilla cols="g2">{viajesDia}{dona}</Rejilla> : viajesDia}
          {mapaEnColumna ? mapaCard : null}
        </Pila>
        <Pila>
          {todas && todas.n > 0 ? (
            <TarjetaTodas datos={todas} hoy={hoy} veDinero={veDinero} idioma={idioma} t={t} tra={tra}
              hrefs={{ analisis: enlace(`${RUTA_LIQ}/analisis`), atencion: enlace(RUTA_ATENCION) }} />
          ) : <TarjetaLiquidado serie={serie} hoy={hoy} semanas={semanas} internas={internas} veDinero={veDinero} idioma={idioma} t={t} />}
          {atencion}
          {agentes}
          {extra}
        </Pila>
      </Rejilla>
      {mapaCard && !mapaEnColumna ? <div className="mt">{mapaCard}</div> : null}
    </>
  );
}
