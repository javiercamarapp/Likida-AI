// ═══════════════════════════════════════════════════════════════════════════
// Dinero de la flota demo: comprobantes (gasto), liquidación por viaje,
// facturas al cliente, cobros, cobranza, huérfanos, CFDI del SAT y facturas
// de proveedor. Todo sale de los viajes del generador: un folio cuadra igual
// en Viajes, Liquidación, Facturación y Rentabilidad.
//
// Sin CFDI reales: cfdi_uuid solo donde una pantalla lo exige, con UUID v4
// derivado del lote (no existe en el SAT) y estado_sat fijo; nada pide al SAT.
// ═══════════════════════════════════════════════════════════════════════════

import { T, DT, J, HORA, DIA, centavos, uuidDe, rfcConDv } from './azar.mjs';
import { CIUDADES, CASETAS } from './catalogo.mjs';

const PRECIO_DIESEL = 24.6;
const RFC_GASOLINERAS = ['GDE120304AB', 'ESN090807KL', 'CRM150611TT'].map(rfcConDv);

/** Casetas que cruza un viaje (según la ruta del catálogo) con su hora de cruce. */
export function cruces(ctx, v) {
  const r = ctx.rutasPorPar.get(`${v.a}>${v.b}`) ?? ctx.rutasPorPar.get(`${v.b}>${v.a}`) ?? [];
  const tSC = v.t0 + v.espera;
  const a = CIUDADES[v.a], b = CIUDADES[v.b];
  return r.map((clave) => {
    const c = CASETAS.find((x) => x.clave === clave);
    // Fracción del trayecto por cercanía de la caseta al origen.
    const da = Math.hypot(c.lat - a.lat, c.lng - a.lng), db = Math.hypot(c.lat - b.lat, c.lng - b.lng);
    const f = da / (da + db || 1);
    return { caseta: c, ts: tSC + v.trayecto * f };
  }).filter((x) => x.ts < -10 * 60);
}

