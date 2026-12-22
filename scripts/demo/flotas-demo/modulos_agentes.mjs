// ═══════════════════════════════════════════════════════════════════════════
// Agentes de la flota demo: Liquidación automática (desglose por correo),
// Conciliación de peajes, Carta Porte, Servicio al cliente (Vigía), Apoyo a
// conductores (jornada, estadías, escalaciones) y la actividad de hoy.
//
// REGLA DE ENTREGA: ninguna fila queda en un estado que un cron tome para
// enviar. Lo «enviado» ya está enviado (con su fecha), lo retenido espera a una
// persona, las configuraciones de canal nacen apagadas o con buzones
// @likida.test, y no hay línea de WhatsApp de la flota. Ver sql.mjs
// (VERIFICACION_SIN_ENVIOS) para la prueba con consultas.
// ═══════════════════════════════════════════════════════════════════════════

import { T, D, DT, J, A, SQL, HORA, DIA, centavos, sha256, uuidDe } from './azar.mjs';
import { CIUDADES, CASETAS, NOMBRES, APELLIDOS } from './catalogo.mjs';
import { cruces } from './modulos_dinero.mjs';
import { telefonoDemo } from './generador.mjs';

const LEJOS = 3650 * DIA; // «nunca» para próximos intentos de filas ya resueltas

export function agentes(ctx) {
  liquidacionExterna(ctx);
  peajes(ctx);
  cartaPorte(ctx);
  vigia(ctx);
  conductor(ctx);
  jornada(ctx);
  operacion(ctx);
  corridas(ctx);
}

// ── Liquidación automática: semana por operador, desglose y correo ──────────
function liquidacionExterna(ctx) {
  const { flota, az, id, agregar } = ctx;
  // Semanas cerradas (lunes a domingo) de las últimas 12, contadas desde hoy.
  const semanas = 12;
  const porOp = new Map();
  for (const v of ctx.viajes) if (v.tipo === 'cerrado') (porOp.get(v.operadorId) ?? porOp.set(v.operadorId, []).get(v.operadorId)).push(v);
  let k = 0;
  for (const op of ctx.operadores) {
    const vs = porOp.get(op.id) ?? [];
    for (let s = 1; s <= semanas; s++) {
      const hasta = -((s - 1) * 7 + 2) * DIA; // cierre semanal (aprox. el sábado)
      const desde = hasta - 6 * DIA;
      const enSemana = vs.filter((v) => v.fin >= desde && v.fin < hasta + DIA);
      if (!enSemana.length) continue;
      k += 1;
      const base = enSemana.reduce((s2, v) => s2 + Math.round(v.km * 1.35 + 450), 0);
      const bono = enSemana.length >= 3 ? 600 : 0;
      const viaticos = enSemana.length * 350;
      const perc = base + bono + viaticos;
      const isr = centavos(perc * 0.082);
      const imss = centavos(perc * 0.027);
      const anticipo = az.si(0.3) ? 500 : 0;
      const neto = centavos(perc - isr - imss - anticipo);
      const clave = `${flota.clave}-LIQ-${String(k).padStart(5, '0')}`;
      const reciente = s === 1;
      // Retenidas: unas cuantas de la semana más reciente esperan revisión humana.
      const retenida = reciente && k % 11 === 3 ? 'Póliza provisional: pendiente de revisión humana antes de enviar.'
        : reciente && k % 13 === 7 ? 'El total del TMS no cuadra con la suma de conceptos.' : null;
      const acusada = !retenida && az.si(0.7);
      // La semana más reciente llegó HOY del sistema de la flota (unas horas atrás) y salió minutos después.
      const creada = reciente ? -(2 + (k % 5)) * HORA : hasta + 1.4 * DIA;
      const enviadaEn = creada + 40 * 60;
      const liqId = id(`liqext:${k}`);
      agregar('liquidacion_externa', {
        id: liqId, clave_externa: clave, huella: sha256(`${clave}:${neto}`), sistema_origen: 'TMS (demo)', operador_id: op.id,
        folios_viaje: A(enSemana.map((v) => v.folio)), viaje_ids: A(enSemana.map((v) => v.id), 'uuid'),
        periodo_desde: DT(desde), periodo_hasta: DT(hasta),
        conceptos: J([
          { clave: 'P001', descripcion: `Pago por viaje (${enSemana.length})`, tipo: 'percepcion', monto: base },
          ...(bono ? [{ clave: 'P010', descripcion: 'Bono de puntualidad', tipo: 'percepcion', monto: bono }] : []),
          { clave: 'P020', descripcion: 'Viáticos', tipo: 'percepcion', monto: viaticos },
          { clave: 'D001', descripcion: 'ISR retenido', tipo: 'deduccion', monto: isr },
          { clave: 'D002', descripcion: 'Cuota IMSS', tipo: 'deduccion', monto: imss },
          ...(anticipo ? [{ clave: 'D030', descripcion: 'Descuento de anticipo', tipo: 'deduccion', monto: anticipo }] : []),
        ]),
        total: neto, moneda: 'MXN', pdf_origen: 'generado',
        estado: retenida ? 'pendiente' : acusada ? 'acusada' : 'enviada', via: retenida ? null : 'sesion', generacion: 1,
        intentos: retenida ? 0 : 1, proximo_intento_en: T(LEJOS),
        enviada_en: retenida ? null : T(enviadaEn),
        acuse_tipo: acusada ? (k % 23 === 0 ? 'no_coincide' : 'recibida') : null, acuse_en: acusada ? T(Math.min(enviadaEn + HORA, -120)) : null,
        created_at: T(creada), updated_at: T(Math.min(acusada ? enviadaEn + HORA : enviadaEn, -60)),
      });
      agregar('liquidacion_desglose', {
        liquidacion_externa_id: liqId, bitacora: `BIT-${flota.clave}${String(30000 + k)}`, terminal: op.patio.nombre,
        poliza: retenida && retenida.startsWith('Póliza') ? 'PROVISIONAL' : `PD-${String(9000 + k)}`,
        unidad: enSemana[0].unidad.eco, tipo_operador: op.tipo, dias: Math.min(7, enSemana.length * 2), total_origen: 'tms',
        enviado_origen_en: T(creada - 600), retenida_motivo: retenida, created_at: T(creada),
        numero_liquidacion: `L${String(70000 + k)}`, bitacoras: A(enSemana.map((v) => `BIT-${v.folio}`)), folio_origen: clave,
      });
      if (!retenida) {
        ['operador', 'coordinador'].forEach((rol, j) => {
          agregar('liquidacion_entrega_correo', {
            id: id(`entrega:${k}:${rol}`), liquidacion_externa_id: liqId, generacion: 1, rol,
            correo: rol === 'operador' ? `operador${op.n + 1}.${flota.prefijoCorreo}@likida.test` : `coordinacion1.${flota.prefijoCorreo}@likida.test`,
            estado: az.si(0.92) ? 'entregada' : 'enviada', intentos: 1, proximo_intento_en: T(LEJOS), disparo: 'auto',
            resend_id: `demo-${sha256(`${clave}:${rol}`).slice(0, 24)}`, enviada_en: T(enviadaEn + j * 60),
            entregada_en: T(enviadaEn + j * 60 + 40), created_at: T(enviadaEn - 600), updated_at: T(enviadaEn + 60),
          });
        });
      }
    }
  }
  // Excepciones abiertas: lo que la oficina tiene que resolver.
  [['sin_poliza', 'La bitácora no trae póliza.'], ['operador_sin_correo', 'El operador no tiene correo registrado.'],
    ['total_no_cuadra', 'El total del TMS difiere $418.00 de la suma de conceptos.'], ['coordinador_sin_correo', 'El patio no tiene coordinador con correo.']]
    .forEach(([tipo, detalle], i) => {
      agregar('liquidacion_excepcion', {
        clave_externa: `${flota.clave}-EXC-${i + 1}`, tipo, detalle: J({ mensaje: detalle, demo: true }),
        primera_vez: T(-(i + 1) * 20 * HORA), ultima_vez: T(-(i + 1) * 2 * HORA),
      });
    });
  agregar('liquidacion_correo_config', {
    canal: 'correo', activa: false, remitente_nombre: `Nómina ${flota.nombre}`, responder_a: `nomina.${flota.prefijoCorreo}@likida.test`,
    remitente_correo: `nomina.${flota.prefijoCorreo}@likida.test`, rh_correos: A([`rh.${flota.prefijoCorreo}@likida.test`]),
    archivo_correo: `archivo.${flota.prefijoCorreo}@likida.test`, envia_coordinador: true, envia_rh: false, envia_operador: true,
    tipos_que_reciben: A(['foraneo', 'local']), neto_negativo: 'retener', actualizado_por: 'siembra-demo',
  });
}

