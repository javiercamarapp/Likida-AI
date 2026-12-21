import { uniformes } from '@/app/admin/cifras-uniformes';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  Play, Power, PowerOff, GitPullRequest, Image as ImageIcon, Bot,
} from 'lucide-react';
// SOLO tipos: lib/admin/bus importa supabaseAdmin y no debe entrar al bundle.
import type { EstadoBus, ResultadoPrs, RutinaBus } from '@/lib/admin/bus';
import { totalEscalacionesLegible, type BandejaEscalaciones } from '@/lib/admin/escalaciones';
import type { ResumenBandejaCola } from '@/lib/admin/cola-aprobacion';
import type { PiezaEnCola } from '@/lib/likida/agentes/cola';
import { fechaHoraMx, numero } from '@/lib/formato';
import {
  Aviso, Boton, BotonEnlace, CampoTextarea, Disclosure, EstadoVacio, FilaTarjetas, StatusChip, TablaBase, Tarjeta,
  clasesBoton, type ColumnaBase,
} from '../../ui-v2/componentes';
import { BotonConfirmar } from '../../ui-v2/componentes/confirmar';
import { EsqueletoPortada } from '../../ui-v2/esqueletos';
import { BotonEnvio } from './boton_envio';
import '../bandeja.css';

import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trAdminInicioEs } from '@/lib/i18n/tr_admin';
const ICONO = { width: 15, height: 15, strokeWidth: 1.75 } as const;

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

export type AccionForm = (fd: FormData) => Promise<void>;

/** Una rutina cuya última corrida terminó con código distinto de 0. Sin corrida o sin código no cuenta como falla. */
const fallo = (r: RutinaBus): boolean => r.ultimaCorrida !== null && r.ultimaCorrida.exitCode !== null && r.ultimaCorrida.exitCode !== 0;

/**
 * La VISTA de "Tu turno" — todo el cuerpo de la bandeja, sin auth ni fetch
 * (eso vive en page.tsx). Server component a propósito: los formularios usan
 * server actions que llegan por props, patrón de agentes/peajes.
 *
 * Fase 4f: una frase con el total de pendientes de hoy, tres cifras de lo que vive AQUÍ (piezas, cambios, rutinas con falla) y las listas.
 * Los envíos y las escalaciones se listan sin conteo: su cifra vive en Aprobaciones y en Escalaciones (una cifra en un solo lugar).
 */
