import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fechaHoraMx, mxn, numero } from '@/lib/formato';
import { getT, idiomaActual } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { candadoDeEntidad, leerEntidad } from '@/lib/backoffice/entidad';
import { leerVistaCierre, puedeMarcarseListo, type CierreMes, type EstadoComprobacion, type Faltante } from '@/lib/backoffice/cierre';
import { desplazarMes, esPeriodo, etiquetaMes, mesDeMx } from '@/lib/backoffice/periodo';
import { SelectorMes } from '../selector-mes';
import { AREAS, ENLACES_AREA, leerTablero, type AreaId, type EstadoArea } from '@/lib/backoffice/tablero';
import { leerONull } from '@/lib/observability/leer_o_null';
import { BarrasH } from '@/app/ui-proto/graficas';
import { EncabezadoPagina, FilaKpi, FilaLista, Insignia, Kpi, Lista, Rejilla, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Recorrido, type Hito } from '@/app/ui-proto/visual/graficas-visual';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { CifraBo } from '../../bo/cifra-bo';
import { csvBo, Descarga, PestanasBo } from '../../bo/piezas-bo';
import { FormasCierre } from './forma-cierre';
import { AYUDA_COMPROBACION, ROTULO_COMPROBACION, ROTULO_ESTADO_CIERRE, ROTULO_ESTADO_COMPROBACION, ROTULO_FALTANTE } from './rotulos';
import '../../bo/bo.css';

export const dynamic = 'force-dynamic';

type Tr = TrDe<'admin_backoffice'>;

type Clave = Parameters<Tr>[0];
const TONO_COMPROBACION: Record<EstadoComprobacion, TonoInsignia> = { ok: 'ok', falla: 'critico', no_evaluable: 'alerta', aviso: 'alerta' };
const TITULO_AREA: Record<AreaId, Clave> = {
  facturacion: 'portada.area_facturacion', contabilidad: 'portada.area_contabilidad', gastos: 'portada.area_gastos', comisiones: 'portada.area_comisiones',
  nomina: 'portada.area_nomina', legal: 'portada.area_legal', compliance: 'portada.area_compliance', reporting: 'portada.area_reporting',
};
const ESTADO_AREA: Record<EstadoArea, { clave: Clave; tono: TonoInsignia }> = {
  operativa: { clave: 'portada.estado_operativa', tono: 'ok' }, bloqueada_entidad: { clave: 'portada.estado_bloqueada', tono: 'alerta' },
  no_disponible: { clave: 'portada.estado_no_disponible', tono: 'gris' }, error: { clave: 'portada.estado_error', tono: 'critico' }, compra: { clave: 'portada.estado_compra', tono: 'gris' },
};

const ICONO_CIFRA: readonly NombreIcono[] = ['coins', 'brain', 'receipt', 'chartbar'];

interface CifraCierre { etiqueta: string; cent: number | null; sub: string }

/** Las cuatro cifras del mes. Una que no se pudo armar dice QUÉ falta, no «0». */
function cifrasDelCierre(c: CierreMes, t: Tr, cobradas: string): CifraCierre[] {
  const falta = (relevantes: readonly Faltante[]) => {
    const f = c.faltantes.find((x) => relevantes.includes(x));
    return f ? t('cierre.falta', { que: t(ROTULO_FALTANTE[f]) }) : t('bo.no_disponible');
  };
  return [
    {
      etiqueta: t('cierre.c_ingresos'), cent: c.ingresosCobradosCent,
      sub: c.ingresosCobradosCent === null ? falta(['facturas', 'facturas_truncadas', 'desglose_iva']) : c.ivaTrasladadoCent === null ? cobradas : `${cobradas} · ${t('cierre.c_iva')}: ${mxn(c.ivaTrasladadoCent / 100)}`,
    },
    { etiqueta: t('cierre.c_cogs'), cent: c.cogsIaCent, sub: c.cogsIaCent === null ? falta(['costo_ia', 'tipo_cambio']) : c.tipoCambio === null ? '' : t('cierre.cogs_nota', { tc: String(c.tipoCambio) }) },
    { etiqueta: t('cierre.c_gastos'), cent: c.gastosCent, sub: c.gastosCent === null ? falta(['gastos']) : '' },
    { etiqueta: t('cierre.c_neto_cifra'), cent: c.netoCent, sub: c.netoCent === null ? t('cierre.neto_falta', { faltantes: c.faltantes.map((f) => t(ROTULO_FALTANTE[f])).join(', ') || t('bo.no_disponible') }) : t('cierre.neto_nota') },
  ];
}

