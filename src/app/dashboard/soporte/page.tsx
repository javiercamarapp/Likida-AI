import { revalidatePath } from 'next/cache';
import { exigirVerRuta } from '@/lib/auth/guard';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { getTickets, abrirTicket, type TicketRow } from '@/lib/likida/comercial';
import {
  getTicketDelTenant, getHilo, responderTicket, cambiarEstadoTicket, LARGO_MAX_MENSAJE,
  type MensajeHilo, type TicketDetalle,
} from '@/lib/likida/soporte';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { ahoraMs } from '@/lib/saludo';
// El rótulo del estado del ticket es COMPARTIDO con /admin/soporte (auditoría
// 21, MEDIO 1): imprimir `t.estado` crudo aquí enseñaba "en_proceso" con guion
// bajo al flota_admin mientras el admin sí lo traducía con su mapa privado.
import { pillTicket } from './estatus';
import { fechaMx, fechaHoraMx } from '@/lib/formato';
import { agenteProximamenteDeRuta, puedeVerRuta, rutaOperativaEnPerfil } from '@/lib/auth/visibilidad';
import { agentesProximamenteDeTenant, perfilDeTenant } from '@/lib/auth/perfil_tenant';
import type { Metadata } from 'next';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { BotonEnlace, EncabezadoPagina, FilaLista, Insignia, Lista, Pila, Rejilla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Icono } from '@/app/ui-proto/iconos';
import { AvisoResultado } from '@/app/admin/ui/aviso-resultado';
import { FormaCuenta } from '../forma-cuenta';
import { CajonTicket } from './cajon-ticket';
import '../cuenta.css';
import { getT } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('resto');
  return { title: t('cta.so.titulo') };
}

export const dynamic = 'force-dynamic';

/** El correo que Likida ya usa como contacto con sus clientes (`lib/correo/enviar.ts`). */
const CORREO_LIKIDA = 'ventas@likida.ai';

const HREF_VIVO = '/dashboard/viajes-en-vivo';
const PREGUNTAS = ['corregir', 'caseta', 'retenida', 'camion', 'pronto'] as const;
const TONO: Record<ReturnType<typeof pillTicket>['estado'], TonoInsignia> = { ok: 'ok', warn: 'alerta', bad: 'critico', info: 'gris', muted: 'gris', neutral: 'gris' };

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

/**
 * SOPORTE — preguntas frecuentes, abrir un ticket (`ticket_soporte`, 0051), tus
 * tickets y —desde la 0268— EL HILO: lo que Likida contestó, y la forma de seguirlo.
 *
 * ── LO QUE FALTABA (auditoría de dashboards, 29-ago-2026, H1) ─────────────
 *
 * Esta pantalla abría tickets desde el 16 de agosto y nunca pudo enseñar una
 * respuesta: `ticket_mensaje` (0051) no tenía un solo escritor en todo `src/`,
 * ni esta pantalla tenía dónde leerlo. El cliente pedía ayuda a un buzón que
 * solo recibía. Ahora ve el hilo y puede seguir la conversación, cerrar el
 * ticket cuando ya quedó, o reabrirlo cuando no.
 *
 * ── LO QUE ESTE PANEL NO VE, Y NO ES UN OLVIDO ────────────────────────────
 *
 * `getHilo(..., { verInternas: false })`. Las notas internas del equipo de
 * Likida (`ticket_mensaje.interna`, 0051) se excluyen EN LA CONSULTA — no se
 * traen y se esconden al pintar. La 0268 lo repite como policy de RLS para la
 * sesión de navegador. Y el server action de responder entra como
 * `{ tipo: 'flota' }`, que tiene prohibido escribir una nota interna: nadie
 * desde aquí puede fabricar un mensaje "del equipo".
 *
 * SIN RELOJ DE SLA NI PRIORIDAD: Likida no pacta un plazo aquí, así que no se
 * promete uno.
 */
