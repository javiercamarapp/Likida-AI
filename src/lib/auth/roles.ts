// ═══════════════════════════════════════════════════════════════════════════
// LOS RÓTULOS DE LOS ROLES — UNA sola fuente (auditoría 24, H18 / ADM-7).
//
// Había CUATRO copias del nombre y la descripción de cada rol, y no decían lo
// mismo: `dashboard/usuarios/vista.tsx` describía al contador como «solo
// lectura de lo fiscal»; `admin/usuarios/nuevo` decía que el encargado
// «exporta, sin facturación»; `mi-perfil` lo llamaba «Dueño / Admin de
// flota» y `aviso-rol.tsx` «Dueño de la flota». Un rótulo que cambia según
// la pantalla se lee como dos roles distintos.
//
// Este módulo NO importa nada a propósito: lo consumen Client Components
// (`aviso-rol.tsx`, las formas) y arrastrar `errores.ts` → `logger` al bundle
// del navegador era justo lo que `forma.tsx` de usuarios evitaba con un
// `import type`. Lo que cada rol PUEDE hacer lo deciden `visibilidad.ts` y
// `permisos.ts`; aquí solo vive cómo se le llama y cómo se resume eso.
// ═══════════════════════════════════════════════════════════════════════════

/** El rol de Nómina y RH (dominio de `app_user.rol` desde la 0949). Solo ve el Agente de Liquidación: ver `visibilidad.ts`. */
export const ROL_NOMINA = 'nomina';

export function esRolNomina(rol: string | null | undefined): boolean {
  return rol === ROL_NOMINA;
}

// ═══════════════════════════════════════════════════════════════════════════
// UN ROL POR AGENTE (0949 + 1037). Cada uno ve SOLO su agente —todas sus pestañas— y nada más del panel. La LISTA de rutas de
// cada agente vive en `visibilidad.ts` (RUTAS_POR_AGENTE); lo que cada rol puede OPERAR, en `puedeOperarAgente`. Aquí solo el
// vínculo rol → agente, sin imports, para que lo usen también los Client Components.
// ═══════════════════════════════════════════════════════════════════════════

/** Los seis agentes que el cliente opera (las llaves coinciden con el CHECK de la 1038). */
export type AgenteCliente = 'liquidacion' | 'peajes' | 'carta_porte' | 'vigia' | 'conductor' | 'comprobantes';

export const AGENTES_CLIENTE: readonly AgenteCliente[] = ['liquidacion', 'peajes', 'carta_porte', 'vigia', 'conductor', 'comprobantes'];

/** El agente de cada rol de agente. Un rol que no esté aquí NO es de agente (los de oficina y los de Likida). */
export const AGENTE_DE_ROL: Readonly<Record<string, AgenteCliente>> = {
  nomina: 'liquidacion',
  finanzas: 'peajes',
  captura_cp: 'carta_porte',
  servicio_cliente: 'vigia',
  monitoreo: 'conductor',
  comprobantes: 'comprobantes',
};

/** Los roles de agente, en el orden en que se ofrecen al invitar. */
export const ROLES_DE_AGENTE: readonly string[] = Object.keys(AGENTE_DE_ROL);

/** El agente de un rol de agente, o `null` para cualquier otro rol. */
export function agenteDeRol(rol: string | null | undefined): AgenteCliente | null {
  return rol && Object.prototype.hasOwnProperty.call(AGENTE_DE_ROL, rol) ? AGENTE_DE_ROL[rol] : null;
}

export function esRolDeAgente(rol: string | null | undefined): boolean {
  return agenteDeRol(rol) !== null;
}

/**
 * Las descargas de cada agente que su propio rol puede pedir. Lista CERRADA y por ruta exacta: es lo único de `/api` de sesión
 * que un rol de agente alcanza (`resolverTenantApi` niega el resto). Liquidación queda vacía a propósito: Nómina no exporta.
 */
const EXPORTES_POR_AGENTE: Readonly<Record<AgenteCliente, readonly string[]>> = {
  liquidacion: [],
  peajes: ['/api/export/peajes-revision', '/api/export/peajes-candidatos', '/api/export/peajes-vinculos', '/api/export/peajes-reclamacion'],
  carta_porte: ['/api/export/carta-porte-docs', '/api/export/carta-porte-xml'],
  vigia: ['/api/export/vigia-faqs'],
  conductor: [],
  comprobantes: [],
};

