import type { ReactNode } from 'react';
import type { Conector } from '@/lib/likida/conexiones';
import type { RegistroWebhook } from '@/lib/likida/fuentes/registro_webhook';
import { detalleFuente, type TFuentes } from '@/lib/likida/fuentes/texto';
import { fechaHoraMx, numero, type IdiomaFormato } from '@/lib/formato';
import { Icono, type NombreIcono } from '@/app/ui-proto/iconos';
import { BotonEnlace, FilaKpi, FilaLista, Insignia, Kpi, Lista, Rejilla, SinDato, Tabla, Tarjeta, type ItemPestana, type TonoInsignia } from '@/app/ui-proto/piezas';
import { CajonUrl } from '../viajes/capas-url';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { estadoConector } from './estado-conector';
import { contarTarjetas, type EstadoTarjeta, type IdTarjeta, type TarjetaFuente } from './fuentes-tarjetas';
import { MarcoConexiones } from './marco-conexiones';
import { InsigniaEstado } from '../viajes/marco-viajes';

// ═══════════════════════════════════════════════════════════════════════════
// CONEXIONES: de dónde reciben datos los agentes y si cada fuente está sana. Presentación pura: el estado llega medido. Ni la URL del webhook ni un
// secreto aparecen aquí; viven en «Avanzado» (`VistaAvanzado`), que solo abre quien administra la flota.
// ═══════════════════════════════════════════════════════════════════════════

const ICONO: Record<IdTarjeta, NombreIcono> = { tms: 'webhook', correo: 'mail', gps: 'gps', whatsapp: 'wa', timbrado: 'doc' };
const TONO: Record<EstadoTarjeta, TonoInsignia> = { conectada: 'ok', parcial: 'alerta', sin_conectar: 'gris', sin_dato: 'gris' };

function Estado({ f, t }: { f: TarjetaFuente; t: TResto }) {
  if (f.simulada) return <Insignia tono="gris">{t('cx.estado.simulada')}</Insignia>;
  if (f.ensayo) return <Insignia tono="alerta">{t('cfg.en_ensayo')}</Insignia>;
  return <Insignia tono={TONO[f.estado]}>{t(`cx.estado.${f.estado}`)}</Insignia>;
}

export function TablaEmpujes({ registro, t, idioma = 'es', max }: { registro: RegistroWebhook | null; t: TResto; idioma?: IdiomaFormato; max?: number }) {
  if (registro === null) return <p className="muted">{t('cx.registro.noleyo')}</p>;
  const filas = max ? registro.empujes.slice(0, max) : registro.empujes;
  return (
    <>
      <Tabla etiqueta={t('cx.registro.titulo')}
        columnas={[{ titulo: t('cx.registro.cuando') }, { titulo: t('cx.registro.bitacoras'), num: true }, { titulo: t('cx.registro.resultado') }]}
        vacio={{ titulo: t('cx.registro.vacio'), sub: t('cx.registro.vacio.sub'), icono: 'webhook' }}
        filas={filas.map((e) => ({
          clave: e.en,
          celdas: [fechaHoraMx(e.en, idioma), numero(e.bitacoras, idioma),
            e.retenidas > 0 ? <Insignia key="r" tono="alerta">{t('cx.registro.retenidas', { n: numero(e.retenidas, idioma) })}</Insignia> : <Insignia key="r" tono="ok">{t('cx.registro.recibidas')}</Insignia>],
        }))} />
      {filas.length > 0 ? <p className="muted sm mt">{t('cx.registro.nota', { n: numero(filas.length, idioma), total: numero(registro.empujes.length, idioma) })}</p> : null}
    </>
  );
}

