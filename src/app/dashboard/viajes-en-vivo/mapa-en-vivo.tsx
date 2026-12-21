import { Tarjeta } from '@/app/ui-v2/componentes';
import { MapaSeguimiento, type CamionEnMapa, type RutaEnMapa, type TextosMapa } from '@/app/ui-v2/mapa/mapa-seguimiento';
import { numero, type IdiomaFormato } from '@/lib/formato';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';

/** Los textos del mapa de MapLibre, los mismos del inicio (un solo juego de rótulos para el mismo componente). */
export function textosMapa(t: TResto): TextosMapa {
  return {
    estilos: { claro: t('ini.mapa.claro'), mapa: t('ini.mapa.mapa'), oscuro: t('ini.mapa.oscuro'), satelite: t('ini.mapa.satelite') },
    grupoEstilos: t('ini.mapa.grupo_estilos'), grupoControles: t('ini.mapa.grupo_controles'),
    acercar: t('ini.mapa.acercar'), alejar: t('ini.mapa.alejar'), norte: t('ini.mapa.norte'), sinFondo: t('ini.mapa.sin_fondo'),
  };
}

/**
 * El mapa de la pestaña «En vivo»: los tractores con posición medida, sobre el mapa de seguimiento del inicio (Claro/Mapa/Oscuro/Satélite,
 * 3D, píldora «N con GPS», marcadores negros). Sin posiciones no se pinta nada: ni un mapa vacío ni un hueco; la tabla de abajo sigue
 * diciendo qué viajes hay.
 */
export function MapaEnVivo({ camiones, rutas, idioma = 'es', t = T_RESTO_ES }: {
  camiones: readonly CamionEnMapa[]; rutas: readonly RutaEnMapa[]; idioma?: IdiomaFormato; t?: TResto;
}) {
  if (camiones.length === 0) return null;
  return (
    <Tarjeta titulo={t('ini.mapa.titulo')} className="rv-vv__mapa">
      <MapaSeguimiento camiones={camiones} rutas={rutas} nota={t('ini.mapa.nota', { n: numero(camiones.length, idioma) })} etiqueta={t('ini.mapa.etiqueta')} textos={textosMapa(t)} idioma={idioma} />
      {rutas.length > 0 ? <p className="rv-vv__sub">{t('ini.mapa.trazo')}</p> : null}
    </Tarjeta>
  );
}
