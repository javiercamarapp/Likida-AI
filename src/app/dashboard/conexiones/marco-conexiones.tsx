import type { ReactNode } from 'react';
import { EncabezadoPagina, Pestanas, type ItemPestana } from '@/app/ui-proto/piezas';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { puedeVerRuta, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { TResto } from '@/lib/i18n/resto_tr';
import { sufijoTenant } from '../sufijo';
import './cx.css';

export type PestanaConexiones = 'fuentes' | 'puesta' | 'fiscales' | 'avanzado';

/**
 * Conexiones y lo que se le fusionó (Puesta en marcha, Datos fiscales). Cada pestaña es la URL de siempre y solo se ofrece si el rol y el perfil
 * la abren. «Puesta en marcha» es el asistente del perfil de cinco agentes: sin perfil no existe. «Avanzado» es de quien administra la flota.
 */
export function pestanasConexiones({ activa, rol, perfil, sufijo, t }: {
  activa: PestanaConexiones; rol: string; perfil: PerfilTenant | null; sufijo: string; t: TResto;
}): ItemPestana[] {
  const items: Array<ItemPestana & { id: PestanaConexiones; ve: boolean }> = [
    { id: 'fuentes', ve: puedeVerRuta(rol, '/dashboard/conexiones', perfil), href: `/dashboard/conexiones${sufijo}`, nombre: t('cx.tab.fuentes') },
    { id: 'puesta', ve: perfil !== null && puedeVerRuta(rol, '/dashboard/puesta-en-marcha', perfil), href: `/dashboard/puesta-en-marcha${sufijo}`, nombre: t('cx.tab.puesta') },
    { id: 'fiscales', ve: puedeVerRuta(rol, '/dashboard/onboarding', perfil), href: `/dashboard/onboarding${sufijo}`, nombre: t('cx.tab.fiscales') },
    { id: 'avanzado', ve: puedeAdministrar(rol), href: `/dashboard/conexiones${sufijo}${sufijo ? '&' : '?'}seccion=avanzado`, nombre: t('cx.tab.avanzado') },
  ];
  return items.filter((i) => i.ve).map((i) => ({ href: i.href, nombre: i.nombre, activo: i.id === activa }));
}

/** Conexiones › Avanzado, con el contexto de la flota: de ahí salen y ahí vuelven las llaves de API y las sesiones MCP. */
export function hrefAvanzado(sp: Parameters<typeof sufijoTenant>[0]): string {
  const s = sufijoTenant(sp);
  return `/dashboard/conexiones${s}${s ? '&' : '?'}seccion=avanzado`;
}

export function MarcoConexiones({ titulo, sub, acciones, pestanas, t, children }: {
  titulo?: string; sub?: ReactNode; acciones?: ReactNode; pestanas?: ItemPestana[]; t: TResto; children: ReactNode;
}) {
  return (
    <div className="cx anim">
      <div data-onboarding="pantalla.titulo"><EncabezadoPagina titulo={titulo ?? t('cfg.conexiones')} sub={sub ?? t('cx.sub')} acciones={acciones} /></div>
      {pestanas && pestanas.length > 1 ? <Pestanas items={pestanas} etiqueta={t('cx.tabs')} /> : null}
      {children}
    </div>
  );
}