// ── Conciliación de peajes ──────────────────────────────────────────────────
function peajes(ctx) {
  const { flota, az, id, agregar } = ctx;
  const usadas = new Set(ctx.rutasUsadas);
  const casetas = CASETAS.filter((c) => usadas.has(c.clave));
  for (const c of casetas) {
    agregar('peaje_caseta', {
      id: id(`caseta:${c.clave}`), nombre: c.nombre, nombre_norm: c.nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''),
      alias: A([c.clave]), lat: c.lat, lng: c.lng, radio_m: 600, activa: true, fuente: 'demo', carretera: c.carretera,
    });
    // La tarifa que la flota declaró para sus tractos: contra ella se calculan «Esperado» y «Diferencia».
    agregar('peaje_tarifa', {
      id: id(`tarifa-caseta:${c.clave}`), caseta_norm: c.nombre.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''), clase: 5, importe: c.tarifa,
      vigente_desde: D(-(flota.dias + 60)), origen: 'declarada', confirmada: true, confirmada_por: ctx.usuarios[0].email, created_at: T(-(flota.dias + 30) * DIA),
    });
  }
  // Un estado de cuenta IAVE por decena, de los últimos 90 días.
  const decenas = Math.floor(flota.dias / 10);
  const lineasPorDecena = Array.from({ length: decenas }, () => []);
  for (const v of ctx.viajes) {
    if (v.tipo !== 'cerrado') continue;
    for (const x of cruces(ctx, v)) {
      const d = Math.floor(-x.ts / (10 * DIA));
      if (d >= 1 && d <= decenas) lineasPorDecena[d - 1].push({ v, x });
    }
  }
  let reclamos = 0;
  lineasPorDecena.forEach((lineas, i) => {
    const hasta = -(i * 10 + 1) * DIA - 5 * DIA; // el estado llega unos días después del corte
    const desde = hasta - 9 * DIA;
    const desgloseId = id(`desglose:${i}`);
    agregar('desglose_peaje', {
      id: desgloseId, proveedor: 'IAVE', periodo_desde: DT(desde), periodo_hasta: DT(hasta), archivo_nombre: `IAVE_${flota.clave}_decena_${decenas - i}.xlsx`,
      creado_en: T(hasta + 2 * DIA), aviso_requerido: false, periodo_oficial_desde: DT(desde), periodo_oficial_hasta: DT(hasta),
      periodo_origen: 'declarado', calidad: J({ filas: lineas.length, demo: true }),
    });
    let indice = 0;
    const agregarLinea = (fila, cruce) => {
      indice += 1;
      const lineaId = id(`linea:${i}:${indice}`);
      agregar('desglose_peaje_linea', { id: lineaId, desglose_id: desgloseId, indice, ...fila });
      agregar('peaje_cruce_viaje', { id: id(`cruce:${i}:${indice}`), desglose_id: desgloseId, linea_id: lineaId, calculado_en: T(hasta + 2 * DIA + 600), ...cruce });
    };
    for (const { v, x } of lineas) {
      const cobroDoble = (v.n + indice) % 41 === 0;
      const tarifaDistinta = (v.n + indice) % 29 === 0;
      const monto = tarifaDistinta ? x.caseta.tarifa + 86 : x.caseta.tarifa;
      agregarLinea({
        fecha: DT(x.ts), hora: null, cruce_en: T(x.ts), caseta: x.caseta.nombre, caseta_id: id(`caseta:${x.caseta.clave}`), monto,
        tag: v.unidad.tag, viaje_id: v.id, unidad_id: v.unidad.id, unidad_archivo: v.unidad.eco,
        estatus: tarifaDistinta ? 'no_cuadra' : 'cuadra', diferencia: tarifaDistinta ? 86 : 0, clase: 5, importe_100: monto,
        gps_veredicto: 'confirma', gps_distancia_m: az.entero(40, 380),
      }, { viaje_id: v.id, estado: 'ligado', via: 'unidad_ventana', candidatos: J([]) });
      if (cobroDoble) {
        // Cobro duplicado: la misma caseta, minutos después, sin viaje que lo explique => candidato a reclamo.
        agregarLinea({
          fecha: DT(x.ts + 420), cruce_en: T(x.ts + 420), caseta: x.caseta.nombre, caseta_id: id(`caseta:${x.caseta.clave}`), monto: x.caseta.tarifa,
          tag: v.unidad.tag, unidad_id: v.unidad.id, unidad_archivo: v.unidad.eco, estatus: 'sin_contraparte', clase: 5, importe_100: x.caseta.tarifa,
          gps_veredicto: 'no_coincide', gps_distancia_m: az.entero(9000, 60000),
        }, { estado: 'sin_viaje', via: 'unidad_ventana', candidatos: J([]), motivo: 'Cobro repetido sin viaje en la ventana' });
      }
    }
    // Una o dos tarjetas usadas con la unidad en patio (sin viaje): también candidatos.
    for (let j = 0; j < 2; j++) {
      const u = ctx.unidades[(i * 3 + j) % ctx.unidades.length];
      const c = az.uno(casetas.length ? casetas : CASETAS);
      const ts = desde + az.entero(1, 8) * DIA + az.entero(1, 4) * HORA;
      agregarLinea({
        fecha: DT(ts), cruce_en: T(ts), caseta: c.nombre, caseta_id: casetas.includes(c) ? id(`caseta:${c.clave}`) : null, monto: c.tarifa,
        tag: u.tag, unidad_id: u.id, unidad_archivo: u.eco, estatus: 'sin_contraparte', clase: 5, importe_100: c.tarifa, gps_veredicto: 'sin_datos',
      }, { estado: 'sin_viaje', via: 'unidad_ventana', candidatos: J([]), motivo: 'Sin viaje de la unidad en la ventana' });
    }
    if (i >= 2 && i <= 5) {
      reclamos += 1;
      const estado = ['acreditado', 'acreditado_parcial', 'enviado', 'preparado'][i - 2];
      const monto = 1450 + i * 230;
      agregar('peaje_reclamo', {
        id: id(`reclamo:${i}`), desglose_id: desgloseId, proveedor: 'IAVE', categoria: ['duplicado_exacto', 'extemporaneo', 'clase_fuera_de_3_5', 'duplicado_exacto'][i - 2], estado,
        n_cruces: 3 + (i % 3), monto_reclamado: monto, monto_acreditado: estado === 'acreditado' ? monto : estado === 'acreditado_parcial' ? Math.round(monto * 0.6) : 0,
        fecha_cobro_mas_antiguo: DT(desde + DIA), enviado_en: estado === 'preparado' ? null : DT(hasta + 4 * DIA),
        referencia_portal: estado === 'preparado' ? null : `ACL-${flota.clave}-${2600 + i}`, lote: i,
        creado_en: T(hasta + 3 * DIA), actualizado_en: T(hasta + 6 * DIA),
      });
    }
  });
  // Atípicos ya revisados (ninguno «nuevo»: el aviso de atípicos no tiene a quién escribir).
  [['repeticion_caseta', 0, 'revisado'], ['ida_y_vuelta_madrugada', 1, 'justificado']].forEach(([regla, j, estado]) => {
    const u = ctx.unidades[j + 2];
    agregar('peaje_atipico', {
      id: id(`atipico:${j}`), llave: `${flota.clave}:${regla}:${u.eco}`, desglose_id: id('desglose:1'), unidad_id: u.id, unidad_archivo: u.eco,
      regla, detalle: J({ cruces: 3, demo: true }), monto: 1380, estado, avisado_en: null, revisado_en: T(-(j + 3) * DIA),
      revisado_por: ctx.usuarios[0].email, nota: j ? 'Regreso autorizado por tráfico' : 'Se reclamó al proveedor', creado_en: T(-(j + 5) * DIA), actualizado_en: T(-(j + 3) * DIA),
    });
  });
  ctx.resumenPeajes = { reclamos };
}

