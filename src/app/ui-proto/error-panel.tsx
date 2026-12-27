'use client';

import { useEffect } from 'react';
import { useT } from '@/lib/i18n/proveedor';
import { errores as erroresEs } from '@/lib/i18n/es/errores';
import { esErrorFlotaCambio } from '@/lib/auth/flota_cambio';
import { esErrorVerComoSoloLectura } from '@/lib/auth/ver_como_digest';
import { Boton, BotonEnlace, EncabezadoPagina, Tarjeta } from '@/app/ui-proto/piezas';
import { useRecuperacionChunk } from '@/app/ui-v2/componentes/recuperar-chunk';

/** Qué segmento falló: decide el título, la línea de apoyo y a dónde lleva «volver». */
export type VarianteError = 'panel' | 'admin' | 'agente';

const SALIDA: Record<VarianteError, { href: string; clave: 'accion.inicio' | 'accion.resumen' }> = {
  panel: { href: '/', clave: 'accion.inicio' },
  admin: { href: '/admin/flotas', clave: 'accion.resumen' },
  agente: { href: '/', clave: 'accion.inicio' },
};

/**
 * LA PANTALLA DE ERROR ÚNICA de los segmentos (`dashboard/error.tsx`, `admin/error.tsx`, `dashboard/agentes/error.tsx` y los
 * re-exports de `admin/*`). Se pinta DENTRO del marco del panel con las piezas del prototipo (un solo h1) y dice
 * qué pasó, UNA acción (Reintentar), la salida y el código del incidente seleccionable.
 *
 * Lo que NO hace: nunca pinta `error.message` ni la pila (en producción Next ya los borra, pero en desarrollo y en errores de
 * cliente sí vienen y pueden traer datos de la pantalla). Lo único que sale del error es el `digest`, que es el puente con la línea
 * del log del servidor. Esa línea se registra aquí (solo digest y nombre del error) con el nombre de evento que pasa el segmento.
 *
 * Casos: (1) la flota cambió bajo la pantalla (MX-002) → «recarga», no «reintentar», porque reintentar repetiría la flota vieja;
 * (2) código viejo tras un despliegue (ChunkLoadError) → recarga sola una vez y, si no, ofrece «Recargar»; (3) un superadmin quiso
 * guardar en la flota de un cliente («ver como» es de solo lectura) → lo dice y ofrece volver a la pantalla; (4) cualquier otro fallo.
 */
export function ErrorPanel({ error, reset, variante, evento }: {
  error: Error & { digest?: string };
  reset: () => void;
  variante: VarianteError;
  /** Nombre del evento de log del segmento (`panel.boundary`, `admin.boundary`…). */
  evento: string;
}) {
  const { t } = useT('errores', erroresEs);
  const { chunk, recargando, reintentar } = useRecuperacionChunk(error, reset);

  useEffect(() => {
    // Import perezoso: el logger es de servidor y esto es cliente. En el navegador queda en la consola de quien reproduce el fallo.
    void import('@/lib/logger').then(({ logger }) => logger.error(evento, { digest: error.digest ?? 'sin-digest', err: error.name }));
  }, [error, evento]);

  const salida = SALIDA[variante];

  if (esErrorFlotaCambio(error)) {
    return (
      <div role="alert">
        <EncabezadoPagina titulo={t('flota.titulo')} />
        <Tarjeta>
          <p className="mb">{t('flota.cuerpo')}</p>
          <Boton variante="p" icono="refresh" onClick={() => window.location.reload()}>{t('accion.recargar')}</Boton>
        </Tarjeta>
      </div>
    );
  }

  if (esErrorVerComoSoloLectura(error)) {
    return (
      <div role="alert">
        <EncabezadoPagina titulo={t('solo_lectura.titulo')} />
        <Tarjeta>
          <p className="mb">{t('solo_lectura.cuerpo')}</p>
          <Boton variante="p" onClick={() => window.location.reload()}>{t('solo_lectura.volver')}</Boton>
        </Tarjeta>
      </div>
    );
  }

  if (recargando) return <div role="status" aria-live="polite"><EncabezadoPagina titulo={t('recargando.titulo')} sub={t('recargando.apoyo')} /></div>;

  return (
    <div role="alert">
      <EncabezadoPagina titulo={chunk ? t('chunk.titulo') : t(`${variante}.titulo`)} sub={chunk ? t('chunk.apoyo') : t(`${variante}.apoyo`)} />
      <Tarjeta>
        <div className="row">
          <Boton variante="p" icono="refresh" onClick={reintentar}>{chunk ? t('accion.recargar') : t('accion.reintentar')}</Boton>
          <BotonEnlace href={salida.href}>{t(salida.clave)}</BotonEnlace>
        </div>
        {error.digest ? <p className="muted sm mt">{t('codigo.rotulo')}: <span className="nowrap">{error.digest}</span></p> : null}
      </Tarjeta>
    </div>
  );
}
