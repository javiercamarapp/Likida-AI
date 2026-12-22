import { logger } from '@/lib/logger';
import { contarEscalados } from '@/lib/likida/analytics';
import { corridasPorDia, type AgenteConCorridas, type DiaCorridas } from '@/lib/likida/agentes/corridas';
import { getPorFacturar, resumen } from '@/lib/likida/facturacion/pendientes';
import { cifrasDeBandeja, filasDeBandeja } from '@/lib/likida/vigia/bandeja_atencion';
import { cargarTablero, TOPE_CONVERSACIONES_TABLERO } from '@/lib/likida/vigia/repo';
import { contarAceptados, contarViajesVivos } from './conductores/datos';

// ═══════════════════════════════════════════════════════════════════════════
// LAS CIFRAS DE LA PORTADA «AGENTES» que salen de la ficha de cada agente. Se leen con el MISMO lector que la ficha, para que la tarjeta
// y la pantalla que abre digan lo mismo. Solo leen; `null` = la lectura falló («sin dato»), nunca 0.
// ═══════════════════════════════════════════════════════════════════════════

async function seguro<T>(nombre: string, tenantId: string, f: () => Promise<T>): Promise<T | null> {
  try { return await f(); } catch (e) {
    // Sin el mensaje de la base: puede traer datos de la flota.
    logger.warn(nombre, { tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return null;
  }
}

/** `hayMas`: la bandeja lee hasta un tope de hilos; con el tope lleno, las tres cifras son un mínimo. */
export interface CifrasVigiaPortada { abiertas: number; sinResponder: number; porAprobar: number; hayMas: boolean }

/** Servicio al cliente: las cifras de su Bandeja. */
export const leerVigiaPortada = (tenantId: string, ahoraMs: number): Promise<CifrasVigiaPortada | null> => seguro('agentes.portada_vigia', tenantId, async () => {
  const d = await cargarTablero(tenantId, new Date(ahoraMs));
  const c = cifrasDeBandeja(filasDeBandeja(d, ahoraMs));
  return { abiertas: c.total, sinResponder: c.sinResponder, porAprobar: c.porAprobar, hayMas: d.conversaciones.length >= TOPE_CONVERSACIONES_TABLERO };
});

/** Cada conteo degrada solo: si uno falla, los otros dos se muestran. */
export interface CifrasConductoresPortada { enCurso: number | null; aceptados: number | null; sinAceptar: number | null }

/** Apoyo a conductores: tres conteos en la base, los de su tira. */
export async function leerConductoresPortada(tenantId: string): Promise<CifrasConductoresPortada> {
  const [enCurso, aceptados, sinAceptar] = await Promise.all([contarViajesVivos, contarAceptados, contarEscalados]
    .map((f) => seguro('agentes.portada_conductores', tenantId, () => f(tenantId))));
  return { enCurso, aceptados, sinAceptar };
}

export interface CifrasComprobantesPortada { porFacturar: number; monto: number; vencidos: number }

/** Comprobantes y facturas: los tickets sin CFDI de la ventana de su ficha, con su mismo resumen. */
export const leerComprobantesPortada = (tenantId: string, hoy: string): Promise<CifrasComprobantesPortada | null> => seguro('agentes.portada_comprobantes', tenantId, async () => {
  const r = resumen(await getPorFacturar(tenantId, hoy));
  return { porFacturar: r.total, monto: r.montoTotal, vencidos: r.vencidos };
});

/** La actividad de 14 días de los agentes que ESTE usuario abre. */
export const leerActividadPortada = (tenantId: string, agentes: readonly AgenteConCorridas[], hoy: string): Promise<DiaCorridas[] | null> =>
  seguro('agentes.portada_actividad', tenantId, () => corridasPorDia(tenantId, agentes, hoy));
