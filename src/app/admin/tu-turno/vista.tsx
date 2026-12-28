// SOLO tipos: lib/admin/bus importa supabaseAdmin y no debe entrar al bundle.
import type { EstadoBus, ResultadoPrs, RutinaBus } from '@/lib/admin/bus';
import { totalEscalacionesLegible, type BandejaEscalaciones } from '@/lib/admin/escalaciones';
import type { ResumenBandejaCola } from '@/lib/admin/cola-aprobacion';
import type { PiezaEnCola } from '@/lib/likida/agentes/cola';
import { fechaHoraMx, fechaMx, numero } from '@/lib/formato';
import { nombreFuenteTr } from '@/lib/i18n/rotulos_tr';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import { Icono } from '@/app/ui-proto/iconos';
import {
  Boton, BotonEnlace, EncabezadoPagina, FilaKpi, FilaLista, Insignia, Kpi, Lista, Pila, Rejilla, Tabla, Tarjeta, Vacio, type TonoInsignia,
} from '@/app/ui-proto/piezas';
import { Puntos } from '@/app/ui-proto/visual/graficas-visual';
import { CifraBo } from '../bo/cifra-bo';
import { CampoArea } from '../bo/campos';
import { ConfirmarBo } from '../bo/capas-bo';
import { VacioCorto } from '../bo/por-mes';
import { colaDeTurno, type Pendiente } from './primero';
import { BotonEnvio } from './boton_envio';
import '../bo/bo.css';
import './tu-turno.css';

import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trAdminInicioEs } from '@/lib/i18n/tr_admin';
import { crearTraductor } from '@/lib/i18n/traducir';
import { vis_admin } from '@/lib/i18n/es/vis_admin';

const TV_ES: TrDe<'vis_admin'> = crearTraductor('es', vis_admin, vis_admin).t;

/** El tope de piezas pendientes que trae `leerEstadoBus` (lib/admin/bus.ts).
 *  Se declara aquí porque es la vista quien tiene que confesarlo: con la cola
 *  llena, "50" se lee como el total del buzón (FE-13). */
const TOPE_PIEZAS = 50;

/** "hace 3 h" — mismo formato que la bandeja de escalaciones. */
function edadDe(desdeIso: string, ahora: number, t: TrDe<'admin_inicio'>): string {
  const horas = (ahora - new Date(desdeIso).getTime()) / 3_600_000;
  if (Number.isNaN(horas)) return '—';
  if (horas < 1) return t('turno.hace_menos_1h');
  if (horas < 48) return t('turno.hace_horas', { n: Math.floor(horas) });
  return t('turno.hace_dias', { n: Math.floor(horas / 24) });
}

const nombreOrden = (tipo: string, t: TrDe<'admin_inicio'>): string => {
  const ROTULOS: Record<string, string> = {
    correr_ahora: t('turno.orden_correr_ahora'),
    kill_switch_on: t('turno.orden_apagar_todas'),
    kill_switch_off: t('turno.orden_encender_todas'),
    editar_encargo: t('turno.orden_editar_encargo'),
    nota: t('turno.orden_nota'),
  };
  return ROTULOS[tipo] ?? tipo;
};

const TONO_ORDEN: Record<string, TonoInsignia> = { hecha: 'ok', fallida: 'critico' };

export type AccionForm = (fd: FormData) => Promise<void>;

/** Una rutina cuya última corrida terminó con código distinto de 0. Sin corrida o sin código no cuenta como falla. */
const fallo = (r: RutinaBus): boolean => r.ultimaCorrida !== null && r.ultimaCorrida.exitCode !== null && r.ultimaCorrida.exitCode !== 0;

/**
 * La VISTA de "Tu turno" — todo el cuerpo de la bandeja, sin auth ni fetch
 * (eso vive en page.tsx). Server component a propósito: los formularios usan
 * server actions que llegan por props, patrón de agentes/peajes.
 *
 * Fase 4f: una frase con el total de pendientes de hoy, tres cifras de lo que vive AQUÍ (piezas, cambios, rutinas con falla) y las listas.
 * Primero UN pendiente grande con su razón (`primero.ts`) y al lado lo que sigue; las escalaciones van sin conteo (su cifra vive en su pantalla).
 */
