import Link from 'next/link';
import { fechaHoraEnZona, numero, TZ_MX } from '@/lib/formato';
import {
  conteosConv, ESTADOS_CONV, armarHilo, type EntradaHilo, type EstadoConv, type FilaConv,
} from '@/lib/likida/conductor/conversaciones';
import type { DatosConversacion } from '@/lib/likida/conductor/repo_conversaciones';
import type { CatalogosFiltro } from '@/lib/likida/conductor/repo_validacion';
import type { TipoHito } from '@/lib/likida/conductor/tipos';
import {
  Aviso, BarraPeriodo, EstadoError, EstadoVacio, hrefConParams, PantallaAgente, StatusChip, Tarjeta,
} from '@/app/dashboard/agentes/piezas';
import { type TAgentes, type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { ResponderOperador, type PropsResponder } from './responder-forma';

// ═══════════════════════════════════════════════════════════════════════════
// CONVERSACIONES CON OPERADORES — izquierda la lista (los que NO responden arriba), derecha el hilo del viaje abierto.
// El hilo se reconstruye de la bitácora del agente (ver `lib/likida/conductor/conversaciones.ts`): lo que el sistema no guardó no se pinta.
// ═══════════════════════════════════════════════════════════════════════════

const RUTA = '/dashboard/agentes/conductores/conversaciones';

export interface FiltrosConversaciones { estado: EstadoConv | ''; terminalId: string; operadorId: string }

const PLACA_ESTADO: Record<EstadoConv, NombreIcono> = { escalado: 'alert', sin_respuesta: 'clock', sin_telefono: 'phone', acepto: 'checkc' };
const TONO_ESTADO: Record<EstadoConv, 'ok' | 'warn' | 'bad' | 'muted'> = { escalado: 'bad', sin_respuesta: 'warn', sin_telefono: 'muted', acepto: 'ok' };

/** «45 min», «3 h 10 min», «2 d 4 h»: unidades abreviadas, las mismas en los dos idiomas. */
/** La frase del día (Fase 4d): cuántas conversaciones hay y cuántas piden a alguien de tráfico. */
export function fraseConversaciones(total: number, c: Record<EstadoConv, number>, tx: TAgentes = TR_ES.t): string {
  if (total === 0) return tx('f4d.cop.sin');
  const base = tx(total === 1 ? 'f4d.cop.una' : 'f4d.cop.n', { n: numero(total) });
  return c.escalado + c.sin_respuesta === 0 ? `${base} ${tx('f4d.cop.al_dia')}`
    : `${base} ${tx('f4d.cop.pendientes', { escaladas: numero(c.escalado), sin: numero(c.sin_respuesta) })}`;
}

export function duracion(minutos: number): string {
  const m = Math.max(0, Math.round(minutos));
  if (m < 60) return `${numero(m)} min`;
  if (m < 1440) { const r = m % 60; return r === 0 ? `${numero(Math.floor(m / 60))} h` : `${numero(Math.floor(m / 60))} h ${numero(r)} min`; }
  const h = Math.floor((m % 1440) / 60);
  return h === 0 ? `${numero(Math.floor(m / 1440))} d` : `${numero(Math.floor(m / 1440))} d ${numero(h)} h`;
}

const hitoTr = (tx: TAgentes, t: TipoHito | null): string => (t ? tx(`cop.h.${t}`) : tx('cop.m.aviso.sin_hito'));

function Ficha({ fila, tx, href, activa }: { fila: FilaConv; tx: TAgentes; href: string; activa: boolean }) {
  const v = fila.viaje;
  const folio = v.folio ?? tx('cop.lista.sin_folio');
  const operador = v.operadorNombre ?? tx('cop.lista.sin_operador');
  const ruta = [v.origen, v.destino].filter(Boolean).join(' → ');
  return (
    <li className="ag-pila--s">
      <Link href={href} prefetch={false} scroll={false} className="ag-ficha" data-activa={activa || undefined} data-estado={fila.estado} aria-current={activa ? 'true' : undefined}>
        <span className="ag-fila">
          <span className="ag-nombre ag-recorta" title={operador}>{operador}</span>
          <StatusChip tono={TONO_ESTADO[fila.estado]}>{tx(`cop.e.${fila.estado}`)}</StatusChip>
        </span>
        <span className="ag-micro ag-recorta" title={`${folio} · ${ruta}`}>{folio}{ruta ? ` · ${ruta}` : ''}</span>
        {fila.minutosSinRespuesta !== null ? (
          <span className="row" data-tono={fila.estado === 'acepto' ? undefined : 'warn'}>{tx('cop.lista.sin_respuesta_hace', { tiempo: duracion(fila.minutosSinRespuesta) })}</span>
        ) : null}
        {fila.hitoEscalado ? <span className="ag-micro" data-tono="warn">{tx('cop.lista.hito_escalado')}</span> : null}
        <span className="ag-fila">
          <span className="ag-micro ag-recorta" title={v.terminalNombre ?? ''}>{v.terminalNombre ?? ''}</span>
          <span className="ag-micro" data-tono={fila.prioridad === 'alta' ? 'warn' : 'muted'}>
            {fila.minutosACita === null || fila.citaTipo === null ? tx(`cop.p.${fila.prioridad}`) : (
              fila.minutosACita >= 0
                ? tx('cop.cita.en', { tipo: tx(`cop.cita.${fila.citaTipo}`), tiempo: duracion(fila.minutosACita) })
                : tx('cop.cita.vencida', { tipo: tx(`cop.cita.${fila.citaTipo}`), tiempo: duracion(-fila.minutosACita) })
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

function Entrada({ e, tx, zona }: { e: EntradaHilo; tx: TAgentes; zona: string }) {
  const hora = fechaHoraEnZona(new Date(e.en), zona);
  const lineas: string[] = [];
  let aparte: string | null = null;
  let tono: 'ok' | 'warn' | 'bad' | undefined;
  let quien: string = tx(`cop.actor.${e.actor}`);
  switch (e.tipo) {
    case 'oficina': {
      const m = e.mensaje;
      quien = m.autor ?? tx('cop.of.persona');
      lineas.push(...m.texto.split('\n'));
      aparte = m.estado === 'fallo' ? tx('cop.of.fallo', { motivo: tx(`cop.of.motivo.${m.motivo ?? 'whatsapp'}`) }) : tx(`cop.of.${m.estado}`);
      if (m.estado === 'fallo') tono = 'bad';
      break;
    }
    case 'entrante': {
      const m = e.entrante;
      if (m.reservado) lineas.push(tx('cop.ent.reservado'));
      else {
        if (m.clase !== 'texto' || !m.texto) lineas.push(tx(`cop.ent.${m.clase}`));
        if (m.texto) lineas.push(...m.texto.split('\n'));
      }
      break;
    }
    case 'aviso_viaje':
      lineas.push(tx('cop.m.aviso_viaje'));
      if (e.avisos > 1) aparte = tx('cop.m.aviso_viaje_n', { n: numero(e.avisos) });
      break;
    case 'aviso': {
      const a = e.aviso;
      const clase = ['solicitud', 'recordatorio', 'escalacion', 'confirmacion', 'aviso_oficina'].includes(a.clase) ? a.clase : 'otro';
      lineas.push(tx(`cop.m.aviso.${clase}` as 'cop.m.aviso.otro', { hito: hitoTr(tx, a.hitoTipo), nivel: numero(a.nivel) }));
      const canal = a.canal ? tx('cop.m.aviso.canal', { canal: tx(`cop.m.aviso.canal_${a.canal}` as 'cop.m.aviso.canal_texto') }) : '';
      aparte = [a.ok === true ? tx('cop.m.aviso.ok') : a.ok === false ? tx('cop.m.aviso.fallo') : tx('cop.m.aviso.sin_resultado'), canal].filter(Boolean).join(' · ');
      if (a.ok === false) tono = 'bad';
      break;
    }
    case 'acepto':
      lineas.push(tx('cop.m.acepto'));
      if (e.origen === 'importacion') aparte = tx('cop.m.acepto_importacion');
      break;
    case 'hito': {
      const h = e.hito;
      lineas.push(tx('cop.m.hito', { hito: hitoTr(tx, h.tipo) }));
      if (h.texto) lineas.push(tx('cop.m.hito_texto', { texto: h.texto }));
      if (h.lat !== null && h.lng !== null) lineas.push(tx('cop.m.hito_ubicacion', { lat: h.lat.toFixed(5), lng: h.lng.toFixed(5) }));
      if (h.conFoto) lineas.push(tx('cop.m.hito_foto'));
      if (h.contacto) lineas.push(tx('cop.m.hito_contacto', { nombre: h.contacto }));
      else if (h.sinContacto) lineas.push(tx('cop.m.hito_sin_contacto'));
      const partes: string[] = [];
      if (h.fuente) partes.push(tx('cop.m.hito_fuente', { fuente: tx(`cop.m.fuente.${h.fuente}` as 'cop.m.fuente.texto') }));
      if (h.validadoPor) partes.push(tx('cop.m.hito_validado_por', { quien: tx(`cop.m.quien.${h.validadoPor}` as 'cop.m.quien.gps') }));
      aparte = partes.join(' · ') || null;
      break;
    }
    case 'validacion': {
      const v = e.validacion;
      const fuente = v.fuente === 'pin' || v.fuente === 'gps' ? tx(`cop.m.val.fuente.${v.fuente}`) : tx('cop.m.val.fuente.otra');
      if (v.resultado === 'sin_dato') {
        const mot = v.motivo && ['sin_sitio', 'sin_ubicacion', 'ubicacion_fuera_de_ventana', 'coordenadas_invalidas'].includes(v.motivo) ? v.motivo : 'otro';
        lineas.push(tx('cop.m.val.sin_dato', { motivo: tx(`cop.m.val.motivo.${mot}` as 'cop.m.val.motivo.otro') }));
        tono = 'warn';
      } else {
        lineas.push(tx(v.resultado === 'validado' ? 'cop.m.val.validado' : 'cop.m.val.sin_coincidencia', { fuente, d: numero(v.distanciaM ?? 0), t: numero(v.toleranciaM) }));
        tono = v.resultado === 'validado' ? 'ok' : 'bad';
      }
      if (e.hitoTipo) aparte = tx('cop.m.val.hito', { hito: hitoTr(tx, e.hitoTipo) });
      break;
    }
    case 'escalado_viaje': lineas.push(tx('cop.m.escalado_viaje')); tono = 'bad'; break;
    case 'escalado_hito': lineas.push(tx('cop.m.escalado_hito', { n: numero(e.hito.escalacionNivel), hito: hitoTr(tx, e.hito.tipo) })); tono = 'bad'; break;
    case 'atendido_hito': lineas.push(tx('cop.m.atendido_hito', { hito: hitoTr(tx, e.hito.tipo) })); tono = 'ok'; break;
    case 'evento': {
      const ev = ['omitido', 'corregido', 'pospuesto', 'atendido', 'contacto'].includes(e.evento.evento) ? e.evento.evento : 'otro';
      lineas.push(tx(`cop.m.ev.${ev}` as 'cop.m.ev.otro', { hito: hitoTr(tx, e.evento.hitoTipo) }));
      break;
    }
    case 'escalacion': {
      const d = ['mesa_de_control', 'liquidacion', 'jefe_de_trafico', 'contador'].includes(e.escalacion.destino) ? tx(`cop.d.${e.escalacion.destino}` as 'cop.d.contador') : e.escalacion.destino;
      lineas.push(tx('cop.m.escalacion', { destino: d, resumen: e.escalacion.resumen }));
      tono = e.escalacion.estado === 'abierta' ? 'bad' : undefined;
      break;
    }
    case 'escalacion_atendida': {
      const d = ['mesa_de_control', 'liquidacion', 'jefe_de_trafico', 'contador'].includes(e.escalacion.destino) ? tx(`cop.d.${e.escalacion.destino}` as 'cop.d.contador') : e.escalacion.destino;
      lineas.push(tx('cop.m.escalacion_atendida', { destino: d }));
      if (e.escalacion.nota) aparte = tx('cop.m.escalacion_nota', { nota: e.escalacion.nota });
      tono = 'ok';
      break;
    }
  }
  return (
    <li className="ag-msg" data-actor={e.actor}>
      <span className="ag-cab"><strong>{quien}</strong><time dateTime={e.en}>{hora}</time></span>
      <span className="ag-burbuja" data-tono={tono}>
        {lineas.map((l, i) => <span key={i} className="ag-sub-linea">{l}</span>)}
        {aparte ? <span className="ag-micro">{aparte}</span> : null}
      </span>
    </li>
  );
}

function Hilo({ datos, tx, zona, hrefLista, respuesta }: { datos: DatosConversacion; tx: TAgentes; zona: string; hrefLista: string; respuesta: PropsResponder | null }) {
  const entradas = armarHilo(datos);
  const v = datos.viaje;
  const folio = v.folio ?? tx('cop.lista.sin_folio');
  const ruta = [v.origen, v.destino].filter(Boolean).join(' → ');
  return (
    <Tarjeta titulo={tx('cop.hilo.titulo', { folio })}>
      <div className="ag-hilo-cab">
        <Link href={hrefLista} prefetch={false} scroll={false} className="ag-enlace ag-volver">{tx('cop.hilo.volver_lista')}</Link>
        <span className="ag-medio ag-recorta" title={v.operadorNombre ?? ''}>{v.operadorNombre ?? tx('cop.lista.sin_operador')}</span>
        <span className="ag-micro ag-recorta" title={ruta}>{[ruta, v.terminalNombre].filter(Boolean).join(' · ')}</span>
      </div>
      {entradas.length === 0 ? (
        <EstadoVacio titulo={tx('cop.hilo.vacio_titulo')} contenido>{tx('cop.hilo.vacio_texto')}</EstadoVacio>
      ) : (
        <ol className="ag-hilo" aria-label={tx('cop.hilo.etiqueta')}>
          {entradas.map((e) => <Entrada key={e.clave} e={e} tx={tx} zona={zona} />)}
        </ol>
      )}
      {datos.entrantes === null ? <Aviso tono="warn">{tx('cop.ent.ilegible')}</Aviso> : null}
      {datos.oficina === null ? <Aviso tono="warn">{tx('cop.of.ilegible')}</Aviso> : null}
      <p className="ag-nota">{tx('cop.hilo.nota')}</p>
      <div className="ag-atencion">
        <p className="ag-rotulo">{tx('cop.at.titulo')}</p>
        {datos.atencion.length === 0 ? <p className="ag-nota">{tx('cop.at.ninguno')}</p> : (
          <ul className="ag-lista">
            {datos.atencion.map((c) => (
              <li key={`${c.nivel}-${c.nombre}-${c.ult4}`} className="ag-nota ag-recorta" title={c.nombre}>
                {tx('cop.at.nivel', { n: c.nivel, alcance: tx(c.alcance === 'terminal' ? 'cop.at.alcance_terminal' : 'cop.at.alcance_flota'), nombre: c.nombre, ult4: c.ult4 })}
              </li>
            ))}
          </ul>
        )}
        <p className="ag-micro">{tx('cop.at.nota')}</p>
      </div>
      {/* La llave por viaje: al cambiar de conversación no se arrastra lo escrito para otro operador. */}
      {respuesta ? <ResponderOperador key={respuesta.viajeId} {...respuesta} /> : null}
    </Tarjeta>
  );
}

export function VistaConversaciones({ pestanas, filtros, catalogos, filas, hayMas, error, seleccion, hilo, hiloError, ocultos, zonaHoraria = TZ_MX, tr = TR_ES, respuesta = null }: {
  /** Las pestañas de la ficha, ya filtradas por rol y perfil en el servidor. */
  pestanas?: React.ReactNode;
  filtros: FiltrosConversaciones; catalogos: CatalogosFiltro | null;
  /** TODAS las filas leídas (sin el filtro de estado): los conteos de arriba salen de aquí. */
  filas: FilaConv[]; hayMas: boolean; error: string | null;
  seleccion: string; hilo: DatosConversacion | null; hiloError: boolean;
  ocultos: Record<string, string>; zonaHoraria?: string; tr?: TrAgentes;
  /** Si se le puede escribir al operador del hilo, por qué no, y las acciones. */
  respuesta?: PropsResponder | null;
}) {
  const { t: tx } = tr;
  const todos = { valor: '', rotulo: tx('cop.f.todos') };
  const criterios = [
    { nombre: 'estado', etiqueta: tx('cop.f.estado'), valor: filtros.estado, opciones: [todos, ...ESTADOS_CONV.map((e) => ({ valor: e as string, rotulo: tx(`cop.e.${e}`) }))] },
    { nombre: 'terminal', etiqueta: tx('cop.f.patio'), valor: filtros.terminalId, opciones: [todos, ...(catalogos?.terminales ?? []).map((t) => ({ valor: t.id, rotulo: t.nombre }))] },
    { nombre: 'chofer', etiqueta: tx('cop.f.operador'), valor: filtros.operadorId, opciones: [todos, ...(catalogos?.operadores ?? []).map((o) => ({ valor: o.id, rotulo: o.nombre }))] },
  ];
  const base: Record<string, string> = { ...ocultos };
  for (const c of criterios) if (c.valor) base[c.nombre] = c.valor;
  const hrefLimpio = `?${new URLSearchParams(ocultos).toString()}`;
  const visibles = filtros.estado === '' ? filas : filas.filter((f) => f.estado === filtros.estado);
  const c = conteosConv(filas);
  const hrefDe = (id: string | null) => hrefConParams(RUTA, base, { viaje: id });

  const barra = (
    <BarraPeriodo etiqueta={tx('cop.etiqueta_filtros')}
      chips={criterios.filter((x) => x.valor).map((x) => ({ id: x.nombre, etiqueta: `${x.etiqueta}: ${x.opciones.find((o) => o.valor === x.valor)?.rotulo ?? ''}`, hrefQuitar: hrefConParams(RUTA, base, { [x.nombre]: null }) }))}
      cajon={{ accion: RUTA, ocultos: Object.entries(ocultos), limpiarHref: hrefLimpio, nActivos: criterios.filter((x) => x.valor).length, campos: { items: criterios.map((x) => ({ tipo: 'select' as const, ...x })) } }} />
  );

  return (
    <PantallaAgente pestanas={pestanas}
      titulo={tx('ag.titulo.conductores')}
      apoyo={error ? tx('cop.apoyo') : fraseConversaciones(filas.length, c, tx)}
      filtros={barra}
      avisos={!error && hayMas ? <Aviso tono="warn">{tx('cop.lista.hay_mas')}</Aviso> : undefined}
      cifras={error || filas.length === 0 ? undefined : ESTADOS_CONV.map((e) => ({ placa: PLACA_ESTADO[e], etiqueta: tx(`cop.e.${e}`), valor: numero(c[e]), tono: e === 'escalado' && c[e] > 0 ? ('bad' as const) : e === 'sin_respuesta' && c[e] > 0 ? ('warn' as const) : undefined }))}
      etiquetaCifras={tx('cop.titulo')}
    >
      {error ? (
        <EstadoError compacto>{error}</EstadoError>
      ) : (
        <div className="ag-bj" data-detalle={seleccion ? '1' : '0'}>
          <section className="ag-bj__col" aria-label={tx('cop.lista.etiqueta')}>
            <Tarjeta titulo={tx('cop.lista.titulo')}>
              {visibles.length === 0 ? (
                <EstadoVacio titulo={tx('cop.lista.vacio_titulo')} render={filas.length === 0 ? 'telefono' : undefined} contenido>{filas.length === 0 ? tx('cop.lista.vacio_texto') : tx('cop.lista.vacio_estado')}</EstadoVacio>
              ) : (
                <>
                  <p className="ag-micro">{tx('cop.lista.mostrando', { n: numero(visibles.length) })}</p>
                  <ul className="ag-sinlista ag-fichas">
                    {visibles.map((f) => <Ficha key={f.viaje.id} fila={f} tx={tx} href={hrefDe(f.viaje.id)} activa={f.viaje.id === seleccion} />)}
                  </ul>
                </>
              )}
            </Tarjeta>
          </section>
          <section className="ag-bj__detalle" aria-live="polite">
            {!seleccion ? (
              <Tarjeta titulo={tx('cop.titulo')}><EstadoVacio titulo={tx('cop.hilo.elige_titulo')} contenido>{tx('cop.hilo.elige_texto')}</EstadoVacio></Tarjeta>
            ) : hilo ? (
              <Hilo datos={hilo} tx={tx} zona={zonaHoraria} hrefLista={hrefDe(null)} respuesta={respuesta} />
            ) : (
              <Tarjeta titulo={tx('cop.titulo')}>{hiloError
                ? <EstadoError compacto>{tx('cop.lista.error')}</EstadoError>
                : <EstadoVacio titulo={tx('cop.hilo.elige_titulo')} contenido>{tx('cop.hilo.no_hay')}</EstadoVacio>}</Tarjeta>
            )}
          </section>
        </div>
      )}
    </PantallaAgente>
  );
}
