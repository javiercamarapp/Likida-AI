import type { ReactNode } from 'react';
import { MarcoAcceso } from '../marco-acceso';
import { Boton } from '../ui-proto/piezas';
import { IdiomaProvider } from '@/lib/i18n/proveedor';
import { cargarDiccionarios } from '@/lib/i18n/catalogo';
import type { TrPublico } from '@/lib/i18n/publico_tr';
import { cambiarIdiomaAccion } from './acciones';

/** El marco de las páginas del portal del proveedor: el de acceso, con el idioma ya resuelto y el botón para cambiarlo. */
export async function MarcoProveedor({ tr, titulo, apoyo, ancho, children }: {
  tr: TrPublico; titulo: string; apoyo?: ReactNode; ancho?: 'angosto' | 'medio'; children?: ReactNode;
}) {
  const { t, idioma } = tr;
  const diccionarios = idioma === 'es' ? {} : await cargarDiccionarios(idioma, ['publico']);
  return (
    <IdiomaProvider idioma={idioma} diccionarios={diccionarios}>
      <MarcoAcceso rotulo={t('prv.rotulo')} titulo={titulo} apoyo={apoyo} ancho={ancho} pie={
        <form action={cambiarIdiomaAccion}>
          <input type="hidden" name="idioma" value={idioma === 'es' ? 'en' : 'es'} />
          <Boton type="submit" variante="g"><span lang="en">{t('prv.idioma')}</span></Boton>
        </form>
      }>
        {children}
      </MarcoAcceso>
    </IdiomaProvider>
  );
}
