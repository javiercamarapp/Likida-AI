import { Suspense, cache } from 'react';
import Link from 'next/link';
import { Building2 } from 'lucide-react';
import {
  ESTADOS_PROSPECTO, ESTADOS_VIVOS, TRANSICIONES_PROSPECTO,
  reglaComision, listarVendedores,
  type VendedorRow,
} from '@/lib/likida/vendedores';
import { leerMovimientosComision, leerPagosVendedor, leerVendedoresBasico, resumenPorVendedor } from '@/lib/backoffice/comisiones';
import { periodoMesActualMx } from '@/lib/backoffice/utiles-c';
import { etiquetaMes } from '@/lib/backoffice/periodo';
import { getPipelineVendedores, type PipelineVendedores } from '@/lib/admin/prospectos-mapa';
import { ultimasCorridasNegocio, duracionLegible, type CorridaRegistrada } from '@/lib/likida/agentes/corridas';
import { fechaHoraMx, hoyMx, mxn, numero, porcentaje } from '@/lib/formato';
import { resolverFormato } from '../ui/formato-preset';
import {
  AvisoCompacto, BarraFiltros, EsqCifrasV2, EsqTablaV2, EsqTarjetaV2, EstadoVacio, FilaTarjetas, FiltroBusqueda, FiltroOpciones,
  StatusChip, Tarjeta, TablaBase, clasesBoton, type ColumnaBase, type TonoEstado,
} from '../../ui-v2/componentes';
import { BarList, TiraCifras } from '../../ui-v2/graficas';
import { EsqueletoTablaMaestra } from '../../ui-v2/esqueletos';
import { getT } from '@/lib/i18n/servidor';
import { estadoProspectoTr } from '@/lib/i18n/rotulos_tr';
import { embudoDeVentas } from './embudo-ventas';
import { uniformes } from '../cifras-uniformes';
import { observadas } from '../sello-observado';
import { TableroProspectos, type ColumnaTablero } from './tablero';
import { FormaProspecto, FormaInvitarVendedor, BotonRepartir } from './formas';
import {
  accionMover, accionAsignar, accionNota, accionRedactar,
  accionCrearProspecto, accionInvitar, accionRepartir,
} from './acciones';
import './tablero.css';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import { NotaVacia } from '../nota-vacia';
import { leerONull } from '@/lib/observability/leer_o_null';

const RUTA = '/admin/vendedores';

/** Tarjetas que se pintan por columna. El censo trae ~800 empresas: pintar cientos de tarjetas por columna cuelga el tablero, así que se
 *  recorta y el recorte SE DICE ("y N más — filtra para verlos"). */
const TOPE_COLUMNA = 30;

/** Resiliencia por sección, mismo helper que los dashboards: una consulta caída deja `null` y su tarjeta lo dice, jamás un cero con cara de dato. */
async function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); } catch { return null; }
}

/** R9c: las lecturas las pide cada bloque dentro de su <Suspense>; `cache()` las comparte entre bloques de una misma petición, así que no
 *  se lee nada dos veces ni se suma ninguna lectura nueva. */
const cargarVendedores = cache(() => safe<VendedorRow[]>(() => listarVendedores()));
/** w15/perf (punto 5): antes `listarProspectos()` bajaba las ~33 mil filas con `notas` (15 s) para contar y quedarse con 30 por columna. Ahora los
 *  totales y los filtros salen del índice ligero y `notas` solo de las tarjetas que se pintan. Los tres bloques comparten UNA lectura
 *  (los totales no dependen del filtro; solo las columnas). */
const cargarPipeline = cache((vendedor: string | undefined, q: string | undefined) =>
  safe<PipelineVendedores>(() => getPipelineVendedores({ vendedor, q }, TOPE_COLUMNA)));
const cargarCorridas = cache(() => safe<CorridaRegistrada[]>(() => ultimasCorridasNegocio('ventas', 5)));

/**
 * VENTAS › VENDEDORES — el contenido completo de /admin/vendedores, SIN el gate. Vive en su propio archivo, exportado, por la razón #2 de
 * `dashboard/inicio-contenido.tsx`: la página llama `requireSuperadmin()` y un preview headless sin sesión no puede montarla; este
 * componente sí, y es el REAL (una copia verificaría la copia).
 *
 * La AUTORIZACIÓN no se relaja con la extracción: el gate de pantalla sigue en admin/layout.tsx + page.tsx, y cada server action de aquí
 * re-gatea superadmin por sesión y MFA en `acciones.ts`: montar el componente no regala ninguna escritura.
 */
