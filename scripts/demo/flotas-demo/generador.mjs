// ═══════════════════════════════════════════════════════════════════════════
// Generador PURO de una flota demo: de la especificación (flotas.mjs) sale un
// plan { tabla -> filas } sin tocar la base. Las horas son relativas a «ahora»
// (T(segundos), D(días)); el SQL las resuelve al aplicarse (sql.mjs).
//
// Coherencia entre páginas: el viaje manda. De su plan salen los hitos, las
// posiciones GPS, los cruces de caseta, los gastos, la liquidación, la Carta
// Porte, la factura y su cobranza. Un mismo folio se lee igual en todas.
// ═══════════════════════════════════════════════════════════════════════════

import { crearAzar, uuidDe, rfcConDv, T, D, DT, HORA, DIA } from './azar.mjs';
import {
  CIUDADES, CASETAS, RUTAS, NOMBRES, APELLIDOS, CLIENTES, MARCAS, PERSONAS_OFICINA,
  kmEntre, puntoEnRuta, rumbo,
} from './catalogo.mjs';
import { correoUsuario } from './flotas.mjs';
import { dinero } from './modulos_dinero.mjs';
import { agentes } from './modulos_agentes.mjs';

const VEL_KMH = 62; // velocidad media de un tracto cargado en carretera
// Código de país 289 sin asignar: el envío real lo rechaza (src/lib/meta/telefono_demo.ts). 13 dígitos:
// 28999 + 7 + flota (1=A, 2=B) + tipo (1 operador, 2 cliente, 3 contacto Vigía, 4 tráfico) + 5 dígitos.
// Únicos entre flotas: hay índices de teléfono GLOBALES (operador activo, contacto Vigía activo).
export const telefonoDemo = (flota, tipo, i) => `289997${flota.clave === 'A' ? 1 : 2}${tipo}${String(i).padStart(5, '0')}`;

/** Texto «Ciudad, Edo.» que el mapa sabe ubicar. */
export const lugar = (cod, planta) => `${CIUDADES[cod].nombre}, ${CIUDADES[cod].estado}${planta ? ` (${planta})` : ''}`;

/** RFC moral inventado con forma válida (^[A-ZÑ&]{3}[0-9]{6}[A-Z0-9]{3}$). */
export function rfcMoral(az) {
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const l = () => L[az.entero(0, 25)];
  const yy = String(az.entero(5, 22)).padStart(2, '0');
  const mm = String(az.entero(1, 12)).padStart(2, '0');
  const dd = String(az.entero(1, 28)).padStart(2, '0');
  return rfcConDv(`${l()}${l()}${l()}${yy}${mm}${dd}${l()}${az.entero(1, 9)}`);
}

/** Suma de casetas de la ruta del viaje (catálogo). */
function casetasDe(ctx, v) {
  const r = ctx.rutasPorPar.get(`${v.a}>${v.b}`) ?? ctx.rutasPorPar.get(`${v.b}>${v.a}`) ?? [];
  return r.reduce((s, c) => s + (CASETAS.find((x) => x.clave === c)?.tarifa ?? 0), 0);
}

/** RFC de persona física inventado (4 letras + fecha + homoclave) a partir del nombre. */
export function rfcPersona(nombre, az) {
  const p = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(/\s+/);
  const ap1 = p[p.length - 2] ?? 'X', ap2 = p[p.length - 1] ?? 'X';
  const vocal = (ap1.slice(1).match(/[AEIOU]/) ?? ['X'])[0];
  const yy = String(az.entero(60, 99)), mm = String(az.entero(1, 12)).padStart(2, '0'), dd = String(az.entero(1, 28)).padStart(2, '0');
  return rfcConDv(`${ap1[0]}${vocal}${ap2[0]}${p[0][0]}${yy}${mm}${dd}${'ABCDEFGHJK'[az.entero(0, 9)]}${az.entero(1, 9)}`);
}