// ── Carta Porte: documentos recibidos, timbres de prueba y viajes sin CCP ───
/** El estado como lo pide el complemento (clave de tres letras). */
const CLAVE_ESTADO = { 'Ags.': 'AGU', CDMX: 'CMX', 'Coah.': 'COA', 'Col.': 'COL', Edomex: 'MEX', 'Gto.': 'GUA', 'Jal.': 'JAL', 'Mich.': 'MIC', 'N.L.': 'NLE', 'Pue.': 'PUE', 'Qro.': 'QUE', 'S.L.P.': 'SLP', 'Tamps.': 'TAM', 'Ver.': 'VER' };

/**
 * Lo que la lectura dejó de un documento, con la MISMA forma que guarda el producto (`ExtraccionGuardada`): campos, mercancías y meta. Un documento por
 * revisar trae el peso dudoso y no trae el código postal del destino, para que la revisión lado a lado tenga algo que confirmar y algo que capturar.
 */
function lecturaDeDocumento(v, unidad, descripcion, clave, cantidad, pesoKg, porRevisar) {
  const a = CIUDADES[v.a], b = CIUDADES[v.b];
  const c = (valor, evidencia, confianza = 0.95) => ({ valor: String(valor), confianza, evidencia, origen: 'llm' });
  const razon = `${v.cliente.nombre} SA de CV`;
  const renglones = [
    `ORDEN DE EMBARQUE ${v.folio}`, `Remitente: ${razon}`, `RFC: ${v.cliente.rfc}`, `Origen: ${a.nombre}, ${a.estado} C.P. ${a.cp}`,
    `Destinatario: ${razon}, CEDIS ${b.nombre}`, `RFC destinatario: ${v.cliente.rfc}`, porRevisar ? `Destino: ${b.nombre}, ${b.estado}` : `Destino: ${b.nombre}, ${b.estado} C.P. ${b.cp}`,
    `Unidad: ${unidad.eco}`, `Mercancía: ${descripcion}`, `Clave SAT: ${clave}`, `Cantidad: ${cantidad} tarimas (XPX)`, porRevisar ? `Peso: ${pesoKg} (ilegible) kg` : `Peso: ${pesoKg} kg`,
    'Material peligroso: No',
  ];
  const campos = {
    folio_cliente: c(v.folio, renglones[0]), origen_nombre: c(razon, renglones[1]), origen_rfc: c(v.cliente.rfc, renglones[2]), origen_cp: c(a.cp, renglones[3]), origen_estado: c(CLAVE_ESTADO[a.estado], renglones[3]),
    destino_nombre: c(`${razon}, CEDIS ${b.nombre}`, renglones[4]), destino_rfc: c(v.cliente.rfc, renglones[5]), destino_estado: c(CLAVE_ESTADO[b.estado], renglones[6]),
    ...(porRevisar ? {} : { destino_cp: c(b.cp, renglones[6]) }), unidad_economico: c(unidad.eco, renglones[7]), peso_bruto_total: c(pesoKg, renglones[11], porRevisar ? 0.64 : 0.95),
  };
  const mercancias = [{
    descripcion: c(descripcion, renglones[8]), bienes_transp: c(clave, renglones[9]), cantidad: c(cantidad, renglones[10]), clave_unidad: c('XPX', renglones[10]), unidad_texto: c('tarimas', renglones[10]),
    peso_kg: c(pesoKg, renglones[11], porRevisar ? 0.64 : 0.95), material_peligroso: c('false', renglones[12]),
  }];
  const hallazgos = porRevisar ? [
    { campo: 'destino_cp', renglon: null, severidad: 'bloqueo', codigo: 'critico_ausente', mensaje: 'Código postal de destino: el documento no lo trae o no se pudo leer. Captúralo para poder aprobar.' },
    { campo: 'peso_kg', renglon: 0, severidad: 'confirmar', codigo: 'confianza_baja', mensaje: 'Mercancía 1 · Peso (kg): la lectura no es segura (64 %). Confírmala contra el documento.' },
  ] : [];
  return {
    texto: renglones.join('\n'),
    extraccion: { campos, mercancias, meta: { origen: 'llm', nivel: 1, escalamientos: [], avisos: [], notasModelo: [], indiciosInyeccion: [] } },
    validacion: { hallazgos, bloqueos: porRevisar ? 1 : 0, porConfirmar: porRevisar ? 1 : 0, listoParaAprobar: !porRevisar },
  };
}

