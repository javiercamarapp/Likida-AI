import { Suspense } from 'react';
import Link from 'next/link';
import { ArrowLeft, Inbox, MessageSquare } from 'lucide-react';
import { esperaCorta, fechaHoraMx, numero } from '@/lib/formato';
import type { DatosTablero, MensajeHilo } from '@/lib/likida/vigia/repo';
import { TOPE_CONVERSACIONES_TABLERO, TOPE_MENSAJES_HILO } from '@/lib/likida/vigia/repo';
import {
  cifrasDeBandeja, filasDeBandeja, filtrarBandeja, ordenarBandeja, responsablesPorNivel, ESTADOS_ATENCION, PRIORIDADES_BANDEJA,
  type FilaBandeja, type FiltrosBandeja, type PrioridadBandeja,
} from '@/lib/likida/vigia/bandeja_atencion';
import { Bloque } from '../../../bloque';
import {
  BarraFiltros, BarraPeriodo, BotonEnlace, Chip, EsqBloque, FiltroOpciones, Icono, LineaEstado, PantallaAgente, Tarjeta, TiraCifras, type TonoChip, VacioAgente,
} from '@/app/dashboard/agentes/piezas';
import { type TrAgentes, type TAgentes } from '../../i18n-agentes';
import { trVisCuenta } from '../../vis-cuenta-tr';
import { Franja, type TonoParte } from '@/app/ui-proto/visual/graficas-visual';
import { BotonConversacion, FormaBorrador, FormaResponder, type AccionVigia } from '../controles';
import { SenalesBorrador } from '../vista';

export interface AccionesBandeja { decidir: AccionVigia; conversacion: AccionVigia }

const RUTA = '/dashboard/agentes/vigia/bandeja';
const RUTA_AJUSTES = '/dashboard/agentes/vigia';
const PARTE_PRIORIDAD: Record<PrioridadBandeja, TonoParte> = { urgente: 'critico', alta: 'alerta', normal: 'claro' };
const TONO_PRIORIDAD: Record<PrioridadBandeja, TonoChip> = { urgente: 'bad', alta: 'warn', normal: 'neutral' };

/** El enlace a una conversación (o a la lista) conservando los filtros y la flota que se está viendo. PURA. */
export function hrefBandeja(f: FiltrosBandeja, extra: { chat?: string | null; sufijo?: string; ocultos?: ReadonlyArray<readonly [string, string]> }): string {
  const q = new URLSearchParams();
  for (const [k, v] of extra.ocultos ?? []) q.set(k, v);
  if (f.estado) q.set('estado', f.estado);
  if (f.prioridad) q.set('prioridad', f.prioridad);
  if (f.clienteId) q.set('cliente', f.clienteId);
  if (extra.chat) q.set('chat', extra.chat);
  const s = q.toString();
  return s ? `${RUTA}?${s}` : RUTA;
}

function conParams(ruta: string, ocultos: ReadonlyArray<readonly [string, string]>, extra?: readonly [string, string]): string {
  const q = new URLSearchParams([...ocultos, ...(extra ? [extra] : [])].map(([a, b]): [string, string] => [a, b])).toString();
  return q ? ruta + '?' + q : ruta;
}

