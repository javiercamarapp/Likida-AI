// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 13, MEDIO (residual del ALTO 3 de la ronda 12): el webhook de
// Stripe —endpoint PÚBLICO que convierte un pago en plan activo— no tenía
// route-test. Este prueba la puerta: firma inválida → 401, sin secreto → 503,
// evento repetido → 200 con repetido:true, y el 500 con desmarcado cuando la
// aplicación falla (para que el reintento de Stripe pueda volver a aplicar).
//
// AUDITORÍA EXTERNA 16-ago (P1 billing-reliability): las ramas de fallo
// LÓGICO de aplicar() —checkout sin tenant, suscripción sin tenant, price
// sin plan, invoice sin tenant— hacían log + return, o sea marker de
// idempotencia intacto + 200 → Stripe jamás reintentaba y el pago se perdía
// en silencio. Ahora LANZAN, y aquí se fija cada rama: 500 + marker borrado
// (el reintento podrá aplicar). El contraste también se fija: un tipo de
// evento que NO nos concierne sigue contestando 200 sin lanzar.
// ═══════════════════════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

const firmaValida = vi.fn(() => true);
const configurado = vi.fn(() => true);
// DAT-32: por defecto el evento viene del mismo modo que la llave. Las pruebas
// del candado lo ponen en false a propósito.
const modoCoincide = vi.fn((_livemode: unknown) => true);
const marcar = vi.fn(async (): Promise<'nueva' | 'pendiente' | 'aplicada'> => 'nueva');
const sellar = vi.fn(async () => {});
const aplicarSuscripcion = vi.fn(async () => {});
const aplicarFactura = vi.fn(async () => {});
const tenantDeCustomer = vi.fn(async (): Promise<string | null> => 't-1');
const planDePrice = vi.fn(async (): Promise<string | null> => 'basico');
const cancelarFacturaDeStripe = vi.fn(async () => 'cancelada' as const);
const facturaDePaymentIntent = vi.fn(async (_pi: string): Promise<string | null> => null);

vi.mock('@/lib/saas/stripe', () => ({
  verificarFirmaStripe: firmaValida, webhookConfigurado: configurado, eventoEnModoDeLaLlave: modoCoincide, facturaDePaymentIntent,
}));
vi.mock('@/lib/saas/suscripcion', () => ({
  marcarEvento: marcar, sellarEventoAplicado: sellar, aplicarSuscripcion, aplicarFactura,
  estadoDesdeStripe: vi.fn(() => 'activa'), tenantDeCustomer, planDePrice,
  cancelarFacturaDeStripe,
}));
// F41: un limitador de ventana fija DE VERDAD (cuenta por llave y niega al pasar el límite) y la IP de cada petición
// controlable, para probar el tope por IP y el agregado.
// R3-9: HONRA `fallaCerrado` como el real (`decidirRateLimit`, ratelimit.ts) con Redis configurado y caído a media petición:
// sin la opción el default es CERRADO (niega) y con `fallaCerrado: false` degrada al conteo local. El doble anterior ignoraba
// las opciones y ninguna prueba notaba si el cobro de firmas inválidas dejaba de pedirla.
const cuentasLimite = new Map<string, number>();
/** `true` = Redis configurado pero no responde. */
let redisCaido = false;
const rate = vi.fn(async (llave: string, limite: number, _ventanaMs: number, opciones?: { fallaCerrado?: boolean }) => {
  if (redisCaido && (opciones?.fallaCerrado ?? true)) return false;
  const n = (cuentasLimite.get(llave) ?? 0) + 1;
  cuentasLimite.set(llave, n);
  return n <= limite;
});
let ipActual = '203.0.113.7';
vi.mock('@/lib/ratelimit', () => ({ rateLimit: rate, clientIp: () => ipActual, bodyExcede: vi.fn(() => false) }));
const logWarn = vi.fn();
const logError = vi.fn();
const logInfo = vi.fn();
vi.mock('@/lib/logger', () => ({ logger: { info: logInfo, warn: logWarn, error: logError } }));
const registrarEvento = vi.fn(async (_ev: unknown) => {});
vi.mock('@/lib/seguridad/eventos', () => ({ registrarEventoSeguridad: registrarEvento }));