function Aviso({ tono, titulo, children }: { tono: TonoInsignia; titulo: string; children: string }) {
  return <div className="card soft mb" role={tono === 'critico' ? 'alert' : 'status'}><div className="card-b"><Insignia tono={tono}>{titulo}</Insignia> <span className="muted">{children}</span></div></div>;
}

export default async function CierrePage({ searchParams }: { searchParams?: Promise<{ mes?: string }> }) {
  const { t, tp } = await getT('admin_backoffice');
  const { t: tb } = await getT('admin_bo');
  const { t: tv } = await getT('vis_admin');
  // La puerta de la PÁGINA, no solo la del layout (lo que se lee aquí cruza todas las flotas con service role).
  await requireSuperadmin();
  const idioma = (await idiomaActual()) === 'en' ? 'en' : 'es';
  const sp = (await searchParams) ?? {};
  const mesEnCurso = mesDeMx();
  const porDefecto = desplazarMes(mesEnCurso, -1);
  const periodo = esPeriodo(sp.mes) && sp.mes <= mesEnCurso ? sp.mes : porDefecto;
  const mesTerminado = periodo < mesEnCurso;

  const [vista, entidad, tablero] = await Promise.all([leerVistaCierre(periodo), leerEntidad(), leerONull('admin.cierre.tablero', leerTablero)]);
  const candado = candadoDeEntidad(entidad);
  const c = vista.cierre;
  const guardado = vista.guardado.estado === 'ok' ? vista.guardado.dato : null;
  const estado = guardado?.estado ?? null;
  const tablaDisponible = vista.guardado.estado !== 'no_disponible';
  const puedeListo = puedeMarcarseListo(vista.comprobaciones);

  const cifras = cifrasDelCierre(c, t, tp('cierre.cobrado_nota', c.nCobradas ?? 0));

  // ── Avisos (a lo más dos): el estado del mes y el candado de la entidad ──
  const avisoMes = vista.guardado.estado === 'error'
    ? <Aviso tono="critico" titulo={t('cierre.aviso_no_leido')}>{t('cierre.aviso_no_leido_texto')}</Aviso>
    : vista.origen === 'cerrado'
      ? <Aviso tono="ok" titulo={t('cierre.aviso_cerrado')}>{t('cierre.aviso_cerrado_texto', { cuando: fechaHoraMx(guardado?.cerradoEn, idioma) })}</Aviso>
      : !mesTerminado
        ? <Aviso tono="gris" titulo={t('cierre.aviso_en_curso')}>{t('cierre.aviso_en_curso_texto')}</Aviso>
        : !tablaDisponible
          ? <Aviso tono="alerta" titulo={t('cierre.aviso_sin_tabla')}>{t('cierre.aviso_sin_tabla_texto')}</Aviso>
          : null; // sin borrador lo dice la frase de arriba, con la acción
  const avisoEntidad = candado === 'sin_rfc'
    ? <Aviso tono="gris" titulo={t('cierre.aviso_no_fiscal')}>{t('cierre.aviso_no_fiscal_texto')}</Aviso>
    : null;

  // Las paradas del cierre, con el MISMO estado y las mismas comprobaciones de abajo. La primera sin hacer es la de ahora.
  const conBloqueo = vista.comprobaciones.some((x) => x.bloqueante && x.estado === 'falla');
  const paradas = [
    { etiqueta: tv('cierre.mes'), detalle: mesTerminado ? tv('cierre.terminado') : tv('cierre.en_curso'), lista: mesTerminado },
    { etiqueta: tv('cierre.borrador'), detalle: estado === null ? tv('cierre.falta') : tv('cierre.guardado'), lista: estado !== null },
    { etiqueta: t('cierre.comprobaciones'), detalle: puedeListo ? tv('cierre.pasan') : conBloqueo ? tv('cierre.fallan') : tv('cierre.sin_evaluar'), lista: puedeListo, alerta: conBloqueo },
    { etiqueta: t(ROTULO_ESTADO_CIERRE.listo), detalle: estado === 'listo' || estado === 'cerrado' ? tv('cierre.hecho') : tv('cierre.falta'), lista: estado === 'listo' || estado === 'cerrado' },
    { etiqueta: t(ROTULO_ESTADO_CIERRE.cerrado), detalle: estado === 'cerrado' ? tv('cierre.hecho') : tv('cierre.falta'), lista: estado === 'cerrado' },
  ];
  const actual = paradas.findIndex((p) => !p.lista);
  const hitos: Hito[] = paradas.map((p, i) => ({ etiqueta: p.etiqueta, detalle: p.detalle, estado: p.alerta ? 'alerta' : p.lista ? 'hecho' : i === actual ? 'ahora' : 'falta' }));

  const comisionesNetas = c.comisionesDevengadasCent === null || c.clawbackCent === null ? null : c.comisionesDevengadasCent - c.clawbackCent;
  const puente: Array<[string, number | null]> = [
    [t('cierre.c_ingresos'), c.ingresosCobradosCent], [t('cierre.c_cogs'), c.cogsIaCent], [t('cierre.c_gastos'), c.gastosCent],
    [t('cierre.c_comisiones'), comisionesNetas], [t('cierre.c_neto_cifra'), c.netoCent],
  ];
  const margenes = c.margenes;
  const dinero = (v: number | null): string => (v === null ? '—' : mxn(v / 100, idioma));
  const estadoChip: { tono: TonoInsignia; texto: string } = estado === null
    ? { tono: 'gris', texto: t('cierre.estado_sin_borrador') }
    : { tono: estado === 'cerrado' ? 'ok' : estado === 'listo' ? 'alerta' : 'gris', texto: t(ROTULO_ESTADO_CIERRE[estado]) };
  const pesosCsv = (v: number | null) => (v === null ? '' : v / 100);
  const csv = csvBo([tb('rep.csv_seccion'), tb('rep.csv_concepto'), t('cierre.col_estado'), t('cierre.col_via_a'), t('cierre.col_via_b'), t('cierre.col_diferencia')], [
    ...puente.map(([n, v]) => [t('cierre.g_puente'), n, '', pesosCsv(v), '', '']),
    ...vista.comprobaciones.map((x) => [t('cierre.comprobaciones'), t(ROTULO_COMPROBACION[x.clave]), t(ROTULO_ESTADO_COMPROBACION[x.estado]), pesosCsv(x.aCent), pesosCsv(x.bCent), pesosCsv(x.diffCent)]),
    ...(margenes ?? []).map((m) => [t('cierre.g_margen'), m.nombre ?? m.tenantId.slice(0, 8), '', pesosCsv(m.margenCent), '', '']),
  ]);

  // La frase de hoy: el estado del mes y su neto. Mes terminado sin borrador: una línea con la acción. Sin estado legible: la general.
  const mes = etiquetaMes(periodo, idioma);
  const apoyo = vista.guardado.estado === 'error' ? t('cierre.apoyo')
    : mesTerminado && tablaDisponible && estado === null ? t('din4f.ci_vacio', { mes })
      : c.netoCent === null ? t('din4f.ci_frase_sin_neto', { mes, estado: estadoChip.texto.toLowerCase() })
        : t('din4f.ci_frase', { mes, estado: estadoChip.texto.toLowerCase(), neto: mxn(c.netoCent / 100, idioma) });

  return (
    <>
      <EncabezadoPagina
        titulo={tb('rep.titulo')} sub={apoyo}
        acciones={(
          <>
            <SelectorMes t={t} base="/admin/back-office/cierre" param="mes" periodo={periodo} tope={mesEnCurso} completo />
            <Descarga archivo={`cierre-${periodo.slice(0, 7)}.csv`} contenido={csv}>{tb('comun.exportar_csv')}</Descarga>
          </>
        )}
      />
      <PestanasBo grupo="reportes" activa="/admin/back-office/cierre" t={tb} />
      {avisoMes}{avisoEntidad}

      <FilaKpi>
        {cifras.map((k, i) => (
          <Kpi key={k.etiqueta} icono={ICONO_CIFRA[i]} tono={i === 0 ? 'dark' : undefined} etiqueta={k.etiqueta} valor={<CifraBo valor={k.cent === null ? null : k.cent / 100} formato="money" sinDato={tb('comun.sin_dato')} />} sub={k.sub || undefined} />
        ))}
      </FilaKpi>

      {/* Sin el estado del mes a la mano no hay recorrido que afirmar: los avisos de arriba ya lo dicen. */}
      {vista.guardado.estado === 'ok' ? <Tarjeta titulo={tv('cierre.recorrido')} clase="mt"><Recorrido hitos={hitos} aria={tv('cierre.recorrido')} /></Tarjeta> : null}

      <Rejilla cols="g21" clase="mt">
        <Tarjeta titulo={t('cierre.comprobaciones')} variante="flush" accion={<Insignia tono="gris">{vista.origen === 'cerrado' ? t('cierre.corrida_guardada') : t('cierre.corrida_ahora')}</Insignia>}>
          <Tabla
            etiqueta={t('cierre.comprobaciones')}
            columnas={[
              { titulo: t('cierre.col_comprobacion') }, { titulo: t('cierre.col_estado') }, { titulo: t('cierre.col_via_a'), num: true }, { titulo: t('cierre.col_via_b'), num: true },
              { titulo: t('cierre.col_diferencia'), num: true }, { titulo: t('cierre.col_filas'), num: true },
            ]}
            vacio={{ titulo: t('bo.no_disponible'), icono: 'check' }}
            filas={vista.comprobaciones.map((x) => ({
              clave: x.clave,
              celdas: [
                <span key="n" className="bo-dos"><b>{t(ROTULO_COMPROBACION[x.clave])}</b><span className="muted sm">{t(AYUDA_COMPROBACION[x.clave])}</span></span>,
                <span key="e" className="bo-dos"><Insignia tono={TONO_COMPROBACION[x.estado]}>{t(ROTULO_ESTADO_COMPROBACION[x.estado])}</Insignia><span className="muted sm">{x.bloqueante ? t('cierre.tipo_bloqueante') : t('cierre.tipo_informativa')}</span></span>,
                dinero(x.aCent), dinero(x.bCent), <b key="d">{dinero(x.diffCent)}</b>, x.n === null ? '—' : numero(x.n, idioma),
              ],
            }))}
          />
          <p className="muted sm bo-pie">{t('cierre.comprobaciones_regla')}</p>
        </Tarjeta>
        <Tarjeta titulo={t('cierre.acciones', { mes })} accion={<Insignia tono={estadoChip.tono}>{estadoChip.texto}</Insignia>}>
          <FormasCierre t={t} periodo={periodo} estado={estado} tablaDisponible={tablaDisponible} mesTerminado={mesTerminado} puedeListo={puedeListo} tipoCambio={guardado?.tipoCambio ?? c.tipoCambio} />
        </Tarjeta>
      </Rejilla>

      <Rejilla cols="g2" clase="mt">
        <Tarjeta titulo={t('cierre.g_puente')}>
          <dl className="kv">{puente.map(([n, v]) => [<dt key={`${n}n`}>{n}</dt>, <dd key={`${n}v`}>{v === null ? <span className="sd">{tb('comun.sin_dato')}</span> : dinero(v)}</dd>])}</dl>
        </Tarjeta>
        <Tarjeta titulo={t('cierre.g_margen')}>
          {margenes === null ? <Vacio titulo={t('bo.no_disponible')} icono="chartbar" />
            : margenes.length === 0 ? <Vacio titulo={t('cierre.g_margen_vacio')} sub={t('cierre.g_margen_vacio_detalle')} icono="chartbar" /> : (
              <>
                <BarrasH formato={(v) => mxn(v, idioma)} filas={margenes.flatMap((m) => (m.margenCent === null ? [] : [{ etiqueta: m.nombre ?? m.tenantId.slice(0, 8), valor: m.margenCent / 100 }]))} />
                {margenes.some((m) => m.margenCent === null) ? <p className="muted sm mt">{margenes.filter((m) => m.margenCent === null).map((m) => m.nombre ?? m.tenantId.slice(0, 8)).join(', ')}: {t('cierre.g_margen_sin_dato')}</p> : null}
              </>
            )}
        </Tarjeta>
      </Rejilla>

      <Tarjeta titulo={t('portada.areas')} clase="mt">
        {tablero === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} icono="alert" /> : (
          <Lista>
            {AREAS.map((id) => {
              const e = ESTADO_AREA[tablero.estados[id]];
              return <FilaLista key={id} href={ENLACES_AREA[id]} titulo={t(TITULO_AREA[id])} fin={<Insignia tono={e.tono}>{t(e.clave)}</Insignia>} chevron />;
            })}
          </Lista>
        )}
      </Tarjeta>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: t('cierre.metadata') };
}