/** Folio de viaje legible y estable. */
export const folioViaje = (flota, n) => `${flota.clave === 'A' ? 'DT' : 'FR'}-${String(26000 + n)}`;

export function generarFlota(flota) {
  const az = crearAzar(flota.lote);
  const id = (k) => uuidDe(flota.lote, k);
  const t = flota.tenantId;
  const plan = new Map();
  const agregar = (tabla, fila) => {
    if (!plan.has(tabla)) plan.set(tabla, []);
    plan.get(tabla).push({ tenant_id: t, ...fila });
  };
  const rutas = RUTAS[flota.red];
  const rutasPorPar = new Map(rutas.map(([a, b, c]) => [`${a}>${b}`, c]));
  const ctx = { flota, az, id, t, agregar, plan, post: [], rutas, rutasPorPar, rutasUsadas: [...new Set(rutas.flatMap((r) => r[2]))] };

  base(ctx);
  viajes(ctx);
  dinero(ctx);
  agentes(ctx);
  return { flota, plan, post: ctx.post, usuarios: ctx.usuarios, resumen: resumir(plan) };
}

// ── Catálogos de la flota ────────────────────────────────────────────────────
function base(ctx) {
  const { flota, az, id, agregar } = ctx;

  ctx.patios = flota.patios.map(([nombre, cod], i) => {
    const p = { id: id(`terminal:${i}`), nombre, cod };
    agregar('terminal', { id: p.id, nombre, ciudad: CIUDADES[cod].nombre });
    agregar('geocerca', {
      id: id(`geo:patio:${i}`), nombre, tipo: 'patio', lat: CIUDADES[cod].lat + 0.012, lng: CIUDADES[cod].lng - 0.015,
      radio_m: 350, activa: true, codigo: `PATIO-${cod}`, direccion: `Parque logístico, ${lugar(cod)}`, fuente: 'csv',
    });
    return p;
  });

  ctx.clientes = CLIENTES[flota.red].map(([nombre, cod], i) => {
    const c = {
      id: id(`cliente:${i}`), nombre, cod, rfc: rfcMoral(az), diasCredito: az.uno([30, 30, 45, 60]),
      geoId: id(`geo:planta:${i}`), contacto: `${az.uno(NOMBRES)} ${az.uno(APELLIDOS)}`,
    };
    agregar('cliente', {
      id: c.id, nombre, rfc: c.rfc, contacto: c.contacto, correo: `logistica.cliente${i + 1}.${flota.prefijoCorreo}@likida.test`,
      telefono: telefonoDemo(flota, 2, i), dias_credito: c.diasCredito, activo: true,
      razon_social: `${nombre} SA de CV`, regimen_fiscal: '601', uso_cfdi: 'G03', cp_fiscal: CIUDADES[cod].cp,
    });
    // cliente <-> geocerca se apuntan entre sí: el sitio se liga al final.
    ctx.post.push(`update cliente set geocerca_id = '${c.geoId}' where tenant_id = '${ctx.t}' and id = '${c.id}';`);
    agregar('geocerca', {
      id: c.geoId, nombre: `Planta ${nombre}`, tipo: 'planta', lat: +(CIUDADES[cod].lat - 0.02 + i * 0.001).toFixed(5),
      lng: +(CIUDADES[cod].lng + 0.025).toFixed(5), radio_m: 400, activa: true, codigo: `PL-${String(i + 1).padStart(3, '0')}`,
      direccion: `Zona industrial, ${lugar(cod)}`, cliente_id: c.id, fuente: 'csv',
    });
    return c;
  });

  ctx.unidades = Array.from({ length: flota.unidades }, (_, i) => {
    const [marca, modelo] = MARCAS[i % MARCAS.length];
    const u = {
      id: id(`unidad:${i}`), n: i, eco: `${flota.clave === 'A' ? 'T' : 'R'}-${101 + i}`,
      patio: ctx.patios[i % ctx.patios.length], tag: `IMDM${flota.clave}${String(70000 + i * 37).padStart(8, '0')}`,
      gps: `GPS-${flota.clave}-${String(5000 + i)}`,
    };
    agregar('unidad', {
      id: u.id, numero_economico: u.eco, placas: `${az.entero(10, 99)}AK${az.entero(1, 9)}${'ABCDEFGHJK'[i % 10]}`,
      marca, modelo, anio: az.entero(2018, 2025), estado: 'disponible', km_actual: az.entero(180000, 720000),
      poliza_vence: D(az.entero(40, 330)), permiso_sict_vence: D(az.entero(60, 700)), verificacion_vence: D(az.entero(-5, 170)),
      activo: true, config_vehicular: 'T3S2', peso_bruto_ton: 41.5, aseguradora_rc: 'Seguros Demostración SA',
      poliza_rc_numero: `RC-${flota.clave}-${100200 + i}`, permiso_sict_tipo: 'TPAF01', permiso_sict_numero: `PSICT-${flota.clave}${40100 + i}`,
      gps_device_id: u.gps, gps_proveedor: 'tabla_propia', terminal_id: u.patio.id,
    });
    agregar('peaje_tag', { id: id(`tag:${i}`), tag: u.tag, tag_original: u.tag, unidad_id: u.id, proveedor: 'IAVE', activo: true, tipo_unidad: 'tracto' });
    return u;
  });

  ctx.coordinadores = ctx.patios.map((p, i) => {
    const c = { id: id(`coordinador:${i}`), nombre: PERSONAS_OFICINA[(i + 3) % PERSONAS_OFICINA.length] };
    agregar('liquidacion_coordinador', { id: c.id, nombre: c.nombre, correo: `coordinacion${i + 1}.${flota.prefijoCorreo}@likida.test`, activo: true });
    return c;
  });

  const usados = new Set();
  ctx.operadores = Array.from({ length: flota.operadores }, (_, i) => {
    let nombre;
    do { nombre = `${az.uno(NOMBRES)} ${az.uno(APELLIDOS)} ${az.uno(APELLIDOS)}`; } while (usados.has(nombre));
    usados.add(nombre);
    const o = {
      id: id(`operador:${i}`), n: i, nombre, patio: ctx.patios[i % ctx.patios.length],
      telefono: telefonoDemo(flota, 1, i),
      tipo: i % 9 === 8 ? 'local' : 'foraneo',
    };
    agregar('operador', {
      id: o.id, terminal_id: o.patio.id, nombre, telefono: o.telefono, numero_empleado: `E${flota.clave}${String(300 + i)}`,
      activo: true, rfc: rfcPersona(nombre, az), licencia: `LF${flota.clave}${String(800100 + i * 7)}`, licencia_tipo: 'E', licencia_vence: D(az.entero(20, 900)),
      correo: `operador${i + 1}.${flota.prefijoCorreo}@likida.test`, coordinador_id: ctx.coordinadores[i % ctx.coordinadores.length].id,
      aviso_privacidad_en: T(-az.entero(95, 200) * DIA), aviso_privacidad_version: '2026-08', agente_voluntario: false,
    });
    return o;
  });

  ctx.usuarios = flota.usuarios.map(([alias, rol], i) => ({
    alias, rol, email: correoUsuario(flota, alias), nombre: PERSONAS_OFICINA[i % PERSONAS_OFICINA.length],
  }));
}

