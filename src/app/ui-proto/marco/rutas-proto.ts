// ═══════════════════════════════════════════════════════════════════════════
// LAS PANTALLAS YA REHECHAS con el sistema del prototipo (fuera de la envoltura ui-v2). Una ruta por línea, en orden alfabético: varias
// personas agregan aquí a la vez. `*` es un segmento de identificador (uuid, folio, teléfono): solo empata con segmentos que traen un dígito,
// así `/dashboard/*` es la ficha de una liquidación y nunca `/dashboard/viajes`. Al portar la última, esto y la envoltura se borran.
// ═══════════════════════════════════════════════════════════════════════════
export const RUTAS_PROTO: readonly string[] = [
  '/admin/aprobaciones',
  '/admin/back-office/comisiones',
  '/admin/conversaciones/*/*',
  '/admin/equipo',
  '/admin/escalaciones',
  '/admin/flotas',
  '/admin/flotas/*',
  '/admin/mapa-prospectos',
  '/admin/mapa-prospectos/*',
  '/admin/soporte',
  '/admin/vendedores',
  '/dashboard',
  '/dashboard/agentes/cobranza',
  '/dashboard/agentes/conductores',
  '/dashboard/agentes/conductores/configuracion',
  '/dashboard/agentes/conductores/conversaciones',
  '/dashboard/agentes/conductores/estadias',
  '/dashboard/agentes/conductores/sitios',
  '/dashboard/agentes/facturas',
  '/dashboard/agentes/peajes',
  '/dashboard/agentes/proveedores',
  '/dashboard/agentes/vigia',
  '/dashboard/agentes/vigia/avisos',
  '/dashboard/agentes/vigia/bandeja',
  '/dashboard/agentes/vigia/historial',
  '/dashboard/agentes/vigia/programa',
  '/dashboard/asistencia',
  '/dashboard/conexiones',
  '/dashboard/descarga-sat',
  '/dashboard/descarga-sat/bandeja',
  '/dashboard/despacho',
  '/dashboard/onboarding',
  '/dashboard/patios',
  '/dashboard/puesta-en-marcha',
  '/dashboard/unidades',
  '/dashboard/usuarios',
  '/dashboard/viajes',
  '/dashboard/viajes-en-vivo',
];

/** ¿Esta ruta ya usa el sistema del prototipo? */
export function esRutaProto(ruta: string, rutas: readonly string[] = RUTAS_PROTO): boolean {
  const limpia = ruta.replace(/\/+$/, '') || '/';
  const segmentos = limpia.split('/');
  return rutas.some((r) => {
    if (r === limpia) return true;
    if (!r.includes('*')) return false;
    const patron = r.split('/');
    return patron.length === segmentos.length && patron.every((p, i) => (p === '*' ? /\d/.test(segmentos[i]) : p === segmentos[i]));
  });
}