export function dinero(ctx) {
  const { flota, az, id, agregar } = ctx;
  ctx.facturas = [];
  const posterior = ctx.post;

  for (const v of ctx.viajes) {
    if (v.tipo !== 'cerrado') continue;
    // ── Comprobantes del operador ──
    const litros = Math.round(v.km * az.rango(0.36, 0.42));
    const gastos = [];
    const gDiesel = centavos(litros * PRECIO_DIESEL);
    gastos.push(['diesel', gDiesel, v.t0 + v.espera + v.trayecto * 0.4, az.uno(RFC_GASOLINERAS)]);
    for (const x of cruces(ctx, v)) gastos.push(['caseta', x.caseta.tarifa, x.ts, null]);
    if (v.km > 350) gastos.push(['alimentacion', centavos(az.entero(180, 420)), v.t0 + v.espera + v.trayecto * 0.6, null]);
    if (az.si(0.07)) gastos.push(['otro', centavos(az.entero(150, 600)), v.t0 + v.espera + v.trayecto * 0.7, null]); // maniobra
    // Una de cada 12: un gasto sobre política (alimentación alta) => liquidación con diferencias.
    const sobrePolitica = v.n % 12 === 5;
    if (sobrePolitica) gastos.push(['alimentacion', 1240, v.t0 + v.espera + v.trayecto * 0.8, null]);

    let comprobado = 0;
    gastos.forEach(([concepto, monto, ts, rfc], k) => {
      comprobado += monto;
      const conCfdi = concepto === 'diesel' && az.si(0.85);
      agregar('gasto', {
        id: id(`gasto:${v.n}:${k}`), viaje_id: v.id, concepto, monto, fecha: DT(ts),
        folio: `${concepto === 'diesel' ? 'GAS' : concepto === 'caseta' ? 'CAS' : 'TCK'}-${v.n}${k}`,
        rfc_emisor: rfc, cfdi_uuid: conCfdi ? uuidDe(flota.lote, `cfdi-gasto:${v.n}:${k}`) : null,
        ocr_confianza: concepto === 'caseta' ? null : +(az.rango(0.86, 0.99)).toFixed(3),
        cfdi_valido: conCfdi ? true : null, estado_sat: conCfdi ? 'vigente' : null, efos: false,
        rfc_receptor: conCfdi ? flota.rfc : null, tipo_comprobante: conCfdi ? 'I' : null,
        sub_total: concepto === 'diesel' ? centavos(monto / 1.16) : null, iva_traslado: concepto === 'diesel' ? centavos(monto - monto / 1.16) : null,
        forma_pago: concepto === 'diesel' ? '04' : '01', metodo_pago: conCfdi ? 'PUE' : null,
        created_at: T(ts + 15 * 60),
      });
    });
    comprobado = centavos(comprobado);
    v.comprobado = comprobado;
    v.litros = litros;

    // ── Liquidación del viaje (solo los liquidados; los «en cuadre» aún esperan comprobantes) ──
    if (v.estatus === 'liquidado') {
      const diferencia = centavos(v.anticipo - comprobado);
      // Casi todas cuadran solas; una de cada 17 trae un comprobante ilegible (revisar) y la de política, diferencias.
      const estatus = sobrePolitica ? 'con_diferencias' : v.n % 17 === 3 ? 'revisar' : 'cuadrada';
      const creada = Math.min(v.fin + az.entero(2, 20) * HORA, -30 * 60);
      const revisada = creada < -5 * DIA;
      agregar('liquidacion', {
        id: id(`liquidacion:${v.n}`), viaje_id: v.id, total_comprobado: comprobado, total_anticipo: v.anticipo,
        diferencia, estatus,
        diferencias: sobrePolitica ? J([{ tipo: 'sobre_politica', concepto: 'alimentacion', monto: 440, detalle: 'Alimentación arriba del tope de $800' }]) : J([]),
        created_at: T(creada),
        ieps_acreditable: centavos(v.litros * 0.42), iva_acreditable: centavos((comprobado * 0.16) / 1.16 * 0.7),
        peaje_acreditable: centavos(cruces(ctx, v).reduce((s, x) => s + x.caseta.tarifa, 0) * 0.5),
        litros_diesel_acreditables: v.litros, descargas: revisada ? 1 : 0,
        primera_descarga_en: revisada ? T(creada + 3 * HORA) : null, primera_descarga_rol: revisada ? 'flota_admin' : null,
        revision: revisada ? (estatus === 'con_diferencias' ? 'ajustada' : 'aprobada') : 'pendiente',
        revisada_en: revisada ? T(creada + 2 * HORA) : null, revisada_por_email: revisada ? ctx.usuarios[0].email : null,
        motivo: revisada && estatus === 'con_diferencias' ? 'Se descuenta el excedente de alimentación' : null,
        ajustes: revisada && estatus === 'con_diferencias' ? J([{ concepto: 'alimentacion', monto: -440 }]) : null,
      });
    }

    // ── Factura al cliente (viajes con más de 2 días de cerrados) ──
    if (v.fin < -2 * DIA) facturar(ctx, v);
    // ── Prueba de entrega en los viajes recientes ──
    if (v.fin > -12 * DIA) {
      agregar('pod', {
        id: id(`pod:${v.n}`), viaje_id: v.id, operador_id: v.operadorId, storage_path: `demo/${flota.clave}/pod/${v.folio}.jpg`,
        lat: CIUDADES[v.b].lat, lng: CIUDADES[v.b].lng, estado: 'subido', capturado_en: T(v.fin - 600), creado_en: T(v.fin - 540),
      });
    }
  }

  // ── Cobros: las facturas vencidas hace tiempo están pagadas; quedan unas vencidas para Cobranza ──
  for (const f of ctx.facturas) {
    const vencida = f.vence < 0;
    const pagar = f.fecha < -20 * DIA && (f.n % 9 !== 0) && (vencida || az.si(0.4));
    if (pagar) {
      const fechaPago = Math.min(f.vence + az.entero(-6, 8) * DIA, -1 * DIA);
      agregar('pago_recibido', {
        id: id(`pago:${f.n}`), factura_id: f.id, fecha: DT(fechaPago), monto: f.total, metodo: 'transferencia',
        referencia: `SPEI-${f.folio}`, registrado_en: T(fechaPago + 3 * HORA),
      });
      posterior.push(`update factura_emitida set estatus = 'pagada' where tenant_id = '${ctx.t}' and id = '${f.id}';`);
    } else if (vencida) {
      agregar('cobranza_contacto', {
        id: id(`cobranza:${f.n}`), viaje_id: f.viajeId, tier: f.vence < -15 * DIA ? 2 : 1, enviado: true,
        detalle: `Recordatorio de pago de la factura ${f.folio} (demo, sin envío real)`, created_at: T(Math.min(Math.max(f.vence + 2 * DIA, -2 * DIA), -HORA)),
      });
    }
  }

  if (flota.agentes.comprobantes) extrasComprobantes(ctx);
}

function facturar(ctx, v) {
  const { flota, id, agregar } = ctx;
  const subtotal = v.tarifa;
  const iva = centavos(subtotal * 0.16);
  const ret = centavos(subtotal * 0.04);
  const total = centavos(subtotal + iva - ret);
  const fecha = v.fin + 1 * DIA;
  const vence = fecha + v.cliente.diasCredito * DIA;
  const f = { id: id(`factura:${v.n}`), n: v.n, folio: `${flota.clave}${String(4100 + v.n)}`, total, fecha, vence, viajeId: v.id };
  ctx.facturas.push(f);
  agregar('factura_emitida', {
    id: f.id, cliente_id: v.cliente.id, viaje_id: v.id, folio: f.folio, serie: 'F', fecha: DT(fecha), subtotal, iva,
    retencion_iva: ret, total, moneda: 'MXN', estatus: 'emitida', vence_en: DT(vence), creada_en: T(fecha),
  });
  agregar('factura_viaje', { factura_id: f.id, viaje_id: v.id });
}