// ── Viajes: el eje de todo ──────────────────────────────────────────────────
// Cada unidad encadena viajes desde hace `dias` hasta hoy. Las primeras
// `enRutaHoy` unidades tienen un viaje EN RUTA ahora mismo; unas cuantas más
// tienen uno programado para mañana; dos están en taller.
function viajes(ctx) {
  const { flota, az, id, agregar } = ctx;
  const rutas = RUTAS[flota.red];
  ctx.viajes = [];
  let n = 0;
  const opDe = new Map(); // unidad -> operador asignado (rotación ocasional)

  for (const u of ctx.unidades) {
    const enTaller = u.n >= flota.unidades - 2;
    const enRuta = u.n < flota.enRutaHoy;
    let reloj = -flota.dias * DIA + az.entero(0, 36) * HORA;
    let [o] = rutas[az.entero(0, rutas.length - 1)];
    let lugarActual = o;
    const viajesUnidad = [];
    for (;;) {
      const candidatas = rutas.filter((r) => r[0] === lugarActual || r[1] === lugarActual);
      const r = candidatas.length && az.si(0.8) ? az.uno(candidatas) : az.uno(rutas);
      const [a, b] = r[0] === lugarActual || !(r[1] === lugarActual) ? [r[0], r[1]] : [r[1], r[0]];
      const km = kmEntre(CIUDADES[a], CIUDADES[b]);
      const espera = az.rango(1.2, 2.6) * HORA; // carga
      const trayecto = (km / VEL_KMH) * HORA * az.rango(1.0, 1.15);
      const descarga = az.rango(1.0, 3.0) * HORA;
      const total = espera + trayecto + descarga;
      // Reposicionamiento si el viaje no sale de donde quedó la unidad.
      if (a !== lugarActual) reloj += (kmEntre(CIUDADES[lugarActual], CIUDADES[a]) / VEL_KMH) * HORA;
      const t0 = reloj;
      if (t0 + total > -1 * HORA) {
        // Ya no cabe un viaje cerrado: o va en ruta ahora, o queda programado.
        if (enRuta) {
          const f = az.rango(0.25, 0.8); // fracción del trayecto recorrida
          const inicio = -(espera + trayecto * f);
          viajesUnidad.push({ a, b, km, t0: inicio, espera, trayecto, descarga, tipo: 'en_ruta', f });
        } else if (!enTaller && u.n < flota.enRutaHoy + 5) {
          viajesUnidad.push({ a, b, km, t0: az.entero(14, 30) * HORA, espera, trayecto, descarga, tipo: 'programado' });
        }
        break;
      }
      viajesUnidad.push({ a, b, km, t0, espera, trayecto, descarga, tipo: 'cerrado' });
      lugarActual = b;
      reloj = t0 + total + az.rango(20, 75) * HORA; // descanso, mantenimiento y espera de nueva carga
    }
    u.lugarFinal = lugarActual;
    u.estado = enTaller ? 'taller' : enRuta ? 'en_ruta' : 'disponible';

    for (const v of viajesUnidad) {
      n += 1;
      // El operador titular de la unidad es el mismo índice (único por unidad); en viajes ya liquidados entra a
      // veces un relevo (operadores sobrantes). Así hay a lo más un viaje abierto/en cuadre por operador y por unidad.
      const titular = ctx.operadores[u.n];
      const relevos = ctx.operadores.slice(flota.unidades);
      opDe.set(u.id, v.tipo === 'cerrado' && relevos.length && az.si(0.1) ? az.uno(relevos).id : titular.id);
      const cli = ctx.clientes.find((c) => c.cod === v.a) ?? ctx.clientes.find((c) => c.cod === v.b) ?? az.uno(ctx.clientes);
      const tarifa = Math.round((v.km * az.rango(34, 41)) / 50) * 50 + 1500;
      const fin = v.t0 + v.espera + v.trayecto + v.descarga;
      const ultimoCerrado = v === viajesUnidad.filter((x) => x.tipo === 'cerrado').at(-1);
      const sinAbierto = !viajesUnidad.some((x) => x.tipo !== 'cerrado');
      const estatus = v.tipo !== 'cerrado' ? 'abierto'
        : fin > -3 * DIA && ultimoCerrado && sinAbierto && opDe.get(u.id) === titular.id ? 'en_cuadre' : 'liquidado';
      const viaje = {
        ...v, n, id: id(`viaje:${n}`), folio: folioViaje(flota, n), unidad: u, operadorId: opDe.get(u.id), cliente: cli,
        // Anticipo = lo que se espera gastar (diésel ~0.39 l/km a $24.60, casetas y comidas), redondeado a cientos.
        tarifa, anticipo: Math.round(((v.km * 0.39 * 24.6 + casetasDe(ctx, v) + (v.km > 350 ? 300 : 0)) * az.rango(0.97, 1.06)) / 100) * 100, fin, estatus,
      };
      ctx.viajes.push(viaje);
      agregar('viaje', filaViaje(ctx, viaje));
    }
  }

  // Estado de las unidades según su último viaje.
  for (const fila of ctx.plan.get('unidad')) {
    const u = ctx.unidades.find((x) => x.id === fila.id);
    fila.estado = u.estado;
  }
  hitos(ctx);
  gps(ctx);
}

