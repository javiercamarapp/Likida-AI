import type { ViajeCcp } from '@/lib/likida/carta_porte_datos';
import { numero } from '@/lib/formato';
import { tipoDeVehiculo, type TipoVehiculo } from '@/app/ui-proto/visual/vehiculo';

// Lo que enseña el protagonista de Carta Porte sobre un viaje: ruta, unidad, operador y la mercancía DECLARADA con su peso. PURO.
// Un peso sin capturar se dice; nunca se suma como 0 ni se convierte en porcentaje (Likida no conoce la capacidad del remolque).

/** Los renglones que caben en la tarjeta; el resto se cuenta y se lee al abrir el viaje. */
export const RENGLONES_VISIBLES = 3;

export interface EscenaViaje {
  folio: string; ruta: string | null; tipo: TipoVehiculo; unidad: string | null; operador: string | null;
  /** Datos del complemento ya capturados, «17 / 18». */
  transportista: string; cliente: string;
  carga: Array<{ id: string; descripcion: string; peso: string | null; peligroso: boolean }>;
  totalRenglones: number;
  /** La suma de lo declarado, solo si TODOS los renglones traen peso. */
  pesoTotal: string | null; sinPeso: number;
  hrefViaje: string; hrefBorrador: string;
}

export function escenaDeViaje(v: ViajeCcp, enlaces: { hrefViaje: string; hrefBorrador: string }): EscenaViaje {
  const sinPeso = v.mercancias.filter((m) => m.pesoKg === null).length;
  const conTotal = v.mercancias.length > 0 && sinPeso === 0;
  return {
    folio: v.folio ?? v.viajeId.slice(0, 8), ruta: v.origen && v.destino ? `${v.origen} → ${v.destino}` : v.origen ?? v.destino,
    tipo: tipoDeVehiculo(v.datos.unidad?.configVehicular), unidad: v.unidadEconomico, operador: v.operadorNombre,
    transportista: `${numero(18 - v.checklist.faltanTransportista)} / 18`, cliente: `${numero(19 - v.checklist.faltanCliente)} / 19`,
    carga: v.mercancias.slice(0, RENGLONES_VISIBLES).map((m) => ({ id: m.id, descripcion: m.descripcion, peso: m.pesoKg === null ? null : numero(m.pesoKg), peligroso: m.materialPeligroso === true })),
    totalRenglones: v.mercancias.length, pesoTotal: conTotal ? numero(v.mercancias.reduce((s, m) => s + (m.pesoKg ?? 0), 0)) : null, sinPeso, ...enlaces,
  };
}
