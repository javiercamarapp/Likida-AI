'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useAbrirPorUrl } from '@/app/ui-v2/componentes';
import { Cajon } from '@/app/ui-proto/capas';
import { Boton, BotonEnlace } from '@/app/ui-proto/piezas';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { useT } from '@/lib/i18n/proveedor';
import { dashboard_b as dashboard_bEs } from '@/lib/i18n/es/dashboard_b';

/**
 * Los formularios que ya existían (alta de viaje, de unidad, importadores…) están hechos con las piezas ui-v2 y sus tokens cuelgan de
 * `[data-ui="v2"]`. Dentro de una pantalla del prototipo se envuelven aquí, y solo ellos: el marco, las cifras y las tablas son ui-proto.
 */
export function Heredado({ children, enLinea = false }: { children: ReactNode; enLinea?: boolean }) {
  return <div data-ui="v2" className={enLinea ? 'tema-neutro sk-legado vj-enlinea' : 'tema-neutro sk-legado'}>{children}</div>;
}

/** El detalle de una fila, que vive en la URL (`?ver=`, `?editar=`): se comparte, y cerrar vuelve a la misma lista. */
export function CajonUrl({ titulo, hrefCerrar, pie, ancho, children }: { titulo: string; hrefCerrar: string; pie?: ReactNode; ancho?: number; children: ReactNode }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(true);
  return (
    <Cajon abierto={abierto} titulo={titulo} ancho={ancho} pie={pie} alCerrar={() => { setAbierto(false); router.push(hrefCerrar, { scroll: false }); }}>
      {children}
    </Cajon>
  );
}

/** Un botón que abre un formulario en el cajón del prototipo. `?abrir=<id>` también lo abre (enlaces ya enviados). */
export function CajonForma({ id, titulo, descripcion, disparador, variante = 's', tam, icono, ancho = 640, children }: {
  id: string; titulo: string; descripcion?: string; disparador: string; variante?: 'p' | 's' | 'g'; tam?: 'sm'; icono?: NombreIcono; ancho?: number; children: ReactNode;
}) {
  const { abierto, abrir, cerrar } = useAbrirPorUrl({ id });
  return (
    <>
      <Boton variante={variante} tam={tam} icono={icono} aria-haspopup="dialog" onClick={abrir}>{disparador}</Boton>
      <Cajon abierto={abierto} titulo={titulo} ancho={ancho} alCerrar={cerrar}>
        {descripcion ? <p className="muted sm mb">{descripcion}</p> : null}
        <Heredado>{children}</Heredado>
      </Cajon>
    </>
  );
}

/** Anterior / Siguiente / Volver al inicio, con los mismos rótulos de todo el panel. Un enlace `null` no se pinta. */
export function Paginas({ inicio, anterior, siguiente, ultima }: {
  inicio?: string | null; anterior?: string | null; siguiente?: string | null; ultima?: { href: string; texto: string } | null;
}) {
  const { t } = useT('dashboard_b', dashboard_bEs);
  if (!inicio && !anterior && !siguiente && !ultima) return null;
  return (
    <nav className="row" aria-label={t('pag.nav')}>
      {inicio ? <BotonEnlace href={inicio} tam="sm">{t('pag.inicio')}</BotonEnlace> : null}
      {anterior ? <BotonEnlace href={anterior} tam="sm">{t('pag.anterior')}</BotonEnlace> : null}
      {siguiente ? <BotonEnlace href={siguiente} tam="sm">{t('pag.siguiente')}</BotonEnlace> : null}
      {ultima ? <BotonEnlace href={ultima.href} tam="sm">{ultima.texto}</BotonEnlace> : null}
    </nav>
  );
}