function filaViaje(ctx, v) {
  const tLC = v.t0;
  const tSC = v.t0 + v.espera;
  const tLD = tSC + v.trayecto;
  const tSD = tLD + v.descarga;
  const cerrado = v.tipo === 'cerrado';
  const programado = v.tipo === 'programado';
  const origenGeo = ctx.clientes.find((c) => c.cod === v.a)?.geoId ?? null;
  const destinoGeo = ctx.clientes.find((c) => c.cod === v.b)?.geoId ?? null;
  return {
    id: v.id, operador_id: v.operadorId, terminal_id: v.unidad.patio.id, folio: v.folio,
    origen: lugar(v.a), destino: lugar(v.b), anticipo: v.anticipo,
    fecha_inicio: DT(tLC), fecha_fin: cerrado ? DT(tSD) : null,
    // Un viaje PROGRAMADO (mañana) aún no tiene unidad ni aviso al operador: queda «por asignar» en Despacho.
    estatus: v.estatus, unidad_id: programado ? null : v.unidad.id, cliente_id: v.cliente.id, ingreso_flete: v.tarifa,
    km_recorridos: v.km,
    avisado_en: programado ? null : T(tLC - 3 * HORA), aceptado_en: programado ? null : T(tLC - 2.8 * HORA), aceptado_origen: programado ? null : 'chofer',
    ccp_transp_internac: false,
    llegada_en: cerrado ? T(tLD) : null, descarga_en: cerrado ? T(tSD) : null,
    cita_origen_en: T(tLC - 0.25 * HORA), cita_destino_en: T(tLD + 0.4 * HORA),
    eta_destino_en: v.tipo === 'en_ruta' ? T(tLD + 600) : null,
    origen_geocerca_id: origenGeo, destino_geocerca_id: destinoGeo,
    ccp_origen_cp: CIUDADES[v.a].cp, ccp_destino_cp: CIUDADES[v.b].cp, ccp_pisa_federal: true,
    transito_estado: v.tipo === 'en_ruta' ? 'en_ruta' : null, transito_actualizado_en: v.tipo === 'en_ruta' ? T(-600) : null,
    despacho_ref: `DSP-${v.folio}`, created_at: T(Math.min(tLC - 3.2 * HORA, -2 * HORA)),
  };
}

