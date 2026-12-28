'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { useT } from '@/lib/i18n/proveedor';
import { Icono } from '@/app/ui-proto/iconos';
import { Boton } from '@/app/ui-proto/piezas';
import { rico } from '@/lib/i18n/rico';
import { dashboard_b as dashboard_bEs } from '@/lib/i18n/es/dashboard_b';
import { shell as shellEs } from '@/lib/i18n/es/shell';

/** Los tres roles que un superadmin puede previsualizar (`PREVISUALIZABLES`
 *  de visibilidad.ts). El NOMBRE sale de `roles.ts` — H18 (auditoría 24):
 *  esta cinta decía «Jefe de tráfico» y la lista del equipo «Encargado» para
 *  el mismo rol, y dos nombres se leen como dos roles. `visibilidad.ts` no se
 *  importa aquí a propósito: este es un Client Component. */
const PREVISUALIZABLES = ['flota_admin', 'encargado', 'contador'] as const;
const CLAVE_ROL = { flota_admin: 'rol.flota_admin', encargado: 'rol.encargado', contador: 'rol.contador' } as const;

/**
 * La leyenda que ve SOLO un superadmin dentro de la cuenta de una flota (28-dic-2026): de quién es la cuenta y la salida a su panel. Es lo
 * único propio que lleva la pantalla: el encabezado, el riel y las páginas son los del cliente, sin las opciones del back-office. Se pinta
 * SIEMPRE que la sesión real es superadmin, venga la flota de la URL o de la selección guardada: un modo que cambia lo que ves y no se
 * anuncia es un bug reportado por el usuario. «Volver a mi panel» suelta la flota (`salirDeFlota`), para que el back-office abra limpio.
 *
 * Con `?rol=flota_admin` (así entra «Entrar») la pantalla es exactamente la del dueño; con otro rol, la suya. Sin `?rol=` es el acceso de
 * soporte (enlaces de la ficha), que en Conexiones enseña además lo que opera Likida: la leyenda lo dice y ofrece verla como el cliente.
 */
export default function AvisoRol({ rolReal, flota, salir }: { rolReal: string; flota?: string | null; salir?: () => Promise<void> }) {
  const { t } = useT('dashboard_b', dashboard_bEs);
  const { t: ts } = useT('shell', shellEs);
  const sp = useSearchParams();
  const pathname = usePathname();
  if (rolReal !== 'superadmin') return null;

  const pedido = sp.get('rol');
  const rolVista = PREVISUALIZABLES.find((r) => r === pedido) ?? null;
  // Pasar a la vista del dueño conserva la flota que se está viendo y solo cambia `?rol=`.
  const comoDueno = new URLSearchParams(sp.toString());
  comoDueno.set('rol', 'flota_admin');
  const strong = { strong: (c: ReactNode) => <strong>{c}</strong> };
  const nombre = flota ?? t('avr.sin_nombre');

  return (
    <div className="sk-previa" role="status">
      <Icono nombre="eye" />
      <span className="sp">
        {rolVista === 'flota_admin' ? rico(t('avr.previa', { flota: nombre }), strong)
          : rolVista ? rico(t('avr.como', { flota: nombre, rol: ts(CLAVE_ROL[rolVista]) }), strong)
            : rico(t('avr.soporte', { flota: nombre }), strong)}
      </span>
      {rolVista !== 'flota_admin' && <Link href={`${pathname}?${comoDueno.toString()}`}>{t('avr.ver_dueno')}</Link>}
      {salir
        ? <form action={salir}><Boton type="submit" tam="sm" icono="logout">{t('avr.volver')}</Boton></form>
        : <Link href="/admin/flotas">{t('avr.volver')}</Link>}
    </div>
  );
}