// La marca NO se borra jamás desde 0132; `borrado` queda para AFIRMAR que
// ningún camino la borra (el modo de falla "marca huérfana" murió).
const borrado = vi.fn((_tabla: string, _col: string, _id: string) => ({ error: null }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => ({ delete: () => ({ eq: (col: string, id: string) => borrado(tabla, col, id) }) }),
  }),
}));

const { POST } = await import('./route');
const { reiniciarAvisosAcotados } = await import('@/lib/seguridad/aviso_acotado_webhook');

function req(body: unknown, firma?: string): NextRequest {
  return new NextRequest('https://x/stripe/webhook', {
    method: 'POST',
    headers: { 'stripe-signature': firma ?? 'firma', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  firmaValida.mockClear(); configurado.mockClear(); marcar.mockClear();
  aplicarSuscripcion.mockClear(); aplicarFactura.mockClear();
  tenantDeCustomer.mockClear(); planDePrice.mockClear(); borrado.mockClear();
  firmaValida.mockImplementation(() => true); configurado.mockImplementation(() => true);
  modoCoincide.mockClear(); modoCoincide.mockImplementation(() => true);
  marcar.mockImplementation(async () => 'nueva'); sellar.mockClear();
  aplicarSuscripcion.mockImplementation(async () => {}); aplicarFactura.mockImplementation(async () => {});
  tenantDeCustomer.mockImplementation(async () => 't-1');
  planDePrice.mockImplementation(async () => 'basico');
  cancelarFacturaDeStripe.mockClear();
  cuentasLimite.clear(); rate.mockClear(); ipActual = '203.0.113.7'; redisCaido = false;
  logWarn.mockClear(); logError.mockClear(); logInfo.mockClear(); registrarEvento.mockClear();
  reiniciarAvisosAcotados();
});

describe('POST /api/stripe/webhook — la puerta del plan', () => {
  it('un body chunked excesivo se corta durante la lectura, antes de verificar firma', async () => {
    let pedidos = 0;
    const cuerpo = new ReadableStream<Uint8Array>({
      pull(controlador) {
        pedidos += 1;
        if (pedidos > 40) { controlador.close(); return; }
        controlador.enqueue(new Uint8Array(64 * 1024).fill(120));
      },
    });
    const solicitud = new NextRequest('https://x/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'firma', 'content-type': 'application/json' },
      body: cuerpo,
      duplex: 'half',
    });

    const r = await POST(solicitud);

    expect(r.status).toBe(413);
    expect(pedidos).toBeLessThanOrEqual(18);
    expect(firmaValida).not.toHaveBeenCalled();
  });

  it('sin secreto configurado contesta 503 y NO procesa', async () => {
    configurado.mockReturnValueOnce(false);
    const r = await POST(req({ id: 'evt-1', type: 'x', data: { object: {} } }));
    expect(r.status).toBe(503);
    expect(marcar).not.toHaveBeenCalled();
  });

  it('firma inválida contesta 401', async () => {
    firmaValida.mockReturnValueOnce(false);
    const r = await POST(req({ id: 'evt-1', type: 'x', data: { object: {} } }));
    expect(r.status).toBe(401);
    expect(marcar).not.toHaveBeenCalled();
  });

  it('evento NUEVO: marca, aplica y contesta 200', async () => {
    const r = await POST(req({
      id: 'evt-1', type: 'customer.subscription.created',
      data: { object: { id: 'sub-1', customer: 'cus-1', items: { data: [{ price: { id: 'price-1' } }] }, status: 'active' } },
    }));
    expect(marcar).toHaveBeenCalledWith('evt-1', 'customer.subscription.created', expect.objectContaining({ id: 'sub-1' }));
    expect(aplicarSuscripcion).toHaveBeenCalled();
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });

  it('evento REPETIDO (ya aplicado): 200 con repetido:true y NO aplica', async () => {
    marcar.mockResolvedValueOnce('aplicada');
    const r = await POST(req({
      id: 'evt-1', type: 'customer.subscription.created',
      data: { object: { id: 'sub-1', customer: 'cus-1', items: { data: [{ price: { id: 'price-1' } }] }, status: 'active' } },
    }));
    expect(aplicarSuscripcion).not.toHaveBeenCalled();
    expect(await r.json()).toEqual({ ok: true, repetido: true });
  });

  it('si aplicar falla: 500, la marca NO se borra y queda SIN sellar — el reintento la re-aplica', async () => {
    aplicarSuscripcion.mockRejectedValueOnce(new Error('la base se cayó'));
    const r = await POST(req({
      id: 'evt-1', type: 'customer.subscription.created',
      data: { object: { id: 'sub-1', customer: 'cus-1', items: { data: [{ price: { id: 'price-1' } }] }, status: 'active' } },
    }));
    expect(r.status).toBe(500);
    expect(borrado).not.toHaveBeenCalled();
    expect(sellar).not.toHaveBeenCalled();
  });

  it("evento PENDIENTE (intento anterior muerto a medias): se RE-aplica y se sella", async () => {
    marcar.mockResolvedValueOnce('pendiente');
    const r = await POST(req({
      id: 'evt-1', type: 'customer.subscription.created',
      data: { object: { id: 'sub-1', customer: 'cus-1', items: { data: [{ price: { id: 'price-1' } }] }, status: 'active' } },
    }));
    expect(r.status).toBe(200);
    expect(aplicarSuscripcion).toHaveBeenCalled();
    expect(sellar).toHaveBeenCalledWith('evt-1');
  });
});

// Las ramas que ANTES hacían log + return: quedaban como "aplicadas" con 200
// y Stripe no volvía jamás — un pago real sin aplicar, en silencio. Cada una
// tiene que lanzar: 500 con la marca SIN sellar (0132) = el reintento entra
// como 'pendiente' y re-aplica. La marca no se borra en ningún camino.
describe('las ramas de fallo lógico LANZAN para entrar al camino de retry', () => {
  it('checkout sin tenant (ni client_reference_id ni metadata): 500 sin sellar', async () => {
    const r = await POST(req({
      id: 'evt-c1', type: 'checkout.session.completed',
      data: { object: { subscription: 'sub-1' } },
    }));
    expect(r.status).toBe(500);
    expect(borrado).not.toHaveBeenCalled();
    expect(sellar).not.toHaveBeenCalled();
  });

  it('checkout sin subscription: 500 sin sellar (nuestros checkouts siempre son de suscripción)', async () => {
    const r = await POST(req({
      id: 'evt-c2', type: 'checkout.session.completed',
      data: { object: { client_reference_id: 't-1' } },
    }));
    expect(r.status).toBe(500);
    expect(borrado).not.toHaveBeenCalled();
    expect(sellar).not.toHaveBeenCalled();
  });

  it('checkout COMPLETO (tenant + subscription): 200 ok', async () => {
    const r = await POST(req({
      id: 'evt-c3', type: 'checkout.session.completed',
      data: { object: { client_reference_id: 't-1', subscription: 'sub-1' } },
    }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(borrado).not.toHaveBeenCalled();
  });

  it('suscripción sin tenant (sin metadata y customer desconocido): 500, NO aplica, sin sellar', async () => {
    tenantDeCustomer.mockResolvedValueOnce(null);
    const r = await POST(req({
      id: 'evt-s1', type: 'customer.subscription.updated',
      data: { object: { id: 'sub-1', customer: 'cus-x', items: { data: [{ price: { id: 'price-1' } }] }, status: 'active' } },
    }));
    expect(r.status).toBe(500);
    expect(aplicarSuscripcion).not.toHaveBeenCalled();
    expect(borrado).not.toHaveBeenCalled();
    expect(sellar).not.toHaveBeenCalled();
  });

  it('price sin plan que le corresponda: 500, NO aplica, sin sellar', async () => {
    planDePrice.mockResolvedValueOnce(null);
    const r = await POST(req({
      id: 'evt-s2', type: 'customer.subscription.created',
      data: { object: { id: 'sub-1', customer: 'cus-1', items: { data: [{ price: { id: 'price-nuevo' } }] }, status: 'active' } },
    }));
    expect(r.status).toBe(500);
    expect(aplicarSuscripcion).not.toHaveBeenCalled();
    expect(borrado).not.toHaveBeenCalled();
    expect(sellar).not.toHaveBeenCalled();
  });

  it('invoice sin tenant (customer desconocido): 500, NO registra, sin sellar', async () => {
    tenantDeCustomer.mockResolvedValueOnce(null);
    const r = await POST(req({
      id: 'evt-f1', type: 'invoice.paid',
      data: { object: { id: 'in-1', customer: 'cus-x', amount_paid: 240000, currency: 'mxn' } },
    }));
    expect(r.status).toBe(500);
    expect(aplicarFactura).not.toHaveBeenCalled();
    expect(borrado).not.toHaveBeenCalled();
    expect(sellar).not.toHaveBeenCalled();
  });

  // ═══════════════════════════════════════════════════════════════════════
  // DAT-23 (auditoría prod) — LAS FECHAS DE LA FACTURA ERAN LAS DE LONDRES.
  //
  // El periodo y el sello del pago se sacaban de `toISOString().slice(0,10)`
  // y de `new Date()`. Con el peor caso —las 19:00 del 31 de diciembre en
  // México, que en UTC ya es el 1 de enero— el periodo se guardaba corrido un
  // día (y el índice `una_por_periodo` de la 0057 dejaba de chocar con el que
  // ya existía: DOS facturas del mismo mes) y `pagada_en` fechaba el
  // REINTENTO del webhook, no el cobro.
  // ═══════════════════════════════════════════════════════════════════════
  const NOCHEVIEJA_19_MX_UNIX = Date.UTC(2027, 0, 1, 1, 0, 0) / 1000; // 31-dic-2026 19:00 CDMX

  it('el periodo se guarda en días de MÉXICO, no en el día UTC del instante', async () => {
    const r = await POST(req({
      id: 'evt-f9', type: 'invoice.paid',
      data: {
        object: {
          id: 'in-9', customer: 'cus-1', amount_paid: 240000, currency: 'mxn',
          lines: { data: [{ period: { start: NOCHEVIEJA_19_MX_UNIX, end: NOCHEVIEJA_19_MX_UNIX } }] },
        },
      },
    }));
    expect(r.status).toBe(200);
    const datos = (aplicarFactura.mock.calls[0] as unknown[])[0] as { periodoInicio: string; periodoFin: string };
    expect(datos.periodoInicio).toBe('2026-12-31');
    expect(datos.periodoFin).toBe('2026-12-31');
    // El día UTC de ese mismo instante — lo que se guardaba antes.
    expect(new Date(NOCHEVIEJA_19_MX_UNIX * 1000).toISOString().slice(0, 10)).toBe('2027-01-01');
  });

  it('`pagada_en` sale de Stripe (`status_transitions.paid_at`), no del reloj del webhook', async () => {
    const r = await POST(req({
      id: 'evt-f10', type: 'invoice.paid',
      data: {
        object: {
          id: 'in-10', customer: 'cus-1', amount_paid: 240000, currency: 'mxn',
          status_transitions: { paid_at: NOCHEVIEJA_19_MX_UNIX },
        },
      },
    }));
    expect(r.status).toBe(200);
    const datos = (aplicarFactura.mock.calls[0] as unknown[])[0] as { pagada: boolean; pagadaEn: string | null };
    expect(datos.pagada).toBe(true);
    expect(datos.pagadaEn).toBe('2027-01-01T01:00:00.000Z');
  });

  it('sin `paid_at` no se inventa: `pagadaEn` va null y el destino decide', async () => {
    const r = await POST(req({
      id: 'evt-f11', type: 'invoice.paid',
      data: { object: { id: 'in-11', customer: 'cus-1', amount_paid: 240000, currency: 'mxn' } },
    }));
    expect(r.status).toBe(200);
    const datos = (aplicarFactura.mock.calls[0] as unknown[])[0] as { pagadaEn: string | null };
    expect(datos.pagadaEn).toBeNull();
  });

  it('el CONTRASTE: un tipo de evento que no nos concierne contesta 200 sin lanzar', async () => {
    const r = await POST(req({
      id: 'evt-x1', type: 'payment_intent.created',
      data: { object: { id: 'pi-1' } },
    }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(borrado).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA PROD (22-ago-2026) · DAT-24, DAT-32, DAT-33 y DAT-40 — lo que este
// endpoint escribía mal sobre dinero real.
// ═══════════════════════════════════════════════════════════════════════════

describe('DAT-24 · el cobro fallido no vale $0', () => {
  it('en `invoice.payment_failed` el monto sale de amount_due, no de amount_paid (que es 0)', async () => {
    const r = await POST(req({
      id: 'evt-pf', type: 'invoice.payment_failed', livemode: false,
      data: {
        object: {
          id: 'in-2', customer: 'cus-1', currency: 'mxn',
          // Así llega de verdad: NO viene `undefined`, viene CERO — porque
          // justamente no se pagó. Con `amount_paid ?? amount_due` el `??` no
          // salta el 0 y la pantalla decía "transfiere $0.00".
          amount_paid: 0, amount_remaining: 1160000, amount_due: 1160000,
        },
      },
    }));
    expect(r.status).toBe(200);
    expect(aplicarFactura).toHaveBeenCalledWith(expect.objectContaining({ monto: 11600, pagada: false }));
  });

  it('en `invoice.paid` sigue mandando lo PAGADO', async () => {
    await POST(req({
      id: 'evt-ok', type: 'invoice.paid',
      data: { object: { id: 'in-3', customer: 'cus-1', currency: 'mxn', amount_paid: 1160000, amount_due: 1160000 } },
    }));
    expect(aplicarFactura).toHaveBeenCalledWith(expect.objectContaining({ monto: 11600, pagada: true }));
  });
});

describe('A37-S61-03 · el desglose de IVA que Stripe itemizó llega a la factura', () => {
  it('invoice.paid con IVA itemizado que cuadra: subtotal e iva viajan a aplicarFactura', async () => {
    await POST(req({
      id: 'evt-iva', type: 'invoice.paid',
      data: { object: { id: 'in-iva', customer: 'cus-1', currency: 'mxn', amount_paid: 1160000, total: 1160000, tax: 160000, subtotal: 1000000, total_excluding_tax: 1000000 } },
    }));
    expect(aplicarFactura).toHaveBeenCalledWith(expect.objectContaining({ monto: 11600, subtotal: 10000, iva: 1600 }));
  });

  it('sin `tax` NO se inventa desglose: va null y la factura sigue sin poder timbrarse a ciegas', async () => {
    await POST(req({
      id: 'evt-sin-iva', type: 'invoice.paid',
      data: { object: { id: 'in-si', customer: 'cus-1', currency: 'mxn', amount_paid: 1160000, total: 1160000 } },
    }));
    expect(aplicarFactura).toHaveBeenCalledWith(expect.objectContaining({ subtotal: null, iva: null }));
  });

  it('el cobro fallido no lleva desglose (no hay nada que timbrar)', async () => {
    await POST(req({
      id: 'evt-pf-iva', type: 'invoice.payment_failed',
      data: { object: { id: 'in-pfi', customer: 'cus-1', currency: 'mxn', amount_due: 1160000, amount_paid: 0, total: 1160000, tax: 160000, total_excluding_tax: 1000000 } },
    }));
    expect(aplicarFactura).toHaveBeenCalledWith(expect.objectContaining({ pagada: false, subtotal: null, iva: null }));
  });
});

describe('DAT-32 · un evento de otro modo (test/live) no toca la base', () => {
  it('contesta 400, NO marca el evento y NO aplica nada', async () => {
    modoCoincide.mockReturnValueOnce(false);
    const r = await POST(req({
      id: 'evt-sandbox', type: 'invoice.paid', livemode: false,
      data: { object: { id: 'in-9', customer: 'cus-1', amount_paid: 1160000, currency: 'mxn' } },
    }));
    expect(r.status).toBe(400);
    // NO se marca: marcarlo lo daría por atendido para siempre. Lo que hace
    // falta es que quede visible como entrega fallida en el panel de Stripe.
    expect(marcar).not.toHaveBeenCalled();
    expect(aplicarFactura).not.toHaveBeenCalled();
  });
});

describe('DAT-40 · el fin de periodo con la API nueva de Stripe', () => {
  it('lo lee del ITEM cuando la suscripción ya no lo trae (API ≥ 2025-03-31)', async () => {
    // MEDIODÍA UTC a propósito: esta prueba mide de DÓNDE se lee el fin de
    // periodo (del item, no de la suscripción), no en qué zona se convierte.
    // Con medianoche UTC el instante cae el día anterior en México y el caso
    // fallaba por el corrimiento de zona —que es lo que mide DAT-23— en vez
    // de por lo que vino a fijar.
    const fin = Math.floor(Date.UTC(2026, 8, 30, 12) / 1000);
    await POST(req({
      id: 'evt-cp', type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub-1', customer: 'cus-1', status: 'active',
          items: { data: [{ price: { id: 'price-1' }, current_period_end: fin }] },
        },
      },
    }));
    // Sin esto quedaba NULL y la pantalla decía "Sin fecha de corte" de una
    // flota que sí tiene corte.
    expect(aplicarSuscripcion).toHaveBeenCalledWith(expect.objectContaining({ periodoFin: '2026-09-30' }));
  });
});

describe('DAT-33 · lo que se devuelve o se anula deja de estar cobrado', () => {
  it('`invoice.voided` cancela la factura', async () => {
    const r = await POST(req({ id: 'evt-v', type: 'invoice.voided', data: { object: { id: 'in-5' } } }));
    expect(r.status).toBe(200);
    // BACK-C4-1: la anulación entra al ledger de orden. Estos eventos de prueba
    // no traen `created`, así que viaja `undefined` — y eso también es contrato:
    // sin marca de orden, `cancelarFacturaDeStripe` se comporta como siempre.
    expect(cancelarFacturaDeStripe).toHaveBeenCalledWith('in-5', '02', undefined, undefined);
  });

  it('`charge.refunded` cancela por la factura del cargo, con lo reembolsado', async () => {
    await POST(req({
      id: 'evt-r', type: 'charge.refunded',
      data: { object: { id: 'ch-1', invoice: 'in-6', amount: 1160000, amount_refunded: 1160000 } },
    }));
    expect(cancelarFacturaDeStripe).toHaveBeenCalledWith('in-6', '02', 11600, undefined);
  });

  it('un cargo suelto (sin factura nuestra) contesta 200 sin tocar nada', async () => {
    const r = await POST(req({
      id: 'evt-r2', type: 'charge.refunded',
      data: { object: { id: 'ch-2', invoice: null, amount_refunded: 5000 } },
    }));
    expect(r.status).toBe(200);
    expect(cancelarFacturaDeStripe).not.toHaveBeenCalled();
  });

  it('A37-S10-03: charge.refunded SIN `invoice` (API basil) resuelve la factura por payment_intent y cancela', async () => {
    facturaDePaymentIntent.mockResolvedValueOnce('in-basil');
    const r = await POST(req({
      id: 'evt-b1', type: 'charge.refunded',
      data: { object: { id: 'ch-b', payment_intent: 'pi-1', amount: 1160000, amount_refunded: 1160000 } },
    }));
    expect(r.status).toBe(200);
    expect(facturaDePaymentIntent).toHaveBeenCalledWith('pi-1');
    expect(cancelarFacturaDeStripe).toHaveBeenCalledWith('in-basil', '02', 11600, undefined);
  });

  it('A37-S10-03: sin `invoice` y Stripe dice que el pago no es de una factura → cargo suelto, 200 sin cancelar', async () => {
    facturaDePaymentIntent.mockResolvedValueOnce(null);
    const r = await POST(req({
      id: 'evt-b2', type: 'charge.refunded',
      data: { object: { id: 'ch-b2', payment_intent: 'pi-2', amount_refunded: 5000 } },
    }));
    expect(r.status).toBe(200);
    expect(cancelarFacturaDeStripe).not.toHaveBeenCalled();
  });

  it('A37-S10-03: si la consulta a Stripe FALLA, 500 para que Stripe reintente (no se da el reembolso por ignorado)', async () => {
    facturaDePaymentIntent.mockRejectedValueOnce(new Error('Stripe caído'));
    const r = await POST(req({
      id: 'evt-b3', type: 'charge.refunded',
      data: { object: { id: 'ch-b3', payment_intent: 'pi-3', amount_refunded: 1000 } },
    }));
    expect(r.status).toBe(500);
    expect(cancelarFacturaDeStripe).not.toHaveBeenCalled();
  });

  it('`credit_note.created` manda el TOTAL acreditado: una nota parcial no anula el CFDI', async () => {
    await POST(req({
      id: 'evt-cn', type: 'credit_note.created',
      data: { object: { id: 'cn-1', invoice: 'in-7', total: 116000 } },
    }));
    expect(cancelarFacturaDeStripe).toHaveBeenCalledWith('in-7', '02', 1160, undefined);
  });

  // ═══════════════════════════════════════════════════════════════════════
  // AUDITORÍA 18-c4 · BACK-C4-1 — la guardia de orden de RES-11 llegó a la
  // suscripción y no a la factura. El `switch` es quien tiene que obligar a
  // cada rama a cruzarla, así que se fija AQUÍ, en el repartidor.
  // ═══════════════════════════════════════════════════════════════════════
  it('el `created` del evento viaja a las DOS familias de factura, no solo a la suscripción', async () => {
    await POST(req({
      id: 'evt-p', type: 'invoice.paid', created: 1_755_801_600,
      data: { object: { id: 'in-8', customer: 'cus-1', amount_paid: 1160000, currency: 'mxn' } },
    }));
    expect(aplicarFactura).toHaveBeenCalledWith(
      expect.objectContaining({ stripeInvoiceId: 'in-8', eventoCreadoUnix: 1_755_801_600 }),
    );

    await POST(req({
      id: 'evt-v2', type: 'invoice.voided', created: 1_755_801_700,
      data: { object: { id: 'in-9' } },
    }));
    expect(cancelarFacturaDeStripe).toHaveBeenCalledWith('in-9', '02', undefined, 1_755_801_700);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F41 (escaneo de seguridad 2-dic-2026): cada petición sin firma hacía un
// `logger.warn` (en producción se replica a Sentry, con flush) y esperaba una
// RPC. El endpoint es público: un lazo anónimo agotaba la cuota de Sentry y
// escondía los errores de facturación de verdad. Se acota la VIGILANCIA, no
// el tráfico: la respuesta sigue siendo 401 y un evento bien firmado no pasa
// por ningún límite de esto.
// ═══════════════════════════════════════════════════════════════════════════
describe('F41: el ruido de las firmas inválidas está acotado', () => {
  const malo = () => req({ id: 'evt-x', type: 'x', data: { object: {} } }, 'firma-falsa');

  it('200 intentos sin firma desde una IP: todos 401, a lo más 1 warn (Sentry) y 20 RPC de seguridad', async () => {
    firmaValida.mockImplementation(() => false);
    for (let i = 0; i < 200; i++) expect((await POST(malo())).status).toBe(401);
    expect(logWarn).toHaveBeenCalledTimes(1); // la PRIMERA sí avisa: un secreto mal rotado sigue dando señal
    expect(registrarEvento).toHaveBeenCalledTimes(20);
    expect(marcar).not.toHaveBeenCalled();
  });

  it('desde 200 IPs distintas (400 intentos): el agregado también topa la RPC (120) y el warn sigue siendo 1', async () => {
    firmaValida.mockImplementation(() => false);
    for (let i = 0; i < 400; i++) {
      ipActual = `198.51.100.${i % 200}`;
      expect((await POST(malo())).status).toBe(401);
    }
    expect(logWarn).toHaveBeenCalledTimes(1);
    expect(registrarEvento).toHaveBeenCalledTimes(120);
  });

  it('la primera firma inválida SÍ deja constancia: un warn y el evento de seguridad (severidad alta)', async () => {
    firmaValida.mockImplementation(() => false);
    expect((await POST(malo())).status).toBe(401);
    expect(logWarn).toHaveBeenCalledWith('stripe.webhook.firma_invalida', {});
    expect(registrarEvento).toHaveBeenCalledWith({ origen: 'stripe_webhook', tipo: 'firma_invalida', severidad: 'alta' });
  });

  it('R3-9: con Redis CAÍDO la firma inválida sigue contestando 401 y SIGUE dejando su aviso y su evento de seguridad (el cobro degrada al conteo local)', async () => {
    firmaValida.mockImplementation(() => false);
    redisCaido = true;
    expect((await POST(malo())).status).toBe(401);
    expect(logWarn, 'sin `fallaCerrado: false` el cobro se negaba y el aviso se perdía en silencio').toHaveBeenCalledWith('stripe.webhook.firma_invalida', {});
    expect(registrarEvento).toHaveBeenCalledWith({ origen: 'stripe_webhook', tipo: 'firma_invalida', severidad: 'alta' });
    expect(marcar).not.toHaveBeenCalled();
  });

  it('R3-9: con Redis caído el tope por IP sigue acotando el ruido con el conteo local (200 intentos: todos 401 y a lo más 20 eventos)', async () => {
    firmaValida.mockImplementation(() => false);
    redisCaido = true;
    for (let i = 0; i < 200; i++) expect((await POST(malo())).status).toBe(401);
    expect(registrarEvento).toHaveBeenCalledTimes(20);
    expect(logWarn).toHaveBeenCalledTimes(1);
  });

  it('R3-9: el doble honra la opción — con Redis caído, un cobro SIN fallaCerrado niega y uno con fallaCerrado:false cuenta (control de la prueba)', async () => {
    redisCaido = true;
    expect(await rate('control', 5, 60_000)).toBe(false);
    expect(await rate('control', 5, 60_000, { fallaCerrado: true })).toBe(false);
    expect(await rate('control', 5, 60_000, { fallaCerrado: false })).toBe(true);
    redisCaido = false;
    expect(await rate('control', 5, 60_000)).toBe(true);
  });

  it('sin secreto configurado: 100 peticiones → 503 en todas y a lo más 1 logger.error', async () => {
    configurado.mockImplementation(() => false);
    for (let i = 0; i < 100; i++) expect((await POST(malo())).status).toBe(503);
    expect(logError).toHaveBeenCalledTimes(1);
    expect(marcar).not.toHaveBeenCalled();
  });

  it('LEGÍTIMO: un evento bien firmado NO pasa por los límites de firmas inválidas, aunque esa IP ya los haya agotado', async () => {
    firmaValida.mockImplementation(() => false);
    for (let i = 0; i < 50; i++) await POST(malo());
    rate.mockClear();
    firmaValida.mockImplementation(() => true);
    const r = await POST(req({ id: 'evt-ok', type: 'tipo.que.no.nos.concierne', data: { object: {} } }));
    expect(r.status).toBe(200);
    expect(rate).not.toHaveBeenCalled();
    expect(marcar).toHaveBeenCalledTimes(1);
    expect(sellar).toHaveBeenCalledTimes(1);
  });
});
