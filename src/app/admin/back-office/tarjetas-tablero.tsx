import { BotonEnlace, StatusChip, Tarjeta, type TonoEstado } from '@/app/ui-v2/componentes';
import { BarList, type ItemBarList } from '@/app/ui-v2/graficas';
import { porcentaje, type IdiomaFormato } from '@/lib/formato';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import {
  AREAS, AUTOMATIZACION_CORTE, AUTOMATIZACION_POR_AREA, ENLACES_AREA, ENLACES_FACTURACION,
  type AreaId, type EstadoArea, type Tablero,
} from '@/lib/backoffice/tablero';

type Tr = TrDe<'admin_backoffice'>;
type Clave = Parameters<Tr>[0];

const TITULO_AREA: Record<AreaId, Clave> = {
  facturacion: 'portada.area_facturacion',
  contabilidad: 'portada.area_contabilidad',
  gastos: 'portada.area_gastos',
  comisiones: 'portada.area_comisiones',
  nomina: 'portada.area_nomina',
  legal: 'portada.area_legal',
  compliance: 'portada.area_compliance',
  reporting: 'portada.area_reporting',
};

const ROTULO_ESTADO: Record<EstadoArea, Clave> = {
  operativa: 'portada.estado_operativa',
  bloqueada_entidad: 'portada.estado_bloqueada',
  no_disponible: 'portada.estado_no_disponible',
  error: 'portada.estado_error',
  compra: 'portada.estado_compra',
};

const TONO_ESTADO: Record<EstadoArea, TonoEstado> = {
  operativa: 'ok', bloqueada_entidad: 'warn', no_disponible: 'muted', error: 'bad', compra: 'info',
};

const ENLACES_FACTURACION_CLAVE: Record<(typeof ENLACES_FACTURACION)[number], Clave> = {
  '/admin/cobranza': 'portada.enl_cobranza',
  '/admin/costos-facturacion': 'portada.enl_planes',
  '/admin/facturas': 'portada.enl_facturas',
};

/**
 * Una tarjeta por área: su estado honesto y el enlace. Fase 4f: sin cifras; el dinero vive en su pantalla (Facturación, Gastos,
 * Comisiones, Contratos, Contabilidad) y el tablero no lo repite.
 */
export function TarjetaArea({ id, tab, t }: { id: AreaId; tab: Tablero; t: Tr }) {
  const estado = tab.estados[id];
  const enlaces: Array<{ href: string; texto: string }> = id === 'facturacion'
    ? ENLACES_FACTURACION.map((href) => ({ href, texto: t(ENLACES_FACTURACION_CLAVE[href]) }))
    : [{ href: ENLACES_AREA[id], texto: t('portada.enl_abrir') }];
  return (
    <Tarjeta titulo={t(TITULO_AREA[id])} acciones={<StatusChip tono={TONO_ESTADO[estado]}>{t(ROTULO_ESTADO[estado])}</StatusChip>} elevar entra="tarjeta">
      <div className="bo-enlaces">
        {enlaces.map((e) => <BotonEnlace key={e.href} tamano="sm" variante="ghost" href={e.href}>{e.texto}</BotonEnlace>)}
      </div>
    </Tarjeta>
  );
}

/** Las ocho áreas, en el orden del manual. */
export function RejillaAreas({ tab, t }: { tab: Tablero; t: Tr }) {
  return (
    <section className="bo-areas" aria-label={t('portada.areas')}>
      {AREAS.map((id) => <TarjetaArea key={id} id={id} tab={tab} t={t} />)}
    </section>
  );
}

/** El % de automatización por área, con su método declarado: es un ESTIMADO fechado, no una medición continua. */
export function TarjetaAutomatizacion({ t, idioma }: { t: Tr; idioma: IdiomaFormato }) {
  const items: ItemBarList[] = AUTOMATIZACION_POR_AREA.map((a) => ({
    clave: a.id,
    etiqueta: t(TITULO_AREA[a.id]),
    valor: a.pct,
    texto: a.pct === null ? undefined : porcentaje(a.pct, 0, idioma),
    tipo: 'estimado',
    nota: a.pct === null ? t('portada.na_compra') : undefined,
  }));
  return (
    <Tarjeta titulo={t('portada.automatizacion')} elevar entra="tarjeta">
      <BarList items={items} etiqueta={t('portada.automatizacion')} maximo={100} formato={(v) => porcentaje(v, 0, idioma)} />
      <p className="adm-din-nota">{t('portada.automatizacion_metodo', { corte: AUTOMATIZACION_CORTE })}</p>
    </Tarjeta>
  );
}
