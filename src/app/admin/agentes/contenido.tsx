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
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio, BotonEnlace, type FilaTabla, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Franja, type TonoParte } from '@/app/ui-proto/visual/graficas-visual';
import { getT } from '@/lib/i18n/servidor';
import { etiquetaInterruptor } from '../observabilidad/etiquetas';
import { CifraBo } from '../bo/cifra-bo';
import { CajonUrl } from '../bo/capas-bo';
import { FiltrosBo } from '../bo/filtros-bo';
import { conParams, PestanasBo } from '../bo/piezas-bo';
import { BotonConfigurar, BotonPalanca } from './acciones-agente';
import { corridaDe, haceTiempo, leerCorridas, resultadoCorrida } from './corrida-visual';
import '../bo/bo.css';

const TONO: Record<(typeof TONO_ESTADO_REAL)[EstadoReal], TonoInsignia> = { ok: 'ok', warn: 'alerta', bad: 'critico', neutral: 'gris', muted: 'gris' };

const TONO_FRANJA: Record<(typeof TONO_ESTADO_REAL)[EstadoReal], TonoParte> = { ok: 'ok', warn: 'alerta', bad: 'critico', neutral: 'medio', muted: 'claro' };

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
  /** De la dirección: `ver` (el agente del cajón), `estado` y `depto` (los filtros) y `todos=1` (la lista completa, no solo los que corren). */
  params?: { ver?: string; estado?: string; depto?: string; todos?: string };
}) {
  const { t } = await getT('admin_agentes');
  const { t: tb } = await getT('admin_bo');
  const { t: ts } = await getT('admin_sistema');
  const { t: tv } = await getT('vis_admin');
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
  const opcionesEstado = [
    { valor: '', rotulo: t('agentes_contenido.bf_todos') },
    ...(Object.keys(TONO_ESTADO_REAL) as EstadoReal[]).filter((e) => vivos.some((f) => f.real === e)).map((e) => ({ valor: e, rotulo: rotuloEstadoRealTr(e, ts) })),
  ];
  // Los agentes vivos por estado real; las partes suman los vivos. Sin alguna de las dos lecturas no se dibuja.
  const reparto = (Object.keys(TONO_ESTADO_REAL) as EstadoReal[])
    .map((e) => ({ etiqueta: rotuloEstadoRealTr(e, ts), valor: vivos.filter((f) => f.real === e).length, tono: TONO_FRANJA[TONO_ESTADO_REAL[e]] }))
    .filter((p) => p.valor > 0);
  const opcionesDepto = [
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
  // Por omisión, solo los que corren de verdad (runner o su propio cron) y los que piden acción; con un filtro o «Todos», la lista completa.
  const todos = params.todos === '1';
  const enMarcha = (r: EstadoReal): boolean => r === 'corriendo' || r === 'fuera_del_runner' || r === 'bloqueado_bandeja' || r === 'sin_presupuesto' || r === 'apagado';
  const visibles = todos || nFiltros > 0 ? filasVista : filasVista.filter((f) => enMarcha(f.real));
  const base = { estado: estadoFiltro || undefined, depto: deptoFiltro || undefined, todos: todos ? '1' : undefined };
  const sinDato = tb('comun.sin_dato');

  // Éxito global de 30 días: suma de las corridas de TODOS los agentes que reportó la RPC (sin corridas = sin dato, no 0 %).
  const suma = [...(exito?.values() ?? [])].reduce((x, e) => ({ ok: x.ok + e.ok, total: x.total + e.total }), { ok: 0, total: 0 });

  const filaDe = ({ a, real, motivo, corrida, apagado }: Fila): FilaTabla => {
    const e = exito?.get(a.id);
    const pct = e && e.total > 0 ? t('agentes_contenido.de_exito', { Math: Math.round((e.ok / e.total) * 100), total: e.total }) : exito === null ? t('agentes_contenido.exito_sin_dato') : t('agentes_contenido.sin_corridas_en_30');
    const res = corrida !== null && corrida !== 'error' ? resultadoCorrida(corrida.estado, tr) : null;
    return {
      clave: a.id, href: conParams('/admin/agentes', base, { ver: a.id }),
      celdas: [
        <span key="a" className="bo-dos"><b>{a.nombre}</b><span className="muted sm">{rotuloDepto.get(a.departamento) ?? a.departamento} · {pct}</span></span>,
        <span key="e" className="bo-dos">
          <span className="row"><Insignia tono={TONO[TONO_ESTADO_REAL[real]]}>{rotuloEstadoRealTr(real, ts)}</Insignia>{a.experimental ? <Insignia>{t('agentes_contenido.experimental')}</Insignia> : null}</span>
          {motivo && (real === 'bloqueado_bandeja' || real === 'parado') ? <span className="muted sm">{motivo}</span> : null}
        </span>,
        corrida === 'error' ? t('agentes_contenido.no_se_pudo_leer') : corrida === null ? t('agentes_contenido.sin_corridas_todavia') : (
          <span key="c" className="bo-dos">{fechaHoraMx(corrida.inicio)}<span className="muted sm">{res?.texto} · {haceTiempo(corrida.inicio, ahora, tr)}</span></span>
        ),
        consumo === null ? sinDato : usd(costoDe.get(a.id) ?? 0),
        // `null` = no se pudo leer; `undefined` = sin palanca. Nunca se ofrece mover una palanca cuyo estado no se conoce.
        apagado === null ? t('agentes_contenido.no_se_pudo_leer') : apagado === undefined ? <span key="p" className="muted" title={t('pul9.sin_palanca_tip')}>—</span>
          : <Insignia key="p" tono={apagado ? 'critico' : 'ok'}>{apagado ? t('agentes_contenido.chip_apagado') : t('agentes_contenido.chip_encendido')}</Insignia>,
        <span key="x" className="row bo-acciones">
          <BotonConfigurar id={a.id} nombre={a.nombre} accion={accionConfig} estados={estadosRotulo} actual={{ estado: a.estado, runnerHabilitado: a.runnerHabilitado, presupuestoDiaUsd: a.presupuestoDiaUsd, modeloRol: a.modeloRol }} />
          {typeof apagado === 'boolean' ? <BotonPalanca palanca={`agente:${a.id}`} nombre={a.nombre} apagado={apagado} accion={accionPalanca} /> : null}
        </span>,
      ],
    };
  };

  // Las palancas que no son de un agente vivo de la tabla (la global, y cualquiera que siga apagada aunque su agente ya no corra).
  const deVivos = new Set(vivos.map((f) => `agente:${f.a.id}`));
  const otras = (interruptores ?? []).filter((i) => i.id === 'global' || (i.apagado && !deVivos.has(i.id)));

  const sel = params.ver ? filas.find((f) => f.a.id === params.ver && f.a.estado === 'vivo') ?? null : null;
  const exitoSel = sel ? exito?.get(sel.a.id) : undefined;
  const insumosDe = (id: string) => ((insumosPendientes?.get(id) ?? 0) > 0 ? t('agentes_contenido.insumos', { insumosPendientes: insumosPendientes?.get(id) ?? 0 }) : t('agentes_contenido.insumos_2'));

  return (
    <>
      <EncabezadoPagina
        titulo={tb('tab.agentes')}
        sub={parados === null || interruptores === null ? t('agentes_contenido.que_agentes_hay_cuales') : t('agentes_contenido.frase_hoy', { corriendo, vivos: vivos.length, detenidos: bloqueados + parados72 + (apagados ?? 0) })}
      />
      <PestanasBo grupo="salud" activa="/admin/agentes" t={tb} />
      <FilaKpi>
        <Kpi icono="agent" etiqueta={t('agentes_contenido.corriendo_de_verdad')} valor={<CifraBo valor={parados === null || interruptores === null ? null : corriendo} sinDato={sinDato} />} sub={t('agentes_contenido.de_vivos', { n: vivos.length })} />
        <Kpi icono="alert" etiqueta={t('agentes_contenido.bloqueados_o_parados')} valor={<CifraBo valor={parados === null ? null : bloqueados + parados72} sinDato={sinDato} />} sub={t('agentes_contenido.h_sin_correr_o', { umbralHoras: parados?.umbralHoras ?? 72 })} />
        <Kpi icono="ban" etiqueta={t('agentes_contenido.apagados')} valor={<CifraBo valor={apagados} sinDato={sinDato} />} />
        <Kpi icono="checkc" etiqueta={t('agentes_contenido.kpi_exito')} valor={<CifraBo valor={suma.total > 0 ? (suma.ok / suma.total) * 100 : null} formato="pct" sinDato={sinDato} />} sub={suma.total > 0 ? t('agentes_contenido.kpi_exito_nota', suma) : exito === null ? undefined : t('agentes_contenido.kpi_exito_sin')} />
      </FilaKpi>
      {parados === null ? (
        <p className="muted mb" role="status">{t('agentes_contenido.no_se_pudo_leer_2')}</p>
      ) : bloqueados + parados72 > 0 ? (
        <p className="muted mb" role="status">{t('agentes_contenido.aviso_parados', { n: bloqueados + parados72, horas: parados.umbralHoras, bandeja: bloqueados > 0 ? t('agentes_contenido.aviso_bandeja', { n: bloqueados }) : '' })}</p>
      ) : null}
      <FiltrosBo
        base="/admin/agentes" etiqueta={t('agentes_contenido.bf_filtros')} ocultos={todos ? { todos: '1' } : {}}
        selectores={[
          { nombre: 'estado', etiqueta: t('agentes_contenido.bf_estado'), valor: estadoFiltro, opciones: opcionesEstado },
          { nombre: 'depto', etiqueta: t('agentes_contenido.bf_depto'), valor: deptoFiltro, opciones: opcionesDepto },
        ]}
      >
        <Chips
          etiqueta={t('agentes_contenido.agentes_del_catalogo')}
          items={[
            { href: '/admin/agentes', nombre: t('f6b.activos_titulo'), activo: !todos && nFiltros === 0 },
            { href: '/admin/agentes?todos=1', nombre: tb('comun.todos'), n: vivos.length, activo: todos },
          ]}
        />
      </FiltrosBo>
      <Tarjeta variante="flush" etiqueta={t('agentes_contenido.agentes_del_catalogo')}>
        {nFiltros === 0 && parados !== null && interruptores !== null && reparto.length > 1 ? <div className="bo-pie"><Franja partes={reparto} total={vivos.length} aria={tv('agentes.reparto')} /></div> : null}
        <Tabla
          etiqueta={t('agentes_contenido.agentes_del_catalogo')}
          columnas={[
            { titulo: t('agentes_contenido.agente'), movil: 'a' }, { titulo: t('agentes_contenido.estado_real') }, { titulo: t('agentes_contenido.ultima_corrida'), movil: 'c' },
            { titulo: t('agentes_contenido.costo_de_ia_30'), num: true, movil: 'd' }, { titulo: tb('sal.interruptor'), movil: 'b' }, { titulo: <span className="sr">{t('agentes_contenido.acciones')}</span>, num: true },
          ]}
          vacio={nFiltros > 0
            ? { titulo: t('agentes_contenido.bf_ninguno'), sub: t('agentes_contenido.bf_quita'), icono: 'filter' }
            : { titulo: agentes.length === 0 ? t('agentes_contenido.el_catalogo_esta_vacio') : t('f6b.activos_vacio'), icono: 'agent' }}
          filas={visibles.map(filaDe)}
        />
      </Tarjeta>
      <Tarjeta titulo={tb('sal.otras_palancas')} variante="flush" clase="mt">
        {interruptores === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} icono="alert" /> : (
          <Tabla
            etiqueta={tb('sal.otras_palancas')}
            columnas={[{ titulo: tb('sal.interruptor') }, { titulo: tb('comun.estado') }, { titulo: <span className="sr">{t('agentes_contenido.acciones')}</span>, num: true }]}
            filas={otras.map((i) => ({
              clave: i.id,
              celdas: [
                <span key="n" className="bo-dos"><b>{etiquetaInterruptor(i.id, ts)}</b>{i.apagado && i.motivo ? <span className="muted sm">{i.motivo}</span> : null}</span>,
                <Insignia key="e" tono={i.apagado ? 'critico' : 'ok'}>{i.apagado ? t('agentes_contenido.chip_apagado') : t('agentes_contenido.chip_encendido')}</Insignia>,
                <BotonPalanca key="b" palanca={i.id} nombre={etiquetaInterruptor(i.id, ts)} apagado={i.apagado} accion={accionPalanca} />,
              ],
            }))}
          />
        )}
      </Tarjeta>

      {sel ? (
        <CajonUrl titulo={sel.a.nombre} hrefCerrar={conParams('/admin/agentes', base, {})} pie={<BotonEnlace variante="p" href={`/admin/agentes/${sel.a.id}/insumos`}>{insumosDe(sel.a.id)}</BotonEnlace>}>
          <p className="mb">{sel.a.descripcion || t('agentes_contenido.vr_sin_descripcion')}</p>
          <dl className="kv">
            <dt>{t('agentes_contenido.estado_real')}</dt><dd><Insignia tono={TONO[TONO_ESTADO_REAL[sel.real]]}>{rotuloEstadoRealTr(sel.real, ts)}</Insignia></dd>
            <dt>{t('agentes_contenido.autonomia')}</dt><dd>{autonomiaDe(sel.a.id).nivel} · {nombreNivelTr(autonomiaDe(sel.a.id).nivel, ts)}</dd>
            <dt>{t('agentes_contenido.vr_exito')}</dt><dd>{exitoSel && exitoSel.total > 0 ? `${Math.round((exitoSel.ok / exitoSel.total) * 100)} %` : sinDato}</dd>
            <dt>{t('agentes_contenido.costo_de_ia_30')}</dt><dd>{consumo === null ? sinDato : usd(costoDe.get(sel.a.id) ?? 0)}</dd>
            <dt>{tb('sal.modelo')}</dt><dd>{sel.a.modeloRol ?? t('agentes_contenido.vr_modelo_sin_declarar')}</dd>
            <dt>{tb('sal.tope_dia')}</dt><dd>{sel.a.presupuestoDiaUsd === null ? t('agentes_contenido.sin_tope_declarado') : t('agentes_contenido.dia', { presupuestoDiaUsd: usd(sel.a.presupuestoDiaUsd) })}</dd>
          </dl>
        </CajonUrl>
      ) : null}
    </>
  );
}
