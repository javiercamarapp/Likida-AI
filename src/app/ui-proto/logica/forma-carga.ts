// Qué partes lleva cada pantalla mientras carga, para que el esqueleto ocupe el lugar de lo que va a llegar. Las rutas que no están aquí
// usan la forma más común (cifras, filtros y tabla). `*` es un segmento de identificador, como en `marco/rutas-proto.ts`.
import { esRutaProto } from '@/app/ui-proto/marco/rutas-proto';

export interface Carga {
  /** Cuántas pestañas lleva bajo el título (0 = ninguna). */
  pestanas: number;
  cifras: 0 | 3 | 4;
  filtros: boolean;
  cuerpo: 'tabla' | 'columnas' | 'tarjetas' | 'formulario' | 'conversacion';
}

const COMUN: Carga = { pestanas: 0, cifras: 4, filtros: true, cuerpo: 'tabla' };

const FORMAS: ReadonlyArray<readonly [Partial<Carga>, readonly string[]]> = [
  [{ cifras: 0, filtros: false, cuerpo: 'columnas' }, ['/dashboard', '/dashboard/soporte', '/dashboard/legal']],
  [{ cifras: 3, filtros: false, cuerpo: 'tarjetas' }, ['/dashboard/agentes', '/admin/agentes']],
  [{ cifras: 0, filtros: false, cuerpo: 'conversacion' }, ['/dashboard/chat', '/admin/copiloto']],
  [{ filtros: false, cuerpo: 'columnas' }, ['/dashboard/*', '/admin/corridas/*', '/admin/flotas/*', '/admin/mapa-prospectos', '/admin/mapa-prospectos/*', '/admin/consumo']],
  [{ filtros: true, cuerpo: 'columnas' }, ['/dashboard/agentes/carta-porte', '/admin/flotas']],
  [{ pestanas: 4, filtros: false, cuerpo: 'columnas' }, ['/dashboard/agentes/cobranza', '/admin/cobranza', '/admin/back-office/cierre', '/admin/back-office/contabilidad', '/admin/back-office/gastos']],
  [{ pestanas: 4, cifras: 0, filtros: false, cuerpo: 'columnas' }, ['/dashboard/reglas', '/admin/back-office', '/admin/back-office/entidad', '/admin/crecimiento', '/admin/integraciones', '/admin/salud-sistema']],
  [{ pestanas: 4, filtros: true, cuerpo: 'tabla' }, [
    '/dashboard/agentes/conductores', '/dashboard/agentes/conductores/conversaciones', '/dashboard/agentes/conductores/estadias', '/dashboard/agentes/facturas',
    '/dashboard/agentes/vigia', '/dashboard/agentes/vigia/avisos', '/dashboard/agentes/vigia/bandeja', '/admin/aprobaciones', '/admin/costos-facturacion', '/admin/escalaciones', '/admin/facturas', '/admin/soporte',
  ]],
  [{ pestanas: 4, filtros: false, cuerpo: 'tabla' }, [
    '/dashboard/agentes/conductores/sitios', '/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/agentes/proveedores', '/dashboard/agentes/vigia/historial', '/dashboard/arco',
    '/admin/back-office/contratistas', '/admin/compliance', '/admin/corridas', '/admin/crons',
  ]],
  [{ pestanas: 4, cifras: 0, filtros: false, cuerpo: 'tabla' }, ['/dashboard/agentes/vigia/programa', '/dashboard/notificaciones', '/admin/bitacora', '/admin/notificaciones']],
  [{ pestanas: 4, cifras: 0, filtros: false, cuerpo: 'formulario' }, ['/dashboard/agentes/conductores/configuracion', '/dashboard/mi-perfil', '/admin/mi-perfil']],
  [{ filtros: false, cuerpo: 'tabla' }, ['/dashboard/agentes/liquidacion/analisis', '/dashboard/agentes/liquidacion/atencion', '/dashboard/conexiones', '/dashboard/patios']],
  [{ cifras: 0, filtros: true, cuerpo: 'tabla' }, ['/admin/equipo']],
  [{ cifras: 0, filtros: false, cuerpo: 'tabla' }, ['/dashboard/asistencia', '/dashboard/descarga-sat/bandeja', '/dashboard/huerfanos', '/dashboard/usuarios']],
  [{ cifras: 0, filtros: false, cuerpo: 'formulario' }, [
    '/dashboard/agentes/carta-porte/catalogo', '/dashboard/agentes/carta-porte/configuracion', '/dashboard/agentes/liquidacion/configuracion', '/dashboard/agentes/liquidacion/formato',
    '/dashboard/agentes/vigia/importacion', '/dashboard/carta-porte/borrador/*', '/dashboard/carta-porte/documentos/*', '/dashboard/configuracion', '/dashboard/descarga-sat', '/dashboard/onboarding',
    '/dashboard/politicas', '/dashboard/puesta-en-marcha', '/dashboard/timbrado/*', '/dashboard/viajes-en-vivo',
  ]],
];

/** Todas las rutas con forma propia: la prueba comprueba que ninguna esté dos veces. */
export const RUTAS_CON_FORMA: readonly string[] = FORMAS.flatMap(([, rutas]) => rutas);

/** Un hilo de WhatsApp (flota y teléfono). Va por patrón: la lista de la que cuelga ya se retiró y no debe quedar como dirección escrita. */
const HILO = /\/conversaciones\/[^/]+\/[^/]+\/?$/;

export function formaDeRuta(ruta: string): Carga {
  if (HILO.test(ruta)) return { pestanas: 0, cifras: 0, filtros: false, cuerpo: 'conversacion' };
  const propia = FORMAS.find(([, rutas]) => esRutaProto(ruta, rutas));
  return { ...COMUN, ...propia?.[0] };
}
