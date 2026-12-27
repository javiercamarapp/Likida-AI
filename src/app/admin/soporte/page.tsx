import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import {
  getTicketsCruzados, contarTickets, resolverTicketCruzado, TOPE_TICKETS, ESTADOS_TICKET_CERRADO,
  type TicketCruzado, type ConteosTickets,
} from '@/lib/admin/soporte';
import { avisosDeSlaPorTicket } from '@/lib/admin/soporte-escalado';
import { buscarConversaciones, getConversacionesActivas, type ConversacionActiva } from '@/lib/admin/negocio';
import {
  getTicketDelTenant, getHilo, responderTicket, tomarTicket, cambiarEstadoTicket,
  ESTADOS_TICKET, LARGO_MAX_MENSAJE,
  type MensajeHilo, type TicketDetalle,
} from '@/lib/likida/soporte';
import { requireSuperadmin } from '@/lib/auth/guard';
import { destinatarioEnmascarado } from '@/lib/meta/client';
import { leerONull } from '@/lib/observability/leer_o_null';
import { ahoraMs } from '@/lib/saludo';
import { fechaMx, fechaHoraMx, numero } from '@/lib/formato';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import { getT } from '@/lib/i18n/servidor';
import {
  Boton, BotonEnlace, Chips, EncabezadoPagina, FilaKpi, FilaLista, Insignia, Kpi, Lista, Tabla, Tarjeta, Vacio, type TonoInsignia,
} from '@/app/ui-proto/piezas';
// El rótulo del estado se comparte con /dashboard/soporte: las dos pantallas dicen lo mismo del mismo ticket.
import { pillTicket } from '../../dashboard/soporte/estatus';
import { mensajeDeFalla } from '../mensaje-falla';
import { CampoArea, CampoMarca, CampoOpciones, FormaBo, type ResultadoBo } from '../bo/campos';
import { CajonUrl } from '../bo/capas-bo';
import { CifraBo } from '../bo/cifra-bo';
import { conParams, PestanasBo, uno, type ParamsPagina } from '../bo/piezas-bo';
import { HiloTicket } from './hilo';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

const BASE = '/admin/soporte';

/** «hace 3 h» / «hace 2 d»: la edad del ticket contra el reloj del SERVIDOR, el mismo contra el que se resta el plazo. */
function edadDe(abiertoEn: string, ahora: number, ts: TSistema): string {
  const horas = (ahora - new Date(abiertoEn).getTime()) / 3_600_000;
  if (horas < 1) return ts('soporte_cola.hace_menos_de_1_h');
  if (horas < 48) return ts('soporte_cola.hace_h', { n: Math.floor(horas) });
  return ts('soporte_cola.hace_d', { n: Math.floor(horas / 24) });
}

/** El reloj de SLA de la fila — mismas tres verdades que /dashboard/soporte: sin SLA no hay reloj, vencido se dice con cuánto, y lo
 *  demás es lo que falta. */
function slaDe(t: TicketCruzado, ta: TrDe<'admin_flotas'>): { texto: string; vencido: boolean } {
  if (t.horasRestantes == null) return { texto: ta('soporte.sin_sla_pactado'), vencido: false };
  if (t.horasRestantes < 0) return { texto: ta('soporte.vencido_hace_h', { Math: numero(Math.abs(Math.round(t.horasRestantes))) }), vencido: true };
  return { texto: ta('soporte.faltan_h', { Math: numero(Math.round(t.horasRestantes)) }), vencido: false };
}

const capital = (t: string): string => (t ? t.charAt(0).toUpperCase() + t.slice(1).replace(/_/g, ' ') : '—');
/** El tono compartido con /dashboard/soporte, en las insignias del prototipo. */
const TONO_INSIGNIA: Record<string, TonoInsignia> = { ok: 'ok', warn: 'alerta', bad: 'critico', crit: 'critico', info: 'acc', neutral: 'gris' };
const EstadoTicket = ({ estado }: { estado: string }) => <Insignia tono={TONO_INSIGNIA[pillTicket(estado).estado] ?? 'gris'}>{pillTicket(estado).etiqueta}</Insignia>;

