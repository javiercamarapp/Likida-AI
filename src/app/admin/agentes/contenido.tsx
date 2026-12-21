import { uniformes } from '@/app/admin/cifras-uniformes';
import {
  listarAgentes, DEPARTAMENTOS, ESTADOS_AGENTE, type AgenteDefinido,
} from '@/lib/likida/agentes/definiciones';
import { listarInterruptores } from '@/lib/likida/interruptores';
import { contarPendientesPorAgente } from '@/lib/likida/agentes/insumos';
import { estadoRealDeAgente, TONO_ESTADO_REAL, type EstadoReal } from '@/lib/likida/agentes/estado-real';
import { autonomiaDe } from '@/lib/likida/agentes/autonomia';
import { nombreNivelTr, rotuloEstadoRealTr } from '@/lib/i18n/rotulos_tr';
import { getAgentesParados } from '@/lib/admin/agentes-parados';
import { getConsumoPorAgente } from '@/lib/admin/consumo';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { usd } from '@/lib/utils';
import { fechaHoraMx } from '@/lib/formato';
import { ahoraMs } from '@/lib/saludo';
import {
  Aviso, BarraFiltros, BotonEnlace, Chip, FiltroOpciones, StatusChip, Tarjeta,
  type OpcionFiltro, type ResultadoAccion, type TonoEstado,
} from '@/app/ui-v2/componentes';
import { TablaLista, type ColumnaTabla } from '@/app/ui-v2/datos';
import { CajonVistaRapida, EsqueletoTablaMaestra } from '@/app/ui-v2/esqueletos';
import { AccionesAgente } from './acciones-agente';
import { getT } from '@/lib/i18n/servidor';
import { corridaDe, haceTiempo, leerCorridas, resultadoCorrida } from './corrida-visual';
import '../resumen.css';
import './agentes.css';
import '../compacto-lote-a.css';

