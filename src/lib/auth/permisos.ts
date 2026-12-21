// ═══════════════════════════════════════════════════════════════════════════
// PERMISOS DE NIVEL APLICACIÓN — separados de RLS a propósito.
//
// RLS (0001_init.sql) es por TENANT, no por rol: cualquier app_user de un
// tenant tiene lectura+escritura completa sobre las 7 tablas de negocio vía
// la policy `tenant_data`. Eso es correcto para flota_admin/encargado/
// contador — los tres viven del mismo panel, mismos datos — y estas
// funciones deciden qué ACCIÓN se les ofrece encima de esos mismos datos:
// qué botón se pinta y qué endpoint acepta la petición. Un rol desconocido
// nunca puede: fail closed, no fail open.
//
// El chofer (`operador`) NO pasa por aquí — ya no tiene login (retirado el
// 7-ago-2026, solo WhatsApp), y nunca fue parte del panel de
// flota_admin/encargado/contador.
// ═══════════════════════════════════════════════════════════════════════════

const EXPORTA = new Set(['superadmin', 'flota_admin', 'encargado', 'contador']);
const ASIGNA = new Set(['superadmin', 'flota_admin', 'encargado']);
const ADMINISTRA = new Set(['superadmin', 'flota_admin']);

// ── TIMBRAR (0227, auditoría Fable c6-3) ───────────────────────────────────
//
// Timbrar es EMITIR UN CFDI a nombre de la flota: un acto fiscal irreversible
// (cancelarlo tiene ventana, motivo SAT y a veces la aceptación del receptor)
// que además fija el ingreso declarado del viaje. Hasta hoy el único gate era
// `puedeVerRuta(rol, '/dashboard/carta-porte')` — el área `operacion` —, así
// que el ENCARGADO podía apretarlo: el jefe de tráfico, que por diseño no ve
// una sola cifra de dinero de la flota, emitía comprobantes fiscales con los
// importes del flete a la vista para poder hacerlo.
//
// Quién sí: el DUEÑO (flota_admin) y el CONTADOR — el que declara el perfil
// fiscal en su panel y el que firma. El encargado NO, y esa exclusión es el
// hallazgo entero. `superadmin` entra por el mismo criterio que las demás
// puertas de este archivo (soporte de Likida operando la cuenta).
// `captura_cp` (1037): la persona de Carta Porte timbra los complementos de SU agente (es la única pantalla de dinero que ve).
const TIMBRA = new Set(['superadmin', 'flota_admin', 'contador', 'captura_cp']);

export function puedeExportar(rol: string): boolean {
  return EXPORTA.has(rol);
}

export function puedeAsignar(rol: string): boolean {
  return ASIGNA.has(rol);
}

export function puedeAdministrar(rol: string): boolean {
  return ADMINISTRA.has(rol);
}

// ── DECIDIR LO QUE «NECESITA ATENCIÓN» EN LIQUIDACIONES (30-nov-2026) ────────
//
// Una bitácora retenida (neto negativo, tipo sin regla, póliza provisional), una extraordinaria o una excepción que no dejó
// guardar el desglose espera a que una PERSONA decida: liberar y enviar, dejarla pendiente con una nota, o descartarla.
// Deciden el dueño (y el soporte de Likida) y Nómina y RH (`nomina`, 0949): es su nómina la que sale. El contador ve la
// bandeja (área dinero) pero NO decide; el encargado no la ve. Toda decisión deja su evento con el actor.
const DECIDE_ATENCION = new Set(['superadmin', 'flota_admin', 'nomina']);

/** Liberar, dejar pendiente o descartar una bitácora que necesita atención. Ver DECIDE_ATENCION. */
export function puedeDecidirAtencion(rol: string): boolean {
  return DECIDE_ATENCION.has(rol);
}

/** Emitir el CFDI (y capturar los datos fiscales que van dentro). Ver TIMBRA. */
export function puedeTimbrar(rol: string): boolean {
  return TIMBRA.has(rol);
}

// ── EDITAR EL CATÁLOGO OPERATIVO (W2 «producto», 1-oct-2026) ────────────────
//
// Operadores, unidades, jornada y patios son DATOS OPERATIVOS de la flota, no
// dinero ni configuración de la cuenta. La auditoría (producto-dashboard)
// encontró que `puedeAdministrar` —solo dueño— los gobernaba, mientras
// `roles.ts` le anuncia al encargado «despacha y da seguimiento: viajes,
// operadores, unidades». En una flota de 250 camiones con rotación diaria de
// choferes y unidades a taller, quien corrige un teléfono, da de baja a un
// chofer o marca una unidad fuera de servicio es el jefe de tráfico, no el
// dueño.
//
// Quién: el dueño, el soporte de Likida (`superadmin`) y el ENCARGADO. El
// contador NO: vive del dinero y del papel, y no opera el parque.
//
// LO QUE ESTE PERMISO NO DA, y por eso es otra puerta que `puedeAdministrar`:
//   · dinero, tarifas, clientes, llaves de API, usuarios, política de gasto —
//     siguen siendo del dueño;
//   · tocar lo de OTRO PATIO: un encargado con patio asignado (app_user.
//     terminal_id, 0460) solo corrige operadores, unidades y jornadas de ese
//     patio (`lib/auth/patio.ts`). Sin patio = toda la flota, igual que hoy.
const EDITA_CATALOGO = new Set(['superadmin', 'flota_admin', 'encargado']);

/** Corregir, dar de baja y capturar operadores, unidades y jornadas. NO es
 *  `puedeAdministrar` (dinero y configuración) y se acota al patio del jefe. */
export function puedeEditarCatalogoOperativo(rol: string): boolean {
  return EDITA_CATALOGO.has(rol);
}