/** Comprobantes y facturas (solo la flota completa): huérfanos, CFDI del SAT, proveedores. */
function extrasComprobantes(ctx) {
  const { flota, az, id, agregar } = ctx;
  const ops = ctx.operadores;
  [['sin_viaje', 'diesel', 3180.5], ['fallo_ocr', 'caseta', 612], ['sin_viaje', 'alimentacion', 260], ['tras_liquidar', 'caseta', 489]]
    .forEach(([motivo, concepto, monto], i) => {
      agregar('comprobante_huerfano', {
        id: id(`huerfano:${i}`), operador_id: ops[(i * 7) % ops.length].id, ruta_imagen: `demo/${flota.clave}/huerfanos/${i + 1}.jpg`,
        gasto: J({ concepto, monto, fecha: null, folio: `TCK-H${i + 1}` }), motivo, creado_en: T(-(i * 9 + 5) * HORA),
      });
    });

  // CFDI descargados del SAT: casados con su gasto, ambiguos y disponibles (bandeja).
  const conCfdi = (ctx.plan.get('gasto') ?? []).filter((g) => g.cfdi_uuid).slice(-60);
  conCfdi.forEach((g, i) => {
    const estatus = i % 10 === 3 ? 'ambiguo' : 'casado';
    agregar('sat_cfdi_descargado', {
      id: id(`sat:${i}`), cfdi_uuid: g.cfdi_uuid, rfc_emisor: g.rfc_emisor, rfc_receptor: flota.rfc, total: g.monto,
      fecha: g.fecha, tipo_comprobante: 'I', gasto_id: estatus === 'casado' ? g.id : null, estatus,
      candidatos: estatus === 'ambiguo' ? J([{ gasto_id: g.id, score: 0.71 }]) : null, created_at: g.created_at,
    });
  });
  for (let i = 0; i < 6; i++) {
    agregar('sat_cfdi_descargado', {
      id: id(`sat:libre:${i}`), cfdi_uuid: uuidDe(flota.lote, `cfdi-libre:${i}`), rfc_emisor: az.uno(RFC_GASOLINERAS),
      rfc_receptor: flota.rfc, total: centavos(az.rango(1800, 7400)), fecha: DT(-az.entero(2, 40) * DIA), tipo_comprobante: 'I',
      estatus: 'disponible', created_at: T(-az.entero(1, 30) * DIA),
    });
  }

  // Facturas de proveedores (taller, llantas, refacciones).
  const prov = [['Llantas y Servicios del Norte', 'LSN100203AA', 'Juego de llantas de tracción'], ['Refaccionaria Diésel Industrial', 'RDI080912BB', 'Filtros y bandas'],
    ['Taller Mecánico El Camionero', 'TMC140517CC', 'Servicio de frenos'], ['Lubricantes del Centro', 'LCE110830DD', 'Aceite de motor 15W40']].map(([n, r, d]) => [n, rfcConDv(r), d]);
  for (let i = 0; i < 14; i++) {
    const [nombre, rfc, desc] = prov[i % prov.length];
    const total = centavos(az.rango(3500, 48000));
    const estado = i < 9 ? 'aprobada' : i < 12 ? 'pendiente' : 'rechazada';
    agregar('factura_proveedor', {
      id: id(`fprov:${i}`), cfdi_uuid: uuidDe(flota.lote, `cfdi-prov:${i}`), emisor_rfc: rfc, emisor_nombre: nombre,
      receptor_rfc: flota.rfc, receptor_es_flota: true, fecha: DT(-az.entero(1, 80) * DIA), sub_total: centavos(total / 1.16),
      iva: centavos(total - total / 1.16), total, descripcion: desc, conceptos: az.entero(1, 4), estado,
      decidido_por: estado === 'pendiente' ? null : ctx.usuarios[2]?.email ?? ctx.usuarios[0].email,
      decidido_en: estado === 'pendiente' ? null : T(-az.entero(1, 60) * DIA), origen: 'correo', ocr_confianza: 0.97,
      estado_sat: 'vigente', requiere_revision: estado === 'pendiente' && i === 10,
      revision_motivo: estado === 'pendiente' && i === 10 ? 'El RFC receptor no coincide con el de la flota' : null,
      fuente_datos: 'pdf_texto', created_at: T(-az.entero(1, 80) * DIA),
    });
  }
}

export const _interno = { PRECIO_DIESEL };
export { HORA };