export async function ConsolaVendedores({ sp, tx = T_SISTEMA_ES }: { nombre?: string | null; sp: { vendedor?: string; q?: string }; tx?: TSistema }) {
  return (
    <EsqueletoTablaMaestra
      titulo={tx('vendedores.vendedores')} apoyo={await fraseVendedores(sp, tx)}
      filtros={<div className="ven-filtros"><Suspense fallback={null}><BloqueFiltros sp={sp} /></Suspense></div>}
    >
      <Suspense fallback={<EsqCifrasV2 n={5} />}><BloqueKpis sp={sp} /></Suspense>
      <FilaTarjetas variante="6-6" className="adm-fila-alto-contenido">
        <Suspense fallback={<EsqTarjetaV2 alto={240} />}><BloqueEmbudo sp={sp} /></Suspense>
        {/* Las dos tarjetas de la derecha miden lo que dice su contenido y juntas llenan el alto del embudo: sin 140 px de aire. */}
        <div className="adm-pila">
        <Tarjeta titulo={tx('vendedores_consola_vendedores.agente_asignador')} className="ven-asignador">
          <p className="ven-tarjeta__tenue">{tx('vendedores_consola_vendedores.reparte_los_prospectos_sin_vendedor_en')}</p>
          <BotonRepartir accion={accionRepartir} />
          <Suspense fallback={<EsqTarjetaV2 alto={60} plana />}><BloqueCorridas /></Suspense>
        </Tarjeta>
        <Suspense fallback={<EsqTarjetaV2 alto={120} />}><BloqueComisiones /></Suspense>
        </div>
      </FilaTarjetas>
      <Suspense fallback={<EsqTarjetaV2 alto={320} />}><BloqueTablero sp={sp} /></Suspense>
      <Suspense fallback={<EsqTablaV2 filas={4} />}><BloqueDesempeno /></Suspense>
      <Suspense fallback={<EsqTarjetaV2 alto={160} />}><BloqueAltas /></Suspense>
    </EsqueletoTablaMaestra>
  );
}

/** La frase de la página con la cifra real del equipo y del pipeline (de las mismas lecturas que usan los bloques: `cache()` no relee). */
async function fraseVendedores(sp: { vendedor?: string; q?: string }, tx: TSistema): Promise<string> {
  const { t, idioma } = await getT('admin_sistema');
  const { vendedores, prospectos, vivos, vivosSinVendedor } = await derivarPipeline(sp);
  if (vendedores === null || prospectos === null) return tx('vendedores_consola_vendedores.el_pipeline_del_censo_el_equipo');
  return t(vendedores.length === 1 ? 'ven17.frase_uno' : 'ven17.frase', { n: numero(vendedores.length, idioma), vivos: numero(vivos, idioma), sin: numero(vivosSinVendedor, idioma) });
}

// ── Comisiones: las cifras reales del libro de comisiones del Back-office ─────

/** Lo devengado y lo por pagar del mes, del mismo cálculo que /admin/back-office/comisiones (que es donde se autoriza y se paga). Sin
 *  lectura, se dice; con las tablas ausentes, también. Nunca un cero que parezca medición. */
async function BloqueComisiones() {
  const { t: tx, idioma } = await getT('admin_sistema');
  const periodo = periodoMesActualMx(hoyMx());
  const [vendedores, movs, pagos] = await Promise.all([
    leerONull('vendedores.consola.vendedores', leerVendedoresBasico()), leerONull('vendedores.consola.movimientos', leerMovimientosComision()), leerONull('vendedores.consola.pagos', leerPagosVendedor()),
  ]);
  const titulo = tx('ven17.comisiones_titulo', { mes: etiquetaMes(periodo, idioma) });
  const enlace = <Link href="/admin/back-office/comisiones" className={clasesBoton('secondary', 'sm')}>{tx('ven17.ver_comisiones')}</Link>;
  if (vendedores === null || movs === null || pagos === null || [vendedores, movs, pagos].some((l) => l.estado === 'error')) {
    return <Tarjeta titulo={titulo} acciones={enlace} contenida><p className="adm-vacio-linea">{tx('ven17.comisiones_sin_lectura')}</p></Tarjeta>;
  }
  if (vendedores.estado !== 'ok' || movs.estado !== 'ok' || pagos.estado !== 'ok') {
    return <Tarjeta titulo={titulo} acciones={enlace} contenida><p className="adm-vacio-linea">{tx('ven17.comisiones_sin_tablas')}</p></Tarjeta>;
  }
  const filas = resumenPorVendedor(vendedores.dato.map((v) => ({ id: v.id, nombre: v.nombre })), movs.dato, pagos.dato, periodo);
  const devengado = filas.reduce((s, f) => s + f.devengadoCent, 0);
  const porPagar = filas.reduce((s, f) => s + f.saldo.porPagarCent, 0);
  const regla = reglaComision();
  return (
    <Tarjeta titulo={titulo} acciones={enlace} contenida>
      <dl className="ven-comis">
        <div><dt>{tx('ven17.devengado')}</dt><dd>{mxn(devengado / 100)}</dd></div>
        <div><dt>{tx('ven17.por_pagar')}</dt><dd>{mxn(porPagar / 100)}</dd></div>
      </dl>
      <p className="ven-tarjeta__tenue ven-tarjeta__tenue--fino">{`${regla.primerMes} · ${regla.recurrente}`}</p>
    </Tarjeta>
  );
}