function cartaPorte(ctx) {
  const { flota, az, id, agregar, post } = ctx;
  const recientes = ctx.viajes.filter((v) => v.t0 > -30 * DIA);
  const MERCANCIAS = [['Refacciones automotrices en tarima', '25174800'], ['Productos alimenticios empacados', '50192100'],
    ['Cajas de cartón corrugado', '24112500'], ['Materiales de construcción', '30111500'], ['Electrodomésticos', '52141500']];
  recientes.forEach((v, i) => {
    // Mercancía declarada (la piden el semáforo y el complemento); no peligrosa.
    const [descripcion, clave] = MERCANCIAS[v.n % MERCANCIAS.length];
    agregar('viaje_mercancia', {
      id: id(`mercancia:${v.n}`), viaje_id: v.id, descripcion, bienes_transp: clave, cantidad: 22 + (v.n % 10), clave_unidad: 'XPX',
      peso_kg: 16000 + (v.n % 9) * 1100, material_peligroso: false, created_at: T(Math.min(v.t0 - 5 * HORA, -4 * HORA)),
    });
    const pendiente = v.tipo !== 'cerrado';
    // Viajes sin CCP: dos de los abiertos quedan sin RFC de destinatario (completitud incompleta).
    if (pendiente && i % 3 === 0) return;
    const estado = pendiente && i % 4 === 1 ? 'por_revisar' : i % 37 === 0 ? 'rechazado' : 'aprobado';
    const creado = Math.min(v.t0 - 4 * HORA, -3 * HORA); // un programado ya mandó su documento
    const nombre = `CP_${v.folio}.pdf`;
    const lectura = lecturaDeDocumento(v, v.unidad, descripcion, clave, 22 + (v.n % 10), 16000 + (v.n % 9) * 1100, estado === 'por_revisar');
    agregar('cp_documento', {
      id: id(`cpdoc:${v.n}`), canal: 'correo', formato: 'pdf_texto', nombre_archivo: nombre, mime: 'application/pdf',
      bytes: 48000 + (v.n % 50) * 731, sha256: sha256(`${flota.lote}:${nombre}`), estado, version: 1, cliente_id: v.cliente.id,
      remitente: `embarques.${flota.prefijoCorreo}@likida.test`, asunto: `Embarque ${v.folio} ${CIUDADES[v.a].nombre} - ${CIUDADES[v.b].nombre}`,
      remitente_reconocido: true, riesgo_inyeccion: false, confianza_min: estado === 'por_revisar' ? 0.64 : 0.93,
      extraccion: J(lectura.extraccion), validacion: J(lectura.validacion), texto_extracto: lectura.texto, storage_ruta: `demo/${flota.clave}/${nombre}`,
      viaje_id: v.id, intentos: 1, rechazo_causa: estado === 'rechazado' ? 'falta_dato_critico' : null, rechazo_motivo: estado === 'rechazado' ? 'El documento no trae el peso de la mercancía (dato de demo).' : null,
      aprobado_en: estado === 'aprobado' ? T(creado + 25 * 60) : null, tiempo_revision_seg: estado === 'aprobado' ? 95 : null,
      created_at: T(creado), retener_hasta: T(400 * DIA),
    });
    if (estado === 'aprobado') {
      post.push(`update viaje set ccp_rfc_destinatario = '${v.cliente.rfc}', ccp_origen_estado = '${CIUDADES[v.a].estado}', ccp_destino_estado = '${CIUDADES[v.b].estado}', ccp_radio_federal_km = ${Math.min(4999, v.km)} where tenant_id = '${ctx.t}' and id = '${v.id}';`);
    }
    // Timbres de PRUEBA (sandbox) de los viajes recientes con documento aprobado.
    if (estado === 'aprobado' && i % 2 === 0) {
      const uuidFiscal = uuidDe(flota.lote, `timbre:${v.n}`);
      agregar('ccp_timbre', {
        id: id(`timbre:${v.n}`), viaje_id: v.id, uuid_fiscal: uuidFiscal, estado: 'vigente', proveedor: 'sandbox-demo', modo: 'sandbox',
        fecha_timbrado: T(creado + HORA), fecha_timbrado_origen: 'servidor', xml: `<cfdi:Comprobante Version="4.0" Serie="CP" Folio="${v.folio}" Demo="sandbox"/>`,
        creado_en: T(creado + HORA),
      });
      post.push(`update viaje set ccp_xml_generado_en = ${`pg_temp.t(${Math.round(creado + 50 * 60)})`} where tenant_id = '${ctx.t}' and id = '${v.id}';`);
    }
  });
}