export function VistaConexiones({ tarjetas, registro, abierta = null, hrefDe, avisoSilencio = null, gps, pestanas, tFuentes, idioma = 'es', t = T_RESTO_ES }: {
  tarjetas: TarjetaFuente[];
  registro: RegistroWebhook | null;
  /** La tarjeta cuyo detalle pide la URL (`?ver=gps`). */
  abierta?: IdTarjeta | null;
  hrefDe: (id: IdTarjeta | null) => string;
  /** Nadie ha escrito por WhatsApp en horas hábiles con viajes abiertos. */
  avisoSilencio?: string | null;
  /** Salud del GPS, dispositivos sin unidad e importadores: van en el detalle de su tarjeta. */
  gps?: ReactNode;
  pestanas?: ItemPestana[];
  tFuentes: TFuentes; idioma?: IdiomaFormato; t?: TResto;
}) {
  const n = contarTarjetas(tarjetas);
  const simuladas = tarjetas.filter((f) => f.simulada).length;
  const total = tarjetas.length;
  const ver = tarjetas.find((x) => x.id === abierta) ?? null;
  const ultima = (f: TarjetaFuente) => (f.ultimaMs === null ? null : fechaHoraMx(new Date(f.ultimaMs).toISOString(), idioma));
  const linea = (f: TarjetaFuente) => (f.simulada ? t('cx.simulada') : f.id === 'tms' && registro && registro.bitacoras > 0
    ? t('cx.tms.linea30', { n: numero(registro.bitacoras, idioma) }) : t(`cx.${f.id}.linea`));
  return (
    <MarcoConexiones pestanas={pestanas} t={t}>
      <div data-tour="conexiones.estado">
        <FilaKpi columnas={3}>
          <Kpi icono="plug" tono="dark" etiqueta={t('cx.kpi.conectadas')} valor={numero(n.conectada, idioma)} sub={simuladas > 0 ? t('cx.kpi.de.simuladas', { n: numero(total, idioma), s: numero(simuladas, idioma) }) : t('cx.kpi.de', { n: numero(total, idioma) })} />
          <Kpi icono="clock" etiqueta={t('cx.kpi.parcial')} valor={numero(n.parcial, idioma)} sub={n.parcial > 0 ? t('cx.kpi.parcial.sub') : t('cx.kpi.parcial.cero')} />
          <Kpi icono="ban" etiqueta={t('cx.kpi.sin')} valor={numero(n.sin_conectar, idioma)}
            sub={n.sin_dato > 0 ? t('cx.kpi.sin.nodato', { n: numero(n.sin_dato, idioma) }) : n.sin_conectar > 0 ? t('cx.kpi.sin.sub') : t('cx.kpi.sin.cero')} />
        </FilaKpi>
      </div>
      {avisoSilencio ? <Tarjeta variante="soft" clase="mt"><div role="alert">{avisoSilencio}</div></Tarjeta> : null}
      <Rejilla cols="g2" clase="mt">
        {tarjetas.map((f) => (
          <Tarjeta key={f.id} clase="cx-tarj">
            <div className="cx-cab">
              <span className="cx-ico"><Icono nombre={ICONO[f.id]} /></span>
              <div className="sp"><h2>{t(`cx.${f.id}.nombre`)}</h2><div className="muted">{linea(f)}</div></div>
              <Estado f={f} t={t} />
            </div>
            <p className="cx-uso">{t(`cx.${f.id}.uso`)}</p>
            <div className="cx-pie">
              <div className="muted sm sp">{ultima(f) ? t('cx.ultima', { fecha: ultima(f)! }) : f.id === 'timbrado' ? t('cx.sin_lectura.timbrado') : <><SinDato texto={t('cx.sindato')} /> {t('cx.sin_lectura')}</>}</div>
              <BotonEnlace tam="sm" icono="settings" href={hrefDe(f.id)}>{t('cx.detalle')}</BotonEnlace>
            </div>
          </Tarjeta>
        ))}
      </Rejilla>
      <Tarjeta clase="mt" variante="flush" titulo={t('cx.registro.titulo')}><TablaEmpujes registro={registro} t={t} idioma={idioma} max={10} /></Tarjeta>

      {ver ? (
        <CajonUrl key={ver.id} titulo={t(`cx.${ver.id}.nombre`)} ancho={ver.id === 'gps' ? 720 : 560} hrefCerrar={hrefDe(null)}>
          <div className="row mb"><Estado f={ver} t={t} /><span className="muted">{linea(ver)}</span></div>
          <p className="mb">{t(`cx.${ver.id}.uso`)}</p>
          <dl className="kv">
            <dt>{t('cx.det.ultima')}</dt><dd>{ultima(ver) ?? <SinDato texto={t('cx.sindato')} />}</dd>
            {ver.evaluacion && !ver.simulada ? <><dt>{t('cx.det.senal')}</dt><dd>{detalleFuente(ver.evaluacion, tFuentes)}</dd></> : null}
            {ver.conector ? <><dt>{t('cx.det.medido')}</dt><dd>{ver.conector.detalle}{ver.conector.falta.length > 0 ? <ul className="cx-falta">{ver.conector.falta.map((x) => <li key={x}>{x}</li>)}</ul> : null}</dd></> : null}
          </dl>
          {ver.id === 'tms' ? <><h3 className="cx-h">{t('cx.registro.titulo')}</h3><TablaEmpujes registro={registro} t={t} idioma={idioma} /></> : null}
          {ver.id === 'gps' && gps ? <div className="mt">{gps}</div> : null}
        </CajonUrl>
      ) : null}
    </MarcoConexiones>
  );
}