// ── Bloques con su propia lectura y su propio <Suspense> (R9c) ───────────────

/** Los datos derivados del pipeline, una sola vez por bloque que los necesite (solo si las lecturas llegaron). */
async function derivarPipeline(sp: { vendedor?: string; q?: string }) {
  const [vendedores, pipeline] = await Promise.all([cargarVendedores(), cargarPipeline(sp.vendedor, sp.q)]);
  const nombresVendedor = new Map((vendedores ?? []).map((v) => [v.id, v.nombre ?? v.email]));
  const opcionesVendedor = (vendedores ?? []).map((v) => ({ id: v.id, nombre: v.nombre ?? v.email }));
  const hayFiltro = Boolean(sp.vendedor || sp.q);
  const totales = pipeline?.totales ?? null;
  const columnas: ColumnaTablero[] | null = pipeline === null ? null : pipeline.columnas.map((c) => ({
    estado: c.estado,
    rotulo: c.rotulo,
    total: c.total,
    tarjetas: c.tarjetas.map((p) => ({
      id: p.id,
      empresa: p.empresa,
      vacante: p.vacante,
      ciudad: p.ciudad,
      notas: p.notas,
      estado: p.estado,
      vendedorId: p.vendedorId,
      vendedorNombre: p.vendedorId ? nombresVendedor.get(p.vendedorId) ?? null : null,
    })),
  }));
  const vivos = totales === null ? 0 : ESTADOS_VIVOS.reduce((s, e) => s + totales[e], 0);
  return {
    vendedores, prospectos: pipeline, opcionesVendedor, hayFiltro, columnas, totales: totales ?? undefined,
    vivos, vivosSinVendedor: pipeline?.vivosSinVendedor ?? 0, totalProspectos: pipeline?.totalProspectos ?? 0,
  };
}

async function BloqueKpis({ sp }: { sp: { vendedor?: string; q?: string } }) {
  const { t: tx } = await getT('admin_sistema');
  const { prospectos, totales, vivos, vivosSinVendedor, totalProspectos } = await derivarPipeline(sp);
  // Solo si el pipeline se pudo LEER: unos ceros sobre una base caída afirmarían «no hay prospectos» estando ciegos.
  if (prospectos === null) {
    return (
      <AvisoCompacto tono="error"
        resumen={tx('vendedores_consola_vendedores.no_se_pudo_leer_el_pipeline')} />
    );
  }
  return (
    <TiraCifras etiqueta={tx('vendedores_consola_vendedores.pipeline_de_ventas')} items={observadas(uniformes([
      { etiqueta: tx('vendedores_consola_vendedores.prospectos_en_el_pipeline'), valor: totalProspectos, formato: 'entero' },
      { etiqueta: tx('vendedores_consola_vendedores.con_seguimiento'), valor: vivos, formato: 'entero' },
      { etiqueta: tx('vendedores_consola_vendedores.ganados'), valor: totales?.won ?? 0, formato: 'entero' },
      { etiqueta: tx('vendedores_consola_vendedores.vivos_sin_vendedor'), valor: vivosSinVendedor, formato: 'entero' },
    ]), tx('a1r4.observado'))} />
  );
}