// ── Servicio al cliente (Vigía) ─────────────────────────────────────────────
function vigia(ctx) {
  const { flota, az, id, agregar } = ctx;
  agregar('vigia_config', { habilitado: false, modo_aprobacion: 'siempre', respaldo_correo: false, solo_avisar: false });
  const contactos = ctx.clientes.map((c, i) => {
    const tel = telefonoDemo(flota, 3, i);
    const ct = { id: id(`vcontacto:${i}`), cliente: c, nombre: `${az.uno(NOMBRES)} ${az.uno(APELLIDOS)} (${c.nombre.split(' ')[0]})` };
    agregar('vigia_contacto', {
      id: ct.id, cliente_id: c.id, telefono: tel, telefono_hash: sha256(tel), nombre: ct.nombre, estado: 'activo',
      consentimiento_en: T(-80 * DIA), consentimiento_origen: 'alta_flota', aviso_privacidad_en: T(-80 * DIA), created_at: T(-80 * DIA), updated_at: T(-2 * DIA),
    });
    return ct;
  });
  const preguntas = [
    ['ubicacion', '¿Dónde viene la unidad del pedido de hoy?', 'La unidad {eco} va a la altura de {lugar}; su llegada estimada es a las {hora}.'],
    ['eta', '¿A qué hora llega a descargar?', 'Llegada estimada a planta: {hora}. Le avisamos al estar en puerta.'],
    ['documentos', '¿Me pueden mandar la carta porte del embarque?', 'Le compartimos la carta porte del embarque {folio}.'],
    ['factura_pod', 'Necesito la evidencia de entrega del viaje', 'Adjuntamos la evidencia de entrega del viaje {folio}.'],
    ['queja', 'Ya van dos veces que llegan tarde, esto no puede seguir', null],
  ];
  const activas = new Set();
  const vivos = ctx.viajes.filter((v) => v.tipo !== 'programado' && v.t0 > -20 * DIA).slice(-30);
  vivos.forEach((v, i) => {
    const ct = contactos.find((c) => c.cliente.id === v.cliente.id) ?? contactos[i % contactos.length];
    const [intencion, pregunta, respuesta] = preguntas[i % preguntas.length];
    const ts = Math.min(v.t0 + v.espera + v.trayecto * 0.5, -(30 + i * 7) * 60);
    // Una sola conversación activa por contacto (índice único): las demás quedan cerradas.
    const libre = !activas.has(ct.id);
    const esperando = libre && i >= vivos.length - 8; // las más recientes esperan aprobación o respuesta
    const humano = libre && !esperando && intencion === 'queja';
    if (esperando || humano) activas.add(ct.id);
    const convId = id(`vconv:${i}`);
    agregar('vigia_conversacion', {
      id: convId, contacto_id: ct.id, cliente_id: ct.cliente.id, viaje_id: v.id, estado: esperando || humano ? 'activa' : 'cerrada',
      control: humano ? 'humano' : 'agente', tomada_en: humano ? T(ts + 300) : null, ultima_entrada_en: T(ts),
      ultima_salida_en: esperando ? null : T(ts + 120), sin_respuesta_desde: esperando ? T(ts) : null, entradas_sin_respuesta: esperando ? 1 : 0,
      molestia_nivel: humano ? 2 : 0, molestia_motivos: A(humano ? ['retraso_repetido'] : []), molestia_en: humano ? T(ts) : null,
      escalamiento_nivel: humano ? 1 : 0, escalado_en: humano ? T(ts + 200) : null,
      atendida_en: esperando ? null : T(ts + 120), cerrada_en: esperando || humano ? null : T(ts + 3600),
      created_at: T(ts), updated_at: T(ts + 120), prioridad: humano ? 2 : 0,
    });
    const msjEntrada = id(`vmsg:${i}:in`);
    agregar('vigia_mensaje', {
      id: msjEntrada, conversacion_id: convId, direccion: 'entrante', autor: 'cliente', tipo: 'texto', texto: pregunta,
      intencion, confianza: 0.94, clasificador: 'reglas', estado: 'recibido', created_at: T(ts), prioridad: humano ? 2 : 0,
    });
    if (respuesta) {
      const hora = new Date(Date.UTC(2026, 0, 1, 12 + (i % 8), (i * 7) % 60)).toISOString().slice(11, 16);
      const texto = respuesta.replace('{eco}', v.unidad.eco).replace('{lugar}', CIUDADES[v.b].nombre).replace('{hora}', hora).replace('{folio}', v.folio);
      agregar('vigia_mensaje', {
        id: id(`vmsg:${i}:out`), conversacion_id: convId, direccion: 'saliente', autor: 'agente', tipo: 'texto', texto,
        intencion, estado: esperando ? 'pendiente_aprobacion' : 'enviado', respuesta_a: msjEntrada, riesgo: 'bajo',
        autoenviado: !esperando, enviado_en: esperando ? null : T(ts + 110), via: esperando ? null : 'texto',
        created_at: T(ts + 60), prioridad: 0,
      });
    }
  });
}