export function VistaTuTurno({
  bus, escalaciones, envios, prs, ahora, aviso, error,
  accionPieza, accionOrden, cola, t = trAdminInicioEs,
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

  const columnasRutinas: ColumnaBase<RutinaBus>[] = [
    { id: 'rutina', titulo: t('tu_turno_vista.rutina'), principal: true, celda: (r) => r.nombre },
    { id: 'horario', titulo: t('tu_turno_vista.horario'), celda: (r) => r.horario || '—' },
    { id: 'ultima', titulo: t('tu_turno_vista.ultima_corrida'), celda: (r) => (r.ultimaCorrida ? fechaHoraMx(r.ultimaCorrida.inicio) : t('tu_turno_vista.sin_corridas_en_el')) },
    {
      id: 'veredicto', titulo: t('tu_turno_vista.veredicto'),
      celda: (r) => (r.ultimaCorrida ? (
        <>
          {r.ultimaCorrida.exitCode !== null && (
            <StatusChip tono={r.ultimaCorrida.exitCode === 0 ? 'ok' : 'bad'}>{r.ultimaCorrida.exitCode === 0 ? 'ok' : `exit ${r.ultimaCorrida.exitCode}`}</StatusChip>
          )}{' '}
          {r.ultimaCorrida.veredicto ?? '—'}
          {r.ultimaCorrida.prUrl && <>{' '}<a href={r.ultimaCorrida.prUrl} target="_blank" rel="noreferrer">PR</a></>}
        </>
      ) : '—'),
    },
    {
      id: 'accion', titulo: t('tu_turno_vista.accion'), alinear: 'der',
      celda: (r) => (
        <form action={accionOrden}>
          <input type="hidden" name="tipo" value="correr_ahora" />
          <input type="hidden" name="rutina" value={r.nombre} />
          <BotonEnvio><Play {...ICONO} />  {t('tu_turno_vista.correr_ahora')}</BotonEnvio>
        </form>
      ),
    },
  ];

  // Cambios de código: con GitHub sin conectar o caído, la cifra lo dice en UNA línea y no se pinta otra tarjeta repitiéndolo.
  const tarjetaCambios: ReactNode = prs.estado === 'ok' ? (
    <Tarjeta key="cambios" titulo={t('tu_turno_vista.cambios_por_aprobar')} estado={prs.prs.length === 0 ? 'vacio' : 'ok'} contenida mensaje={t('tu_turno_vista.no_hay_cambios_por')}>
      <ul className="bj-lista">
        {prs.prs.map((pr) => (
          <li key={pr.numero}>
            <GitPullRequest {...ICONO} aria-hidden="true" />
            <a className="bj-lista__texto" href={pr.url} target="_blank" rel="noreferrer">#{pr.numero} · {pr.titulo}</a>
            <span className="bj-lista__apoyo">{edadDe(pr.creadoEn, ahora, t)}</span>
          </li>
        ))}
      </ul>
    </Tarjeta>
  ) : null;

  const tarjetaOrdenes = (
    <Tarjeta key="ordenes" titulo={t('tu_turno_vista.ordenes_recientes')} estado={bus.ordenesRecientes.length === 0 ? 'vacio' : 'ok'} contenida mensaje={t('tu_turno_vista.aun_no_has_ordenado')}>
      <ul className="bj-lista">
        {bus.ordenesRecientes.map((o) => (
          <li key={o.id}>
            <StatusChip tono={o.estado === 'hecha' ? 'ok' : o.estado === 'fallida' ? 'bad' : 'neutral'}>{o.estado}</StatusChip>
            <span>{nombreOrden(o.tipo, t)}{o.rutina ? ` · ${o.rutina}` : ''}</span>
            <span className="bj-lista__apoyo">{edadDe(o.creadoEn, ahora, t)}</span>
            {o.resultado && <span className="bj-lista__texto bj-lista__apoyo">— {o.resultado}</span>}
          </li>
        ))}
      </ul>
    </Tarjeta>
  );

  return (
    <EsqueletoPortada
      titulo={t('tu_turno_vista.tu_turno')}
      apoyo={frase}
      avisos={(aviso || error || bus.errores.length > 0 || cola?.frenaAlRunner) ? (
        <>
          {aviso && <Aviso tono="ok">{aviso}</Aviso>}
          {error && <Aviso tono="error">{error}</Aviso>}
          {cola?.frenaAlRunner && (
            <Aviso tono="error" titulo={t('aprobaciones.la_bandeja_esta_frenando')}
              acciones={<BotonEnlace href="/admin/aprobaciones" variante="secondary" tamano="sm">{t('tu_turno_vista.ir_a_aprobaciones')}</BotonEnlace>} />
          )}
          {bus.errores.length > 0 && <Aviso tono="warn" titulo={t('tu_turno_vista.fuentes_que_no_se')} />}
        </>
      ) : null}
      /* Cifras REALES de lo que vive en esta pantalla. Una fuente que no se pudo leer es «—», no un cero. */
      etiquetaCifras={t('tu_turno_vista.lo_que_espera_tu')}
      cifras={uniformes([
        {
          etiqueta: t('tu_turno_vista.piezas_para_tu_tap'), formato: 'entero',
          valor: piezasSinDato ? null : bus.piezasPendientes.length,
          nota: piezasSinDato ? t('tu_turno_vista.no_se_pudo_leer_2') : piezasTopadas ? t('tu_turno_vista.se_cuentan_las_mas', { TOPE_PIEZAS }) : undefined,
        },
        {
          etiqueta: t('tu_turno_vista.cambios_por_aprobar'), formato: 'entero',
          valor: prs.estado === 'ok' ? prs.prs.length : null,
          nota: prs.estado === 'ok' ? undefined : prs.estado === 'sin_token' ? t('tu_turno_vista.falta_conectar_github') : t('tu_turno_vista.github_no_contesto'),
        },
        {
          etiqueta: t('f4f.tt_rutinas_falla'), formato: 'entero',
          valor: rutinasSinDato ? null : conFalla,
          tono: !rutinasSinDato && conFalla > 0 ? 'warn' : undefined,
          nota: rutinasSinDato ? t('f4f.tt_rutinas_sin_leer') : undefined,
        },
      ])}
    >

      {/* ── 1 · Piezas de las rutinas — el tap de publicar. FE-13: `leerEstadoBus` trae 50 como tope. */}
      <Tarjeta
        titulo={t('tu_turno_vista.piezas_para_tu_tap')}
        estado={piezasSinDato ? 'error' : bus.piezasPendientes.length === 0 ? 'vacio' : 'ok'} contenida
        mensaje={piezasSinDato ? t('tu_turno_vista.no_se_pudo_leer_2') : t('tu_turno_vista.no_hay_piezas_esperando')}
      >
        <div id="tt-piezas">
          {piezasTopadas && <p className="bj-nota">{t('turno.se_listan_recientes', { n: TOPE_PIEZAS })}</p>}
          <div className="bj-piezas bj-piezas--compacta">
            {bus.piezasPendientes.map((p) => (
              <article key={p.id} className="bj-pieza">
                <div className="bj-pieza__marco">
                  {p.mediaUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- URL firmada de storage, dominio propio
                    <img src={p.mediaUrl} alt={p.titulo} loading="lazy" />
                  ) : (
                    <span><ImageIcon {...ICONO} />  {t('tu_turno_vista.sin_imagen')}</span>
                  )}
                </div>
                <div className="bj-pieza__cuerpo">
                  <div className="bj-pieza__meta">
                    <StatusChip tono="neutral">{p.tipo}</StatusChip>
                    <span>{p.rutina}</span>
                    <span className="bj-pieza__edad">{edadDe(p.creadoEn, ahora, t)}</span>
                  </div>
                  <h3 className="bj-pieza__titulo" title={p.titulo}>{p.titulo}</h3>
                  {p.copyMd && (
                    <details className="bj-pieza__copy">
                      <summary>{t('tu_turno_vista.ver_el_copy')}</summary>
                      <pre>{p.copyMd}</pre>
                    </details>
                  )}
                  <div className="bj-pieza__acciones">
                    {/* Acción principal sólida y secundaria discreta: aprobar publica, descartar no. */}
                    <form action={accionPieza}>
                      <input type="hidden" name="pieza" value={p.id} />
                      <input type="hidden" name="accion" value="aprobada" />
                      <Boton type="submit" variante="primary" tamano="sm">Aprobar</Boton>
                    </form>
                    <form action={accionPieza}>
                      <input type="hidden" name="pieza" value={p.id} />
                      <input type="hidden" name="accion" value="descartada" />
                      <Boton type="submit" variante="ghost" tamano="sm">Descartar</Boton>
                    </form>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </Tarjeta>

      {/* ── 2 · Envíos y escalaciones: lo más reciente, sin conteo (su cifra vive en su pantalla) ── */}
      <FilaTarjetas variante="6-6" className="fin16c-arriba">
        <Tarjeta
          titulo={t('tu_turno_vista.envios_por_aprobar')}
          estado={envios.length === 0 ? 'vacio' : 'ok'} contenida mensaje={t('tu_turno_vista.nada_redactado_esperando_tu')}
          acciones={<BotonEnlace href="/admin/aprobaciones" variante="secondary" tamano="sm">{t('tu_turno_vista.revisar_y_aprobar_en')}</BotonEnlace>}
        >
          <ul className="bj-lista">
            {envios.slice(0, 5).map((p) => (
              <li key={p.id}>
                <StatusChip tono={p.prioridad === 'urgente' ? 'warn' : 'neutral'}>{p.prioridad}</StatusChip>
                <span className="bj-lista__texto">{p.titulo}</span>
                <span className="bj-lista__apoyo">{p.prospectoEmpresa ?? p.agente}</span>
              </li>
            ))}
          </ul>
        </Tarjeta>

        <Tarjeta
          titulo={t('tu_turno_vista.escalaciones')}
          estado={totalEscalaciones === null ? 'error' : totalEscalaciones === 0 ? 'vacio' : 'ok'} contenida
          mensaje={totalEscalaciones === null ? t('tu_turno_vista.no_se_pudo_leer_4') : t('tu_turno_vista.nada_escalado_a_un')}
          acciones={<BotonEnlace href="/admin/escalaciones" variante="secondary" tamano="sm">{t('tu_turno_vista.la_cola_completa')}</BotonEnlace>}
        >
          <ul className="bj-lista">
            {escalaciones.cola.slice(0, 5).map((it, i) => (
              <li key={`${it.fuente}-${i}`}>
                <StatusChip tono={it.vence && new Date(it.vence).getTime() < ahora ? 'bad' : 'neutral'}>{it.fuente}</StatusChip>
                {it.href ? <Link className="bj-lista__texto" href={it.href}>{it.titulo}</Link> : <span className="bj-lista__texto">{it.titulo}</span>}
                <span className="bj-lista__apoyo">{edadDe(it.desde, ahora, t)}</span>
              </li>
            ))}
          </ul>
        </Tarjeta>
      </FilaTarjetas>

      {/* ── 3 · Las rutinas de la Mac — estado y mando ───────────────────── */}
      <Tarjeta
        titulo={t('tu_turno_vista.rutinas_programadas')}
        acciones={(
          <div className="bj-acciones">
            <form action={accionOrden}>
              <input type="hidden" name="tipo" value="kill_switch_on" />
              {/* A37-S08-03: un toque accidental apagaba TODAS las rutinas. */}
              <BotonConfirmar
                etiqueta={t('tu_turno_vista.apagar_todas')} icono={<PowerOff {...ICONO} />} tono="peligro"
                etiquetaConfirmar="Sí, apagar todas" titulo={t('tu_turno_vista.apagar_todas_las_rutinas')}
                descripcion={t('tu_turno_vista.se_encola_la_orden', { length: bus.rutinas.length })}
                className={clasesBoton('secondary', 'sm')}
              />
            </form>
            <form action={accionOrden}>
              <input type="hidden" name="tipo" value="kill_switch_off" />
              <BotonConfirmar
                etiqueta={t('tu_turno_vista.encender_todas')} icono={<Power {...ICONO} />} tono="normal"
                etiquetaConfirmar="Sí, encender todas" titulo={t('tu_turno_vista.encender_todas_las_rutinas')}
                descripcion={t('tu_turno_vista.se_encola_la_orden_2', { length: bus.rutinas.length })}
                className={clasesBoton('secondary', 'sm')}
              />
            </form>
          </div>
        )}
      >
        {bus.killSwitchPendiente && (
          <p className="bj-nota">{t('turno.orden_esperando')}</p>
        )}
        {bus.rutinas.length === 0 ? (
          <EstadoVacio titulo={t('tu_turno_vista.aun_no_hay_rutinas')} icono={Bot} contenido />
        ) : (
          <>
            <TablaBase etiqueta={t('tu_turno_vista.rutinas_programadas')} columnas={columnasRutinas} filas={bus.rutinas} idFila={(r) => r.nombre} densa tarjetaMovil />
            {/* ── EL EDITOR DE RUTINAS (Fase D, cerrado 17-ago-2026) ────────
                El encargo se edita AQUÍ y viaja como orden editar_encargo: la Mac abre un PR chico con el cambio — jamás escritura
                directa. Solo rutinas con encargo sembrado se pueden editar (sin el texto original no hay qué pre-llenar ni qué PR). */}
            {bus.rutinas.filter((r) => r.encargoMd).map((r) => (
              <Disclosure key={`ed-${r.nombre}`} titulo={t('tu_turno_vista.editar_encargo', { nombre: r.nombre })}>
                <form action={accionOrden} className="bj-item__forma">
                  <input type="hidden" name="tipo" value="editar_encargo" />
                  <input type="hidden" name="rutina" value={r.nombre} />
                  <CampoTextarea etiqueta={t('tu_turno_vista.encargo_de', { nombre: r.nombre })} etiquetaOculta name="contenido" defaultValue={r.encargoMd} required maxLength={20000} rows={12} />
                  <div className="bj-item__fila">
                    <BotonEnvio variante="primary">{t('tu_turno_vista.encolar_el_cambio_la')}</BotonEnvio>
                  </div>
                </form>
              </Disclosure>
            ))}
          </>
        )}
      </Tarjeta>

      {/* ── 4 · Cambios de código (solo con GitHub legible) y órdenes recientes (el acuse de la Mac) ── */}
      {tarjetaCambios ? <FilaTarjetas variante="6-6" className="fin16c-arriba">{tarjetaCambios}{tarjetaOrdenes}</FilaTarjetas> : tarjetaOrdenes}

    </EsqueletoPortada>
  );
}