/** El embudo de la ruta principal (ver `embudo-ventas.ts`: cada etapa cuenta a quien está en ella o más adelante). Sin la lectura: lo dice, no pinta ceros. */
async function BloqueEmbudo({ sp }: { sp: { vendedor?: string; q?: string } }) {
  const [{ prospectos, totales }, { t, idioma }] = await Promise.all([derivarPipeline(sp), getT('graficas')]);
  const titulo = t('ventas.embudo.titulo');
  if (prospectos === null) return <Tarjeta titulo={titulo} estado="error" mensaje={t('ventas.embudo.error')} reintentar elevar entra="tarjeta" />;
  if (!totales) return <Tarjeta titulo={titulo} estado="error" mensaje={t('ventas.embudo.error')} reintentar elevar entra="tarjeta" />;
  const { etapas, fuera, enRuta } = embudoDeVentas(totales);
  if (enRuta === 0) return <Tarjeta titulo={titulo} elevar entra="tarjeta" contenida><NotaVacia titulo={t('ventas.embudo.vacio')} /></Tarjeta>;
  // Embudo compacto (Rovaq «Análisis»): una fila por etapa con barra de 6 px, la cifra exacta y su parte de la primera etapa en píldora.
  const base = etapas.find((e) => e.valor !== null && e.valor > 0)?.valor ?? null;
  const items = etapas.map((e) => ({
    clave: e.etiqueta, etiqueta: e.etiqueta, valor: e.valor,
    texto: e.valor === null ? '—' : base ? `${numero(e.valor, idioma)} · ${porcentaje((e.valor / base) * 100, 0)}` : numero(e.valor, idioma),
  }));
  return (
    <Tarjeta titulo={titulo} elevar entra="tarjeta">
      <BarList items={items} etiqueta={t('ventas.embudo.etiqueta')} matiz={1} />
      <p className="ven-tarjeta__tenue ven-tarjeta__tenue--fino">{t('ventas.embudo.nota', { enRuta: numero(enRuta, idioma), fuera: numero(fuera, idioma) })}</p>
    </Tarjeta>
  );
}

const TONO_CORRIDA: Record<string, TonoEstado> = { ok: 'ok', parcial: 'warn', fallo: 'bad' };