export function VistaBandeja({ pestanas, exportados, tr, datos, hilo, chat, filtros, ahoraMs, puedeDecidir, acciones, ocultos, standby = false, demo = false }: {
  /** Cuenta de demostración: con el agente apagado se dice que nada es real, no que está apagado. */
  demo?: boolean;
  /** Las pestañas de la ficha, ya filtradas por rol y perfil en el servidor. */
  pestanas?: React.ReactNode;
  /** La vista de los chats exportados (antes «Sin atender»); si llega, sustituye a la lista en vivo. */
  exportados?: React.ReactNode;
  tr: TrAgentes;
  datos: Promise<DatosTablero>;
  /** El hilo de la conversación abierta: null si no hay ninguna, 'error' si no se pudo leer. */
  hilo: Promise<MensajeHilo[] | 'error' | null>;
  chat: string | null;
  filtros: FiltrosBandeja;
  ahoraMs: number;
  puedeDecidir: boolean;
  acciones: AccionesBandeja;
  ocultos: ReadonlyArray<readonly [string, string]>;
  /** T-A4-32: bajo el perfil cinco_agentes no se anuncia el archivo adjunto. */
  standby?: boolean;
}) {
  const { t: tx } = tr;
  return (
    <PantallaAgente pestanas={pestanas} titulo={tx('vigia.vista.servicio_al_cliente')}
      apoyo={<Suspense fallback={tx('bj.apoyo')}><FraseBandeja tr={tr} datos={datos} ahoraMs={ahoraMs} /></Suspense>}
      acciones={<BotonEnlace tamano="sm" href={conParams(RUTA_AJUSTES, ocultos, ['ajustes', '1'])}>{tx('ag.vg.ajustes')}</BotonEnlace>}
      filtros={(
        <BarraPeriodo etiqueta={tx('ag.vg.origen')} periodo={{
          etiqueta: tx('ag.vg.origen'), valor: exportados ? 'exportados' : 'vivo',
          opciones: [
            { valor: 'vivo', etiqueta: tx('ag.vg.chats_vivo'), href: conParams(RUTA, ocultos) },
            { valor: 'exportados', etiqueta: tx('ag.vg.chats_exportados'), href: conParams(RUTA, ocultos, ['origen', 'exportados']) },
          ],
        }} />
      )}>
      <Bloque mensaje={tx('bj.error')} esqueleto={<EsqBloque alto={640} />}>
        {exportados ?? <ContenidoBandeja tr={tr} datos={datos} hilo={hilo} chat={chat} filtros={filtros} ahoraMs={ahoraMs} puedeDecidir={puedeDecidir} acciones={acciones} ocultos={ocultos} standby={standby} demo={demo} />}
      </Bloque>
    </PantallaAgente>
  );
}

/** El dato de hoy, en una frase. Si la lectura falla, la línea fija: el aviso del bloque ya dice que no se pudo leer. */
async function FraseBandeja({ tr, datos, ahoraMs }: { tr: TrAgentes; datos: Promise<DatosTablero>; ahoraMs: number }) {
  const { t: tx } = tr;
  const d = await datos.catch(() => null);
  if (!d) return <>{tx('bj.apoyo')}</>;
  const todas = filasDeBandeja(d, ahoraMs);
  const c = cifrasDeBandeja(todas);
  if (todas.length === 0) return <>{tx('f4b.bj.frase_vacia')}</>;
  return <>{tx('f4b.bj.frase', { abiertas: numero(todas.length), urgentes: numero(c.porPrioridad.urgente), sin_responder: numero(c.sinResponder) })}{c.masAntiguaMin !== null ? ` ${tx('bj.mas_antigua', { dur: esperaCorta(c.masAntiguaMin, tr.idioma) })}` : ''}</>;
}

