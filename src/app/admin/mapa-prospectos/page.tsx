import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { getResumenProspectos, type ResumenProspectos } from '@/lib/admin/prospectos-mapa';
import { logger } from '@/lib/logger';
import { leerVendedoresBasico } from '@/lib/backoffice/comisiones';
import { numero } from '@/lib/formato';
import { Insignia, Tarjeta } from '../../ui-proto/piezas';
import { accionCrearProspecto } from '../vendedores/acciones';
import { accionesSeguimiento } from './acciones-pantalla';
import { Cerebro } from './cerebro';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';

export const dynamic = 'force-dynamic';

type Params = Promise<Record<string, string | string[] | undefined>>;
const uno = (v: string | string[] | undefined): string => (typeof v === 'string' ? v : '');
/** La dirección es una sola y `?vista=` decide: `mapa` es el Mapa de prospectos; sin parámetro (los enlaces de siempre), el Cerebro. */
const vistaDe = (v: string | string[] | undefined): 'mapa' | 'cerebro' => (v === 'mapa' ? 'mapa' : 'cerebro');

/**
 * MAPA DE PROSPECTOS Y CEREBRO DE VENTAS — /admin/mapa-prospectos. El servidor solo abre la puerta y entrega el RESUMEN de la cartera
 * (conteos por estado y por etapa: unos cuantos KB) y la lista de vendedores con cuenta; el mapa, los filtros y el latido viven en el cliente
 * (cerebro.tsx), que pide el detalle por la ruta `/api/admin/mapa-prospectos` al montar, SIN bloquear la primera pintura. Si la lectura falló,
 * la pantalla lo dice: un mapa vacío por avería no puede parecer un país sin prospectos.
 *
 * La entrega de filas con teléfono y correo (la que deja rastro `prospectos.entregados` en la bitácora) ocurre en esa ruta; esta página no
 * entrega ninguna fila.
 */
export default async function PaginaMapaProspectos({ searchParams }: { searchParams?: Params } = {}) {
  const { t, idioma } = await getT('admin_sistema');
  await requireSuperadmin();
  const sp = (await searchParams) ?? {};
  const [resumen, vendedores] = await Promise.all([
    getResumenProspectos().catch((e: unknown): ResumenProspectos | null => {
      logger.error('mapa_prospectos.resumen', { err: e instanceof Error ? e.message : String(e) });
      return null;
    }),
    leerONull('mapa_prospectos.vendedores', leerVendedoresBasico()),
  ]);
  // La frase de la página lleva la cifra real de la cartera; sin lectura, la frase genérica (el aviso de abajo dice por qué).
  const frase = resumen === null
    ? t('mapa_prospectos.tu_cartera_de_prospectos_en_un')
    : resumen.total === 0
      ? t('cer17.frase_vacia')
      : (() => {
        const estados = Object.values(resumen.porEntidad).filter((e) => e.n > 0).length;
        const cifras = { n: numero(resumen.total, idioma), estados: numero(estados, idioma), tel: numero(resumen.conTelefono, idioma), dec: numero(resumen.conDecisor, idioma) };
        // «en 0 estados» o «en 1 estados» no se dice: con menos de dos estados la frase no los cuenta.
        return estados >= 2 ? t('cer17.frase', cifras) : t('cer17.frase_sin_estados', cifras);
      })();
  // El Mapa lleva la frase corta: en celular el mapa debe asomar en la primera pantalla. El detalle (teléfono, decisor) está en el Cerebro.
  const enMapa = vistaDe(sp.vista) === 'mapa';
  const sub = enMapa && resumen !== null && resumen.total > 0 ? t('ven21.mapa_sub', { n: numero(resumen.total, idioma) }) : frase;
  return (
    <>
      {resumen === null ? (
        <div role="alert"><Tarjeta variante="soft" clase="mb"><Insignia tono="critico">{t('mapa_prospectos.la_cartera_no_se_pudo_leer')}</Insignia><p className="sm">{t('mapa_prospectos.cada_pagina_de_la_cartera_se')}</p></Tarjeta></div>
      ) : null}
      <Cerebro
        vista={vistaDe(sp.vista)} sub={sub} resumen={resumen} prospecto={uno(sp.p) || null} vendedorInicial={uno(sp.vendedor) || null}
        vendedores={vendedores?.estado === 'ok' ? vendedores.dato.map((v) => ({ id: v.id, nombre: v.nombre })) : null}
        acciones={accionesSeguimiento()} accionCrear={accionCrearProspecto}
      />
    </>
  );
}

export async function generateMetadata({ searchParams }: { searchParams?: Params } = {}): Promise<Metadata> {
  const [{ t }, sp] = await Promise.all([getT('admin_sistema'), searchParams]);
  return { title: t(vistaDe(sp?.vista) === 'mapa' ? 'ven21.mapa_titulo' : 'mapa_prospectos.cerebro_de_ventas') };
}