/** La consecuencia de un SLA vencido, a la vista: o consta que se avisó al operador (y cuándo), o consta que no. `null` = no se pudo leer. */
function ConsecuenciaSla({ t, avisos, ta }: { t: TicketCruzado; avisos: Map<string, string> | null; ta: TrDe<'admin_flotas'> }) {
  if (!slaDe(t, ta).vencido || ESTADOS_TICKET_CERRADO.has(t.estado)) return null;
  if (avisos === null) return <span className="muted sm"><br />{ta('soporte.aviso_al_operador_sin')}</span>;
  const cuando = avisos.get(t.id);
  return cuando
    ? <span className="muted sm"><br />{ta('soporte.se_aviso_al_operador')} {fechaHoraMx(cuando)}</span>
    : <span className="muted sm"><br />{ta('soporte.aun_sin_aviso_al')}</span>;
}

/**
 * Resuelve el ticket que trae el formulario a la flota a la que pertenece.
 *
 * Vive a NIVEL DE MÓDULO, no dentro del componente, y no es capricho de
 * estilo: un server action serializa las variables que captura de su closure,
 * y una función no se serializa. Definida aquí, los tres actions la LLAMAN sin
 * capturarla.
 *
 * LANZA si el id no es un ticket: nunca se sigue adelante con un tenant a
 * medias, que sería escribir en el hilo de quien tocara.
 */
async function flotaDelTicket(fd: FormData): Promise<{ id: string; tenantId: string }> {
  const { t: ta } = await getT('admin_flotas');
  const t = await resolverTicketCruzado(String(fd.get('ticket') ?? ''));
  if (!t) throw new Error(ta('soporte.ese_ticket_ya_no'));
  return { id: t.id, tenantId: t.tenantId };
}

/**
 * Bandeja · Tickets: lo que las flotas nos escriben desde su panel, con flota, edad y plazo por fila. El hilo y las acciones (responder, nota
 * interna, tomar, cambiar estado, reabrir) se abren por `?ticket=`: se lee UN hilo, el que alguien pidió, y no el de los 200 de la lista.
 *
 * El cruce de flotas pasa una sola vez: `resolverTicketCruzado` es la única lectura sin filtro de tenant de este flujo. Lo que devuelve es la
 * flota a la que el ticket YA pertenece, y con ese id todo lo demás entra por la puerta tenant-scoped de `lib/likida/soporte.ts`.
 *
 * `?conversaciones=1` abre la búsqueda de conversaciones de WhatsApp (absorbió `/admin/conversaciones`): cada una abre su ficha.
 */