export async function ContenidoBandeja({ tr, datos, hilo, chat, filtros, ahoraMs, puedeDecidir, acciones, ocultos, standby = false, demo = false }: {
  tr: TrAgentes; datos: Promise<DatosTablero>; hilo: Promise<MensajeHilo[] | 'error' | null>; chat: string | null; filtros: FiltrosBandeja;
  ahoraMs: number; puedeDecidir: boolean; acciones: AccionesBandeja; ocultos: ReadonlyArray<readonly [string, string]>; standby?: boolean; demo?: boolean;
}) {
  const { t: tx } = tr;
  const d = await datos;
  const todas = filasDeBandeja(d, ahoraMs);
  const cifras = cifrasDeBandeja(todas);
  const visibles = ordenarBandeja(filtrarBandeja(todas, filtros));
  const sla = d.config.slaRespuestaMin;
  const seleccionada = chat ? todas.find((f) => f.id === chat) ?? null : null;
  const hayFiltros = Boolean(filtros.estado || filtros.prioridad || filtros.clienteId);
  const sinFiltros: FiltrosBandeja = { estado: '', prioridad: '', clienteId: '' };

  return (
    <div className="stack">
      {!d.config.habilitado && (demo ? <LineaEstado>{tx('bj.demo')}</LineaEstado> : <LineaEstado tono="warn">{tx('bj.apagado')}</LineaEstado>)}
      {todas.length > 0 && <div className="ag-entra">
        <TiraCifras etiqueta={tx('bj.cifras.etiqueta')} items={[
          { placa: 'alert', etiqueta: tx('bj.cifra.urgentes'), valor: numero(cifras.porPrioridad.urgente), nota: tx('bj.cifra.urgentes_nota'), tono: cifras.porPrioridad.urgente > 0 ? 'bad' : undefined },
          { placa: 'flag', etiqueta: tx('bj.cifra.altas'), valor: numero(cifras.porPrioridad.alta), nota: tx('bj.cifra.altas_nota'), tono: cifras.porPrioridad.alta > 0 ? 'warn' : undefined },
          { placa: 'chat', etiqueta: tx('bj.cifra.sin_responder'), valor: numero(cifras.sinResponder), nota: tx('bj.cifra.sin_responder_nota', { n: numero(cifras.fueraDePlazo), sla: numero(sla) }), tono: cifras.fueraDePlazo > 0 ? 'bad' : undefined },
          { placa: 'check', etiqueta: tx('bj.cifra.por_aprobar'), valor: numero(cifras.porAprobar), nota: tx('bj.cifra.por_aprobar_nota'), tono: cifras.porAprobar > 0 ? 'warn' : undefined },
        ]} />
      </div>}
      {d.conversaciones.length >= TOPE_CONVERSACIONES_TABLERO && <p className="ag-nota" data-tono="warn">{tx('bj.tope', { n: numero(TOPE_CONVERSACIONES_TABLERO) })}</p>}

      {/* Lo que no se ve en ningún hilo de la lista: respuestas por aprobar de conversaciones ya cerradas y envíos que fallaron. */}
      <SueltosBandeja tr={tr} d={d} puedeDecidir={puedeDecidir} acciones={acciones} standby={standby} />

      <BarraFiltros accion={RUTA} ocultos={ocultos} etiqueta={tx('bj.filtros')} limpiarHref={hayFiltros ? hrefBandeja(sinFiltros, { ocultos }) : undefined} nActivos={[filtros.estado, filtros.prioridad, filtros.clienteId].filter(Boolean).length}>
        <FiltroOpciones etiqueta={tx('bj.filtro.estado')} nombre="estado" valor={filtros.estado}
          opciones={[{ valor: '', rotulo: tx('bj.filtro.todos') }, ...ESTADOS_ATENCION.map((e) => ({ valor: e, rotulo: tx(`bj.estado.${e}`) }))]} />
        <FiltroOpciones etiqueta={tx('bj.filtro.prioridad')} nombre="prioridad" valor={filtros.prioridad}
          opciones={[{ valor: '', rotulo: tx('bj.filtro.todas') }, ...PRIORIDADES_BANDEJA.map((p) => ({ valor: p, rotulo: tx(`bj.prio.${p}`) }))]} />
        <FiltroOpciones etiqueta={tx('bj.filtro.cliente')} nombre="cliente" valor={filtros.clienteId}
          opciones={[{ valor: '', rotulo: tx('bj.filtro.todos') }, ...d.clientes.map((c) => ({ valor: c.id, rotulo: c.nombre }))]} />
      </BarraFiltros>

      <div className="ag-bj" data-detalle={chat ? '1' : '0'}>
        <section className="card ag-bj__lista" aria-label={tx('bj.lista.etiqueta')}>
          {todas.length === 0 ? (
            <VacioAgente icono={Inbox} render="bandeja" titulo={tx('bj.vacio.titulo')}>{tx('bj.vacio.detalle')}</VacioAgente>
          ) : visibles.length === 0 ? (
            <VacioAgente icono={Inbox} titulo={tx('bj.vacio_filtro.titulo')}
              accion={<Link href={hrefBandeja(sinFiltros, { ocultos })} className="ag-enlace">{tx('bj.limpiar')}</Link>}>
              {tx('bj.vacio_filtro.detalle')}
            </VacioAgente>
          ) : (<>
            {!hayFiltros && PRIORIDADES_BANDEJA.filter((p) => cifras.porPrioridad[p] > 0).length > 1 && <Franja partes={PRIORIDADES_BANDEJA.map((p) => ({ etiqueta: tx(`bj.prio.${p}`), valor: cifras.porPrioridad[p], tono: PARTE_PRIORIDAD[p] }))} total={todas.length} aria={trVisCuenta(tr.idioma)('bandeja.franja')} />}
            {PRIORIDADES_BANDEJA.map((p) => {
              const grupo = visibles.filter((f) => f.prioridad === p);
              if (grupo.length === 0) return null;
              return (
                <div key={p} className="ag-pila--s">
                  <p role="heading" aria-level={2} className="ag-rotulo" data-prio={p} title={p === 'normal' ? tx('bj.como_normal', { sla: numero(sla) }) : tx(`bj.como_${p}`)}>{tx('bj.grupo', { prioridad: tx(`bj.prio.${p}`), n: numero(grupo.length) })}</p>
                  <ul className="ag-sinlista">
                    {grupo.map((f, i) => <FilaLista key={f.id} f={f} i={i} activa={f.id === chat} filtros={filtros} ocultos={ocultos} tr={tr} />)}
                  </ul>
                </div>
              );
            })}
          </>)}
        </section>

        <section className="ag-bj__detalle" aria-live="polite">
          {chat && !seleccionada ? (
            <>
              <Link href={hrefBandeja(filtros, { ocultos })} className="ag-volver ag-enlace"><Icono icono={ArrowLeft} tam={14} />{tx('bj.detalle.volver')}</Link>
              <VacioAgente icono={MessageSquare} titulo={tx('bj.detalle.no_encontrada')} />
            </>
          ) : seleccionada ? (
            <Detalle tr={tr} d={d} f={seleccionada} hilo={hilo} filtros={filtros} ocultos={ocultos} puedeDecidir={puedeDecidir} acciones={acciones} standby={standby} />
          ) : (
            <VacioAgente icono={MessageSquare} titulo={tx('bj.detalle.vacio_titulo')}>{tx('bj.detalle.vacio_detalle')}</VacioAgente>
          )}
        </section>
      </div>
    </div>
  );
}

