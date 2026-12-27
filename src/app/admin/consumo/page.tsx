import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { costoIaDesde } from '@/lib/admin/negocio';
import { costoPorMes, recortarSerie } from '@/lib/admin/series_mes';
import { ultimosMeses } from '@/lib/backoffice/periodo';
import { leerONull } from '@/lib/observability/leer_o_null';
import { getConsumoPorAgente } from '@/lib/admin/consumo';
import { getTechosIa } from '@/lib/admin/techo_ia';
import { avisosDeTopeEncendidos, DIAS_SIN_REGISTRO_AVISO, diasSinRegistroIa, leerEstadoCreditoIa, type EstadoCreditoIa } from '@/lib/admin/estado-ia';
import { listarAlertasTopeRecientes, type FilaAlertaTope } from '@/lib/llm/repo';
import { ahoraMs } from '@/lib/saludo';
import { diaEnZona, hoyMx, numero, porcentaje, usd } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { Barras, Dona, Leyenda, Progreso } from '@/app/ui-proto/graficas';
import { Comparacion } from '@/app/ui-proto/visual/graficas-visual';
import { Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { CifraBo } from '../bo/cifra-bo';
import { GraficaMes, Plegado, VacioCorto } from '../bo/por-mes';
import { conParams, csvBo, Descarga, uno, type ParamsPagina, type TBo } from '../bo/piezas-bo';
import { TechosPorFlota } from './techos';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

// ═══════════════════════════════════════════════════════════════════════════
// /admin/consumo — CUÁNTO CUESTA LA IA Y SI SE VA A PASAR DEL TOPE. Dos gastos que no se traslapan y se dicen aparte: el del producto
// (`llm_costo`, cada llamada de cada flota) y el de los agentes de Likida (`agente_corrida`). Cada lectura cae por su lado: una suma a la
// que le falta una parte es «sin dato», nunca un total a medias. Arriba, lo que detiene TODA la IA: el crédito del proveedor y los topes.
// ═══════════════════════════════════════════════════════════════════════════

type Ta = TrDe<'admin_dinero'>;
const RUTA = '/admin/consumo';
const DIAS = 30;
/** Cuántos días hacia atrás se listan los avisos de tope. */
const DIAS_AVISOS_TOPE = 7;

/** Nombre legible de un agente: el de su definición, o su id pasado a palabras («analista_metricas» → «Analista metricas»). */
const nombreLegible = (nombre: string | null | undefined, id: string): string => {
  const base = nombre && nombre.trim() && nombre !== id ? nombre : id.replace(/_/g, ' ').trim();
  return base.charAt(0).toUpperCase() + base.slice(1);
};

const faseRotulo = (ta: Ta): Record<string, string> => ({
  ocr: ta('consumo.lectura_de_comprobantes'), cuadre: ta('neg5.cn_fase_cuadre'), escalacion: ta('consumo.escalacion'), chat: 'Chat', router: ta('neg5.cn_fase_enrutador'), whatsapp: 'WhatsApp',
});

/** Texto del estado del crédito: qué pasa, qué consecuencia tiene y qué hacer. Sin variables de entorno ni jerga. */
function textoCredito(c: EstadoCreditoIa, ta: Ta): { tono: 'error' | 'warn' | null; titulo: string; texto: string } {
  switch (c.clave) {
    case 'sin_saldo':
      return { tono: 'error', titulo: ta('consumo.credito_de_ia_agotado'), texto: ta('consumo.el_proveedor_rechaza_toda') };
    case 'llave_invalida':
      return { tono: 'error', titulo: ta('consumo.el_proveedor_rechazo_la'), texto: ta('consumo.toda_la_ia_esta') };
    case 'sin_llave':
      return { tono: 'error', titulo: ta('consumo.no_hay_llave_de'), texto: ta('consumo.sin_llave_no_hay') };
    case 'sin_permiso':
      return { tono: 'warn', titulo: ta('consumo.el_proveedor_nego_una'), texto: ta('consumo.puede_ser_un_modelo') };
    case 'inalcanzable':
      return { tono: 'warn', titulo: ta('consumo.no_se_pudo_comprobar'), texto: ta('consumo.el_proveedor_no_contesto') };
    case 'sin_dato':
      return { tono: 'warn', titulo: ta('consumo.no_se_pudo_comprobar'), texto: ta('consumo.la_prueba_de_la') };
    default:
      return { tono: null, titulo: '', texto: '' };
  }
}

const restarDias = (dia: string, n: number): string => {
  const d = new Date(`${dia}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};
const diaCorto = (aaaammdd: string) => { const [y, m, d] = aaaammdd.split('-'); return y && m && d ? `${d}/${m}/${y}` : aaaammdd; };
const suma = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export default async function ConsumoPage({ searchParams }: { searchParams?: Promise<ParamsPagina> } = {}) {
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const { t: ta } = await getT('admin_dinero');
  const { t: tb, idioma } = await getT('admin_bo');
  const { t: tv } = await getT('vis_admin');
  const sp: ParamsPagina = (await searchParams) ?? {};
  const hoy = hoyMx();
  // La serie viene por día UTC: el último día es el UTC de ahora, para no perder lo gastado después de las 18:00 de México.
  const ultimoDia = diaEnZona(new Date(ahoraMs()), 'UTC');
  const dias = Array.from({ length: DIAS }, (_, i) => restarDias(ultimoDia, DIAS - 1 - i));

  const meses = ultimosMeses(`${ultimoDia.slice(0, 7)}-01`, 12);

  const [producto, agentes, credito, avisos, techos, anual] = await Promise.all([
    leerONull('admin.consumo.sin_producto', costoIaDesde(`${dias[0]}T00:00:00.000Z`)),
    leerONull('admin.consumo.sin_consumo_agente', getConsumoPorAgente(ahoraMs())),
    leerEstadoCreditoIa(),
    leerONull('admin.consumo.sin_alertas_tope', listarAlertasTopeRecientes(restarDias(hoy, DIAS_AVISOS_TOPE - 1))),
    leerONull('admin.consumo.sin_techos', getTechosIa()),
    leerONull('admin.consumo.sin_doce_meses', costoIaDesde(`${meses[0]}T00:00:00.000Z`)),
  ]);

  // ── Las cuatro cifras ─────────────────────────────────────────────────────
  const producto30 = producto && suma(producto.porDia.map((d) => d.costoUsd));
  const agentes30 = agentes && suma(agentes.agentes.map((a) => a.gastado30dUsd));
  const total30 = producto30 === null || agentes30 === null ? null : producto30 + agentes30;
  const parte = (v: number | null) => (v === null ? tb('comun.sin_dato') : usd(v));
  const flotasHoy = techos && !techos.gastoIlegible && !techos.truncado ? suma(techos.filas.map((f) => f.usadoHoyUsd ?? 0)) : null;
  const topeHoy = techos && !techos.truncado ? suma(techos.filas.map((f) => f.topeUsd)) : null;
  const agentesHoy = agentes && suma(agentes.agentes.map((a) => a.gastadoHoyUsd));
  const usoTope = flotasHoy === null || !topeHoy ? null : (flotasHoy / topeHoy) * 100;
  const cerca = techos && !techos.gastoIlegible ? techos.filas.filter((f) => (f.pctUsado ?? 0) >= 80).length : null;

  // ── Los avisos: primero lo que tiene caída la IA ──────────────────────────
  const cred = textoCredito(credito, ta);
  const encendidos = avisosDeTopeEncendidos();
  const diasSin = producto ? diasSinRegistroIa(producto.porDia, ultimoDia) : null;
  const lista: AvisoItem[] = [
    ...(cred.tono ? [{ critico: cred.tono === 'error', titulo: cred.titulo, texto: cred.texto }] : []),
    ...(agentes?.insights ?? []).filter((i) => i.tipo === 'problema').map((i) => ({ critico: true, titulo: i.titulo, texto: i.detalle })),
    ...(!encendidos ? [{ critico: false, titulo: ta('consumo.los_avisos_de_tope'), texto: ta('consumo.una_flota_puede_llegar') }] : []),
    ...(diasSin !== null && diasSin >= DIAS_SIN_REGISTRO_AVISO ? [{ critico: false, titulo: ta('consumo.sin_llamadas_de_ia', { diasSin: numero(diasSin) }), texto: ta('consumo.puede_ser_que_no') }] : []),
  ].sort((x, y) => Number(y.critico) - Number(x.critico));

  // ── La tabla: el producto por fase y los agentes de Likida; el modelo solo se registra en el gasto del producto ─────────────
  const modelos = producto ? [...new Set(producto.porFaseModelo.map((f) => f.modelo))].sort() : [];
  const modelo = modelos.includes(uno(sp.modelo)) ? uno(sp.modelo) : '';
  const porFase = new Map<string, number>();
  for (const f of producto?.porFaseModelo ?? []) if (!modelo || f.modelo === modelo) porFase.set(f.fase, (porFase.get(f.fase) ?? 0) + f.costoUsd);
  const filas: FilaCosto[] = [
    ...[...porFase].map(([fase, v]) => ({ clave: `p:${fase}`, nombre: faseRotulo(ta)[fase] ?? nombreLegible(null, fase), de: tb('ia.de_producto'), usd: v, techo: null })),
    ...(modelo ? [] : (agentes?.agentes ?? []).filter((a) => a.corridas30d > 0 || a.gastado30dUsd > 0).map((a) => ({
      clave: `a:${a.agente}`, nombre: nombreLegible(a.nombre, a.agente), de: tb('ia.de_agentes', { n: numero(a.corridas30d), f: numero(a.fallos30d) }), usd: a.gastado30dUsd,
      techo: a.techoDiaUsd === null ? null : tb('ia.techo_hoy', { pct: numero(a.pctTechoHoy ?? 0), tope: usd(a.techoDiaUsd) }),
    }))),
  ].sort((a, b) => b.usd - a.usd);
  // La participación solo existe contra un total completo: si una de las dos lecturas cayó, no se calcula.
  const base = modelo ? suma(filas.map((f) => f.usd)) : total30;

  // La dona: los cinco modelos con más gasto y el resto junto. El desglose sale de la misma lectura de 30 días que la cifra del producto.
  const gastoModelo = new Map<string, number>();
  for (const f of producto?.porFaseModelo ?? []) gastoModelo.set(f.modelo, (gastoModelo.get(f.modelo) ?? 0) + f.costoUsd);
  const ordenados = [...gastoModelo].map(([etiqueta, valor]) => ({ etiqueta, valor })).filter((m) => m.valor > 0).sort((a, b) => b.valor - a.valor);
  const partes = ordenados.length > 6 ? [...ordenados.slice(0, 5), { etiqueta: tb('ia.resto_modelos'), valor: suma(ordenados.slice(5).map((m) => m.valor)) }] : ordenados;
  const totalModelos = suma(partes.map((p) => p.valor));

  const porDia = new Map((producto?.porDia ?? []).map((d) => [d.dia, d.costoUsd]));
  // Los 30 días anteriores salen de la lectura de doce meses; sin ella, o sin gasto en ese tramo, no hay contra qué comparar.
  const desdeAntes = restarDias(dias[0], DIAS);
  const antes30 = anual === null ? null : suma(anual.porDia.filter((d) => d.dia >= desdeAntes && d.dia < dias[0]).map((d) => d.costoUsd));
  const serie = dias.map((d) => porDia.get(d) ?? 0);

  return (
    <>
      <EncabezadoPagina
        titulo={tb('ia.titulo')} sub={tb('ia.sub')}
        acciones={(
          <Descarga archivo={`costo-ia-${hoy}.csv`} contenido={csvBo([ta('consumo.agente'), tb('ia.origen'), 'USD'], filas.map((f) => [f.nombre, f.de, f.usd.toFixed(4)]))}>
            {tb('comun.exportar_csv')}
          </Descarga>
        )}
      />
      <AvisosIa lista={producto === null && agentes === null ? [{ critico: true, titulo: ta('consumo.no_se_pudo_leer') }, ...lista] : lista} ver={tb('ia.ver_avisos')} />

      <FilaKpi>
        <Kpi icono="coins" tono="dark" etiqueta={tb('ia.k_30')} valor={<CifraBo valor={total30} formato="usd" sinDato={tb('comun.sin_dato')} />} sub={tb('ia.k_30_sub', { p: parte(producto30), a: parte(agentes30) })} />
        <Kpi icono="clock" etiqueta={tb('ia.k_hoy')} valor={<CifraBo valor={flotasHoy === null || agentesHoy === null ? null : flotasHoy + agentesHoy} formato="usd" sinDato={tb('comun.sin_dato')} />} sub={tb('ia.k_hoy_sub')} />
        <Kpi icono="sliders" etiqueta={tb('ia.k_tope')} valor={<CifraBo valor={usoTope} formato="pct" sinDato={tb('comun.sin_dato')} />} sub={usoTope === null ? undefined : <><Progreso pct={usoTope} etiqueta={tb('ia.k_tope')} />{tb('ia.k_tope_sub', { n: numero(cerca ?? 0) })}</>} />
        <CreditoKpi c={credito} ta={ta} tb={tb} detalle={cred.titulo} />
      </FilaKpi>

      <Rejilla cols="g21" clase="mt">
        <Tarjeta titulo={tb('ia.diario')}>
          {producto === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} icono="alert" />
            : suma(serie) === 0 ? <Vacio titulo={ta('consumo.sin_llamadas_registradas')} sub={tb('ia.diario_vacio')} icono="coins" />
              : <><Barras valores={serie} etiquetas={dias.map((d) => d.slice(8))} ancho={820} alto={170} hi={DIAS - 1} aria={tb('ia.diario')} formato={(v) => usd(v)} /><p className="muted sm mt">{tb('ia.diario_nota')}</p></>}
          {producto30 !== null && antes30 !== null && antes30 > 0 ? (
            <div className="mt">
              <p className="strong sm">{tv('consumo.compara')}</p>
              <Comparacion actual={{ etiqueta: tv('consumo.actual'), valor: producto30 }} anterior={{ etiqueta: tv('consumo.anterior'), valor: antes30 }} formato={(v) => usd(v)} />
            </div>
          ) : null}
        </Tarjeta>
        <Tarjeta titulo={tb('ia.dona')}>
          {producto === null ? <VacioCorto titulo={tb('comun.no_se_pudo_leer')} icono="alert" />
            : partes.length === 0 ? <VacioCorto titulo={ta('consumo.sin_llamadas_registradas')} icono="coins" /> : (
              <>
                <div className="bo-dona">
                  <Dona partes={partes} formato={usd} centro={usd(totalModelos)} aria={tb('ia.dona')} />
                  <Leyenda partes={partes.map((p) => ({ etiqueta: p.etiqueta, valor: porcentaje((p.valor / totalModelos) * 100, 0) }))} />
                </div>
                <p className="muted sm mt">{tb('ia.dona_nota')}</p>
              </>
            )}
        </Tarjeta>
      </Rejilla>
      <div className="mt">
        <GraficaMes
          titulo={tb('ia.mensual')} formato={(v) => usd(v)} idioma={idioma} t={tb} nota={tb('ia.mensual_nota')}
          puntos={anual && recortarSerie(costoPorMes(anual.porDia, meses), 12, (x) => x.usd > 0).map((x) => ({ periodo: x.periodo, barra: x.usd }))}
        />
      </div>

      {modelos.length > 1 ? (
        <div className="toolbar mt">
          <Chips
            etiqueta={tb('ia.por_modelo')}
            items={[{ href: conParams(RUTA, sp, { modelo: null }), nombre: tb('ia.todos'), activo: !modelo }, ...modelos.map((m) => ({ href: conParams(RUTA, sp, { modelo: m }), nombre: m, activo: m === modelo }))]}
          />
        </div>
      ) : null}
      <Tarjeta titulo={tb('ia.por_agente')} variante="flush" clase="mt">
        <Tabla
          etiqueta={ta('consumo.consumo_por_agente_en')}
          columnas={[{ titulo: ta('consumo.agente') }, { titulo: tb('ia.col_30'), num: true }, { titulo: tb('ia.participacion') }]}
          vacio={{ titulo: ta('consumo.sin_agentes_con_registro'), sub: ta('consumo.aparecen_cuando_un_agente'), icono: 'coins' }}
          filas={filas.map((f) => ({
            clave: f.clave,
            celdas: [
              <span key="n" className="bo-dos"><b>{f.nombre}</b><span className="muted sm">{f.techo ? `${f.de} · ${f.techo}` : f.de}</span></span>,
              usd(f.usd),
              base === null ? <span key="p" className="sd">{tb('comun.sin_dato')}</span> : (
                <span key="p" className="bo-dos"><Progreso pct={base > 0 ? (f.usd / base) * 100 : 0} etiqueta={f.nombre} /><span className="muted sm">{porcentaje(base > 0 ? (f.usd / base) * 100 : 0, 0)}</span></span>
              ),
            ],
          }))}
        />
        {producto === null ? <p className="muted sm bo-pie" role="alert">{tb('ia.sin_producto')}</p> : null}
        {agentes === null ? <p className="muted sm bo-pie" role="alert">{ta('consumo.la_medicion_por_agente_2')}</p> : null}
        {modelo ? <p className="muted sm bo-pie">{tb('ia.modelo_nota')}</p> : null}
      </Tarjeta>

      <AvisosDeTope ta={ta} tb={tb} avisos={avisos} encendidos={encendidos} />
      <TechosPorFlota datos={techos} sp={sp} t={ta} tb={tb} />
    </>
  );
}

interface AvisoItem { critico: boolean; titulo: string; texto?: string }
interface FilaCosto { clave: string; nombre: string; de: string; usd: number; techo: string | null }

/** Los avisos en una sola línea: se lee qué pasa; qué hacer se abre con un toque. */
function AvisosIa({ lista, ver }: { lista: AvisoItem[]; ver: string }) {
  if (lista.length === 0) return null;
  return (
    <div className="card soft mb" role={lista.some((a) => a.critico) ? 'alert' : 'status'}><details className="bo-avisos">
      <summary>{lista.map((a) => <Insignia key={a.titulo} tono={a.critico ? 'critico' : 'alerta'}>{a.titulo}</Insignia>)}<span className="muted sm">{ver}</span></summary>
      <ul className="bo-lista">{lista.filter((a) => a.texto).map((a) => <li key={a.titulo}><b>{a.titulo}</b><span className="muted sm">{a.texto}</span></li>)}</ul>
    </details></div>
  );
}

/** El saldo que reporta el proveedor, o qué se sabe de él: «Con crédito» sin cifra, «IA caída», o «sin dato» si no se pudo comprobar. */
function CreditoKpi({ c, ta, tb, detalle }: { c: EstadoCreditoIa; ta: Ta; tb: TBo; detalle: string }) {
  const etiqueta = ta('consumo.credito_del_proveedor');
  if (c.clave === 'ok') {
    return c.restanteUsd === null
      ? <Kpi icono="wallet" etiqueta={etiqueta} valor={ta('consumo.con_credito')} sub={ta('consumo.el_proveedor_no_reporta')} />
      : <Kpi icono="wallet" etiqueta={etiqueta} valor={<CifraBo valor={c.restanteUsd} formato="usd" sinDato={tb('comun.sin_dato')} />} sub={ta('consumo.saldo_restante_que_reporta')} />;
  }
  const caido = c.clave === 'sin_saldo' || c.clave === 'llave_invalida' || c.clave === 'sin_llave';
  return <Kpi icono="wallet" etiqueta={etiqueta} valor={caido ? ta('consumo.ia_caida') : <span className="sd">{tb('comun.sin_dato')}</span>} sub={detalle} />;
}

function AvisosDeTope({ avisos, encendidos, ta, tb }: { avisos: FilaAlertaTope[] | null; encendidos: boolean; ta: Ta; tb: TBo }) {
  const titulo = ta('consumo.avisos_de_tope_ultimos', { DIAS_AVISOS_TOPE });
  if (avisos === null) return <Plegado titulo={titulo} resumen={<Insignia tono="alerta">{tb('comun.no_se_pudo_leer')}</Insignia>}><VacioCorto titulo={ta('consumo.no_se_pudieron_leer')} icono="alert" /></Plegado>;
  return (
    <Plegado titulo={titulo} resumen={<Insignia tono={avisos.some((a) => a.nivel === 100) ? 'critico' : avisos.length ? 'alerta' : 'gris'}>{tb('ia.avisos_n', { n: numero(avisos.length) })}</Insignia>}>
      {avisos.length === 0 ? <VacioCorto titulo={ta('consumo.ningun_aviso_registrado')} sub={encendidos ? ta('consumo.ninguna_flota_cruzo_el') : ta('consumo.los_avisos_estan_apagados')} icono="bell" /> : (
        <ul className="bo-lista">
          {avisos.map((a) => (
            <li key={`${a.tenantId}-${a.dia}-${a.nivel}`}>
              <span className="row"><b>{a.tenantNombre}</b> <Insignia tono={a.nivel === 100 ? 'critico' : 'alerta'}>{a.nivel} %</Insignia></span>
              <span className="muted sm">{tb('ia.tope_detalle', { dia: diaCorto(a.dia), uso: usd(a.usoUsd), tope: usd(a.topeUsd) })}</span>
            </li>
          ))}
        </ul>
      )}
    </Plegado>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('ia.titulo') };
}