/** «Avanzado»: lo técnico (la dirección del webhook, el envío firmado del GPS, el estado crudo de cada conector y, para soporte, el cofre). */
export function VistaAvanzado({ endpointTms, conectores, gpsPush, sistemas, credenciales, accesos = [], pestanas, t = T_RESTO_ES }: {
  endpointTms: string; conectores: Conector[]; gpsPush?: ReactNode; sistemas?: ReactNode; credenciales?: ReactNode; pestanas?: ItemPestana[]; t?: TResto;
  /** Las llaves de API y las sesiones MCP de la flota (emitir, revocar y cortar): solo si este rol abre esas pantallas. */
  accesos?: ReadonlyArray<{ href: string; titulo: string; sub: string; icono: NombreIcono }>;
}) {
  const rotulos = estadoConector(t);
  return (
    <MarcoConexiones pestanas={pestanas} t={t}>
      <Tarjeta titulo={t('cx.av.tms')}>
        <p className="muted mb">{t('cx.av.tms.sub')}</p>
        <code className="cx-url">{endpointTms}</code>
      </Tarjeta>
      {gpsPush ? <div className="mt">{gpsPush}</div> : null}
      <Tarjeta clase="mt" variante="flush" titulo={t('cx.av.medido')}>
        <Tabla etiqueta={t('cx.av.medido')}
          columnas={[{ titulo: t('cx.av.col.conexion') }, { titulo: t('llaves.estado') }, { titulo: t('cfg.det.detalle') }]}
          vacio={{ titulo: t('cx.sindato'), icono: 'plug' }}
          filas={conectores.map((c) => ({ clave: c.id, celdas: [<b key="n">{c.nombre}</b>, <InsigniaEstado key="e" tono={rotulos[c.estado].tono}>{rotulos[c.estado].rotulo}</InsigniaEstado>, <span key="d" className="sm">{c.detalle}</span>] }))} />
      </Tarjeta>
      {accesos.length > 0 ? (
        <Tarjeta clase="mt" titulo={t('cx.av.accesos')}>
          <Lista etiqueta={t('cx.av.accesos')}>{accesos.map((a) => <FilaLista key={a.href} href={a.href} icono={a.icono} titulo={a.titulo} sub={a.sub} chevron />)}</Lista>
        </Tarjeta>
      ) : null}
      {sistemas ? <div className="mt">{sistemas}</div> : null}
      {credenciales ? <div className="mt" data-tour="conexiones.credenciales">{credenciales}</div> : null}
    </MarcoConexiones>
  );
}