function SueltosBandeja({ tr, d, puedeDecidir, acciones, standby }: { tr: TrAgentes; d: DatosTablero; puedeDecidir: boolean; acciones: AccionesBandeja; standby: boolean }) {
  const { t: tx } = tr;
  const abiertas = new Set(d.conversaciones.map((c) => c.id));
  const sueltos = d.pendientes.filter((m) => !abiertas.has(m.conversacionId));
  return (
    <>
      {sueltos.length > 0 && (
        <Tarjeta titulo={tx('vigia.vista.cola_de_aprobacion')} info="vigia.cola_aprobacion">
          {sueltos.map((m) => (
            <div key={m.id} className="ag-bloque">
              <strong>{m.clienteNombre ?? tx('vigia.vista.cliente')}</strong>
              <SenalesBorrador m={m} standby={standby} tr={tr} />
              <blockquote className="ag-cita">{m.mensajeCliente ?? tx('vigia.vista.archivo_o_mensaje_sin_texto')}</blockquote>
              {puedeDecidir ? <FormaBorrador accion={acciones.decidir} id={m.id} texto={m.borrador} /> : <p className="ag-nota">{m.borrador}</p>}
            </div>
          ))}
        </Tarjeta>
      )}
      {d.fallidos.length > 0 && (
        <Tarjeta titulo={tx('ag.vg.fallidos')} acciones={<Chip tono="warn">{numero(d.fallidos.length)}</Chip>}>
          <ul className="ag-lista">
            {d.fallidos.map((f) => (
              <li key={f.id} className="row sm">
                <strong>{f.clienteNombre ?? tx('vigia.vista.cliente')}</strong>
                <span>{f.error ?? tx('vigia.vista.sin_detalle')}</span>
                <span className="muted ag-fin">{fechaHoraMx(f.creadoEn, tr.idioma)}</span>
              </li>
            ))}
          </ul>
        </Tarjeta>
      )}
    </>
  );
}

function quienContesta(f: FilaBandeja, tx: TAgentes): string {
  if (f.control === 'agente') return tx('bj.contesta_agente');
  return f.responsableNombre ? tx('bj.contesta_persona', { nombre: f.responsableNombre }) : tx('bj.contesta_persona_sin_nombre');
}