export default async function SoportePage({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; ticket?: string }>;
}) {
  const { t, idioma } = await getT('resto');
  const sp = await searchParams;
  // `sp` viaja a la puerta: sin él, `?vista=demo` de un superadmin rebotaba al selector de flota.
  await exigirVerRuta('/dashboard/soporte', sp);
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/soporte', sp);

  // El link al hilo conserva la previsualización del superadmin ("ver como"):
  // sin esto, abrir un hilo desde un demo tiraría al usuario de vuelta a su
  // propia flota a media revisión.
  const sufijo = [
    sp.tenant ? `tenant=${encodeURIComponent(sp.tenant)}` : null,
    sp.vista ? `vista=${encodeURIComponent(sp.vista)}` : null,
  ].filter(Boolean).join('&');
  const enlaceHilo = (id: string) =>
    `/dashboard/soporte?ticket=${encodeURIComponent(id)}${sufijo ? `&${sufijo}` : ''}`;
  // H25 (auditoría 24): "← Volver a mis tickets" volvía a `/dashboard/soporte`
  // A SECAS — la misma trampa que `sufijo.ts` documenta: un superadmin
  // previsualizando una flota (`?tenant=X&vista=demo`) que abriera un hilo y
  // volviera perdía la previsualización a media revisión, igual que el link
  // al hilo de arriba ya cuida.
  const enlaceVolver = `/dashboard/soporte${sufijo ? `?${sufijo}` : ''}`;

  // ── Abrir un ticket — la puerta de la señal de PMF #3 (auditoría externa
  // 16-ago-2026: la señal estaba instrumentada y nada podía producirla).
  // El chequeo se repite ADENTRO (patrón del repo): POST directo posible.
  // La convención 0051 protege la señal: superadmin abre con abierto_por
  // NULL ("lo abrió Likida"), un usuario real de la flota con su id —
  // un demo de Javier jamás cuenta como queja del cliente.
  async function accionAbrirTicket(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('resto');
    const sesion = await resolverTenantAtadoOLanza('/dashboard/soporte', sp, tenantId);
    // A37-S20-06: la convención de la señal (abierto_por NULL = lo abrió Likida) se decide con
    // el rol REAL de la sesión: con `?rol=flota_admin` el rol efectivo es el previsualizado y un
    // ticket del superadmin contaría como queja del cliente.
    const real = sesion;
    try {
      await abrirTicket(
        sesion.tenantId,
        (real.rolReal ?? real.rol) === 'superadmin' ? null : sesion.userId,
        {
          asunto: String(fd.get('asunto') ?? ''),
          descripcion: String(fd.get('descripcion') ?? ''),
          categoria: String(fd.get('categoria') ?? 'otro'),
          prioridad: String(fd.get('prioridad') ?? 'media'),
        },
      );
      revalidatePath('/dashboard/soporte');
      return { ok: t('cfg.ticket_abierto_el_equipo_de_likida') };
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'abrir el ticket') };
    }
  }

  // ── Seguir el hilo ───────────────────────────────────────────────────────
  // Siempre `{ tipo: 'flota' }`, incluso cuando quien mira es el superadmin en
  // previsualización: desde ESTA pantalla se habla como el cliente. Si el
  // equipo quiere contestar, su lugar es /admin/soporte — y ahí su mensaje
  // cuenta como respuesta para el agente de Éxito, que es justo la diferencia
  // que se perdería si este action pudiera hablar como Likida.
  async function accionResponder(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('resto');
    const sesion = await resolverTenantAtadoOLanza('/dashboard/soporte', sp, tenantId);
    try {
      await responderTicket(
        String(fd.get('ticket') ?? ''),
        sesion.tenantId,
        { tipo: 'flota', userId: sesion.userId },
        { cuerpo: String(fd.get('cuerpo') ?? ''), interna: false },
      );
      revalidatePath('/dashboard/soporte');
      return { ok: t('cfg.mensaje_enviado_queda_en_el_hilo') };
    } catch (e) {
      return { error: mensajeParaPantalla(e, t('cfg.escribir_en_el_ticket')) };
    }
  }

  async function accionEstado(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('resto');
    const sesion = await resolverTenantAtadoOLanza('/dashboard/soporte', sp, tenantId);
    try {
      const r = await cambiarEstadoTicket(
        String(fd.get('ticket') ?? ''),
        sesion.tenantId,
        { tipo: 'flota', userId: sesion.userId },
        String(fd.get('estado') ?? ''),
      );
      revalidatePath('/dashboard/soporte');
      return {
        ok: r.estado === 'cerrado'
          ? t('cfg.ticket_cerrado_si_vuelve_a_pasar')
          : t('cfg.ticket_reabierto_vuelve_a_la_cola'),
      };
    } catch (e) {
      return { error: mensajeParaPantalla(e, t('cfg.cambiar_el_estado_del_ticket')) };
    }
  }

  // Una pregunta sobre una pantalla que esta flota no tiene (el mapa en vivo) no se enseña; la de corregir cambia cuando el cálculo
  // no es de Likida sino del sistema del cliente.
  const [perfil, proximos] = await Promise.all([perfilDeTenant(tenantId), agentesProximamenteDeTenant(tenantId)]);
  const tieneMapa = (perfil === null || rutaOperativaEnPerfil(perfil, HREF_VIVO)) && !agenteProximamenteDeRuta(HREF_VIVO, proximos);
  const preguntas = PREGUNTAS.filter((p) => p !== 'camion' || tieneMapa);

  const tickets = await safe<TicketRow[]>(() => getTickets(tenantId, ahoraMs()));

  // ── El ticket abierto en el panel de hilo (`?ticket=`) ───────────────────
  // Un `<details>` por fila leería el hilo de cada ticket en cada carga. Se
  // lee UNO: el que alguien pidió ver.
  let detalle: TicketDetalle | null = null;
  let hilo: MensajeHilo[] | null = null;
  let hiloFallo = false;
  const pedido = (sp.ticket ?? '').trim();
  if (pedido) {
    try {
      detalle = await getTicketDelTenant(pedido, tenantId);
      // `verInternas: false` — y no por omisión: la llamada lo declara para
      // que la diferencia con la de /admin se vea al leer el código.
      hilo = detalle ? await getHilo(pedido, tenantId, { verInternas: false }) : null;
    } catch {
      hiloFallo = true;
    }
  }
  const cerrado = detalle !== null && (detalle.estado === 'resuelto' || detalle.estado === 'cerrado');

  return (
    <>
      <EncabezadoPagina titulo={t('cta.so.titulo')} sub={t('cfg.frase.ayuda_base')} />
      <Rejilla cols="g21">
        <Pila>
          <Tarjeta titulo={t('cta.so.preguntas')}>
            {preguntas.map((p) => (
              <details key={p} className="cta-det"><summary>{t(`cta.so.p_${p}`)}</summary><p>{t(p === 'corregir' && perfil !== null ? 'cta.so.r_corregir_externa' : `cta.so.r_${p}`)}</p></details>
            ))}
          </Tarjeta>
          <Tarjeta titulo={t('cfg.abrir_un_ticket')}>
            <FormaCuenta accion={accionAbrirTicket} boton={t('cta.so.enviar_ticket')} variante="p" icono="send">
              <div className="fld">
                <label htmlFor="tk-asunto">{t('cfg.asunto')}</label>
                <input className="inp" id="tk-asunto" name="asunto" required placeholder={t('cta.so.asunto_ph')} />
              </div>
              <div className="fld">
                <label htmlFor="tk-detalle">{t('cta.so.cuentanos')}</label>
                <textarea className="txt" id="tk-detalle" name="descripcion" placeholder={t('cta.so.cuentanos_ph')} />
              </div>
            </FormaCuenta>
          </Tarjeta>
        </Pila>
        <Pila>
          <Tarjeta titulo={t('cta.so.tus_tickets')}>
            {tickets === null ? (
              <AvisoResultado estado={{ ok: false, error: t('cfg.no_se_pudo_leer_la_cola') }} />
            ) : tickets.length === 0 ? (
              <Vacio icono="help" titulo={t('cta.so.sin_tickets')} sub={t('cta.so.sin_tickets_sub')} />
            ) : (
              <Lista etiqueta={t('cta.so.tus_tickets')}>
                {tickets.map((x) => {
                  const pill = pillTicket(x.estado);
                  return (
                    <FilaLista key={x.id} href={enlaceHilo(x.id)} icono="help" titulo={x.asunto} sub={fechaMx(x.abiertoEn, idioma)}
                      fin={<Insignia tono={TONO[pill.estado]}>{pill.etiqueta}</Insignia>} />
                  );
                })}
              </Lista>
            )}
          </Tarjeta>
          <Tarjeta titulo={t('cta.so.contacto')}>
            <Lista>
              <div className="li" role="listitem">
                <span className="ico"><Icono nombre="mail" /></span>
                <div className="sp"><div className="li-t">{t('cta.correo')}</div><div className="li-s"><a href={`mailto:${CORREO_LIKIDA}`}>{CORREO_LIKIDA}</a></div></div>
              </div>
            </Lista>
          </Tarjeta>
          <Tarjeta titulo={t('cta.so.legales')}>
            <Lista>
              {puedeVerRuta(rol, '/dashboard/legal') ? (
                <FilaLista href={`/dashboard/legal${sufijo ? `?${sufijo}` : ''}`} icono="shield" titulo={t('cta.so.legal_flota')} sub={t('cta.so.legal_flota_sub')} chevron />
              ) : null}
              <FilaLista href="/terminos" icono="doc" titulo={t('cta.so.terminos')} chevron />
              <FilaLista href="/privacidad" icono="lock" titulo={t('cta.so.aviso')} chevron />
            </Lista>
          </Tarjeta>
        </Pila>
      </Rejilla>

      {pedido !== '' ? (
        <CajonTicket titulo={detalle ? detalle.asunto : t('cfg.conversacion')} hrefCerrar={enlaceVolver}>
          {hiloFallo ? (
            <AvisoResultado estado={{ ok: false, error: t('cfg.no_se_pudo_leer_la_conversacion') }} />
          ) : detalle === null ? (
            <p className="muted">{t('cfg.ese_ticket_no_es_de_tu')}</p>
          ) : (
            <>
              <div className="row cta-ficha">
                <Insignia tono={TONO[pillTicket(detalle.estado).estado]}>{pillTicket(detalle.estado).etiqueta}</Insignia>
                <span className="muted sm">{fechaHoraMx(detalle.abiertoEn, idioma)}</span>
              </div>
              <div className="chat cta-hilo">
                {detalle.descripcion ? <div className="msg u">{detalle.descripcion}</div> : null}
                {(hilo ?? []).map((m) => (
                  <div key={m.id} className={m.deLikida ? 'msg a' : 'msg u'}>
                    {/* El nombre puede faltar (la cuenta se dio de baja): no se inventa un autor. */}
                    <div className="sm cta-autor">{m.deLikida ? 'Likida' : m.autorNombre ?? t('cta.so.tu_flota')} · {fechaHoraMx(m.creadoEn, idioma)}</div>
                    {m.cuerpo}
                  </div>
                ))}
                {(hilo ?? []).length === 0 ? <p className="muted sm">{t('cfg.todavia_no_hay_respuesta_de_likida')}</p> : null}
              </div>
              {cerrado ? (
                <FormaCuenta accion={accionEstado} boton={t('cfg.reabrir_el_ticket')}>
                  <input type="hidden" name="ticket" value={detalle.id} />
                  <input type="hidden" name="estado" value="abierto" />
                  <p className="muted sm cta-ficha">{t('cfg.este_ticket_esta_cerrado_si_el')}</p>
                </FormaCuenta>
              ) : (
                <>
                  <FormaCuenta accion={accionResponder} boton={t('cta.so.enviar')} variante="p" icono="send">
                    <input type="hidden" name="ticket" value={detalle.id} />
                    <div className="fld">
                      <label htmlFor="tk-respuesta">{t('cfg.escribir_en_el_ticket_2')}</label>
                      <textarea className="txt" id="tk-respuesta" name="cuerpo" required rows={3} maxLength={LARGO_MAX_MENSAJE} placeholder={t('cfg.agrega_un_dato_un_folio_o')} />
                    </div>
                  </FormaCuenta>
                  <div className="cta-arriba">
                    <FormaCuenta accion={accionEstado} boton={t('cfg.cerrar_el_ticket')}>
                      <input type="hidden" name="ticket" value={detalle.id} />
                      <input type="hidden" name="estado" value="cerrado" />
                      <p className="muted sm cta-ficha">{t('cfg.si_ya_quedo_cierralo_se_puede')}</p>
                    </FormaCuenta>
                  </div>
                </>
              )}
            </>
          )}
          <div className="cta-arriba"><BotonEnlace href={enlaceVolver} variante="g">{t('cfg.volver_a_mis_tickets')}</BotonEnlace></div>
        </CajonTicket>
      ) : null}
    </>
  );
}
