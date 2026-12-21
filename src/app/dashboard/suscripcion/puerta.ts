import type { FacturaSaas, Suscripcion } from '@/lib/saas/suscripcion';

/**
 * ¿La flota tiene algo que ver o pagar en «Plan y facturación»? Una suscripción de Stripe, un plan con pago detenido o una factura sin pagar.
 * Las facturas que no se pudieron leer (`null`) cuentan como «puede haber»: una falla no esconde un cobro.
 */
export function tieneCobroQueAtender(s: Pick<Suscripcion, 'estado' | 'stripeSubscriptionId'> | null, facturas: ReadonlyArray<Pick<FacturaSaas, 'estado'>> | null): boolean {
  if (s && (s.stripeSubscriptionId || s.estado === 'morosa' || s.estado === 'pausada')) return true;
  return facturas === null || facturas.some((f) => f.estado === 'pendiente' || f.estado === 'fallida');
}

/** ¿Esta persona puede contratar un plan aquí? Sin suscripción, con permiso de administrar y con el cobro conectado: es la única pantalla que lo permite. */
export function puedeContratarAqui(s: Pick<Suscripcion, 'estado'> | null, administra: boolean, hayCobro: boolean): boolean {
  return administra && hayCobro && (s === null || s.estado === 'prueba' || s.estado === 'cancelada');
}
