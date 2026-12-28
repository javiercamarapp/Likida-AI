import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import {
  corridasFiltradas, CORRIDAS_POR_PAGINA, ESTADOS_CORRIDA,
} from '@/lib/admin/corridas-cruzadas';
import { opcionesBitacora } from '@/lib/admin/bitacora';
import { fechaHoraMx, hoyMx, inicioDiaMx, numero, usd4 } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { getCalidadCorridas } from '@/lib/admin/calidad';
import { leerONull } from '@/lib/observability/leer_o_null';
import { BotonEnlace, EncabezadoPagina, FilaKpi, FilaLista, Insignia, Kpi, Lista, Rejilla, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { etiquetaInterruptorTr, etiquetaInterruptor } from '../observabilidad/etiquetas';
import { CifraBo } from '../bo/cifra-bo';
import { FiltrosBo } from '../bo/filtros-bo';
import { PieBo } from '../bo/pie-bo';
import { PestanasBo } from '../bo/piezas-bo';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

const chipTr = (tx: TSistema = T_SISTEMA_ES): Record<string, { tono: TonoInsignia; etiqueta: string }> => ({
  ok: { tono: 'ok', etiqueta: 'OK' },
  parcial: { tono: 'alerta', etiqueta: tx('observabilidad.parcial') },
  fallo: { tono: 'critico', etiqueta: tx('observabilidad.fallo') },
});

function duracion(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 60_000) return `${Math.round(ms / 100) / 10} s`;
  return `${Math.round(ms / 6_000) / 10} min`;
}

interface SearchParams { agente?: string; estado?: string; tenant?: string; p?: string }

/**
 * EL ÍNDICE DE CORRIDAS (`/admin/corridas`): qué hizo cada agente, con filtros en la dirección y total real. Los agentes que NO corrieron y por
 * qué viven en Salud › Estado, que es donde se decide.
 */