export function VistaTuTurno({
  bus, escalaciones, envios, prs, ahora, aviso, error,
  accionPieza, accionOrden, cola, t = trAdminInicioEs, tv = TV_ES, tSis = T_SISTEMA_ES,
}: {
  bus: EstadoBus;
  escalaciones: BandejaEscalaciones;
  envios: PiezaEnCola[];
  prs: ResultadoPrs;
  ahora: number;
  aviso?: string;
  error?: string;
  /** Ya no se pinta (la firma de la sesión era ruido); se acepta para no romper a quien la pase. */
  sesionNombre?: string;
  accionPieza: AccionForm;
  accionOrden: AccionForm;
  /** Estado de la bandeja de aprobación: si frena al runner, una línea lo dice y lleva a Aprobaciones. `null` = no se pudo leer. */
  cola?: ResumenBandejaCola | null;
  t?: TrDe<'admin_inicio'>;
  tv?: TrDe<'vis_admin'>;
  /** Los nombres de las fuentes de escalación, los mismos que pinta Escalaciones. */
  tSis?: TSistema;
}) {
  // ADM-4: tres de las seis fuentes vienen topadas; el total sale de los conteos REALES. Lectura caída = null, nunca 0.
  const totalEscalaciones = totalEscalacionesLegible(escalaciones);
  const piezasSinDato = bus.errores.some((e) => /pieza/i.test(e));
  const rutinasSinDato = bus.errores.some((e) => /^rutina/i.test(e));
  const piezasTopadas = bus.piezasPendientes.length >= TOPE_PIEZAS;
  const conFalla = bus.rutinas.filter(fallo).length;

  // La frase de hoy: el total de lo que espera tu decisión, sumando SOLO lo leído. Una fuente caída se dice, no se suma como cero.
  const partes = [
    piezasSinDato ? null : bus.piezasPendientes.length,
    envios.length,
    prs.estado === 'ok' ? prs.prs.length : null,
    totalEscalaciones,
  ];
  const leidas = partes.filter((n): n is number => n !== null);
  const total = leidas.reduce((a, b) => a + b, 0);
  const hayCiegas = leidas.length < partes.length;
  const totalTexto = `${numero(total)}${!piezasSinDato && piezasTopadas ? '+' : ''}`;
  const frase = (total === 0 ? t('f4f.tt_frase_nada') : total === 1 && !piezasTopadas ? t('f4f.tt_frase_uno') : t('f4f.tt_frase', { n: totalTexto }))
    + (hayCiegas ? ` ${t('turno.titular_sin_lectura')}` : '');

  // Por dónde empezar: UN pendiente grande, con la razón de ir primero, y lo que sigue al lado.
  const pendientes = colaDeTurno({ escalaciones: escalaciones.cola, envios, piezas: piezasSinDato ? [] : bus.piezasPendientes, cambios: prs.estado === 'ok' ? prs.prs : [], ahora });
  const [primero, ...siguen] = pendientes;
  const urgentes = envios.filter((p) => p.prioridad === 'urgente').length;
  const deQue = (p: Pendiente) => (p.tipo === 'escalacion' ? nombreFuenteTr(p.fuente!, tSis) : tv(`turno.${p.tipo}`));

  const hayCambios = prs.estado === 'ok' && prs.prs.length > 0;
  const sinDato = t('f4f.tt_sin_dato');
  const cifra = (valor: number | null) => <CifraBo valor={valor} sinDato={sinDato} />;

  return (
    <>
      <EncabezadoPagina titulo={t('tu_turno_vista.tu_turno')} sub={frase} />
      <Pila>
        {aviso ? <div className="sk-aviso" role="status"><Icono nombre="checkc" /><span>{aviso}</span></div> : null}
        {error ? <div className="sk-aviso" role="alert"><Icono nombre="alert" /><span>{error}</span></div> : null}
        {cola?.frenaAlRunner ? (
          <div className="sk-aviso" role="alert">
            <Icono nombre="alert" /><span>{t('aprobaciones.la_bandeja_esta_frenando')}</span>
            <BotonEnlace href="/admin/aprobaciones" tam="sm">{t('tu_turno_vista.ir_a_aprobaciones')}</BotonEnlace>
          </div>
        ) : null}
        {bus.errores.length > 0 ? <div className="sk-aviso" role="status"><Icono nombre="alert" /><span>{t('tu_turno_vista.fuentes_que_no_se')}</span></div> : null}

        {/* Cifras REALES de lo que vive en esta pantalla. Una fuente que no se pudo leer es «sin dato», no un cero. */}
        <FilaKpi columnas={3}>
          <Kpi icono="box" etiqueta={t('tu_turno_vista.piezas_para_tu_tap')} valor={cifra(piezasSinDato ? null : bus.piezasPendientes.length)}
            sub={piezasSinDato ? t('tu_turno_vista.no_se_pudo_leer_2') : piezasTopadas ? t('tu_turno_vista.se_cuentan_las_mas', { TOPE_PIEZAS }) : undefined} />
          <Kpi icono="layers" etiqueta={t('tu_turno_vista.cambios_por_aprobar')} valor={cifra(prs.estado === 'ok' ? prs.prs.length : null)}
            sub={prs.estado === 'ok' ? undefined : prs.estado === 'sin_token' ? t('tu_turno_vista.falta_conectar_github') : t('tu_turno_vista.github_no_contesto')} />
          <Kpi icono="alert" etiqueta={t('f4f.tt_rutinas_falla')} valor={cifra(rutinasSinDato ? null : conFalla)} sub={rutinasSinDato ? t('f4f.tt_rutinas_sin_leer') : undefined} />
        </FilaKpi>

        {/* ── 1 · Lo primero y la cola. Lo que no se pudo leer se dice; lo que está en cero ya lo dice su cifra. */}
        <Rejilla cols="g32" clase="tt-turno">
          <Tarjeta titulo={tv('turno.primero')} variante={primero ? 'dark' : undefined}>
            {primero ? (
              <div className="bo-prota" key={primero.clave}>
                <span className="row"><Insignia tono={primero.motivo === 'vencida' ? 'critico' : primero.motivo === 'urgente' ? 'alerta' : 'gris'}>{deQue(primero)}</Insignia><span className="sm">{edadDe(primero.desde, ahora, t)}</span></span>
                <h2>{primero.titulo}</h2>
                {primero.quien || primero.detalle ? <p>{[primero.quien, primero.detalle].filter(Boolean).join(' · ')}</p> : null}
                <p className="sm">{tv(`turno.por_${primero.motivo}`)}{primero.vence ? ` · ${tv('turno.vence', { fecha: fechaMx(primero.vence) })}` : ''}</p>
                <BotonEnlace href={primero.href}>{tv('turno.abrir')}</BotonEnlace>
              </div>
            ) : hayCiegas ? <VacioCorto icono="alert" titulo={t('turno.titular_sin_lectura')} /> : <Vacio icono="checkc" titulo={t('turno.sig_nada')} sub={t('turno.sig_nada_detalle')} />}
          </Tarjeta>
          <Tarjeta titulo={tv('turno.sigue')}>
            {siguen.length > 0 ? (
              <Lista etiqueta={tv('turno.sigue')}>
                {siguen.slice(0, 4).map((p) => (
                  <FilaLista key={p.clave} href={p.href} titulo={p.titulo} sub={[deQue(p), p.quien, edadDe(p.desde, ahora, t)].filter(Boolean).join(' · ')} chevron
                    fin={p.motivo === 'vencida' ? <Insignia tono="critico">{tv('turno.vencida')}</Insignia> : p.motivo === 'urgente' ? <Insignia tono="alerta">{tv('turno.urgente')}</Insignia> : null} />
                ))}
              </Lista>
            ) : <p className="muted sm">{tv('turno.nada_mas')}</p>}
            {envios.length > 0 ? <div className="mt"><Puntos aria={tv('turno.prioridad')} partes={[{ etiqueta: tv('turno.urgentes'), valor: urgentes, tono: 'alerta' }, { etiqueta: tv('turno.normales'), valor: envios.length - urgentes, tono: 'claro' }]} /></div> : null}
            {totalEscalaciones === null ? <p className="muted sm mt">{t('tu_turno_vista.no_se_pudo_leer_4')}</p> : null}
            <div className="row mt">
              <BotonEnlace href="/admin/escalaciones" tam="sm">{t('tu_turno_vista.escalaciones')}</BotonEnlace>
              <BotonEnlace href="/admin/aprobaciones" tam="sm">{t('tu_turno_vista.envios_por_aprobar')}</BotonEnlace>
            </div>
          </Tarjeta>
        </Rejilla>

        {/* ── 2 · Piezas de las rutinas — el tap de publicar. FE-13: `leerEstadoBus` trae 50 como tope. */}
        {piezasSinDato || bus.piezasPendientes.length === 0 ? null : (
          <Tarjeta id="piezas" titulo={t('tu_turno_vista.piezas_para_tu_tap')}>
            {piezasTopadas ? <p className="muted sm mb">{t('turno.se_listan_recientes', { n: TOPE_PIEZAS })}</p> : null}
            <div className="tt-piezas">
              {bus.piezasPendientes.map((p) => (
                <article key={p.id} className="tt-pieza">
                  <div className="tt-pieza__marco">
                    {p.mediaUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- URL firmada de storage, dominio propio
                      <img src={p.mediaUrl} alt={p.titulo} loading="lazy" />
                    ) : <span className="muted sm">{t('tu_turno_vista.sin_imagen')}</span>}
                  </div>
                  <div className="tt-pieza__cuerpo">
                    <div className="row muted sm"><Insignia>{p.tipo}</Insignia><span className="sp">{p.rutina}</span><span>{edadDe(p.creadoEn, ahora, t)}</span></div>
                    <h3 title={p.titulo}>{p.titulo}</h3>
                    {p.copyMd ? <details className="sm"><summary>{t('tu_turno_vista.ver_el_copy')}</summary><pre className="bo-borrador">{p.copyMd}</pre></details> : null}
                    {/* Acción principal sólida y secundaria discreta: aprobar publica, descartar no. */}
                    <div className="row tt-pieza__acciones">
                      {([['aprobada', 'p', 'f4f.tt_aprobar'], ['descartada', 'g', 'f4f.tt_descartar']] as const).map(([accion, variante, clave]) => (
                        <form key={accion} action={accionPieza}>
                          <input type="hidden" name="pieza" value={p.id} />
                          <input type="hidden" name="accion" value={accion} />
                          <Boton type="submit" variante={variante} tam="sm">{t(clave)}</Boton>
                        </form>
                      ))}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </Tarjeta>
        )}

        {/* ── 3 · Las rutinas de la Mac — estado y mando ───────────────────── */}
        <Tarjeta
          variante="flush"
          titulo={t('tu_turno_vista.rutinas_programadas')}
          accion={(
            <div className="row">
              {/* A37-S08-03: un toque accidental apagaba TODAS las rutinas; las dos órdenes piden confirmación. */}
              <form action={accionOrden}>
                <input type="hidden" name="tipo" value="kill_switch_on" />
                <ConfirmarBo etiqueta={t('tu_turno_vista.apagar_todas')} tono="peligro" etiquetaConfirmar={t('f4f.tt_si_apagar')}
                  titulo={t('tu_turno_vista.apagar_todas_las_rutinas')} descripcion={t('tu_turno_vista.se_encola_la_orden', { length: bus.rutinas.length })} />
              </form>
              <form action={accionOrden}>
                <input type="hidden" name="tipo" value="kill_switch_off" />
                <ConfirmarBo etiqueta={t('tu_turno_vista.encender_todas')} tono="normal" etiquetaConfirmar={t('f4f.tt_si_encender')}
                  titulo={t('tu_turno_vista.encender_todas_las_rutinas')} descripcion={t('tu_turno_vista.se_encola_la_orden_2', { length: bus.rutinas.length })} />
              </form>
            </div>
          )}
        >
          {bus.killSwitchPendiente ? <p className="muted sm bo-pie">{t('turno.orden_esperando')}</p> : null}
          {bus.rutinas.length === 0 ? <div className="bo-pie"><VacioCorto icono="agent" titulo={t('tu_turno_vista.aun_no_hay_rutinas')} /></div> : <Tabla
            etiqueta={t('tu_turno_vista.rutinas_programadas')}
            columnas={[
              { titulo: t('tu_turno_vista.rutina'), movil: 'a' }, { titulo: t('tu_turno_vista.horario'), movil: 'c' }, { titulo: t('tu_turno_vista.ultima_corrida') },
              { titulo: t('tu_turno_vista.veredicto') }, { titulo: <span className="sr">{t('tu_turno_vista.accion')}</span>, num: true, movil: 'b' },
            ]}
            filas={bus.rutinas.map((r) => ({
              clave: r.nombre,
              celdas: [
                r.nombre, r.horario || '—', r.ultimaCorrida ? fechaHoraMx(r.ultimaCorrida.inicio) : t('tu_turno_vista.sin_corridas_en_el'),
                r.ultimaCorrida ? (
                  <span key="v" className="row">
                    {r.ultimaCorrida.exitCode !== null ? <Insignia tono={r.ultimaCorrida.exitCode === 0 ? 'ok' : 'critico'}>{r.ultimaCorrida.exitCode === 0 ? 'ok' : `exit ${r.ultimaCorrida.exitCode}`}</Insignia> : null}
                    {r.ultimaCorrida.veredicto}
                    {r.ultimaCorrida.prUrl ? <a href={r.ultimaCorrida.prUrl} target="_blank" rel="noreferrer">PR</a> : null}
                  </span>
                ) : '—',
                <form key="a" action={accionOrden}>
                  <input type="hidden" name="tipo" value="correr_ahora" />
                  <input type="hidden" name="rutina" value={r.nombre} />
                  <BotonEnvio>{t('tu_turno_vista.correr_ahora')}</BotonEnvio>
                </form>,
              ],
            }))}
          />}
          {/* ── EL EDITOR DE RUTINAS (Fase D): el encargo viaja como orden editar_encargo y la Mac abre un PR chico con el cambio, jamás
              escritura directa. Solo las rutinas con encargo sembrado se pueden editar (sin el original no hay qué pre-llenar ni qué PR). */}
          {bus.rutinas.filter((r) => r.encargoMd).map((r) => (
            <details key={`ed-${r.nombre}`} className="bo-plegado">
              <summary><h3>{t('tu_turno_vista.editar_encargo', { nombre: r.nombre })}</h3><Icono nombre="down" /></summary>
              <form action={accionOrden} className="bo-pie">
                <input type="hidden" name="tipo" value="editar_encargo" />
                <input type="hidden" name="rutina" value={r.nombre} />
                <CampoArea etiqueta={t('tu_turno_vista.encargo_de', { nombre: r.nombre })} name="contenido" defaultValue={r.encargoMd ?? ''} required maxLength={20000} rows={12} />
                <BotonEnvio variante="p">{t('tu_turno_vista.encolar_el_cambio_la')}</BotonEnvio>
              </form>
            </details>
          ))}
        </Tarjeta>

        {/* ── 4 · Cambios de código (solo con GitHub legible: si no, su cifra ya lo dice) y órdenes recientes (el acuse de la Mac) ── */}
        <Rejilla cols={hayCambios ? 'g2' : 'g12'} clase={hayCambios ? undefined : 'tt-una'}>
          {prs.estado === 'ok' && hayCambios ? (
            <Tarjeta titulo={t('tu_turno_vista.cambios_por_aprobar')}>
              <Lista etiqueta={t('tu_turno_vista.cambios_por_aprobar')}>
                {prs.prs.map((pr) => <FilaLista key={pr.numero} titulo={<a href={pr.url} target="_blank" rel="noreferrer">#{pr.numero} · {pr.titulo}</a>} sub={edadDe(pr.creadoEn, ahora, t)} />)}
              </Lista>
            </Tarjeta>
          ) : null}
          <Tarjeta titulo={t('tu_turno_vista.ordenes_recientes')}>
            {bus.ordenesRecientes.length === 0 ? <VacioCorto icono="clock" titulo={t('tu_turno_vista.aun_no_has_ordenado')} /> : (
              <Lista etiqueta={t('tu_turno_vista.ordenes_recientes')}>
                {bus.ordenesRecientes.map((o) => (
                  <FilaLista key={o.id} titulo={`${nombreOrden(o.tipo, t)}${o.rutina ? ` · ${o.rutina}` : ''}`}
                    sub={`${edadDe(o.creadoEn, ahora, t)}${o.resultado ? ` · ${o.resultado}` : ''}`} fin={<Insignia tono={TONO_ORDEN[o.estado] ?? 'gris'}>{o.estado}</Insignia>} />
                ))}
              </Lista>
            )}
          </Tarjeta>
        </Rejilla>
      </Pila>
    </>
  );
}
