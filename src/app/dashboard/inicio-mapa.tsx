import { BotonEnlace, Tarjeta } from '@/app/ui-v2/componentes';
import { MapaSeguimiento, type TextosMapa } from '@/app/ui-v2/mapa/mapa-seguimiento';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { numero, type IdiomaFormato } from '@/lib/formato';
import { puedeVerRuta, type PerfilTenant } from '@/lib/auth/visibilidad';
import { HORAS_POSICION_VIGENTE, leerMapaInicio } from './inicio-mapa-datos';

const RUTA_MAPA = '/dashboard/mapa';
/** El mapa de seguimiento completo vive en «En vivo» (Fase 4c); /dashboard/mapa solo redirige ahí, así que el enlace va directo. */
const RUTA_EN_VIVO = '/dashboard/viajes-en-vivo';

/** ¿Este rol ve rutas? El mapa es de operación (dueño, jefe de tráfico, coordinador); contador y nómina no lo ven. */
export function rolVeMapa(rol: string): boolean {
  return puedeVerRuta(rol, RUTA_MAPA);
}

/**
 * El mapa de seguimiento del Inicio. Solo existe si hay unidades en ruta con posición medida: sin ellas no se pinta nada (ni un
 * mapa vacío ni un hueco). Si la lectura falla, lo dice en una línea; nunca afirma «nadie en ruta» estando ciego.
 */
export async function InicioMapa({ tenantId, rol, perfil, sufijo, ahora, idioma, t = T_RESTO_ES }: {
  tenantId: string; rol: string; perfil: PerfilTenant | null; sufijo: string; ahora: number; idioma: IdiomaFormato; t?: TResto;
}) {
  if (!rolVeMapa(rol)) return null;
  const datos = await leerMapaInicio(tenantId, ahora, idioma);
  const titulo = t('ini.mapa.titulo');
  if (datos.estado === 'error') return <Tarjeta titulo={titulo} estado="error" mensaje={t('ini.mapa.error')} reintentar contenida />;
  const n = datos.camiones.length;
  if (n === 0) return null;
  const enlace = puedeVerRuta(rol, RUTA_EN_VIVO, perfil)
    ? <BotonEnlace tamano="sm" variante="ghost" href={`${RUTA_EN_VIVO}${sufijo}`}>{t('ini.mapa.abrir')}</BotonEnlace>
    : undefined;
  const pie = t('ini.mapa.pie', { n: numero(n, idioma), total: numero(datos.conUnidad, idioma), horas: HORAS_POSICION_VIGENTE });
  const textos: TextosMapa = {
    estilos: { claro: t('ini.mapa.claro'), mapa: t('ini.mapa.mapa'), oscuro: t('ini.mapa.oscuro'), satelite: t('ini.mapa.satelite') },
    grupoEstilos: t('ini.mapa.grupo_estilos'), grupoControles: t('ini.mapa.grupo_controles'),
    acercar: t('ini.mapa.acercar'), alejar: t('ini.mapa.alejar'), norte: t('ini.mapa.norte'), sinFondo: t('ini.mapa.sin_fondo'),
  };
  return (
    <Tarjeta titulo={titulo} acciones={enlace} className="rv-ini__mapa">
      <MapaSeguimiento camiones={datos.camiones} rutas={datos.rutas} nota={t('ini.mapa.nota', { n: numero(n, idioma) })} etiqueta={t('ini.mapa.etiqueta')} textos={textos} idioma={idioma} />
      <p className="rv-res__nota rv-ini__pie-mapa">{datos.rutas.length > 0 ? `${pie} ${t('ini.mapa.trazo')}` : pie}</p>
    </Tarjeta>
  );
}
