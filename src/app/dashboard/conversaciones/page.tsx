import { destinoRetiradaParaCliente } from '@/lib/auth/retiradas_cliente';
import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { getHilosDeFlota, contarHilosDeFlota, TOPE_HILOS } from '@/lib/likida/conversaciones';
import { fechaHoraMx, numero } from '@/lib/formato';
import { logger } from '@/lib/logger';
import type { Metadata } from 'next';
import { EncabezadoPagina, FilaKpi, Insignia, Kpi, SinDato, Tabla, Tarjeta, Vacio, Boton, BotonEnlace } from '@/app/ui-proto/piezas';
import { CajonUrl } from '../viajes/capas-url';
import { sufijoTenant } from '../sufijo';
import { getT } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.conversaciones') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/conversaciones';

/**
 * LO QUE EL BOT LE DIJO A TUS CHOFERES — auditoría 20, hallazgo 6 (MEDIO).
 *
 * Hasta el 29-ago-2026 la conversación bot y chofer sólo se leía desde /admin
 * (`getConversacionesActivas`, cruzada de TODAS las flotas). El dueño de la
 * flota —que es de quien son esos datos— no tenía dónde verla: cuando un
 * chofer alegaba "el bot me dijo que ya estaba liquidado", la única forma de
 * comprobarlo era pedírselo a Likida. Esta pantalla es esa lectura, acotada.
 *
 * EL AISLAMIENTO ES EL PUNTO, y va en dos capas:
 *   · `getHilosDeFlota(tenantId)` filtra en la BASE por tenant (y las filas
 *     sin flota atribuida quedan fuera por la semántica de `=`);
 *   · `puedeVerRuta` la declara `administracion`, o sea SOLO el dueño y el
 *     superadmin. No es `operacion` a propósito: el bot le dicta al chofer
 *     montos comprobados y diferencias de liquidación, y el jefe de tráfico
 *     no ve el dinero de la flota (ver `dinero_por_area.test.ts`). Un hilo de
 *     WhatsApp es dinero en prosa.
 *
 * Lo que la pantalla NO promete: no es el historial completo. `conv.ts` guarda
 * una ventana rodante de turnos en `wa_conversacion.estado`, y eso es lo que
 * hay — se dice, no se insinúa lo contrario.
 */