async function BloqueCorridas() {
  const { t: tx, idioma } = await getT('admin_sistema');
  const corridas = await cargarCorridas();
  return (
    <div>
      <h3 className="ven-tarjeta__empresa">{tx('vendedores_consola_vendedores.ultimas_corridas')}</h3>
      {corridas === null ? (
        <p className="ven-tarjeta__tenue">{tx('vendedores_consola_vendedores.no_se_pudo_leer_la_bitacora')}</p>
      ) : corridas.length === 0 ? (
        <p className="ven-tarjeta__tenue">{tx('vendedores_consola_vendedores.el_asignador_aun_no_corre_su')}</p>
      ) : (
        <ul className="ven-corridas">
          {corridas.map((c) => (
            <li key={c.id}>
              <StatusChip tono={TONO_CORRIDA[c.estado] ?? 'neutral'}>{c.estado}</StatusChip>
              <span className="ven-corridas__fecha">{fechaHoraMx(c.inicio, idioma)}</span>
              <span>{c.tareasHechas !== null && c.tareasTotal !== null ? `${c.tareasHechas}/${c.tareasTotal}` : '—'}</span>
              <span className="ven-corridas__dur">{duracionLegible(c.duracionMs) ?? ''}</span>
              {c.error && <span className="ven-corridas__error">{c.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** La barra de filtros VA ARRIBA de las cifras (Rovaq TM: cabecera → filtros → tira → tabla). Filtro por GET: los searchParams SON el estado
 *  del filtro, así que el enlace se comparte y el refresh no lo pierde. */
async function BloqueFiltros({ sp }: { sp: { vendedor?: string; q?: string } }) {
  const { t: tx } = await getT('admin_sistema');
  const { opcionesVendedor, hayFiltro } = await derivarPipeline(sp);
  return (
    <BarraFiltros accion={RUTA} buscar etiqueta={tx('vendedores_consola_vendedores.filtrar_el_pipeline')} limpiarHref={RUTA} nActivos={hayFiltro ? 1 : 0}>
      <FiltroOpciones nombre="vendedor" etiqueta={tx('vendedores_consola_vendedores.vendedor')} valor={sp.vendedor ?? ''}
        opciones={[{ valor: '', rotulo: tx('vendedores_consola_vendedores.todos_los_vendedores') }, { valor: 'sin', rotulo: tx('vendedores_consola_vendedores.sin_asignar') }, ...opcionesVendedor.map((v) => ({ valor: v.id, rotulo: v.nombre }))]} />
      <FiltroBusqueda nombre="q" valor={sp.q ?? ''} placeholder={tx('vendedores_consola_vendedores.empresa_vacante_o_ciudad')} etiqueta={tx('vendedores_consola_vendedores.buscar_prospecto')} maxLength={120} />
    </BarraFiltros>
  );
}

async function BloqueTablero({ sp }: { sp: { vendedor?: string; q?: string } }) {
  const { t: tx } = await getT('admin_sistema');
  const { columnas, opcionesVendedor, hayFiltro, totalProspectos } = await derivarPipeline(sp);
  if (columnas === null) {
    return <Tarjeta titulo={tx('vendedores_consola_vendedores.pipeline_de_prospectos')} estado="error" mensaje={tx('vendedores_consola_vendedores.no_se_pudo_leer_el_pipeline_2')} reintentar />;
  }
  return (
    <Tarjeta titulo={tx('vendedores_consola_vendedores.pipeline_de_prospectos')}>
      {totalProspectos === 0 ? (
        <EstadoVacio titulo={tx('vendedores_consola_vendedores.sin_prospectos_todavia')} icono={Building2}>{tx('vendedores_consola_vendedores.agrega_el_primero_en_agregar_prospecto')}</EstadoVacio>
      ) : (
        <TableroProspectos
          columnas={columnas}
          orden={ESTADOS_PROSPECTO.map((e) => e.valor)}
          transiciones={TRANSICIONES_PROSPECTO}
          rotulos={Object.fromEntries(ESTADOS_PROSPECTO.map((e) => [e.valor, e.rotulo]))}
          vendedores={opcionesVendedor}
          mover={accionMover}
          asignar={accionAsignar}
          guardarNota={accionNota}
          redactar={accionRedactar}
          hayFiltro={hayFiltro}
        />
      )}
    </Tarjeta>
  );
}

async function BloqueDesempeno() {
  const { t: tx } = await getT('admin_sistema');
  const vendedores = await cargarVendedores();
  const pct = resolverFormato('porcentaje');
  if (vendedores === null) {
    return <Tarjeta titulo={tx('vendedores_consola_vendedores.desempeno_por_vendedor')} estado="error" mensaje={tx('vendedores_consola_vendedores.no_se_pudo_leer_el_equipo_2')} reintentar />;
  }
  if (vendedores.length === 0) {
    return (
      <Tarjeta titulo={tx('vendedores_consola_vendedores.desempeno_por_vendedor')} contenida>
        <NotaVacia titulo={tx('vendedores_consola_vendedores.sin_vendedores_todavia')}>{tx('vendedores_consola_vendedores.invita_al_primero_mas_abajo_entra')}</NotaVacia>
      </Tarjeta>
    );
  }
  const columnas: ColumnaBase<VendedorRow>[] = [
    { id: 'vendedor', titulo: tx('vendedores_consola_vendedores.vendedor'), principal: true, celda: (v) => v.nombre ?? v.email },
    { id: 'asignados', titulo: tx('vendedores_consola_vendedores.asignados'), alinear: 'der', celda: (v) => v.asignados },
    ...ESTADOS_PROSPECTO.map((e): ColumnaBase<VendedorRow> => ({ id: e.valor, titulo: estadoProspectoTr(e.valor, tx, e.rotulo), alinear: 'der', celda: (v) => v.conteos[e.valor] })),
    // Sin cartera no hay tasa: un «0 %» pintado se leería como «lo intentó y no cerró».
    { id: 'conversion', titulo: tx('vendedores_consola_vendedores.conversion'), alinear: 'der', celda: (v) => (v.tasaConversion === null ? tx('vendedores_consola_vendedores.sin_actividad_todavia') : pct(v.tasaConversion * 100)) },
  ];
  // Cifras REALES de la tabla prospecto.
  return (
    <Tarjeta titulo={tx('vendedores_consola_vendedores.desempeno_por_vendedor')}>
      <TablaBase etiqueta={tx('vendedores_consola_vendedores.prospectos_por_vendedor_y_estado')} columnas={columnas} filas={vendedores} idFila={(v) => v.id} tarjetaMovil className="ven-desempeno" />
    </Tarjeta>
  );
}

async function BloqueAltas() {
  const { t: tx } = await getT('admin_sistema');
  const vendedores = await cargarVendedores();
  const opcionesVendedor = (vendedores ?? []).map((v) => ({ id: v.id, nombre: v.nombre ?? v.email }));
  return (
    <FilaTarjetas variante="6-6" className="adm-fila-alto-contenido">
      <Tarjeta titulo={tx('vendedores_consola_vendedores.agregar_prospecto')}>
        <FormaProspecto accion={accionCrearProspecto} vendedores={opcionesVendedor} />
      </Tarjeta>
      <Tarjeta titulo={tx('vendedores_consola_vendedores.invitar_vendedor')}>
        <p className="ven-tarjeta__tenue">{tx('vendedores_consola_vendedores.cuenta_de_likida_sin_flota_entra')}</p>
        <FormaInvitarVendedor accion={accionInvitar} />
      </Tarjeta>
    </FilaTarjetas>
  );
}
