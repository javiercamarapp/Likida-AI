import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { getResumenProspectos, type ResumenProspectos } from '@/lib/admin/prospectos-mapa';
import { logger } from '@/lib/logger';
import { leerVendedoresBasico } from '@/lib/backoffice/comisiones';
import { numero } from '@/lib/formato';
import { AvisoCompacto } from '../../ui-v2/componentes';
import { EsqueletoPanelCifras } from '../../ui-v2/esqueletos';
import { Cerebro } from './cerebro';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';

export const dynamic = 'force-dynamic';

/**
 * EL CEREBRO DE VENTAS — /admin/mapa-prospectos. El servidor solo abre la puerta y entrega el RESUMEN de la cartera (conteos por
 * estado y por etapa: unos cuantos KB) y la lista de vendedores con cuenta (para el filtro); el mapa, los filtros y el latido viven en el
 * cliente (cerebro.tsx), que pide el
 * detalle de los prospectos por la ruta `/api/admin/mapa-prospectos` al montar, SIN bloquear la primera pintura. Antes la página
 * serializaba las 33 mil filas en el HTML (2.3 MB, 25 s de pantalla blanca). Si la lectura falló, la pantalla lo dice — un mapa vacío por
 * avería no puede parecer un país sin prospectos.
 *
 * La entrega de filas con teléfono y correo (la que deja rastro `prospectos.entregados` en la bitácora) ahora ocurre en esa ruta, que
 * sigue anotándola al entregar; esta página ya no entrega ninguna fila.
 */
export default async function PaginaMapaProspectos() {
  const { t, idioma } = await getT('admin_sistema');
  await requireSuperadmin();
  const [lectura, vendedores] = await Promise.all([
    getResumenProspectos().catch((e: unknown) => {
      logger.error('mapa_prospectos.resumen', { err: e instanceof Error ? e.message : String(e) });
      return null;
    }),
    leerONull('mapa_prospectos.vendedores', leerVendedoresBasico()),
  ]);
  const resumen: ResumenProspectos | null = lectura;
  // La frase de la página lleva la cifra real de la cartera; sin lectura, la frase genérica (el aviso de abajo dice por qué).
  const apoyo = resumen === null
    ? t('mapa_prospectos.tu_cartera_de_prospectos_en_un')
    : resumen.total === 0
      ? t('cer17.frase_vacia')
      : (() => {
        const estados = Object.values(resumen.porEntidad).filter((e) => e.n > 0).length;
        const cifras = { n: numero(resumen.total, idioma), estados: numero(estados, idioma), tel: numero(resumen.conTelefono, idioma), dec: numero(resumen.conDecisor, idioma) };
        // «en 0 estados» o «en 1 estados» no se dice: con menos de dos estados la frase no los cuenta.
        return estados >= 2 ? t('cer17.frase', cifras) : t('cer17.frase_sin_estados', cifras);
      })();
  return (
    <EsqueletoPanelCifras
      titulo={t('mapa_prospectos.cerebro_de_ventas')} apoyo={apoyo} variante="8-4"
      avisos={resumen === null ? (
        <AvisoCompacto
          tono="error"
          resumen={t('mapa_prospectos.la_cartera_no_se_pudo_leer')}
          mas={t('mapa_prospectos.cada_pagina_de_la_cartera_se')}
        />
      ) : null}
    >
      <Cerebro resumen={resumen}
        vendedores={vendedores?.estado === 'ok' ? vendedores.dato.map((v) => ({ id: v.id, nombre: v.nombre })) : null} />
    </EsqueletoPanelCifras>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('mapa_prospectos.cerebro_de_ventas') };
}