/** ¿Es una descarga del agente de este rol? Siempre `false` para los roles de oficina: esos pasan por área y `puedeExportar`. */
export function descargaDeSuAgente(rol: string | null | undefined, ruta: string): boolean {
  const agente = agenteDeRol(rol);
  return agente !== null && EXPORTES_POR_AGENTE[agente].includes(ruta);
}

/** Cómo se llama cada agente en pantalla (el mismo nombre que su entrada del menú). */
export const NOMBRE_AGENTE: Readonly<Record<AgenteCliente, string>> = {
  liquidacion: 'Liquidación automática',
  peajes: 'Conciliación de peajes',
  carta_porte: 'Carta Porte',
  vigia: 'Servicio al cliente',
  conductor: 'Apoyo a conductores',
  comprobantes: 'Comprobantes y facturas',
};

export interface RotuloRol {
  /** Cómo se le llama en pantalla. */
  nombre: string;
  /** Qué ve y qué no — la verdad de `AREAS_POR_ROL`, en una línea. */
  detalle: string;
}

export const ROTULOS_ROL: Record<string, RotuloRol> = {
  flota_admin: {
    nombre: 'Dueño de la flota',
    detalle: 'Todo el panel: operación, dinero y la administración de la cuenta, incluido invitar a su equipo.',
  },
  contador: {
    nombre: 'Contador',
    detalle: 'Ve el dinero y lo fiscal (facturación, cobranza, clientes y tarifas) y puede exportar. No despacha viajes.',
  },
  encargado: {
    nombre: 'Jefe de tráfico',
    detalle: 'Despacha y da seguimiento: viajes, mapa y patios; da de alta, corrige y da de baja operadores, unidades y jornadas (solo los de su patio si tiene uno asignado). No ve un peso: ni tarifas, ni facturación, ni rentabilidad.',
  },
  nomina: {
    nombre: 'Nómina y RH',
    detalle: 'Solo Liquidación automática: los desgloses con su neto y renglones, el total neto de la flota y la bandeja de atención; libera, reenvía y corrige el correo de un operador. Formato y entrega en lectura. Nada más del panel.',
  },
  finanzas: {
    nombre: 'Peajes',
    detalle: 'Solo Conciliación de peajes: sube estados de cuenta y desgloses, revisa diferencias y opera los reclamos. Nada más del panel.',
  },
  captura_cp: {
    nombre: 'Carta Porte',
    detalle: 'Solo Carta Porte: borradores, viajes, documentos de clientes y catálogo. Nada más del panel.',
  },
  servicio_cliente: {
    nombre: 'Servicio al cliente',
    detalle: 'Solo Servicio al cliente: bandeja, avisos e histórico; aprueba y envía respuestas a clientes. Nada más del panel.',
  },
  monitoreo: {
    nombre: 'Apoyo a conductores',
    detalle: 'Solo Apoyo a conductores: conversaciones con operadores, estadías, ayuda en ruta, viajes en vivo y mapa. Nada más del panel.',
  },
  comprobantes: {
    nombre: 'Comprobantes y facturas',
    detalle: 'Solo Comprobantes y facturas: autofactura, seguimiento, facturas de proveedores y descarga del SAT. Nada más del panel.',
  },
  operador: {
    nombre: 'Operador (chofer)',
    detalle: 'No entra a este panel: habla con el bot por WhatsApp.',
  },
  superadmin: {
    nombre: 'Superadmin',
    detalle: 'Personal de Likida: no pertenece a la flota.',
  },
  vendedor: {
    nombre: 'Vendedor',
    detalle: 'Personal de ventas de Likida: su panel es /vendedor, no este.',
  },
};

/** El nombre en pantalla de un rol; un rol fuera del catálogo se enseña tal
 *  cual (nunca se inventa un nombre bonito para algo que la base no conoce). */
export function nombreDeRol(rol: string): string {
  return ROTULOS_ROL[rol]?.nombre ?? rol;
}

/** La descripción, o una verdad honesta cuando el rol no está en el catálogo. */
export function detalleDeRol(rol: string): string {
  return ROTULOS_ROL[rol]?.detalle ?? 'Rol sin descripción en el catálogo.';
}
