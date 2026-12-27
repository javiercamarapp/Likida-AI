import { getT } from '@/lib/i18n/servidor';
import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { listarTimbrado, type RenglonTimbrado } from '@/lib/likida/carta_porte_timbre';
import { numero } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, SinDato, Tabla } from '@/app/ui-proto/piezas';
import { EstadoError } from '../agentes/piezas';
import { querystringCompleto, sufijoTenant } from '../sufijo';
import type { Metadata } from 'next';
export async function generateMetadata(): Promise<Metadata> {
  const { t: tr } = await getT('dinero');
  return { title: tr('meta.timbrado') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/timbrado';
const PANTALLA_CP = '/dashboard/agentes/carta-porte';
const FILTROS = ['todos', 'timbrados', 'bloqueados', 'sin_timbre'] as const;
type Filtro = typeof FILTROS[number];

/**
 * Timbrado se fusionó con Carta Porte: quien ve esa pantalla llega a su pestaña «Listas». El CONTADOR no la ve (es `operacion`), así que para él
 * queda la lista de comprobantes, de solo consulta: desde aquí abre el que ya existe para descargarlo o cancelarlo. No se timbra en ningún lado.
 */
export default async function PaginaTimbrado({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; rol?: string; vista?: string; estado?: string }>;
}) {
  const { t: tr } = await getT('dinero');
  const { estado, ...sp } = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  if (puedeVerRuta(rol, PANTALLA_CP)) redirect(`${PANTALLA_CP}${querystringCompleto({ ...sp, tab: 'listas' })}`);
  const sufijo = sufijoTenant(sp);

  // Un fallo de lectura NO es «no hay comprobantes»: se dice y se distingue.
  let filas: RenglonTimbrado[] | null = null;
  try {
    filas = await listarTimbrado(tenantId);
  } catch (e) {
    logger.warn('timbrado.cola_no_leida', { tenantId, err: e instanceof Error ? e.message : String(e) });
  }

  const filtro: Filtro = FILTROS.find((x) => x === estado) ?? 'todos';
  const coincide = (f: RenglonTimbrado, x: Filtro) => x === 'todos' || (x === 'sin_timbre' ? f.timbre === null : x === 'bloqueados' ? f.timbre?.estado === 'pendiente' : f.timbre?.estado === 'vigente');
  const cuantos = (x: Filtro) => (filas === null ? null : filas.filter((f) => coincide(f, x)).length);
  const rotulo: Record<Filtro, string> = { todos: tr('e26b.timb_todos'), sin_timbre: tr('cp3.sin_comprobante'), bloqueados: tr('timbrado.page.bloqueados'), timbrados: tr('cp3.con_comprobante') };
  const dato = (n: number | null) => (n === null ? <SinDato /> : numero(n));
  const detalle = (f: RenglonTimbrado): string => (f.timbre === null
    ? tr('cp3.sin_comprobante')
    : f.timbre.estado === 'pendiente'
      ? f.timbre.uuidFiscal !== null ? tr('timbrado.page.timbreAMedioRegistrar', { uuidFiscal: f.timbre.uuidFiscal }) : tr('timbrado.page.intentoDeTimbradoEn')
      : tr('timbrado.page.timbradoFolio', { v: f.timbre.modo === 'sandbox' ? ' ' + tr('timbrado.page.dePruebaNoAmpara') : '', v2: f.timbre.uuidFiscal ?? '—' }));

  return (
    <div className="cpp">
      <EncabezadoPagina titulo={tr('cp3.comprobantes')} sub={tr('cp3.comprobantes_sub')} />
      <FilaKpi>
        <Kpi tono="dark" icono="checkc" etiqueta={tr('cp3.con_comprobante')} valor={dato(cuantos('timbrados'))} />
        <Kpi icono="lock" etiqueta={tr('timbrado.page.bloqueados')} valor={dato(cuantos('bloqueados'))} />
        <Kpi icono="doc" etiqueta={tr('cp3.sin_comprobante')} valor={dato(cuantos('sin_timbre'))} />
        <Kpi icono="truck" etiqueta={tr('cp3.viajes_lista')} valor={dato(cuantos('todos'))} />
      </FilaKpi>
      {filas === null ? <div className="mt"><EstadoError reintentar>{tr('timbrado.page.noSePudoLeer')}</EstadoError></div> : (
        <>
          <div className="toolbar mt">
            <Chips etiqueta={tr('cp3.filtros')} items={FILTROS.map((x) => ({ href: `${RUTA}${querystringCompleto({ ...sp, estado: x === 'todos' ? undefined : x })}`, nombre: rotulo[x], activo: x === filtro }))} />
          </div>
          <section className="card flush" aria-label={tr('cp3.comprobantes')}>
            <Tabla etiqueta={tr('cp3.comprobantes')}
              columnas={[{ titulo: tr('e26.timb_viaje') }, { titulo: tr('e26.timb_ruta') }, { titulo: tr('cp3.comprobante') }, { titulo: tr('e26.timb_estado') }]}
              vacio={filas.length === 0 ? { titulo: tr('cp3.sin_ninguno'), sub: tr('timbrado.page.aquiAparecenLosViajes') } : { titulo: tr('e26b.timb_nada_con_filtro') }}
              filas={filas.filter((f) => coincide(f, filtro)).map((f) => ({
                clave: f.viajeId, href: `${RUTA}/${f.viajeId}${sufijo}`,
                celdas: [
                  <b key="v">{f.folio ?? f.viajeId.slice(0, 8)}</b>, f.origen && f.destino ? `${f.origen} → ${f.destino}` : <SinDato key="r" />, <span key="t" className="sm">{detalle(f)}</span>,
                  <Insignia key="e" tono={f.timbre === null ? 'gris' : f.timbre.estado === 'pendiente' ? 'critico' : f.timbre.modo === 'sandbox' ? 'alerta' : 'ok'}>
                    {f.timbre === null ? tr('cp3.sin_comprobante') : f.timbre.estado === 'pendiente' ? tr('timbrado.page.bloqueado') : tr('cp3.con_comprobante')}
                  </Insignia>,
                ],
              }))} />
          </section>
        </>
      )}
    </div>
  );
}