function FilaLista({ f, i, activa, filtros, ocultos, tr }: { f: FilaBandeja; i: number; activa: boolean; filtros: FiltrosBandeja; ocultos: ReadonlyArray<readonly [string, string]>; tr: TrAgentes }) {
  const { t: tx } = tr;
  const nombre = f.clienteNombre ?? tx('bj.cliente_sin_nombre');
  const ultimo = f.ultimoMensajeCliente ?? tx('bj.sin_texto');
  return (
    <li className="ag-hilo-item" data-activa={activa ? '1' : undefined} data-orden={Math.min(i, 8)}>
      <Link href={hrefBandeja(filtros, { chat: f.id, ocultos })} className="ag-hilo-enlace" aria-current={activa ? 'true' : undefined} aria-label={tx('bj.ver_hilo', { cliente: nombre })}>
        <span className="ag-fila1">
          <strong className="ag-nombre" title={nombre}>{nombre}</strong>
          {f.sinRespuestaDesde && <span className="ag-espera" data-tono={f.slaVencido ? 'bad' : 'warn'}>{tx('bj.espera', { dur: esperaCorta(f.esperaMin, tr.idioma) })}</span>}
        </span>
        <span className="ag-ultimo" title={ultimo}>{ultimo}</span>
        <span className="ag-fila3">
          <Chip tono={TONO_PRIORIDAD[f.prioridad]} tamano="estado">{tx(`bj.prio.${f.prioridad}`)}</Chip>
          <Chip tamano="estado">{tx(`bj.estado.${f.estado}`)}</Chip>
          <span className="ag-quien" title={quienContesta(f, tx)}>{quienContesta(f, tx)}</span>
        </span>
      </Link>
    </li>
  );
}

function Detalle({ tr, d, f, hilo, filtros, ocultos, puedeDecidir, acciones, standby }: {
  tr: TrAgentes; d: DatosTablero; f: FilaBandeja; hilo: Promise<MensajeHilo[] | 'error' | null>; filtros: FiltrosBandeja;
  ocultos: ReadonlyArray<readonly [string, string]>; puedeDecidir: boolean; acciones: AccionesBandeja; standby: boolean;
}) {
  const { t: tx } = tr;
  const conv = d.conversaciones.find((c) => c.id === f.id);
  const resp = responsablesPorNivel(d, conv?.contactoId ?? null, f.clienteId);
  const lista = (n: string[]) => (n.length ? n.join(', ') : tx('bj.detalle.sin_definir'));
  const pendientes = d.pendientes.filter((p) => p.conversacionId === f.id);
  const nombre = f.clienteNombre ?? tx('bj.cliente_sin_nombre');
  return (
    <Tarjeta titulo={nombre}>
      <div className="ag-pila">
        <Link href={hrefBandeja(filtros, { ocultos })} className="ag-volver ag-enlace"><Icono icono={ArrowLeft} tam={14} />{tx('bj.detalle.volver')}</Link>
        <div className="row">
          <Chip tono={TONO_PRIORIDAD[f.prioridad]} tamano="estado">{tx(`bj.prio.${f.prioridad}`)}</Chip>
          <Chip tamano="estado">{tx(`bj.estado.${f.estado}`)}</Chip>
          {f.contactoNombre && <span className="ag-quien" title={f.contactoNombre}>{f.contactoNombre}</span>}
          {f.sinRespuestaDesde && <span className="ag-espera" data-tono={f.slaVencido ? 'bad' : 'warn'}>{tx('bj.espera', { dur: esperaCorta(f.esperaMin, tr.idioma) })}</span>}
        </div>
        {f.motivos.length > 0 && (
          <p className="ag-nota"><strong>{tx('bj.detalle.motivos')}:</strong> {f.motivos.map((m) => tx(`bj.motivo.${m}`)).join(' · ')}</p>
        )}
        <dl className="ag-datos">
          <div><dt>{tx('bj.detalle.quien')}</dt><dd>{quienContesta(f, tx)}</dd></div>
          <div><dt>{tx('bj.detalle.nivel')}</dt><dd>{tx((['bj.detalle.nivel_0', 'bj.detalle.nivel_1', 'bj.detalle.nivel_2'] as const)[Math.min(2, Math.max(0, f.escalamientoNivel))])}</dd></div>
          <div className="ag-ancho"><dt>{tx('bj.detalle.responsables')}</dt>
            <dd>
              {resp.servicio.length > 0 && <span className="ag-resp">{tx('bj.detalle.resp_servicio')}: {lista(resp.servicio)}</span>}
              <span className="ag-resp">{resp.nivel1PorOmision ? tx('bj.detalle.resp_n1_omision') : tx('bj.detalle.resp_n1')}: {lista(resp.nivel1)}</span>
              <span className="ag-resp">{tx('bj.detalle.resp_n2')}: {lista(resp.nivel2)}</span>
            </dd>
          </div>
        </dl>
        <p className="ag-micro">{tx('bj.detalle.asignacion')}</p>

        <p role="heading" aria-level={3} className="ag-titulo">{tx('bj.hilo.titulo')}</p>
        <Bloque mensaje={tx('bj.hilo.error')} esqueleto={<EsqBloque />}>
          <HiloMensajes tr={tr} hilo={hilo} />
        </Bloque>

        <p role="heading" aria-level={3} className="ag-titulo">{tx('bj.acciones.titulo')}</p>
        {!puedeDecidir ? (
          <p className="ag-nota">{tx('bj.acciones.solo_lectura')}</p>
        ) : (
          <div className="ag-pila">
            {pendientes.map((m) => (
              <div key={m.id} className="ag-bloque">
                <SenalesBorrador m={m} standby={standby} tr={tr} />
                <FormaBorrador accion={acciones.decidir} id={m.id} texto={m.borrador} />
              </div>
            ))}
            <div className="row">
              {f.control === 'agente'
                ? <BotonConversacion accion={acciones.conversacion} id={f.id} que="tomar" etiqueta={tr.t('vigia.vista.yo_me_encargo')} />
                : <BotonConversacion accion={acciones.conversacion} id={f.id} que="devolver" etiqueta={tr.t('vigia.vista.devolver_al_vigia')} />}
              <BotonConversacion accion={acciones.conversacion} id={f.id} que="cerrar" etiqueta={tr.t('vigia.vista.cerrar')} />
            </div>
            {f.control === 'humano'
              ? <FormaResponder accion={acciones.conversacion} id={f.id} />
              : <p className="ag-nota">{d.config.soloAvisar ? tx('bj.acciones.solo_avisar') : tx('bj.acciones.tomar_para_responder')}</p>}
          </div>
        )}
      </div>
    </Tarjeta>
  );
}