export default async function ConversacionesFlotaPage({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; ver?: string; q?: string }>;
}) {
  const { t, idioma } = await getT('operacion');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  // Retirada del cliente (Fase 4d): rebota a su lugar natural; solo el superadmin la sigue abriendo.
  const retirada = destinoRetiradaParaCliente(RUTA, rol);
  if (retirada) redirect(`${retirada}${sufijoTenant(sp)}`);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  // Fail-cerrado: una lista vacía sobre una base caída afirmaría "el bot no ha
  // hablado con ninguno de tus choferes". El error se DICE.
  let hilos: Awaited<ReturnType<typeof getHilosDeFlota>> = [];
  let errorCarga: string | null = null;
  let total: number | null = null;
  try {
    [hilos, total] = await Promise.all([getHilosDeFlota(tenantId), contarHilosDeFlota(tenantId)]);
  } catch (e) {
    // El detalle va al registro (sin teléfonos ni contenido de mensajes) y no a la pantalla: una cadena cruda de la base no le dice nada al dueño.
    logger.error('conversaciones.lectura_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    errorCarga = 'lectura';
  }
  // Sobre lo LEÍDO, antes de buscar: contra la lista ya filtrada, cualquier búsqueda decía «los 30 más recientes de 5».
  const recortado = total !== null && total > hilos.length;
  // Búsqueda en memoria sobre los hilos que la lectura del tenant YA trajo (nunca una consulta más amplia): chofer, teléfono o folio.
  const q = (sp.q ?? '').trim().slice(0, 80);
  const norm = (x: string | null | undefined) => (x ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (q) hilos = hilos.filter((h) => [h.operadorNombre, h.telefono, h.viajeFolio].some((x) => norm(x).includes(norm(q))));
  const mensajes = hilos.reduce((s, h) => s + h.turns.length, 0);

  const hrefVer = (tel: string | null) => {
    const qs = new URLSearchParams(sufijoTenant(sp).replace(/^\?/, ''));
    if (tel) qs.set('ver', tel); else qs.delete('ver');
    const q = qs.toString();
    return `${RUTA}${q ? `?${q}` : ''}`;
  };
  // El cajón solo abre un hilo que la lectura del tenant trajo: un `?ver=` ajeno no muestra nada.
  const verTel = (sp.ver ?? '').trim().slice(0, 40);
  const seleccion = verTel ? hilos.findIndex((h) => h.telefono === verTel) : -1;
  const sel = seleccion >= 0 ? hilos[seleccion] : null;

  const ocultos = [...new URLSearchParams(sufijoTenant(sp).replace(/^\?/, '')).entries()];

  return (
    <>
      <EncabezadoPagina titulo={t('conv.titulo')} sub={t('conv.apoyo')} />
      <FilaKpi columnas={3}>
        <Kpi icono="chat" etiqueta={t('conv.hilos')} valor={total === null ? <SinDato texto={t('conv.sindato')} /> : numero(total, idioma)} sub={total === null ? t('conv.hilos.nocuenta') : undefined} />
        <Kpi icono="mail" etiqueta={t('conv.mensajes.etiqueta')} valor={errorCarga === null ? numero(mensajes, idioma) : <SinDato texto={t('conv.sindato')} />} />
      </FilaKpi>
      {errorCarga === null ? (
        <form className="toolbar mt" action={RUTA} role="search" aria-label={t('conv.filtros')}>
          {ocultos.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input className="inp" type="search" name="q" defaultValue={q} placeholder={t('conv.buscar.ph')} aria-label={t('conv.buscar.aria')} />
          <Boton type="submit" icono="search">{t('conv.buscar')}</Boton>
          {q ? <BotonEnlace variante="g" href={`${RUTA}${sufijoTenant(sp)}`}>{t('conv.limpiar')}</BotonEnlace> : null}
        </form>
      ) : null}
      <Tarjeta variante="flush" clase={errorCarga === null ? undefined : 'mt'} titulo={t('conv.tabla')} accion={errorCarga === null && hilos.length > 0 ? <Insignia>{numero(hilos.length, idioma)}</Insignia> : undefined}>
        {errorCarga !== null ? <div role="alert"><Vacio icono="alert" titulo={t('conv.error')} /></div> : (
          <Tabla
            etiqueta={t('conv.tabla')}
            columnas={[{ titulo: t('conv.col.chofer') }, { titulo: t('conv.col.viaje') }, { titulo: t('conv.col.mensajes'), num: true }, { titulo: t('conv.col.actualizada') }]}
            filas={hilos.map((h) => ({
              clave: h.telefono, href: hrefVer(h.telefono),
              celdas: [
                h.operadorNombre ? <span key="c">{h.operadorNombre} <span className="muted sm">{h.telefono}</span></span> : h.telefono,
                h.viajeFolio ?? '—',
                h.turns.length > 0 ? numero(h.turns.length, idioma) : <span key="s" className="muted">{t('conv.sinmensajes')}</span>,
                fechaHoraMx(h.actualizadaEn, idioma),
              ],
            }))}
            vacio={{ titulo: q ? t('conv.sincoincidencias') : t('conv.vacio.titulo'), sub: q ? undefined : t('conv.vacio'), icono: 'chat' }}
          />
        )}
      </Tarjeta>
      {errorCarga === null && hilos.length > 0 && (recortado || !q) ? <p className="muted sm mt">{recortado ? t('conv.tarjeta.recientes', { tope: TOPE_HILOS, total: total ?? 0 }) : t('conv.tarjeta.todos')}</p> : null}
      {sel ? (
        <CajonUrl key={sel.telefono} titulo={sel.operadorNombre ?? sel.telefono} hrefCerrar={hrefVer(null)}>
          <dl className="kv mb">
            <dt>{t('conv.vr.chofer')}</dt><dd>{numero(sel.turns.filter((x) => x.role === 'user').length, idioma)}</dd>
            <dt>{t('conv.vr.bot')}</dt><dd>{numero(sel.turns.filter((x) => x.role !== 'user').length, idioma)}</dd>
            <dt>{t('conv.col.actualizada')}</dt><dd>{fechaHoraMx(sel.actualizadaEn, idioma)}</dd>
          </dl>
          {sel.turns.length > 0 ? (
            <>
              <div className="chat">{sel.turns.map((turno, i) => <div key={i} className={turno.role === 'user' ? 'msg a' : 'msg u'}>{turno.content}</div>)}</div>
              <p className="muted sm mt">{t('conv.nota')}</p>
            </>
          ) : <p className="muted">{t('conv.sinmensajes')}</p>}
        </CajonUrl>
      ) : null}
    </>
  );
}
