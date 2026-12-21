import { saludo, fechaLarga, ahoraMs } from '@/lib/saludo';
import { hoyMx, numero } from '@/lib/formato';
import { getLiquidacionesPorDia, getViajes, type ViajeRow } from '@/lib/likida/analytics';
import { contarAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { puedeVerArea, puedeVerRuta, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { AgenteInsight, Insight } from '@/lib/likida/insights/tipos';
import { getT } from '@/lib/i18n/servidor';
import { MapaSeguimiento, type TextosMapa } from '@/app/ui-v2/mapa/mapa-seguimiento';
import {
  BotonEnlace, EncabezadoPagina, FilaKpi, FilaLista, Insignia, Kpi, Lista, Pila, Rejilla, SinDato, Tabla, Tarjeta, Vacio, Etiqueta,
} from '@/app/ui-proto/piezas';
import { Linea } from '@/app/ui-proto/graficas';
import { Cifra } from '@/app/ui-proto/cifra';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { AvisoSinFlota } from './sin-flota';
import { filasAtencion, leerDatosResumen, conSufijo, type FilaAtencion } from './resumen-datos';
import { leerUltimasCorridas, leerViajesEnCurso } from './inicio-cinco-lectores';
import { fichasVisiblesInicio, proximamenteDeFicha } from './inicio-agentes-estado';
import { estadoDeAgente } from './inicio-cinco-modelo';
import { HORAS_POSICION_VIGENTE, leerMapaInicio, type DatosMapaInicio } from './inicio-mapa-datos';
import { rolVeMapa } from './inicio-mapa';
import { fraseDelDia } from './inicio-frase';
import { ANCLA_AGENTES, HREF_VIVO } from './marco/menu-dashboard';

// ═══════════════════════════════════════════════════════════════════════════
// INICIO (Resumen) CON LA COMPOSICIÓN DEL PROTOTIPO «01 · Base» (`temas/01-base/home.js`) y SOLO lo esencial que fija
// `auditoria/22-esencial-por-pantalla.md` §2: frase del día · 4 cifras · viajes en ruta (tabla) · mapa en vivo (si hay unidades
// con posición) · UNA gráfica · «Requiere tu atención» (solo si hay algo) · Tus agentes. Se quitaron, a propósito, «Liquidado la
// semana pasada» (duplica Liquidaciones) y la dona de casetas (duplica Peajes).
// TODO con lectores que ya existen (ninguna consulta nueva). `null` = no se pudo leer → «sin dato», nunca 0.
// ═══════════════════════════════════════════════════════════════════════════

const RUTA_LIQ = '/dashboard/agentes/liquidacion';
const RUTA_ATENCION = `${RUTA_LIQ}/atencion`;
const RUTA_PEAJES = '/dashboard/agentes/peajes';
const RUTA_CP = '/dashboard/agentes/carta-porte';
const RUTA_VIAJES = '/dashboard/viajes';
const FILAS_EN_RUTA = 6;

async function seguro<T>(f: () => Promise<T>): Promise<T | null> {
  try { return await f(); } catch { return null; }
}

const ICONO_FILA: Record<FilaAtencion['severidad'], NombreIcono> = { accion: 'alert', atencion: 'clock', info: 'list' };

export async function InicioProto({
  tenantId, tenantNombre, nombre, tenantExiste, sufijo, rol, perfil = null, principales = [], fallidos = [], proximos = [], avisoFiscalPospuesto = false,
}: {
  tenantId: string; tenantNombre: string | null; nombre: string | null; tenantExiste: boolean; sufijo: string; rol: string;
  perfil?: PerfilTenant | null; principales?: readonly Insight[]; fallidos?: readonly AgenteInsight[]; proximos?: readonly AgenteCliente[];
  avisoFiscalPospuesto?: boolean;
}) {
  const { t, idioma } = await getT('resto');
  const ahora = ahoraMs();
  const hoy = hoyMx(new Date(ahora));
  const veDinero = puedeVerArea(rol, 'dinero');
  const puede = (ruta: string) => puedeVerRuta(rol, ruta.split('?')[0].split('#')[0], perfil);
  const veMapa = rolVeMapa(rol) && puede(HREF_VIVO);

  const [d, enRuta, corridas, viajes, mapa, porDia, porDecidir] = await Promise.all([
    leerDatosResumen(tenantId, '30', veDinero),
    leerViajesEnCurso(tenantId),
    leerUltimasCorridas(tenantId),
    puede(RUTA_VIAJES) ? seguro(() => getViajes(tenantId, 100)) : Promise.resolve(null),
    veMapa ? leerMapaInicio(tenantId, ahora, idioma) : Promise.resolve<DatosMapaInicio | null>(null),
    seguro(() => getLiquidacionesPorDia(tenantId, 14, hoy)),
    // «Por decidir» es la bandeja de atención de Liquidación (desgloses que piden una decisión humana), solo si el rol la abre.
    puede(RUTA_ATENCION) ? contarAtencion(tenantId) : Promise.resolve(null),
  ]);

  const k = d.kpis;
  const porRevisar = k?.porRevisar ?? null;
  const cp = d.cartaPorte;
  const cpPorAtender = cp ? cp.total - cp.completas : null;
  // «Por decidir» es la bandeja de atención de Liquidación (`contarAtencion`, esencial §2); quien no la abre ve sus liquidaciones «por
  // revisar». Las liquidaciones «por revisar» siempre salen, además, como fila de «Requiere tu atención» (son otra cola).
  const veAtencion = puede(RUTA_ATENCION);
  const frase = fraseDelDia({ enRuta, porRevisar }, idioma, t);

  // ── Encabezado ───────────────────────────────────────────────────────────
  const fecha = fechaLarga(new Date(ahora));
  const fechaMin = fecha.charAt(0).toLowerCase() + fecha.slice(1);
  const encabezado = (
    <EncabezadoPagina
      titulo={`${saludo(new Date(ahora))}, ${(nombre ?? 'equipo').split(' ')[0]}`}
      sub={<>{fechaMin}{tenantNombre ? <> · {tenantNombre} <Etiqueta titulo="Estás viendo esta flota como superadmin">Superadmin</Etiqueta></> : null} · {frase}</>}
      acciones={veMapa ? <BotonEnlace href={conSufijo(HREF_VIVO, sufijo)} variante="p" icono="live">Ver viajes en vivo</BotonEnlace> : null}
    />
  );

  // ── Cifras ───────────────────────────────────────────────────────────────
  const kpis = (
    <FilaKpi>
      <Kpi tono="acc" etiqueta="Viajes en ruta" valor={<Cifra valor={enRuta} info="viajes.abiertos" />} href={puede(HREF_VIVO) ? conSufijo(HREF_VIVO, sufijo) : null}
        sub={enRuta === null ? 'No se pudo leer' : 'Viajes abiertos ahora'} />
      {veAtencion ? (
        <Kpi etiqueta="Liquidaciones por decidir" valor={<Cifra valor={porDecidir} info="resumen.desgloses_atencion" />} href={conSufijo(RUTA_ATENCION, sufijo)}
          sub={porDecidir === null ? 'No se pudo leer' : 'Desgloses que esperan tu decisión'} />
      ) : (
        <Kpi etiqueta="Liquidaciones por decidir" valor={<Cifra valor={porRevisar} info="resumen.por_firmar" />} href={puede(RUTA_LIQ) ? conSufijo(RUTA_LIQ, sufijo) : null}
          sub={porRevisar === null ? 'No se pudo leer' : 'El agente las dejó por revisar'} />
      )}
      <Kpi etiqueta="Casetas sin conciliar" valor={<SinDato />} href={puede(RUTA_PEAJES) ? conSufijo(RUTA_PEAJES, sufijo) : null}
        sub="Se concilia en Peajes; el Inicio aún no tiene ese conteo" />
      <Kpi etiqueta="Cartas Porte por atender" valor={<Cifra valor={cpPorAtender} info="resumen.carta_porte_completas" />} href={puede(RUTA_CP) ? conSufijo(RUTA_CP, sufijo) : null}
        sub={cp ? `${numero(cp.completas, idioma)} de ${numero(cp.total, idioma)} viajes con datos completos` : 'No se pudo leer'} />
    </FilaKpi>
  );

  // ── Viajes en ruta (tabla) ───────────────────────────────────────────────
  const posicionDe = new Map(mapa && mapa.estado === 'ok' ? mapa.camiones.map((c) => [c.id, c.detalle ?? null] as const) : []);
  const abiertos = (viajes ?? []).filter((v: ViajeRow) => v.estatus === 'abierto').slice(0, FILAS_EN_RUTA);
  const enVivo = viajes === null && !puede(RUTA_VIAJES) ? null : (
    <Tarjeta titulo="Viajes en ruta" accion={veMapa ? <BotonEnlace href={conSufijo(HREF_VIVO, sufijo)} variante="g" tam="sm">Abrir mapa</BotonEnlace> : null}>
      {viajes === null ? <Vacio titulo="Sin dato" sub="No se pudieron leer los viajes." icono="truck" /> : (
        <Tabla
          etiqueta="Viajes en ruta"
          columnas={[{ titulo: 'Viaje' }, { titulo: 'Ruta' }, { titulo: 'Operador' }, { titulo: 'Última posición' }]}
          vacio={{ titulo: 'Sin viajes en ruta', sub: 'Cuando salga un camión lo verás aquí.', icono: 'truck' }}
          filas={abiertos.map((v) => ({
            clave: v.id, href: conSufijo(`${RUTA_VIAJES}?q=${encodeURIComponent(v.folio)}`, sufijo),
            celdas: [
              <b key="f">{v.folio}</b>,
              v.origen || v.destino ? `${v.origen ?? 'sin dato'} → ${v.destino ?? 'sin dato'}` : <SinDato />,
              v.operadorNombre ?? <SinDato />,
              !veMapa || mapa === null || mapa.estado === 'error' ? <SinDato />
                : v.unidadId && posicionDe.has(v.unidadId)
                  ? <Insignia tono="ok">{(posicionDe.get(v.unidadId) ?? '').split(' · ').pop() || 'Con señal'}</Insignia>
                  : <Insignia tono="alerta">{v.unidadId ? 'Sin señal' : 'Sin unidad'}</Insignia>,
            ],
          }))}
        />
      )}
    </Tarjeta>
  );

  // ── Mapa en vivo (solo con unidades con posición medida) ─────────────────
  let mapaCard = null;
  if (mapa && mapa.estado === 'error') {
    mapaCard = <Tarjeta titulo={t('ini.mapa.titulo')}><Vacio titulo="Sin dato" sub={t('ini.mapa.error')} icono="map" /></Tarjeta>;
  } else if (mapa && mapa.estado === 'ok' && mapa.camiones.length > 0) {
    const n = mapa.camiones.length;
    const textos: TextosMapa = {
      estilos: { claro: t('ini.mapa.claro'), mapa: t('ini.mapa.mapa'), oscuro: t('ini.mapa.oscuro'), satelite: t('ini.mapa.satelite') },
      grupoEstilos: t('ini.mapa.grupo_estilos'), grupoControles: t('ini.mapa.grupo_controles'),
      acercar: t('ini.mapa.acercar'), alejar: t('ini.mapa.alejar'), norte: t('ini.mapa.norte'), sinFondo: t('ini.mapa.sin_fondo'),
    };
    const pie = t('ini.mapa.pie', { n: numero(n, idioma), total: numero(mapa.conUnidad, idioma), horas: HORAS_POSICION_VIGENTE });
    mapaCard = (
      <Tarjeta titulo={t('ini.mapa.titulo')} clase="sk-mapa-inicio">
        <MapaSeguimiento camiones={mapa.camiones} rutas={mapa.rutas} nota={t('ini.mapa.nota', { n: numero(n, idioma) })} etiqueta={t('ini.mapa.etiqueta')} textos={textos} idioma={idioma} />
        <p className="muted sm mt">{mapa.rutas.length > 0 ? `${pie} ${t('ini.mapa.trazo')}` : pie}</p>
      </Tarjeta>
    );
  }

  // ── La única gráfica: liquidaciones cerradas por día (14 días). El esencial pide «recibidas contra enviadas»; ese lector no existe
  //    todavía fuera de la pantalla de Liquidación, así que se pinta lo que sí se mide y el rótulo lo dice. ─────
  const hayDia = porDia !== null && porDia.some((x) => x.valor > 0);
  const viajesDia = (
    <Tarjeta titulo="Liquidaciones cerradas por día" accion={<span className="muted sm">últimos 14 días</span>}>
      {porDia === null ? <Vacio titulo="Sin dato" sub="No se pudo leer la serie." icono="chartbar" />
        : hayDia ? <Linea valores={porDia.map((x) => x.valor)} etiquetas={porDia.map((x) => x.dia.slice(8))} ancho={820} alto={170} aria="Liquidaciones por día, últimos 14 días" />
          : <Vacio titulo="Sin liquidaciones" sub="En los últimos 14 días no se cerró ninguna." icono="receipt" />}
    </Tarjeta>
  );

  // ── Requiere tu atención ─────────────────────────────────────────────────
  const filas = filasAtencion(d, principales, sufijo, 0, { puede, fallidos }, t).filter((f) => !f.sinPendiente);
  // Solo aparece si hay algo: «una banda que siempre dice algo entrena a ignorarla» (auditoría 08 §2).
  const atencion = filas.length === 0 ? null : (
    <Tarjeta titulo="Requiere tu atención" accion={filas.length ? <Insignia tono="alerta">{`${numero(filas.length, idioma)} ${filas.length === 1 ? 'pendiente' : 'pendientes'}`}</Insignia> : null}>
      <Lista etiqueta="Pendientes">
        {filas.map((f) => <FilaLista key={f.id} href={f.href} icono={ICONO_FILA[f.severidad]} titulo={f.titulo} sub={f.detalle} chevron={Boolean(f.href)} />)}
      </Lista>
    </Tarjeta>
  );

  // ── Tus agentes ──────────────────────────────────────────────────────────
  const fichas = fichasVisiblesInicio(rol, perfil, t);
  const agentes = fichas.length ? (
    <Tarjeta id={ANCLA_AGENTES} titulo="Tus agentes">
      <Lista etiqueta="Tus agentes">
        {fichas.map((f) => {
          const prox = proximamenteDeFicha(perfil, f.href, proximos);
          const e = estadoDeAgente(corridas[f.clave], ahora, { registraCorridas: f.corridas !== null, proximamente: prox !== null }, t);
          // La insignia dice lo que la última corrida muestra, nunca «Activo» sin corridas.
          const [tono, rotulo] = prox ? ['gris', 'Próximamente'] as const
            : e.punto === 'ok' ? ['ok', 'Al día'] as const
              : e.punto === 'warn' ? ['alerta', 'Atención'] as const
                : e.punto === 'bad' ? ['critico', 'Con error'] as const : ['gris', 'Sin corrida hoy'] as const;
          return (
            <FilaLista key={f.clave} href={prox ?? conSufijo(f.href, sufijo)} icono={prox ? 'lock' : ICONO_AGENTE[f.clave] ?? 'agent'} titulo={f.nombre}
              sub={prox ? 'Próximamente para tu flota' : e.texto} fin={<Insignia tono={tono}>{rotulo}</Insignia>} />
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
        <div className="mb"><Tarjeta variante="soft"><b>Tu perfil fiscal sigue sin declararse.</b> <span className="muted">El estímulo de peaje no se aplica hasta declararlo.</span>{puede('/dashboard/onboarding') ? <> <BotonEnlace href={conSufijo('/dashboard/onboarding', sufijo)} tam="sm">Declararlo ahora</BotonEnlace></> : null}</Tarjeta></div>
      ) : null}
      <Rejilla cols="g21">
        <Pila>
          {kpis}
          {enVivo}
          {mapaCard}
          {viajesDia}
        </Pila>
        <Pila>
          {atencion}
          {agentes}
        </Pila>
      </Rejilla>
    </>
  );
}

const ICONO_AGENTE: Record<string, NombreIcono> = {
  liquidacion: 'receipt', peajes: 'toll', carta_porte: 'doc', vigia: 'phone', conductor: 'wa', comprobantes: 'invoice',
};
