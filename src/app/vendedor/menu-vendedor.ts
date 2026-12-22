import type { Buscable, DestinoMarco, GrupoMarco } from '../ui-proto/marco/tipos';

/**
 * El menú de /vendedor para el marco del prototipo: UNA pantalla y su cuenta, nada de flotas ni de back-office. Puro (sin sesión) para que la
 * prueba fije qué se le ofrece a este rol. El superadmin que entra por soporte ve lo mismo más la salida a su back-office.
 */
export interface MenuVendedor { inicio: string; grupos: GrupoMarco[]; rail: DestinoMarco[]; dock: DestinoMarco[]; menuCuenta: DestinoMarco[]; buscables: Buscable[] }

export function menuVendedor({ soporte }: { soporte: boolean }): MenuVendedor {
  const prospectos: DestinoMarco = { href: '/vendedor', nombre: 'Mis prospectos', icono: 'users' };
  const cuenta: DestinoMarco = { href: '/cuenta', nombre: 'Mi cuenta', icono: 'user' };
  const salida: DestinoMarco[] = soporte ? [{ href: '/admin/flotas', nombre: 'Back-office', icono: 'building' }] : [];
  return {
    inicio: '/vendedor',
    grupos: [{ id: 'ventas', titulo: 'Ventas', items: [prospectos] }],
    rail: [prospectos],
    dock: [prospectos],
    menuCuenta: [cuenta, ...salida],
    buscables: [prospectos, cuenta].map((d) => ({ href: d.href, nombre: d.nombre, tipo: 'Pantalla', icono: d.icono, busca: d.nombre.toLowerCase() })),
  };
}