export default async function IndiceCorridas({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { t: tx, idioma } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  const { t: tv } = await getT('vis_admin');
  await requireSuperadmin();
  const sp = await searchParams;
  const agente = (sp.agente ?? '').trim();
  const estado = (sp.estado ?? '').trim();
  const tenant = (sp.tenant ?? '').trim();
  const pagina = Math.max(1, Number.parseInt(sp.p ?? '1', 10) || 1);
  const hayFiltro = agente !== '' || estado !== '' || tenant !== '';

  // Cada lectura cae por su lado. Lo de HOY (día de México) sale de su propia consulta: los conteos de la página visible no dicen nada del día.
  // Las últimas con fallo usan la misma lectura con su filtro, y solo en la portada: con un filtro puesto o en otra página ya hay una lista elegida.
  const portada = !hayFiltro && pagina === 1;
  const [resultado, opciones, hoy, conFallo] = await Promise.all([
    leerONull('admin.corridas.sin_lista', () => corridasFiltradas({ agente: agente || undefined, estado: estado || undefined, tenantId: tenant || undefined, pagina })),
    opcionesBitacora(),
    leerONull('admin.corridas.sin_hoy', () => getCalidadCorridas(inicioDiaMx(hoyMx()))),
    portada ? leerONull('admin.corridas.sin_fallidas', () => corridasFiltradas({ estado: 'fallo', pagina: 1 })) : null,
  ]);
  const flotas = opciones.flotas === null ? null : [{ valor: '', rotulo: tx('corridas.todas_las_flotas') }, ...opciones.flotas.map((f) => ({ valor: f.id, rotulo: f.nombre }))];
  const params = { agente: agente || undefined, estado: estado || undefined, tenant: tenant || undefined };
  const agentes = Object.entries(etiquetaInterruptorTr(tx)).filter(([id]) => id.startsWith('agente:')).map(([id, nombre]) => ({ valor: id.slice('agente:'.length), rotulo: nombre }));
  const sinDato = tb('comun.sin_dato');
  const nombreAgente = (id: string) => etiquetaInterruptor(id.includes(':') ? id : `agente:${id}`, tx);
  // Sin poder leer los fallos no se calla: callar se leería como «no hay fallas».
  const fallosSinLeer = portada && conFallo === null;
  const [ultima, ...anteriores] = (conFallo?.corridas ?? []).slice(0, 6);

  return (
    <>
      <EncabezadoPagina
        titulo={tx('corridas.corridas')}
        sub={hoy === null ? tx('f4f.corridas_apoyo') : tx('f4f.corridas_frase_hoy', { n: numero(hoy.total, idioma), fallos: numero(hoy.fallo, idioma) })}
      />
      <PestanasBo grupo="salud" activa="/admin/corridas" t={tb} />
      <FilaKpi columnas={3}>
        <Kpi icono="agent" etiqueta={tx('f4f.corridas_hoy')} valor={<CifraBo valor={hoy?.total} sinDato={sinDato} />} />
        <Kpi icono="alert" etiqueta={tx('f4f.fallidas_hoy')} valor={<CifraBo valor={hoy?.fallo} sinDato={sinDato} />} />
        <Kpi icono="layers" etiqueta={tx('f4f.parciales_hoy')} valor={<CifraBo valor={hoy?.parcial} sinDato={sinDato} />} />
      </FilaKpi>
      {fallosSinLeer ? <p className="muted sm mb">{tv('corridas.fallos_sin_leer')}</p> : null}
      {/* Lo que falló, antes que los renglones «OK»: la última grande con su motivo y las anteriores al lado. */}
      {ultima ? (
        <Rejilla cols={anteriores.length > 0 ? 'g32' : 'g2'} clase="mb bo-arriba">
          <Tarjeta titulo={tv('corridas.ultimas')} accion={<BotonEnlace href="/admin/corridas?estado=fallo" variante="g" tam="sm">{tv('corridas.todas_fallidas')}</BotonEnlace>}>
            <div className="bo-prota">
              <span className="row"><Insignia tono="critico">{chipTr(tx).fallo.etiqueta}</Insignia><span className="muted sm">{fechaHoraMx(ultima.inicio, idioma)} · {ultima.tenantNombre ?? tx('observabilidad.likida_negocio')}</span></span>
              <h2>{nombreAgente(ultima.agente)}</h2>
              <p>{ultima.error ?? tv('corridas.sin_motivo')}</p>
              <BotonEnlace href={`/admin/corridas/${ultima.id}`} variante="p" tam="sm">{tv('corridas.que_paso')}</BotonEnlace>
            </div>
          </Tarjeta>
          {anteriores.length > 0 ? (
            <Tarjeta etiqueta={tv('corridas.ultimas')}>
              <Lista etiqueta={tv('corridas.ultimas')}>
                {anteriores.map((c) => <FilaLista key={c.id} href={`/admin/corridas/${c.id}`} titulo={nombreAgente(c.agente)} sub={`${fechaHoraMx(c.inicio, idioma)}${c.error ? ` · ${c.error}` : ''}`} chevron />)}
              </Lista>
            </Tarjeta>
          ) : null}
        </Rejilla>
      ) : null}
      <FiltrosBo
        base="/admin/corridas" etiqueta={tx('corridas.filtrar_corridas')}
        selectores={[
          { nombre: 'agente', etiqueta: tx('observabilidad.agente'), valor: agente, opciones: [{ valor: '', rotulo: tx('corridas.cualquier_agente') }, ...agentes] },
          { nombre: 'estado', etiqueta: tx('salud_sistema.estado'), valor: estado, opciones: [{ valor: '', rotulo: tx('corridas.cualquier_estado') }, ...ESTADOS_CORRIDA.map((e) => ({ valor: e, rotulo: chipTr(tx)[e].etiqueta }))] },
          ...(flotas ? [{ nombre: 'tenant', etiqueta: tx('observabilidad.flota'), valor: tenant, opciones: flotas }] : []),
        ]}
      />
      <Tarjeta variante="flush" etiqueta={tx('corridas.corridas_de_agentes')}>
        {resultado === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} sub={tx('corridas.no_se_pudieron_leer_las_corridas')} icono="alert" /> : (
          <>
            <Tabla
              etiqueta={tx('corridas.corridas_de_agentes')}
              columnas={[
                { titulo: tx('observabilidad.agente'), movil: 'a' }, { titulo: tx('observabilidad.flota'), movil: 'c' }, { titulo: tx('salud_sistema.estado'), movil: 'b' },
                { titulo: tx('observabilidad.inicio'), movil: 'd' }, { titulo: tx('observabilidad.duracion'), movil: 'no' }, { titulo: tx('corridas.gasto'), num: true, movil: 'no' },
              ]}
              vacio={hayFiltro
                ? { titulo: tx('corridas.ninguna_corrida_coincide'), sub: tx('corridas.ninguna_corrida_coincide_con_el_filtro'), icono: 'filter' }
                : { titulo: tx('corridas.aun_no_hay_corridas'), sub: tx('corridas.cada_corrida_de_un_agente_deja'), icono: 'agent' }}
              filas={resultado.corridas.map((c) => {
                const e = chipTr(tx)[c.estado] ?? { tono: 'gris' as const, etiqueta: c.estado };
                return {
                  clave: c.id, href: `/admin/corridas/${c.id}`,
                  celdas: [
                    // El motivo ya viene REDACTADO para una persona (no un stack): en la lista, no a tres clics.
                    <span key="a" className="bo-dos"><b>{nombreAgente(c.agente)}</b>{c.error ? <span className="muted sm">{c.error}</span> : null}</span>,
                    c.tenantNombre ?? tx('observabilidad.likida_negocio'),
                    <Insignia key="e" tono={e.tono}>{e.etiqueta}</Insignia>,
                    fechaHoraMx(c.inicio, idioma),
                    // Tareas: ambos números o ninguno.
                    <span key="d" className="bo-dos">{duracion(c.duracionMs)}<span className="muted sm">{c.tareasHechas !== null && c.tareasTotal !== null ? tx('corridas.tareas_de_total', { hechas: c.tareasHechas, total: c.tareasTotal }) : tx('corridas.sin_tareas_medidas')}</span></span>,
                    // `usd4`: una corrida cuesta centésimas de centavo y con dos decimales se leería «no gastó». NULL = no se midió.
                    c.costoUsd === null ? <span key="g" title={tx('corridas.esta_corrida_no_midio_su_gasto')}>—</span> : usd4(c.costoUsd),
                  ],
                };
              })}
            />
            <PieBo base="/admin/corridas" params={params} pagina={resultado.pagina} paginas={resultado.paginas} total={resultado.total} tamano={CORRIDAS_POR_PAGINA} t={tb} />
          </>
        )}
      </Tarjeta>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('corridas.corridas') };
}