async function HiloMensajes({ tr, hilo }: { tr: TrAgentes; hilo: Promise<MensajeHilo[] | 'error' | null> }) {
  const { t: tx } = tr;
  const h = await hilo;
  if (h === 'error') return <LineaEstado tono="warn">{tx('bj.hilo.error')}</LineaEstado>;
  if (!h || h.length === 0) return <VacioAgente icono={MessageSquare} titulo={tx('bj.hilo.vacio')} />;
  return (
    <div className="ag-pila">
      {h.length >= TOPE_MENSAJES_HILO && <p className="ag-nota" data-tono="warn">{tx('bj.hilo.tope', { n: numero(TOPE_MENSAJES_HILO) })}</p>}
      <ol className="ag-hilo">
        {h.map((m) => {
          const propuesta = m.direccion === 'saliente' && (m.estado === 'borrador' || m.estado === 'pendiente_aprobacion');
          const salio = m.direccion === 'saliente' && m.estado === 'enviado';
          const rotulo = m.direccion === 'entrante' ? tx('bj.hilo.cliente')
            : propuesta ? tx('bj.hilo.agente_propuesta')
            : salio ? (m.autor === 'humano' ? tx('bj.hilo.persona_enviada') : tx('bj.hilo.agente_enviada'))
            : tx('bj.hilo.no_enviada', { estado: tx(`bj.hilo.estado_${m.estado === 'rechazado' || m.estado === 'descartado' || m.estado === 'fallido' || m.estado === 'aprobado' ? m.estado : 'borrador'}`) });
          return (
            <li key={m.id} className="ag-msg" data-lado={m.direccion === 'entrante' ? 'cliente' : 'nuestro'} data-tipo={propuesta ? 'propuesta' : undefined}>
              <span className="ag-msg-cab">
                <strong>{rotulo}</strong>
                <span className="ag-micro">{fechaHoraMx(m.enviadoEn ?? m.creadoEn, tr.idioma)}</span>
              </span>
              <p className="ag-msg-texto">{m.texto ?? tx('bj.sin_texto')}</p>
              {(m.editado || m.autoenviado) && <span className="ag-micro">{[m.editado ? tx('bj.hilo.editado') : '', m.autoenviado ? tx('bj.hilo.autoenviado') : ''].filter(Boolean).join(' · ')}</span>}
              {m.error && m.estado === 'fallido' && <span className="ag-micro" data-tono="bad" title={m.error}>{m.error}</span>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