// ── Apoyo a conductores: configuración y contactos de tráfico ───────────────
function conductor(ctx) {
  const { flota, id, agregar } = ctx;
  // Sin fila, el agente se lee ACTIVO (conductor/config.ts): la fila apagada es obligatoria.
  agregar('agente_conductor_config', { activo: false, avisar_oficina_llegada: true, avisar_oficina_salida: true });
  agregar('agente_cobranza_config', { activo: false });
  ctx.patios.forEach((p, i) => {
    agregar('conductor_contacto_trafico', {
      id: id(`trafico:${i}`), terminal_id: p.id, nivel: 1, nombre: ctx.usuarios[1]?.nombre ?? 'Tráfico', telefono: telefonoDemo(flota, 4, i), activo: true,
    });
  });
  // Estadías: los hitos de llegada ya están en viaje_hito (mensaje_en de los viajes cerrados).
  void flota;
}

// ── Jornada de los operadores (últimos 14 días) ─────────────────────────────
function jornada(ctx) {
  const { id, agregar, az } = ctx;
  // Un día de jornada por operador: entre dos inicios tomados hay al menos 24 h, así nunca caen en la misma fecha local.
  const ultimoInicio = new Map();
  const orden = ctx.viajes.filter((v) => v.tipo !== 'programado' && v.t0 >= -14 * DIA).sort((x, y) => x.t0 - y.t0);
  for (const v of orden) {
    const previo = ultimoInicio.get(v.operadorId);
    if (previo !== undefined && v.t0 - previo < DIA) continue;
    ultimoInicio.set(v.operadorId, v.t0);
    const dia = Math.floor(v.t0 / DIA);
    const llave = `${v.operadorId}:${v.n}`;
    const jId = id(`jornada:${llave}`);
    const cerrado = dia < -1;
    agregar('jornada_dia', {
      id: jId, operador_id: v.operadorId, dia: DT(v.t0), estado: cerrado ? 'cerrado' : 'abierto',
      cerrado_en: cerrado ? T((dia + 1) * DIA + 4 * HORA) : null, cerrado_por_email: cerrado ? ctx.usuarios[1]?.email ?? ctx.usuarios[0].email : null,
      created_at: T(v.t0 - HORA), input_version: 'demo-1',
    });
    // El id real del día lo puede haber puesto el disparador de jornada: se busca por (operador, día).
    const jRef = SQL(`(select id from public.jornada_dia where tenant_id = '${ctx.t}' and operador_id = '${v.operadorId}' and dia = pg_temp.dt(${Math.round(v.t0)}))`);
    const inicio = v.t0 - 40 * 60;
    agregar('jornada_asiento', { id: id(`asiento:${llave}:i`), jornada_id: jRef, tipo: 'inicio_jornada', momento: T(inicio), procedencia: 'declarado_operador', viaje_id: v.id, unidad_id: v.unidad.id, created_at: T(inicio) });
    const finJ = Math.min(v.t0 + v.espera + Math.min(v.trayecto, 10 * HORA), -10 * 60);
    if (cerrado) agregar('jornada_asiento', { id: id(`asiento:${llave}:f`), jornada_id: jRef, tipo: 'fin_jornada', momento: T(finJ), procedencia: 'declarado_operador', viaje_id: v.id, unidad_id: v.unidad.id, created_at: T(finJ) });
    if (cerrado && v.trayecto > 11 * HORA && az.si(0.5)) {
      agregar('jornada_alerta', {
        id: id(`alerta:${llave}`), jornada_id: jRef, nivel: 'aviso', minutos_registrados: 600, tope_minutos: 660, cota_inferior: false,
        fuente: 'declarado_operador', estado: 'enviada', encargado_canal: 'correo', encargado_estado: 'enviado', operador_estado: 'no_aplica',
        creada_en: T(finJ - 30 * 60), cerrada_en: T(finJ - 29 * 60), enviado_en: T(finJ - 29 * 60),
      });
    }
  }
}

