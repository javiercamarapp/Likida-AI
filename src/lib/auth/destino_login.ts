// A dónde se puede volver después de iniciar sesión. UNA lista para `/login` y `/auth/callback`: eran dos copias y las dos
// olvidaron `/admin` y `/vendedor`, así que el botón de un correo interno («Abrir el ticket») perdía su destino al entrar.
//
// Son rutas PROPIAS, nunca URLs: eso cierra el open redirect. Se compara por segmento para que `/admin.evil` o
// `/dashboardx` no pasen. Aceptar `/admin` no da permiso: cada página valida el rol (`requireSuperadmin`, `requireVendedor`).
const RUTAS = ['/dashboard', '/admin', '/vendedor', '/mcp/autorizar'];

export function destinoDeLogin(next: string | null | undefined): string | null {
  if (!next || /[\\\u0000-\u001f]/.test(next)) return null;
  return RUTAS.some((r) => next === r || next.startsWith(`${r}/`) || next.startsWith(`${r}?`)) ? next : null;
}
