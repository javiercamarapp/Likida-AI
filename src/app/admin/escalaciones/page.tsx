import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { urlCasoExamen } from '@/lib/admin/casos-regresion';
import { getBandejaEscalaciones, conteoDeFuente, type FuenteEscalacion } from '@/lib/admin/escalaciones';
import { leerResumenBandeja } from '@/lib/admin/cola-aprobacion';
import { fechaHoraMx, fechaMx, numero } from '@/lib/formato';
import { nombreFuenteTr } from '@/lib/i18n/rotulos_tr';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { ahoraMs } from '@/lib/saludo';
import { BotonEnlace, Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import { CifraBo } from '../bo/cifra-bo';
import { conParams, PestanasBo, uno, type ParamsPagina } from '../bo/piezas-bo';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

const BASE = '/admin/escalaciones';

/** «hace 3 h» / «hace 2 d» contra el MISMO reloj con el que se calculó el plazo de los tickets. */
function edadDe(desdeIso: string, ahora: number, td: TrDe<'admin_dinero'>): string {
  const horas = (ahora - new Date(desdeIso).getTime()) / 3_600_000;
  if (Number.isNaN(horas)) return '—';
  if (horas < 1) return td('neg5.hace_menos_1h');
  if (horas < 48) return td('neg5.hace_horas', { n: Math.floor(horas) });
  return td('neg5.hace_dias', { n: Math.floor(horas / 24) });
}

const FUENTES: FuenteEscalacion[] = ['arco', 'corridas', 'talachas', 'facturas_proveedor', 'tickets', 'liquidaciones'];

/** Cuántas se listan de una vez. Las cifras de arriba son de toda la cola: lo acotado es la tabla, y se dice. */
const TOPE_COLA = 50;

/**
 * Bandeja · Escalaciones: UNA lista con todo lo que hoy espera a una persona, lo más vencido primero. Son las seis lecturas de
 * `lib/admin/escalaciones.ts` (las mismas de la campana). Los errores van POR FUENTE: la que no se pudo leer lo dice y la lista sigue con
 * lo demás. Las cifras usan `conteoDeFuente` (total real, ADM-4), no el tamaño de una lista acotada.
 */
export default async function EscalacionesPage({ searchParams }: { searchParams?: Promise<ParamsPagina> } = {}) {
  await requireSuperadmin();
  const { t } = await getT('admin_inicio');
  const { t: tb } = await getT('admin_bo');
  const { t: tMon } = await getT('monitoreo');
  const { t: tSis } = await getT('admin_sistema');
  const { t: td } = await getT('admin_dinero');
  const sp = (await searchParams) ?? {};
  const ahora = ahoraMs();
  // Nunca lanzan: los fallos de lectura vienen por valor (bandeja) o como null (cola de aprobación).
  const [bandeja, cola] = await Promise.all([getBandejaEscalaciones(ahora), leerResumenBandeja(ahora)]);

  const ilegibles = FUENTES.filter((f) => bandeja.fuentes[f].error !== null);
  const conteos = FUENTES.map((f) => ({ f, n: bandeja.fuentes[f].error === null ? conteoDeFuente(f, bandeja.conteos) : null }));
  // Sin dato si alguna fuente no se leyó: nunca una suma a medias.
  const total = conteos.every((c): c is { f: FuenteEscalacion; n: number } => c.n !== null) ? conteos.reduce((a, c) => a + (c.n ?? 0), 0) : null;
  const vencidas = ilegibles.length > 0 ? null : bandeja.cola.filter((it) => it.vence !== null && new Date(it.vence).getTime() < ahora).length;
  const fuente = FUENTES.find((f) => f === uno(sp.fuente)) ?? null;
  const items = fuente ? bandeja.cola.filter((it) => it.fuente === fuente) : bandeja.cola;
  const visibles = items.slice(0, TOPE_COLA);
  const sd = tb('comun.sin_dato');
  const noLeido = tb('comun.no_se_pudo_leer');

  return (
    <>
      <EncabezadoPagina
        titulo={tb('esc.titulo')}
        sub={total === null ? t('escalaciones.todo_lo_que_espera') : total === 0 ? t('f4f.es_frase_nada') : total === 1 ? t('f4f.es_frase_uno') : t('f4f.es_frase', { n: numero(total) })}
        acciones={<BotonEnlace href={BASE} icono="refresh">{tb('comun.actualizar')}</BotonEnlace>}
      />
      <PestanasBo grupo="bandeja" activa={BASE} conteos={{ '/admin/aprobaciones': cola?.pendientes, [BASE]: total, '/admin/soporte': bandeja.conteos.ticketsAbiertos }} t={tb} />

      <FilaKpi columnas={3}>
        <Kpi icono="flag" tono="dark" etiqueta={t('escalaciones.kpi_por_resolver')} valor={<CifraBo valor={total} sinDato={sd} />} sub={total === null ? noLeido : tb('ban.escalaciones_sub')} />
        <Kpi icono="alert" etiqueta={tb('esc.vencidas')} valor={<CifraBo valor={vencidas} sinDato={sd} />} sub={vencidas === null ? noLeido : tb('esc.vencidas_sub')} />
        <Kpi icono="chat" etiqueta={tb('tic.abiertos')} valor={<CifraBo valor={bandeja.conteos.ticketsAbiertos} sinDato={sd} />} sub={bandeja.conteos.ticketsAbiertos === null ? noLeido : tb('tab.tickets')} href="/admin/soporte" />
      </FilaKpi>

      {ilegibles.map((f) => (
        <div key={f} className="card soft mt" role="alert"><div className="card-b">
          <Insignia tono="critico">{t('escalaciones.no_se_pudo_leer', { NOMBRE_FUENTE: nombreFuenteTr(f, tSis) })}</Insignia>{' '}
          <span className="muted">{t('escalaciones.no_es_que_haya')} {bandeja.fuentes[f].error}</span>
        </div></div>
      ))}

      <div className="toolbar mt">
        <Chips etiqueta={tb('comun.filtros')} items={[
          { href: conParams(BASE, sp, { fuente: null }), nombre: tb('comun.todas'), n: total, activo: fuente === null },
          ...conteos.filter((c) => c.n !== 0).map((c) => ({ href: conParams(BASE, sp, { fuente: c.f }), nombre: nombreFuenteTr(c.f, tSis), n: c.n, activo: fuente === c.f })),
        ]} />
      </div>

      <Tarjeta variante="flush" etiqueta={t('escalaciones.cola_de_escalaciones')}>
        <Tabla
          etiqueta={t('escalaciones.cola_de_escalaciones')}
          columnas={[
            { titulo: t('escalaciones.que_espera'), movil: 'a' }, { titulo: t('escalaciones.fuente'), movil: 'd' }, { titulo: t('escalaciones.flota'), movil: 'c' }, { titulo: t('escalaciones.desde') },
            { titulo: t('escalaciones.vence'), movil: 'b' }, { titulo: <span className="sr">{t('escalaciones.se_resuelve_en')}</span>, num: true },
          ]}
          vacio={ilegibles.length === 0
            ? { titulo: tb('esc.nada'), sub: tb('esc.nada_sub'), icono: 'checkc' }
            : { titulo: t('escalaciones.sin_pendientes_en_lo'), sub: ilegibles.length === 1 ? t('escalaciones.sin_leer_una') : t('escalaciones.sin_leer_varias', { n: ilegibles.length }), icono: 'alert' }}
          filas={visibles.map((it) => ({
            clave: `${it.fuente}-${it.desde}-${it.titulo}`,
            celdas: [
              <span key="q"><b>{it.titulo}</b>{it.detalle ? <span className="muted sm"><br />{it.detalle}</span> : null}</span>,
              nombreFuenteTr(it.fuente, tSis), it.tenantNombre, `${fechaHoraMx(it.desde)} · ${edadDe(it.desde, ahora, td)}`,
              it.vence ? <Insignia key="v" tono={new Date(it.vence).getTime() < ahora ? 'critico' : 'gris'}>{fechaMx(it.vence)}</Insignia> : <span key="gv" className="bo-guion">—</span>,
              // Sin pantalla a la cual llevar, se dice: un enlace que rebota es peor que ninguno.
              <span key="r" className="row">
                <BotonEnlace href={urlCasoExamen(it)} variante="g" tam="sm">{tMon('caso.boton')}</BotonEnlace>
                {it.href ? <BotonEnlace href={it.href} tam="sm">{td('neg5.resolver')}</BotonEnlace> : <span className="muted sm">{td('neg5.sin_ficha')}</span>}
              </span>,
            ],
          }))}
        />
      </Tarjeta>
      {items.length > TOPE_COLA ? <p className="muted sm mt">{t('escalaciones.se_listan_las_mas', { TOPE_COLA: numero(TOPE_COLA), length: numero(items.length) })}{t('escalaciones.los_conteos_de_arriba')}</p> : null}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('esc.titulo') };
}
