import { Fragment } from 'react';
import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { Insignia, Tarjeta } from '@/app/ui-proto/piezas';
import { mxn } from '@/lib/utils';
import type { Plan } from '@/lib/saas/suscripcion';
import { etiquetaIva } from '@/lib/saas/iva';

// ═══════════════════════════════════════════════════════════════════════════
// Los bloques visuales de Plan & Facturación, separados de la página.
//
// No es arquitectura por gusto, es el mismo motivo que `despacho/vista.tsx`: la
// página es un Server Component que empieza por `resolverTenantEfectivo`, así
// que NO se puede renderizar sin sesión — y CLAUDE.md pide mirar el render, no
// solo medirlo. Con los bloques aquí, el preview temporal importa EL MISMO
// componente que ve el cliente en vez de una copia con los mismos estilos, que
// solo se verificaría a sí misma.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * La tarjeta de un plan.
 *
 * TRES ESTADOS QUE SE VEN DISTINTO A PROPÓSITO:
 *  · sin `precioMensual` → "Sin precio configurado", nunca un $0.00 que se
 *    leería como gratis.
 *  · sin `stripePriceId` → se dice que no se puede contratar en línea, en vez
 *    de ofrecer un botón que reventaría al hacer clic.
 *  · el plan actual → se marca y no se ofrece contratar de nuevo.
 *
 * EL PRECIO NUNCA VA SOLO: al lado va si INCLUYE IVA o si el IVA va encima.
 * "$10,000/mes" a secas son $10,000 o $11,600 en la cuenta del cliente, y esos
 * $1,600 los descubría al conciliar. Cuando nadie lo declaró se dice eso mismo
 * ("IVA sin declarar") en vez de callarlo — y el cobro está bloqueado detrás.
 * Ver `lib/saas/iva.ts`.
 *
 * El botón lo pone la página (necesita el server action); aquí va como
 * `children` para que el preview pueda pintar la tarjeta sin uno.
 */
export function TarjetaPlan({
  plan, esActual, children, tr = trEs,
}: {
  plan: Plan;
  esActual: boolean;
  children?: React.ReactNode; tr?: Tr;
}) {
  return (
    <Tarjeta titulo={plan.nombre} accion={esActual ? <Insignia tono="ok">{tr('suscripcion.vista.tuPlan')}</Insignia> : undefined}>
      <p className="mb">
        {plan.precioMensual === null
          ? <span className="sd">{tr('suscripcion.vista.sinPrecioConfigurado')}</span>
          : <><b className="kpi-v">{mxn(plan.precioMensual)}</b><span className="muted sm"> {tr('suscripcion.vista.alMes')} {etiquetaIva(plan.precioIvaIncluido)}</span></>}
      </p>
      <ul className="lista-puntos sm mb">
        <li>{plan.limiteViajesMes === null ? tr('suscripcion.vista.viajesSinLimite') : tr('suscripcion.vista.hastaViajesAlMes', { limiteViajesMes: plan.limiteViajesMes })}</li>
        <li>{plan.limiteOperadores === null ? tr('suscripcion.vista.operadoresSinLimite') : tr('suscripcion.vista.hastaOperadores', { limiteOperadores: plan.limiteOperadores })}</li>
      </ul>
      {plan.stripePriceId ? children : <p className="muted sm">{tr('suscripcion.vista.todaviaNoSePuede')}</p>}
    </Tarjeta>
  );
}

/**
 * A dónde y cómo transfiere la flota.
 *
 * LA REFERENCIA ES LO MÁS IMPORTANTE DE ESTE BLOQUE y por eso va destacada: es
 * lo único que permite casar el depósito con esta factura. Sin ella llegan
 * transferencias de "TRANSPORTES ..." sin saber de qué mes son, y alguien tiene
 * que adivinar o hablarle al cliente.
 *
 * La CLABE se enseña COMPLETA a propósito, aunque el resto del sistema la trate
 * como dato sensible: el cliente la necesita entera para poder transferir. Lo
 * que no puede pasar es que viva en el código de un repo público.
 */
export function InstruccionesTransferencia({
  beneficiario, banco, clabe, monto, subtotal, iva, moneda, referencia, tr = trEs,
}: {
  beneficiario: string;
  banco: string;
  clabe: string;
  /** EL TOTAL, con IVA: es lo que se transfiere. */
  monto: number;
  /** Base sin IVA. `null` = la factura no trae desglose guardado. */
  subtotal?: number | null;
  iva?: number | null;
  moneda: string;
  referencia: string; tr?: Tr;
}) {
  const filas: Array<[string, string, boolean?]> = [
    ['Beneficiario', beneficiario],
    ['Banco', banco],
    ['CLABE', clabe, true],
    // "Monto" a secas no dice si el IVA está dentro, y ese es justo el número
    // que el contralor cruza contra el total del CFDI. Se rotula como TOTAL y,
    // cuando hay desglose, se enseña de qué se compone.
    [tr('suscripcion.vista.totalATransferir'), `${mxn(monto)} ${moneda}`],
    ...(subtotal !== null && subtotal !== undefined && iva !== null && iva !== undefined
      ? [[tr('suscripcion.vista.seDesglosaComo'), `${mxn(subtotal)} + ${mxn(iva)} de IVA`] as [string, string]]
      : []),
    [tr('suscripcion.vista.referenciaPonlaEnEl'), referencia, true],
  ];
  return (
    <>
      <dl className="kv" aria-label={tr('suscripcion.vista.datosParaLaTransferencia')}>
        {filas.map(([k, v, exacto]) => <Fragment key={k}><dt>{k}</dt><dd>{exacto ? <b className="sus-exacto">{v}</b> : v}</dd></Fragment>)}
      </dl>
      <p className="muted sm mt">{tr('suscripcion.vista.sinLaReferenciaEn')}</p>
    </>
  );
}
