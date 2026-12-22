import type { Metadata } from 'next';
import { MarcoAcceso } from './marco-acceso';
import { BotonEnlace } from './ui-proto/piezas';
import { getT } from '@/lib/i18n/servidor';

// El 404 es una pantalla de marca, no de panel: la única superficie que ve alguien que no ha entrado nunca (un enlace viejo
// reenviado por WhatsApp, un resultado de buscador, un correo de hace meses). Se pinta con el MISMO marco que el resto de las
// pantallas de acceso (`/sin-acceso`, `/cuenta`): el logo, una tarjeta con rótulo, título, UNA línea de apoyo y la salida. Sin figura ni
// adorno: un 404 no es una acción que el producto quiera que hagas, es un callejón con la salida a la vista.

export const metadata: Metadata = {
  title: 'Página no encontrada — Likida',
};

export default async function NoEncontrado() {
  const { t } = await getT('ui_comun');
  return (
    <MarcoAcceso
      rotulo={t('nf.rotulo')}
      titulo={t('nf.titulo')}
      apoyo={t('nf.apoyo')}
      acciones={
        <>
          {/* `/` NO es una landing: es la puerta que reparte por sesión y por rol (`page.tsx` → `puertaDeEntrada`). */}
          <BotonEnlace href="/" variante="p">{t('nf.inicio')}</BotonEnlace>
          <BotonEnlace href="/dashboard/soporte">{t('nf.soporte')}</BotonEnlace>
        </>
      }
    />
  );
}
