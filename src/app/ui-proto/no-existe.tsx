import { getT } from '@/lib/i18n/servidor';
import { BotonEnlace, Tarjeta, Vacio } from './piezas';

/** Un registro que no existe (o que no es de esta cuenta) dentro del panel: se conservan el menú y la sesión visible. No distingue un caso del
 *  otro a propósito: decir «existe, pero no es tuyo» revelaría datos ajenos. */
export async function NoExiste({ volver }: { volver: string }) {
  const { t } = await getT('ui_comun');
  return (
    <Tarjeta>
      <Vacio titulo={<h1 className="h-vacio">{t('nf.panel_titulo')}</h1>} sub={t('nf.panel_apoyo')} icono="search">
        <BotonEnlace href={volver} variante="p">{t('nf.inicio')}</BotonEnlace>
      </Vacio>
    </Tarjeta>
  );
}
