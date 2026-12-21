// ═══════════════════════════════════════════════════════════════════════════
// Las dos flotas demo y sus lotes fijos. Cambiar un lote = otra flota (otros
// ids, otros montos); por eso llevan versión y no se tocan a la ligera.
// ═══════════════════════════════════════════════════════════════════════════

/** Dominio de los usuarios demo: reservado (RFC 2606), nunca entrega correo real. */
export const DOMINIO_DEMO = 'likida.test';

export const FLOTA_A = Object.freeze({
  clave: 'A',
  lote: 'flotas-demo:demo-transportes:v1',
  tenantId: 'd0e0d0e0-0a0a-4a0a-8a0a-00000000a001',
  nombre: 'Demo transportes',
  prefijoPrevio: null,
  razonSocial: 'Transportes Demostración del Norte SA de CV',
  rfc: 'TDN200115AB5', // dígito verificador válido (rfcChecksumOk)
  ciudad: 'Monterrey',
  cpFiscal: '64000',
  red: 'nacional',
  perfil: null, // perfil completo: los 6 agentes
  unidades: 48,
  operadores: 54,
  enRutaHoy: 7,
  dias: 90,
  patios: [['Patio Monterrey', 'MTY'], ['Patio Querétaro', 'QRO'], ['Patio Guadalajara', 'GDL']],
  // Los 9 tipos de usuario de 08-cuentas-general.md (mig. 1037).
  usuarios: [
    ['direccion', 'flota_admin'], ['trafico', 'encargado'], ['contabilidad', 'contador'], ['nomina', 'nomina'],
    ['peajes', 'finanzas'], ['cartaporte', 'captura_cp'], ['servicio', 'servicio_cliente'],
    ['monitoreo', 'monitoreo'], ['comprobantes', 'comprobantes'],
  ],
  prefijoCorreo: 'transportes',
  agentes: { liquidacion: true, peajes: true, cartaPorte: true, vigia: true, conductor: true, comprobantes: true },
});

// La flota B es una cuenta que YA existe en producción. Su id NO se escribe en el repo (es público y
// sin_tenants_reales_rastreados.test.ts lo prohíbe): se da al correr, con FLOTA_B_TENANT_ID, y conTenantId()
// lo valida. Las filas sembradas no dependen del id (sus uuid salen del lote), solo tenant_id.
export const FLOTA_B = Object.freeze({
  clave: 'B',
  lote: 'flotas-demo:demo-flota-regional:v1',
  tenantId: null,
  nombre: 'Demo flota regional',
  // Antes de renombrarla se acepta encontrarla con su nombre nuevo o con uno de demo («DEMO …», cuenta_demo.ts).
  prefijoPrevio: 'DEMO ',
  razonSocial: 'Autotransportes Regionales Demostración SA de CV',
  rfc: 'ARD190610QXA', // dígito verificador válido (rfcChecksumOk)
  ciudad: 'León',
  cpFiscal: '37000',
  red: 'regional',
  perfil: 'cinco_agentes',
  unidades: 32,
  operadores: 36,
  enRutaHoy: 6,
  dias: 90,
  patios: [['Patio León', 'LEO'], ['Patio Querétaro', 'QRO']],
  usuarios: [
    ['direccion', 'flota_admin'], ['trafico', 'encargado'], ['nomina', 'nomina'], ['peajes', 'finanzas'],
    ['cartaporte', 'captura_cp'], ['servicio', 'servicio_cliente'], ['monitoreo', 'monitoreo'],
  ],
  prefijoCorreo: 'regional',
  // Perfil cinco_agentes: Liquidación, Peajes, Carta Porte, Servicio al cliente y Apoyo a conductores.
  agentes: { liquidacion: true, peajes: true, cartaPorte: true, vigia: true, conductor: true, comprobantes: false },
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Copia de la flota con su tenant_id; falla si no es un uuid. */
export function conTenantId(flota, id) {
  const t = String(id ?? '').trim().toLowerCase();
  if (!UUID_RE.test(t)) throw new Error(`Flota ${flota.clave}: falta un tenant_id válido (FLOTA_${flota.clave}_TENANT_ID).`);
  return Object.freeze({ ...flota, tenantId: t });
}

/** Las dos flotas listas para sembrar: la B toma su id del entorno. */
export function flotasDelEntorno(env = process.env) {
  return [FLOTA_A, conTenantId(FLOTA_B, env.FLOTA_B_TENANT_ID)];
}

export function correoUsuario(flota, alias) {
  return `${alias}.${flota.prefijoCorreo}@${DOMINIO_DEMO}`;
}