export default async function SoportePage({
  searchParams,
}: {
  searchParams: Promise<ParamsPagina>;
}) {
  const { t: ta } = await getT('admin_flotas');
  const { t: ts } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  const { t: tc } = await getT('admin_agentes');
  await requireSuperadmin();
  const sp = await searchParams;
  const ahora = ahoraMs();

  // ── Las tres acciones del equipo ────────────────────────────────────────
  // El chequeo se REPITE adentro de cada una (patrón del repo): un server
  // action es un endpoint POST, y que la página lo haya comprobado al
  // renderizar no dice nada de quién manda el POST.

  async function accionResponder(_previo: ResultadoBo, fd: FormData): Promise<ResultadoBo> {
    'use server';
    const { t: ta } = await getT('admin_flotas');
    const s = await requireSuperadmin();
    try {
      const { id, tenantId } = await flotaDelTicket(fd);
      const interna = fd.get('interna') === '1';
      const r = await responderTicket(id, tenantId, { tipo: 'likida', userId: s.userId }, {
        cuerpo: String(fd.get('cuerpo') ?? ''),
        interna,
      });
      revalidatePath('/admin/soporte');
      if (interna) {
        return { ok: ta('soporte.nota_interna_guardada_el') };
      }
      return {
        ok: r.movioAEnProceso
          ? ta('soporte.respuesta_enviada_el_ticket')
          : ta('soporte.respuesta_enviada_el_cliente'),
      };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.sop_responder_ticket') };
    }
  }

  async function accionTomar(_previo: ResultadoBo, fd: FormData): Promise<ResultadoBo> {
    'use server';
    const { t: ta } = await getT('admin_flotas');
    const s = await requireSuperadmin();
    try {
      const { id, tenantId } = await flotaDelTicket(fd);
      const r = await tomarTicket(id, tenantId, { tipo: 'likida', userId: s.userId });
      revalidatePath('/admin/soporte');
      return { ok: ta('soporte.tomado_queda_a_tu', { estado: r.estado }) };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.sop_tomar_ticket') };
    }
  }

  async function accionEstado(_previo: ResultadoBo, fd: FormData): Promise<ResultadoBo> {
    'use server';
    const { t: ta } = await getT('admin_flotas');
    const s = await requireSuperadmin();
    try {
      const { id, tenantId } = await flotaDelTicket(fd);
      const r = await cambiarEstadoTicket(id, tenantId, { tipo: 'likida', userId: s.userId }, String(fd.get('estado') ?? ''));
      revalidatePath('/admin/soporte');
      // «Quedó en la bitácora» solo si de verdad quedó: `anotarBitacora` es
      // best-effort a propósito (la acción ya ocurrió y no se tira por no poder
      // anotarla), así que la pantalla LEE su resultado en vez de afirmarlo.
      return {
        ok: r.anotado
          ? ta('soporte.de_a_quedo_en', { estadoPrevio: r.estadoPrevio, estado: r.estado })
          : ta('soporte.de_a_el_cambio', { estadoPrevio: r.estadoPrevio, estado: r.estado }),
      };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.sop_cambiar_estado') };
    }
  }

  // Error DICHO, no tragado: una cola vacía sobre una base caída afirmaría «nadie necesita nada».
  const tickets: TicketCruzado[] | null = await leerONull('admin.soporte.sin_tickets', getTicketsCruzados(ahora));
  // FE-11: las cifras se cuentan en la base; la lista viene acotada a `TOPE_TICKETS` y contarla mentiría sobre la cola.
  const conteos: ConteosTickets = await contarTickets(ahora)
    .catch((): ConteosTickets => ({ abiertos: null, vencidos: null, sinSla: null, cerrados: null }));
  const total = conteos.abiertos !== null && conteos.cerrados !== null ? conteos.abiertos + conteos.cerrados : null;
  const recortado = total !== null && tickets !== null && total > tickets.length;

  // ── El ticket abierto (`?ticket=`): sus lecturas caen por su lado y ninguna tumba la cola ──
  let detalle: TicketDetalle | null = null;
  let flotaDelDetalle: string | null = null;
  let hilo: MensajeHilo[] | null = null;
  let hiloFallo = false;
  const pedido = uno(sp.ticket).trim();
  if (pedido) {
    try {
      const ubicado = await resolverTicketCruzado(pedido);
      if (ubicado) {
        flotaDelDetalle = ubicado.tenantNombre;
        detalle = await getTicketDelTenant(ubicado.id, ubicado.tenantId);
        // El equipo SÍ ve las notas internas. En /dashboard/soporte la misma llamada va con `verInternas: false`.
        hilo = await getHilo(ubicado.id, ubicado.tenantId, { verInternas: true });
      }
    } catch {
      hiloFallo = true;
    }
  }

  // ── Conversaciones de WhatsApp (`?conversaciones=1&tel=`) ──
  const conConversaciones = uno(sp.conversaciones) !== '';
  const tel = uno(sp.tel).trim().slice(0, 40);
  const conversaciones: ConversacionActiva[] | null = !conConversaciones ? null
    : await leerONull('admin.soporte.sin_conversaciones', tel ? buscarConversaciones({ q: tel, pagina: 1 }).then((r) => r.filas) : getConversacionesActivas());

  // «Esperando» = la pelota está con el cliente; «Cerrados» junta resuelto y cerrado; «Abiertos» es lo demás.
  const vista = uno(sp.vista) === 'esperando' || uno(sp.vista) === 'cerrados' ? (uno(sp.vista) as 'esperando' | 'cerrados') : 'abiertos';
  const cerradoE = (e: string) => ESTADOS_TICKET_CERRADO.has(e);
  const enVista = (x: TicketCruzado) => (vista === 'cerrados' ? cerradoE(x.estado) : vista === 'esperando' ? x.estado === 'esperando' : !cerradoE(x.estado) && x.estado !== 'esperando');
  const visibles = (tickets ?? []).filter(enVista);
  const cerrar = conParams(BASE, sp, { ticket: null, conversaciones: null, tel: null });
  const hrefVista = (v: string | null) => conParams(BASE, sp, { vista: v, ticket: null, conversaciones: null, tel: null });
  const abiertoVencidos = (tickets ?? []).filter((x) => slaDe(x, ta).vencido && !cerradoE(x.estado)).map((x) => x.id);
  const avisos = tickets === null ? null : await avisosDeSlaPorTicket(abiertoVencidos);
  const terminal = detalle !== null && cerradoE(detalle.estado);
  const sd = tb('comun.sin_dato');
  const noLeido = ta('soporte.no_se_pudo_contar');

  const apoyo = conteos.abiertos === null ? ta('soporte.los_tickets_de_todas')
    : conteos.abiertos === 0 ? ta('f4f.so_frase_nada')
      : conteos.vencidos === null || conteos.vencidos === 0
        ? ta(conteos.abiertos === 1 ? 'f4f.so_frase_uno' : 'f4f.so_frase', { n: numero(conteos.abiertos) })
        : ta(conteos.abiertos === 1 ? 'f4f.so_frase_uno_vencidos' : 'f4f.so_frase_vencidos', { n: numero(conteos.abiertos), v: numero(conteos.vencidos) });

  return (
    <>
      <EncabezadoPagina
        titulo={tb('tic.titulo')} sub={apoyo}
        acciones={<BotonEnlace href={conParams(BASE, sp, { conversaciones: '1', ticket: null })} icono="wa">{tb('tic.conversaciones')}</BotonEnlace>}
      />
      <PestanasBo grupo="bandeja" activa={BASE} conteos={{ [BASE]: conteos.abiertos }} t={tb} />

      <FilaKpi columnas={3}>
        <Kpi icono="chat" tono="dark" etiqueta={tb('tic.abiertos')} valor={<CifraBo valor={conteos.abiertos} sinDato={sd} />} sub={conteos.abiertos === null ? noLeido : tb('tic.abiertos_sub')} />
        <Kpi icono="clock" etiqueta={tb('tic.vencidos')} valor={<CifraBo valor={conteos.vencidos} sinDato={sd} />} sub={conteos.vencidos === null ? noLeido : tb('tic.vencidos_sub')} />
        <Kpi icono="checkc" etiqueta={tb('tic.cerrados')} valor={<CifraBo valor={conteos.cerrados} sinDato={sd} />} sub={conteos.cerrados === null ? noLeido : tb('tic.cerrados_sub')} />
      </FilaKpi>

      <div className="toolbar mt">
        <Chips etiqueta={ta('soporte.vistas_de_la_cola')} items={[
          { href: hrefVista(null), nombre: ta('soporte.abiertos'), activo: vista === 'abiertos' },
          { href: hrefVista('esperando'), nombre: ta('soporte.esperando'), activo: vista === 'esperando' },
          { href: hrefVista('cerrados'), nombre: ta('soporte.cerrados'), activo: vista === 'cerrados' },
        ]} />
      </div>

      <Tarjeta variante="flush" etiqueta={ta('soporte.cola_de_soporte')}>
        {tickets === null ? <Vacio titulo={ta('soporte.no_se_pudo_leer')} icono="alert"><BotonEnlace href={BASE} tam="sm" icono="refresh">{tb('comun.reintentar')}</BotonEnlace></Vacio> : (
          <Tabla
            etiqueta={ta('soporte.cola_de_soporte')}
            columnas={[
              { titulo: ta('soporte.asunto'), movil: 'a' }, { titulo: ta('soporte.flota'), movil: 'c' }, { titulo: ta('soporte.prioridad'), movil: 'b' }, { titulo: ta('soporte.estado') },
              { titulo: ta('soporte.abierto') }, { titulo: ts('soporte_cola.sla') },
            ]}
            vacio={{ titulo: tickets.length === 0 ? ta('soporte.la_cola_esta_vacia') : ta('soporte.nada_en_esta_vista'), icono: 'checkc' }}
            filas={visibles.map((x) => {
              const sla = slaDe(x, ta);
              return {
                clave: x.id, href: conParams(BASE, sp, { ticket: x.id, conversaciones: null, tel: null }),
                celdas: [
                  <span key="a"><b>{x.asunto}</b><span className="muted sm"><br />{capital(x.categoria)}</span></span>,
                  x.tenantNombre, capital(x.prioridad),
                  <span key="e"><EstadoTicket estado={x.estado} /><span className="muted sm"><br />{x.asignadoA ? (x.asignadoNombre ?? ts('soporte_cola.tomado')) : ta('soporte.sin_tomar')}</span></span>,
                  <span key="f">{fechaMx(x.abiertoEn)}<span className="muted sm"><br />{edadDe(x.abiertoEn, ahora, ts)}</span></span>,
                  <span key="s">{sla.vencido && !cerradoE(x.estado) ? <Insignia tono="critico">{sla.texto}</Insignia> : sla.texto}<ConsecuenciaSla ta={ta} t={x} avisos={avisos} /></span>,
                ],
              };
            })}
          />
        )}
      </Tarjeta>
      {recortado ? <p className="muted sm mt">{ta('soporte.se_listan_los_mas', { TOPE_TICKETS: numero(TOPE_TICKETS), total: numero(total!) })}</p> : null}

      {pedido === '' ? null : hiloFallo || detalle === null ? (
        <CajonUrl titulo={tb('tic.titulo')} hrefCerrar={cerrar}>
          <Vacio icono="alert" titulo={hiloFallo ? ta('soporte.no_se_pudo_leer_2') : ta('soporte.ese_ticket_ya_no_2')} sub={hiloFallo ? undefined : ta('soporte.puede_que_se_haya')} />
        </CajonUrl>
      ) : (
        <CajonUrl titulo={detalle.asunto} hrefCerrar={cerrar}>
          <div className="row mb"><EstadoTicket estado={detalle.estado} /><span className="muted">{flotaDelDetalle}</span></div>
          <dl className="kv mb">
            <dt>{ta('soporte.categoria_y_prioridad')}</dt><dd>{capital(detalle.categoria)} · {capital(detalle.prioridad)}</dd>
            <dt>{ts('soporte_cola.abierto')}</dt><dd>{fechaHoraMx(detalle.abiertoEn)}</dd>
            <dt>{ta('soporte.plazo_sla')}</dt><dd>{detalle.venceEn ? fechaHoraMx(detalle.venceEn) : ta('soporte.sin_sla_pactado')}</dd>
            {/* SIN TOMAR no es «en proceso»: son dos cosas distintas y se dicen distinto. */}
            <dt>{ta('soporte.tomado_por')}</dt><dd>{detalle.asignadoA ? (detalle.asignadoNombre ?? ta('soporte.alguien_del_equipo')) : ta('soporte.sin_tomar')}</dd>
          </dl>
          {detalle.descripcion ? <p className="mb">{detalle.descripcion}</p> : null}
          <HiloTicket mensajes={hilo ?? []} vacio={ts('soporte_cola.hilo_vacio')} t={ts} />
          {terminal ? (
            <>
              <p className="muted mb">{ta('soporte.este_ticket_esta_cerrado')} {ta('soporte.vuelve_a_abierto_borra')}</p>
              <FormaBo accion={accionEstado} boton={ts('soporte_cola.reabrir_el_ticket')} variante="s">
                <input type="hidden" name="ticket" value={detalle.id} />
                <input type="hidden" name="estado" value="abierto" />
              </FormaBo>
            </>
          ) : (
            <FormaBo accion={accionResponder} boton={ts('soporte_cola.enviar')}>
              <input type="hidden" name="ticket" value={detalle.id} />
              <CampoArea etiqueta={ta('soporte.mensaje')} name="cuerpo" required rows={4} maxLength={LARGO_MAX_MENSAJE} placeholder={ta('soporte.que_le_vas_a')} />
              <CampoMarca name="interna" value="1" etiqueta={ta('soporte.nota_interna_el_cliente')} ayuda={ta('soporte.va_en_el_mismo')} />
            </FormaBo>
          )}
          <h3 className="mt mb">{ta('soporte.tomar_y_mover')}</h3>
          <FormaBo accion={accionTomar} boton={ts('soporte_cola.tomar_el_ticket')} variante="s">
            <input type="hidden" name="ticket" value={detalle.id} />
          </FormaBo>
          <div className="mt">
            <FormaBo accion={accionEstado} boton={ts('soporte_cola.cambiar_estado')} variante="s">
              <input type="hidden" name="ticket" value={detalle.id} />
              <CampoOpciones etiqueta={ta('soporte.estado')} name="estado" defaultValue={detalle.estado} ayuda={ta('soporte.resuelto_y_cerrado_escriben')}>
                {ESTADOS_TICKET.map((e) => <option key={e} value={e}>{pillTicket(e).etiqueta}</option>)}
              </CampoOpciones>
            </FormaBo>
          </div>
        </CajonUrl>
      )}

      {conConversaciones ? (
        <CajonUrl titulo={tb('tic.conversaciones')} hrefCerrar={cerrar}>
          <form method="get" action={BASE} className="row mb">
            <input type="hidden" name="conversaciones" value="1" />
            <input className="inp sp" type="search" name="tel" defaultValue={tel} maxLength={40} aria-label={tc('conversaciones_pagina.buscar_campo')} placeholder={tc('conversaciones_pagina.buscar_ph')} />
            <Boton type="submit" tam="sm" icono="search">{tc('conversaciones_pagina.buscar_etq')}</Boton>
          </form>
          {conversaciones === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} icono="alert" />
            : conversaciones.length === 0 ? <Vacio titulo={tel ? tc('conversaciones_pagina.sin_coincidencias') : tc('conversaciones_pagina.sin_activas')} icono="wa" /> : (
              <Lista etiqueta={tb('tic.conversaciones')}>
                {/* Teléfono ENMASCARADO (LFPDPPP); completo solo en la ficha. */}
                {conversaciones.map((c) => (
                  <FilaLista
                    key={`${c.tenantId ?? 'x'}-${c.telefono}`} icono="wa" chevron={c.tenantId !== null}
                    href={c.tenantId ? `/admin/conversaciones/${c.tenantId}/${encodeURIComponent(c.telefono)}` : null}
                    titulo={destinatarioEnmascarado(c.telefono)} sub={`${c.tenantNombre} · ${tc('conversaciones_pagina.n_mensajes', { n: numero(c.turns.length) })} · ${fechaHoraMx(c.actualizadaEn)}`}
                  />
                ))}
              </Lista>
            )}
        </CajonUrl>
      ) : null}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tic.titulo') };
}