// ── Hitos del conductor (Apoyo a conductores) ───────────────────────────────
function hitos(ctx) {
  const { az, id, agregar } = ctx;
  for (const v of ctx.viajes) {
    if (v.tipo === 'programado') continue;
    const tLC = v.t0, tSC = v.t0 + v.espera, tLD = tSC + v.trayecto, tSD = tLD + v.descarga;
    const eventos = [['llegada_carga', tLC, v.a], ['salida_carga', tSC, v.a], ['llegada_descarga', tLD, v.b], ['salida_descarga', tSD, v.b]];
    let siguientePendiente = true;
    for (const [tipo, ts, cod] of eventos) {
      const paso = ts + 5 * 60 <= 0;
      if (!paso && !siguientePendiente) break;
      const fuente = az.uno(['ubicacion', 'texto', 'boton', 'ubicacion']);
      const c = CIUDADES[cod];
      if (paso) {
        const recibido = ts + az.entero(3, 10) * 60;
        agregar('viaje_hito', {
          id: id(`hito:${v.n}:${tipo}`), viaje_id: v.id, tipo, estado: 'validado', ciclo: 1, fuente,
          interpretacion: fuente === 'texto' ? 'regla' : fuente, confianza: fuente === 'ubicacion' ? 0.99 : 0.93,
          mensaje_en: fuente === 'ubicacion' ? null : T(recibido), recibido_en: T(recibido),
          texto_chofer: fuente === 'texto' ? az.uno(['Ya llegué a la planta', 'Ya cargué, voy saliendo', 'Llegando a descargar', 'Ya descargué, me retiro']) : null,
          sin_contacto: false, lat: +(c.lat + 0.001).toFixed(5), lng: +(c.lng + 0.001).toFixed(5),
          validado_en: T(recibido + 60), validado_por: fuente === 'ubicacion' ? 'gps' : 'sistema',
          solicitado_en: T(ts - 300), created_at: T(ts - 300), updated_at: T(recibido + 60),
        });
      } else {
        // El siguiente evento del viaje en ruta: esperado; uno de cada cuatro, escalado (sin respuesta).
        const escalado = v.n % 4 === 0;
        agregar('viaje_hito', {
          id: id(`hito:${v.n}:${tipo}`), viaje_id: v.id, tipo, estado: escalado ? 'escalado' : 'esperado', ciclo: 1,
          sin_contacto: false, solicitado_en: T(-40 * 60), recordatorios_enviados: escalado ? 2 : 0,
          ultimo_aviso_en: escalado ? T(-25 * 60) : null, escalado_en: escalado ? T(-15 * 60) : null,
          escalacion_nivel: escalado ? 1 : 0, created_at: T(-40 * 60), updated_at: T(-15 * 60),
        });
        siguientePendiente = false;
      }
    }
  }
}