// ── Operación: incidencias, escalaciones, convenios, tarifas, cotizaciones ──
function operacion(ctx) {
  const { flota, az, id, agregar } = ctx;
  const enRuta = ctx.viajes.filter((v) => v.tipo === 'en_ruta');
  const cerrados = ctx.viajes.filter((v) => v.tipo === 'cerrado');
  [['retraso', 'media', 'abierta', enRuta[0]], ['averia', 'alta', 'en_proceso', enRuta[1]], ['bloqueo', 'alta', 'abierta', enRuta[2]],
    ['dano', 'baja', 'resuelta', cerrados[cerrados.length - 5]], ['retraso', 'media', 'resuelta', cerrados[cerrados.length - 9]]]
    .forEach(([tipo, prioridad, estado, v], i) => {
      if (!v) return;
      const ts = Math.min(v.t0 + v.espera + v.trayecto * 0.3, -(i + 1) * HORA);
      agregar('incidencia', {
        id: id(`incidencia:${i}`), viaje_id: v.id, unidad_id: v.unidad.id, operador_id: v.operadorId, tipo, prioridad, estado,
        descripcion: { retraso: 'Tráfico pesado por obras en la autopista', averia: 'Falla en la manguera de aire del remolque', bloqueo: 'Bloqueo carretero reportado por el operador', dano: 'Tarima dañada al descargar' }[tipo],
        sla_horas: 4, abierta_en: T(ts), resuelta_en: estado === 'resuelta' ? T(ts + 5 * HORA) : null,
        lat: CIUDADES[v.b].lat - 0.3, lng: CIUDADES[v.b].lng + 0.2, nivel_escalado: 0, reconocida_en: T(ts + 600),
      });
    });
  enRuta.slice(0, 2).forEach((v, i) => {
    agregar('orquestador_escalacion', {
      id: id(`escalacion:${i}`), creada_en: T(-(i + 1) * 35 * 60), destino: 'jefe_de_trafico', motivo: 'operador_sin_respuesta',
      viaje_id: v.id, viaje_folio: v.folio, resumen: `El operador del viaje ${v.folio} no confirma su llegada estimada.`,
      pedida_por_rol: 'agente', dedupe_key: `${flota.clave}:esc:${v.folio}`, estado: 'abierta', aviso_estado: 'omitido', aviso_intentos: 0,
    });
  });
  // Convenio y tarifa por cliente (su ruta principal).
  ctx.clientes.forEach((c, i) => {
    const r = ctx.viajes.find((v) => v.cliente.id === c.id);
    const destino = r ? r.b : c.cod;
    const precio = r ? r.tarifa : 18500;
    agregar('tarifa', {
      id: id(`tarifa:${i}`), cliente_id: c.id, origen: CIUDADES[c.cod].nombre, destino: CIUDADES[destino].nombre, modo: 'por_viaje',
      precio, moneda: 'MXN', vigente_desde: D(-180), activa: true, creada_en: T(-180 * DIA),
    });
    const convId = id(`convenio:${i}`);
    agregar('cliente_convenio', {
      id: convId, cliente_id: c.id, nombre: `${CIUDADES[c.cod].nombre} - ${CIUDADES[destino].nombre}`, origen: lugar2(c.cod), destino: lugar2(destino),
      origen_sitio_id: c.geoId, vigente_desde: D(-180), activo: true, notas: 'Convenio de demostración', creado_en: T(-180 * DIA), actualizado_en: T(-30 * DIA),
    });
    [['puerta', 'Presentarse por la puerta 3 con la carta porte impresa.', 'acercamiento', 'origen'],
      ['horario', 'Recepción de 7:00 a 17:00; fuera de horario no se descarga.', 'despacho', 'destino'],
      ['seguridad', 'Chaleco y botas obligatorios dentro de la planta.', 'ambos', 'ambos']].forEach(([categoria, texto, momento, lugar], j) => {
      agregar('convenio_instruccion', { id: id(`instr:${i}:${j}`), convenio_id: convId, categoria, texto, momento, lugar, orden: j + 1, activa: true, creada_en: T(-180 * DIA) });
    });
    agregar('convenio_comercial', { convenio_id: convId, tarifa_modo: 'por_viaje', tarifa_precio: precio, tarifa_moneda: 'MXN', requisitos_cobro: A(['Carta porte', 'Evidencia de entrega firmada']) });
  });
  // Cotizaciones del comercial.
  for (let i = 0; i < 8; i++) {
    const c = ctx.clientes[i % ctx.clientes.length];
    const r = ctx.rutas[i % ctx.rutas.length];
    const km = Math.max(80, Math.round(Math.hypot(CIUDADES[r[0]].lat - CIUDADES[r[1]].lat, CIUDADES[r[0]].lng - CIUDADES[r[1]].lng) * 135));
    const estado = ['enviada', 'enviada', 'perdida', 'borrador', 'vencida', 'enviada', 'borrador', 'perdida'][i];
    agregar('cotizacion', {
      id: id(`cotizacion:${i}`), cliente_id: c.id, folio: `COT-${flota.clave}${210 + i}`, origen: lugar2(r[0]), destino: lugar2(r[1]), km,
      costo_estimado: Math.round(km * 24), precio: Math.round(km * 37 + 1500), moneda: 'MXN', estado, vigente_hasta: D(estado === 'vencida' ? -3 : 12),
      creada_en: T(-az.entero(1, 25) * DIA), desglose: J({ diesel: Math.round(km * 15), casetas: Math.round(km * 4), operador: Math.round(km * 5) }),
    });
  }
}
const lugar2 = (cod) => `${CIUDADES[cod].nombre}, ${CIUDADES[cod].estado}`;

// ── Actividad de los agentes: corridas de hoy y de los últimos 7 días ───────
function corridas(ctx) {
  const { flota, id, agregar } = ctx;
  const claves = ['liquidacion', 'peajes', 'carta_porte', 'conductores'];
  claves.forEach((agente, a) => {
    for (let d = 0; d < 7; d++) {
      // Cada 4 horas; hoy, las corridas hasta hace 20-50 min (la más reciente ya terminó: «activo»).
      for (let h = 0; h < 6; h++) {
        const inicio = -(d * DIA) - (h * 4 * HORA) - (20 + a * 10) * 60;
        const hechas = 3 + ((d + h + a) % 9);
        agregar('agente_corrida', {
          id: id(`corrida:${agente}:${d}:${h}`), agente, inicio: T(inicio), fin: T(inicio + 40 + a * 15), estado: (d + h) % 19 === 7 ? 'parcial' : 'ok',
          disparo: 'cron', tareas_hechas: hechas, tareas_total: hechas, resumen: J({ demo: true, flota: flota.clave }), creada_en: T(inicio), costo_usd: 0,
        });
      }
    }
  });
}

export const _interno = { LEJOS, uuidDe };
