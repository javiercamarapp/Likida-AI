import type { FacturaSaas, Suscripcion } from '@/lib/saas/suscripcion';

/** ¿La flota tiene algo que ver o pagar en «Plan y facturación»? Una suscripción de Stripe, un plan con pago detenido o una factura sin pagar. */
export function tieneCobroQueAtender(s: Pick<Suscripcion, 'estado' | 'stripeSubscriptionId'> | null, facturas: ReadonlyArray<Pick<FacturaSaas, 'estado'>> | null): boolean {
  if (s && (s.stripeSubscriptionId || s.estado === 'morosa' || s.estado === 'pausada')) return true;
  return Boolean(facturas?.some((f) => f.estado === 'pendiente' || f.estado === 'fallida'));
}