// ── GPS: posiciones recientes (mapa de inicio y En vivo) ────────────────────
function gps(ctx) {
  const { az, agregar } = ctx;
  const ultimo = new Map();
  for (const v of ctx.viajes) {
    if (v.tipo !== 'en_ruta') continue;
    const a = CIUDADES[v.a], b = CIUDADES[v.b];
    const tSC = v.t0 + v.espera;
    // Una muestra cada 10 min desde que salió de cargar hasta hace 2 min.
    for (let ts = Math.max(tSC, -14 * HORA); ts <= -120; ts += 600) {
      const f = Math.min(1, (ts - tSC) / v.trayecto);
      const p = puntoEnRuta(a, b, f);
      agregar('posicion', {
        unidad_id: v.unidad.id, lat: p.lat, lng: p.lng, velocidad: +(az.rango(68, 88)).toFixed(1), rumbo: rumbo(a, b),
        medida_en: T(ts), recibida_en: T(ts + 20), proveedor: 'tabla_propia', ignicion: true, despacho_ref: `DSP-${v.folio}`,
      });
      ultimo.set(v.unidad.id, ts);
    }
  }
  // Las demás unidades: un latido reciente en su último destino (estacionadas).
  for (const u of ctx.unidades) {
    if (ultimo.has(u.id)) continue;
    const c = CIUDADES[u.lugarFinal];
    for (let k = 0; k < 3; k++) {
      const ts = -((8 + (u.n % 40)) * 60 + k * 1800);
      agregar('posicion', {
        unidad_id: u.id, lat: +(c.lat + 0.01).toFixed(5), lng: +(c.lng - 0.01).toFixed(5), velocidad: 0, rumbo: 0,
        medida_en: T(ts), recibida_en: T(ts + 20), proveedor: 'tabla_propia', ignicion: false,
      });
    }
    ultimo.set(u.id, -8 * 60);
  }
  for (const fila of ctx.plan.get('unidad')) fila.gps_visto_en = T(ultimo.get(fila.id) ?? -3600);
}

// ── Resumen (conteos por tabla) ─────────────────────────────────────────────
export function resumir(plan) {
  const r = {};
  for (const [tabla, filas] of plan) r[tabla] = filas.length;
  return r;
}