/** Apagar/encender la palanca de un agente, desde su propia fila (siempre con motivo). */
export type AccionPalanca = (previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>;
export type AccionConfig = (previo: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>;

export const dynamic = 'force-dynamic';

async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

/** Éxito de 30 días POR agente (RPC `consumo_agentes`, agrupa en la base). LANZA en error: su celda dice «no se pudo leer». */
async function exitoTreintaDias(): Promise<Map<string, { ok: number; total: number }>> {
  const desde = new Date(ahoraMs() - 30 * 86_400_000).toISOString();
  const { data, error } = await supabaseAdmin().rpc('consumo_agentes', { p_desde: desde, p_inicio_hoy: new Date(ahoraMs()).toISOString() });
  if (error) throw new Error(`exitoTreintaDias: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('exitoTreintaDias: consumo_agentes devolvió otra forma.');
  const acc = new Map<string, { ok: number; total: number }>();
  for (const f of data as Array<Record<string, unknown>>) {
    const agente = typeof f.agente === 'string' ? f.agente : '';
    if (!agente) continue;
    const total = Number(f.n ?? 0);
    acc.set(agente, { ok: total - Number(f.fallos ?? 0), total });
  }
  return acc;
}

async function ultimaCorridaDe(agente: string): Promise<{ inicio: string; estado: string } | null> {
  const { data, error } = await supabaseAdmin().from('agente_corrida').select('inicio, estado').eq('agente', agente).order('inicio', { ascending: false }).limit(1);
  if (error) throw new Error(`ultimaCorridaDe/${agente}: ${error.message}`);
  const f = (data ?? [])[0] as { inicio?: string; estado?: string } | undefined;
  return f ? { inicio: String(f.inicio), estado: String(f.estado) } : null;
}

const HORAS = 3_600_000;

type Corrida = { inicio: string; estado: string } | null | 'error';
interface Fila { a: AgenteDefinido; real: EstadoReal; motivo: string | null; corrida: Corrida; apagado: boolean | null | undefined }

/** El contenido REAL del panel, exportado aparte: la puerta vive en page.tsx y el preview monta ESTO. Las server actions llegan por props. */
export async function PanelAgentesContenido({ accionPalanca, accionConfig, params = {} }: {
  accionPalanca: AccionPalanca; accionConfig: AccionConfig;
  /** Los parámetros de la URL: `pag` (página de 25), `ver` (el agente del cajón de vista rápida), `estado` y `depto` (los filtros) y
   *  `todos=1` (la tabla completa en vez de «los que corren o piden acción» + el resto plegado por departamento). */
  params?: { pag?: string; ver?: string; estado?: string; depto?: string; todos?: string };
}) {
  const { t, tp } = await getT('admin_agentes');
  const { t: ts } = await getT('admin_sistema');
  const ahora = ahoraMs();
  const { t: tr } = await getT('agentes');
  const [agentes, interruptores, exito, consumo, insumosPendientes, parados] = await Promise.all([
    listarAgentes(),
    safe(() => listarInterruptores()),
    safe(() => exitoTreintaDias()),
    safe(() => getConsumoPorAgente(ahora)),
    safe(() => contarPendientesPorAgente()),
    getAgentesParados(ahora),
  ]);
  const costoDe = new Map<string, number>((consumo?.agentes ?? []).map((a) => [a.agente, a.gastado30dUsd]));
  const apagadoDe = new Map<string, boolean>((interruptores ?? []).map((i) => [i.id as string, i.apagado]));
  const motivoDe = new Map<string, string | null>((parados?.parados ?? []).map((p) => [p.agente, p.motivo]));

  const corridas = await leerCorridas(agentes.map((a) => a.id), ultimaCorridaDe);

  const filas: Fila[] = agentes.map((a) => {
    const c: Corrida = corridaDe(corridas, a.id); // null = sin corridas (neutro); 'error' = la consulta falló
    const apagado = interruptores === null ? null : apagadoDe.get(`agente:${a.id}`);
    const motivo = motivoDe.get(a.id) ?? null;
    const real = estadoRealDeAgente({
      estado: a.estado,
      runnerHabilitado: a.runnerHabilitado,
      presupuestoDiaUsd: a.presupuestoDiaUsd,
      apagado,
      horasSinCorrer: c === 'error' ? undefined : c === null ? null : (ahora - Date.parse(c.inicio)) / HORAS,
      motivoSalto: motivo,
    });
    return { a, real, motivo, corrida: c, apagado };
  });

  const vivos = filas.filter((f) => f.a.estado === 'vivo');
  const corriendo = vivos.filter((f) => f.real === 'corriendo').length;
  const bloqueados = vivos.filter((f) => f.real === 'bloqueado_bandeja').length;
  const parados72 = vivos.filter((f) => f.real === 'parado').length;
  const apagados = interruptores === null ? null : vivos.filter((f) => f.apagado === true).length;
  // Los departamentos que trae el catálogo vivo (finanzas, éxito, operación, ventas) no están en DEPARTAMENTOS: se rotulan por diccionario.
  const rotuloDepto = new Map<string, string>([
    ...DEPARTAMENTOS.map((d) => [d.valor, d.rotulo] as [string, string]),
    ['finanzas', t('pul9.depto_finanzas')], ['exito', t('pul9.depto_exito')], ['operacion', t('pul9.depto_operacion')], ['ventas', t('pul9.depto_ventas')],
  ]);
  const estadosRotulo = ESTADOS_AGENTE.map((e) => ({ valor: e.valor as string, rotulo: e.rotulo as string }));

  // Filtros (barra BF de la plantilla TM): estado real y departamento, por la URL. Un valor que no existe no filtra (cae a «Todos»).
  const estadoFiltro = (Object.keys(TONO_ESTADO_REAL) as EstadoReal[]).find((e) => e === params.estado) ?? '';
  const deptoFiltro = DEPARTAMENTOS.find((d) => d.valor === params.depto)?.valor ?? '';
  const opcionesEstado: OpcionFiltro[] = [
    { valor: '', rotulo: t('agentes_contenido.bf_todos') },
    ...(Object.keys(TONO_ESTADO_REAL) as EstadoReal[]).filter((e) => vivos.some((f) => f.real === e)).map((e) => ({ valor: e, rotulo: rotuloEstadoRealTr(e, ts) })),
  ];
  const opcionesDepto: OpcionFiltro[] = [
    { valor: '', rotulo: t('agentes_contenido.bf_todos_d') },
    ...DEPARTAMENTOS.filter((d) => vivos.some((f) => f.a.departamento === d.valor)).map((d) => ({ valor: d.valor as string, rotulo: d.rotulo as string })),
  ];
  const nFiltros = (estadoFiltro ? 1 : 0) + (deptoFiltro ? 1 : 0);
  // Los 61 de una vez, agrupados por departamento (orden estable dentro de cada uno).
  // El catálogo enseña solo los agentes que corren (estado «vivo»): los diseñados o retirados no son trabajo de hoy.
  const filasVista = filas
    .filter((f) => f.a.estado === 'vivo')
    .filter((f) => (!estadoFiltro || f.real === estadoFiltro) && (!deptoFiltro || f.a.departamento === deptoFiltro))
    .map((f, i) => ({ f, i, d: rotuloDepto.get(f.a.departamento) ?? f.a.departamento }))
    .sort((x, y) => x.d.localeCompare(y.d, 'es') || x.i - y.i)
    .map((x) => x.f);
  // Vista por omisión (fase 6b): arriba solo los que corren de verdad (runner o su propio cron) y los bloqueados que piden acción
  // (bandeja o sin tope); el resto se pliega por departamento. Con un filtro o «Ver los N», la tabla completa como antes.
  const todos = params.todos === '1';
  const tablaCompleta = todos || nFiltros > 0;
  const enMarcha = (r: EstadoReal): boolean => r === 'corriendo' || r === 'fuera_del_runner' || r === 'bloqueado_bandeja' || r === 'sin_presupuesto';
  const filasActivas = filasVista.filter((f) => enMarcha(f.real));
  const gruposResto = (() => {
    const m = new Map<string, Fila[]>();
    for (const f of filasVista) {
      if (enMarcha(f.real)) continue;
      const d = rotuloDepto.get(f.a.departamento) ?? f.a.departamento;
      m.set(d, [...(m.get(d) ?? []), f]);
    }
    return [...m.entries()];
  })();
  const paramsUrl = { pag: params.pag, estado: estadoFiltro || undefined, depto: deptoFiltro || undefined, todos: todos ? '1' : undefined };
  const qBase = { ...(params.pag ? { pag: params.pag } : {}), ...(estadoFiltro ? { estado: estadoFiltro } : {}), ...(deptoFiltro ? { depto: deptoFiltro } : {}), ...(todos ? { todos: '1' } : {}) };

  // Éxito global de 30 días: suma de las corridas de TODOS los agentes que reportó la RPC (null = no se pudo leer; sin corridas = vacío, no 0 %).
  const exitoGlobal = (() => {
    if (exito === null) return null;
    let ok = 0; let total = 0;
    for (const e of exito.values()) { ok += e.ok; total += e.total; }
    return total > 0 ? { ok, total } : null;
  })();
  const columnas: ColumnaTabla<Fila>[] = [
    {
      id: 'agente', titulo: t('agentes_contenido.agente'), principal: true,
      celda: ({ a }) => {
        const e = exito?.get(a.id);
        const pct = e && e.total > 0 ? t('agentes_contenido.de_exito', { Math: Math.round((e.ok / e.total) * 100), total: e.total }) : exito === null ? t('agentes_contenido.exito_sin_dato') : t('agentes_contenido.sin_corridas_en_30');
        const costo = consumo === null ? t('agentes_contenido.costo_sin_dato') : (costoDe.get(a.id) ?? 0) > 0 ? t('agentes_contenido.en_30_dias', { costoDe: usd(costoDe.get(a.id) ?? 0) }) : t('agentes_contenido.sin_costo_medido');
        const tope = a.presupuestoDiaUsd === null ? t('agentes_contenido.sin_tope_declarado') : t('agentes_contenido.dia', { presupuestoDiaUsd: usd(a.presupuestoDiaUsd) });
        // Una sola línea de apoyo (departamento y éxito); modelo, tope y costo van en el tooltip y en «Configurar», no en cada fila.
        return (
          <span title={`${a.modeloRol ?? t('agentes_contenido.modelo_sin_declarar')} · ${tope} · ${costo}`}>
            <strong>{a.nombre}</strong>
            <span className="rv-agente-sub">{rotuloDepto.get(a.departamento) ?? a.departamento} · {pct}</span>
          </span>
        );
      },
    },
    {
      id: 'estado', titulo: t('agentes_contenido.estado_real'),
      // Solo el chip: el motivo (la misma frase larga en 30 filas) se dice UNA vez en el aviso de arriba; aquí queda en el título del chip.
      celda: ({ a, real, motivo }) => (
        <>
          <span title={motivo && (real === 'bloqueado_bandeja' || real === 'parado') ? motivo : undefined}>
            <StatusChip tono={TONO_ESTADO_REAL[real] as TonoEstado}>{rotuloEstadoRealTr(real, ts)}</StatusChip>
          </span>
          {a.experimental ? <Chip>{t('agentes_contenido.experimental')}</Chip> : null}
        </>
      ),
    },
    {
      id: 'corrida', titulo: t('agentes_contenido.ultima_corrida'),
      celda: ({ a, corrida }) => corrida === 'error'
        ? <span className="rv-agente-nowrap">{t('agentes_contenido.no_se_pudo_leer')}</span>
        : corrida === null
          ? <span className="rv-agente-nowrap">{a.estado === 'vivo' ? t('agentes_contenido.sin_corridas_todavia') : t('agentes_contenido.no_corre_en_el')}</span>
          : (
            <>
              <span className="rv-agente-fecha">{fechaHoraMx(corrida.inicio)}</span>
              {(() => {
                const r = resultadoCorrida(corrida.estado, tr);
                return (
                  <span className="rv-agente-sub rv-agente-resultado">
                    {r.tono ? <StatusChip tono={r.tono}>{r.texto}</StatusChip> : r.texto}
                    <span> · {haceTiempo(corrida.inicio, ahora, tr)}</span>
                  </span>
                );
              })()}
            </>
          ),
    },
    {
      id: 'autonomia', titulo: t('agentes_contenido.autonomia'),
      celda: ({ a }) => {
        const n = autonomiaDe(a.id);
        return <span className="rv-agente-nowrap">{`${n.nivel} · ${nombreNivelTr(n.nivel, ts)}`}</span>;
      },
    },
    {
      id: 'palanca', titulo: t('agentes_contenido.kill_switch'),
      celda: ({ a, apagado }) => a.estado !== 'vivo'
        ? <span className="rv-agente-nowrap">—</span>
        : apagado === null
          ? <span className="rv-agente-nowrap">{t('agentes_contenido.no_se_pudo_leer')}</span>
          : apagado === undefined
            ? <span className="rv-agente-nowrap" title={t('pul9.sin_palanca_tip')}>—</span>
            : <StatusChip tono={apagado ? 'bad' : 'ok'}>{apagado ? t('agentes_contenido.chip_apagado') : t('agentes_contenido.chip_encendido')}</StatusChip>,
    },
    {
      id: 'acciones', titulo: t('agentes_contenido.acciones'), alinear: 'der', tituloOculto: true,
      celda: ({ a, apagado }) => (
        <span className="rv-agente-acciones">
          <BotonEnlace href={`/admin/agentes?${new URLSearchParams({ ...qBase, ver: a.id })}`} variante="ghost" tamano="sm">{t('agentes_contenido.vista_rapida')}</BotonEnlace>
          <AccionesAgente
            id={a.id} nombre={a.nombre} palanca={`agente:${a.id}`}
            apagado={a.estado === 'vivo' && typeof apagado === 'boolean' ? apagado : null}
            accionPalanca={accionPalanca} accionConfig={accionConfig} estados={estadosRotulo}
            actual={{
              estado: a.estado, runnerHabilitado: a.runnerHabilitado,
              presupuestoDiaUsd: a.presupuestoDiaUsd, modeloRol: a.modeloRol,
            }}
            etiquetaInsumos={insumosPendientes === null ? t('agentes_contenido.insumos_2') : (insumosPendientes.get(a.id) ?? 0) > 0 ? t('agentes_contenido.insumos', { insumosPendientes: insumosPendientes.get(a.id) ?? 0 }) : t('agentes_contenido.insumos_2')}
          />
        </span>
      ),
    },
  ];

  const posicion = params.ver ? filasVista.findIndex((f) => f.a.id === params.ver) : -1;
  const sel = posicion >= 0 ? filasVista[posicion] : null;
  const qCerrar = new URLSearchParams(qBase).toString();
  const hrefCerrar = qCerrar ? `/admin/agentes?${qCerrar}` : '/admin/agentes';
  const exitoSel = sel ? exito?.get(sel.a.id) : undefined;

  return (
    <EsqueletoTablaMaestra
      area={t('agentes_contenido.agentes')}
      filtros={(
        <BarraFiltros accion="/admin/agentes" enLinea etiqueta={t('agentes_contenido.bf_filtros')} nActivos={nFiltros} limpiarHref="/admin/agentes">
          <FiltroOpciones etiqueta={t('agentes_contenido.bf_estado')} nombre="estado" valor={estadoFiltro} opciones={opcionesEstado} />
          <FiltroOpciones etiqueta={t('agentes_contenido.bf_depto')} nombre="depto" valor={deptoFiltro} opciones={opcionesDepto} />
        </BarraFiltros>
      )}
      titulo={t('agentes_contenido.agentes')}
      apoyo={parados === null || interruptores === null ? t('agentes_contenido.que_agentes_hay_cuales') : t('agentes_contenido.frase_hoy', { corriendo, vivos: vivos.length, detenidos: bloqueados + parados72 + (apagados ?? 0) })}
      vistaRapida={sel ? (
        <CajonVistaRapida
          titulo={sel.a.nombre} subtitulo={t('agentes_contenido.vr_subtitulo', { n: posicion + 1, total: filasVista.length })} hrefCerrar={hrefCerrar}
          cifras={[
            { etiqueta: t('agentes_contenido.estado_real'), valor: rotuloEstadoRealTr(sel.real, ts) },
            { etiqueta: t('agentes_contenido.autonomia'), valor: `${autonomiaDe(sel.a.id).nivel}` },
            { etiqueta: t('agentes_contenido.vr_exito'), valor: exitoSel && exitoSel.total > 0 ? `${Math.round((exitoSel.ok / exitoSel.total) * 100)} %` : '—' },
            { etiqueta: t('agentes_contenido.costo_de_ia_30'), valor: consumo === null ? '—' : usd(costoDe.get(sel.a.id) ?? 0) },
          ]}
          pie={<BotonEnlace variante="primary" href={`/admin/agentes/${sel.a.id}/insumos`}>{t('agentes_contenido.vr_abrir')}</BotonEnlace>}
        >
          <p className="rv-agente-sub">{sel.a.descripcion || t('agentes_contenido.vr_sin_descripcion')}</p>
          <p className="rv-agente-sub">{sel.a.modeloRol ?? t('agentes_contenido.vr_modelo_sin_declarar')} · {sel.a.presupuestoDiaUsd === null ? t('agentes_contenido.sin_tope_declarado') : t('agentes_contenido.dia', { presupuestoDiaUsd: usd(sel.a.presupuestoDiaUsd) })}</p>
        </CajonVistaRapida>
      ) : null}
      avisos={parados === null ? (
        <Aviso tono="warn">{t('agentes_contenido.no_se_pudo_leer_2')}</Aviso>
      ) : bloqueados + parados72 > 0 ? (
        <Aviso tono="warn">
          {t('agentes_contenido.aviso_parados', {
            n: bloqueados + parados72, horas: parados.umbralHoras,
            bandeja: bloqueados > 0 ? t('agentes_contenido.aviso_bandeja', { n: bloqueados }) : '',
          })}
        </Aviso>
      ) : null}
      etiquetaCifras={t('agentes_contenido.estado_de_los_agentes')}
      cifras={uniformes([
          {
            etiqueta: t('agentes_contenido.corriendo_de_verdad'), valor: parados === null || interruptores === null ? null : corriendo, estado: parados === null || interruptores === null ? 'error' : 'ok',
            nota: t('agentes_contenido.de_vivos', { n: vivos.length }),
          },
          { etiqueta: t('agentes_contenido.bloqueados_o_parados'), valor: parados === null ? null : bloqueados + parados72, estado: parados === null ? 'error' : 'ok', tono: parados !== null && bloqueados + parados72 > 0 ? 'warn' : undefined, nota: t('agentes_contenido.h_sin_correr_o', { umbralHoras: parados?.umbralHoras ?? 72 }) },
          { etiqueta: t('agentes_contenido.apagados'), valor: apagados, estado: apagados === null ? 'error' : 'ok', nota: t('agentes_contenido.con_el_kill_switch') },
          exitoGlobal === null
            ? { etiqueta: t('agentes_contenido.kpi_exito'), valor: null, estado: exito === null ? 'error' : 'vacio', mensaje: exito === null ? undefined : t('agentes_contenido.kpi_exito_sin') }
            : {
              etiqueta: t('agentes_contenido.kpi_exito'), valor: (exitoGlobal.ok / exitoGlobal.total) * 100, formato: 'porcentaje', nota: t('agentes_contenido.kpi_exito_nota', { ok: exitoGlobal.ok, total: exitoGlobal.total }),
            },
      ])}
    >

      {tablaCompleta ? (
        <Tarjeta
          titulo={t('agentes_contenido.catalogo_de_agentes')}
          entra="tarjeta"
          acciones={todos && nFiltros === 0
            ? <BotonEnlace href="/admin/agentes" variante="ghost" tamano="sm">{t('f6b.ver_activos')}</BotonEnlace>
            : <Chip>{t('aud16a.contador_agentes', { n: filasVista.length })}</Chip>}
          estado={agentes.length === 0 ? 'vacio' : 'ok'}
          mensaje={t('agentes_contenido.el_catalogo_esta_vacio')}
          detalle={t('agentes_contenido.da_de_alta_un')}
        >
          <TablaLista
            etiqueta={t('agentes_contenido.agentes_del_catalogo')}
            columnas={columnas}
            filas={filasVista}
            idFila={(f) => f.a.id}
            base="/admin/agentes"
            params={paramsUrl}
            vacio={nFiltros > 0
              ? { titulo: t('agentes_contenido.bf_ninguno'), texto: t('agentes_contenido.bf_quita') }
              : { titulo: t('agentes_contenido.sin_agentes') }}
          />
        </Tarjeta>
      ) : (
        <>
          <Tarjeta
            titulo={t('f6b.activos_titulo')}
            entra="tarjeta"
            acciones={<BotonEnlace href="/admin/agentes?todos=1" variante="ghost" tamano="sm">{t('f6b.ver_todos', { n: filasVista.length })}</BotonEnlace>}
            estado={agentes.length === 0 ? 'vacio' : 'ok'}
            mensaje={t('agentes_contenido.el_catalogo_esta_vacio')}
            detalle={t('agentes_contenido.da_de_alta_un')}
          >
            {filasActivas.length === 0 ? (
              <p className="rv-agente-sub">{t('f6b.activos_vacio')}</p>
            ) : (
              <TablaLista
                etiqueta={t('f6b.activos_titulo')}
                columnas={columnas}
                filas={filasActivas}
                idFila={(f) => f.a.id}
                base="/admin/agentes"
                params={paramsUrl}
                prefijo="a"
                vacio={{ titulo: t('agentes_contenido.sin_agentes') }}
              />
            )}
          </Tarjeta>
          {gruposResto.length > 0 ? (
            <Tarjeta titulo={t('f6b.resto_titulo')} entra="tarjeta">
              <div className="rv-agentes-grupos">
                {gruposResto.map(([depto, filasDepto], idx) => {
                  const porEstado = new Map<EstadoReal, number>();
                  for (const f of filasDepto) porEstado.set(f.real, (porEstado.get(f.real) ?? 0) + 1);
                  const resumen = [...porEstado.entries()].map(([e, n]) => `${rotuloEstadoRealTr(e, ts)}: ${n}`).join(' · ');
                  return (
                    <details key={depto} className="rv-agentes-grupo">
                      <summary>
                        <strong>{depto}</strong>
                        <span className="rv-agente-sub">{tp('f6b.n_agentes', filasDepto.length)} · {resumen}</span>
                      </summary>
                      <TablaLista
                        etiqueta={depto}
                        columnas={columnas}
                        filas={filasDepto}
                        idFila={(f) => f.a.id}
                        base="/admin/agentes"
                        params={paramsUrl}
                        prefijo={`g${idx}`}
                        vacio={{ titulo: t('agentes_contenido.sin_agentes') }}
                      />
                    </details>
                  );
                })}
              </div>
            </Tarjeta>
          ) : null}
        </>
      )}

    </EsqueletoTablaMaestra>
  );
}
