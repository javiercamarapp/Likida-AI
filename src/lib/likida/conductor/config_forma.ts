import { CONFIG_CONDUCTOR_DEFAULT, type ConfigConductor } from './config';
import { TZ_MX } from '@/lib/formato';
import type { ContactoTrafico } from './escalamiento';

// ═══════════════════════════════════════════════════════════════════════════
// LA PANTALLA DE CONFIGURACIÓN DE FLOTA DEL AGENTE 5 — lo puro: de FormData al cuerpo que ya valida
// `validarCambioConfig` (el MISMO que `PUT /v1/conductor/config`: una sola validación, dos puertas) y de la
// config a los textos que se pintan en los campos.
//
// El formulario SIEMPRE manda todo (una casilla sin marcar no viaja en un FormData: «ausente» es «apagado»),
// así que aquí no hay «solo lo que cambia»: lo que el dueño ve es lo que queda guardado.
// ═══════════════════════════════════════════════════════════════════════════

/** Cuántas filas en blanco se ofrecen para dar de alta contactos nuevos en cada guardado. */
export const FILAS_NUEVAS_CONTACTO = 3;
export const MAX_FILAS_CONTACTO = 20;

export const CASILLAS: ReadonlyArray<keyof ConfigConductor> = [
  'activo', 'usarLlm', 'confirmarAlChofer', 'avisarOficinaLlegada', 'avisarOficinaSalida', 'avisarLlegadaSinConfirmar', 'pedirFotoEvidencia', 'fotoRegistraHito', 'validarUbicacion', 'pedirUbicacion', 'detectarHitosGps', 'avisarSenalVida',
];

export const NUMEROS: ReadonlyArray<keyof ConfigConductor> = [
  'escalarTrasMin', 'segundoNivelMin', 'horaInicio', 'horaFin', 'topeDiarioChofer', 'anticipoCitaMin', 'esperaSinCitaMin', 'esperaCargaMin',
  'trayectoSinEtaMin', 'esperaDescargaMin', 'regresoMin', 'posponerMin', 'ventanaCorreccionMin', 'toleranciaUbicacionM', 'ventanaUbicacionMin', 'margenAcercamientoM',
];

/** 0801: las perillas del perfil y los umbrales. Solo viajan si el formulario trae la sección (marca `f_perfilSeguimiento`). */
export const CASILLAS_PERFIL: ReadonlyArray<keyof ConfigConductor> = ['mostrarEstadosFrontera', 'aplicarSalidaDelTms'];
export const NUMEROS_UMBRALES: ReadonlyArray<keyof ConfigConductor> = ['gpsObsoletoMin', 'detenidoMin', 'segundoAvisoMin', 'escalarSenalMin', 'silencioRespuestaMin'];

/** Alertas de estadía: vacío = apagada (null), no 0. */
export const NUMEROS_OPCIONALES: ReadonlyArray<keyof ConfigConductor> = ['estadiaAlertaCargaMin', 'estadiaAlertaDescargaMin'];

/** Las funciones opcionales que se encienden por flota, en el orden en que se pintan. */
export const FUNCIONES_FASE2 = [
  'asignacionBotonesActiva', 'gastosEtcActiva', 'exigirSelloInicio', 'compuertaMovimientoActiva', 'deteccionParadaActiva',
  'reporteLlegadaActivo', 'patioEntregaActivo', 'estadiaDescargaInteractiva', 'resultadoDescargaActivo', 'pedirDocumentosCierreActivo', 'constanciaReportesActiva',
] as const satisfies ReadonlyArray<keyof ConfigConductor>;
export type FuncionFase2 = typeof FUNCIONES_FASE2[number];
/** Las funciones opcionales (0927 y 0870). Solo viajan si el formulario trae su sección (marca `f_fase2`): sin ella se conservan las vigentes. */
export const CASILLAS_FASE2: ReadonlyArray<keyof ConfigConductor> = [...FUNCIONES_FASE2, 'sinGpsPermite'];
/** Cuántas filas en blanco se ofrecen para el tiempo de descarga por cliente. */
export const FILAS_NUEVAS_DESCARGA = 2;

export const NOMBRES_DIA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'] as const;

/** Los dos perfiles de seguimiento, con las palabras con que se le presentan al dueño de la flota. */
export const OPCIONES_PERFIL: ReadonlyArray<{ valor: 'esenciales' | 'completo'; etiqueta: string; ayuda: string }> = [
  { valor: 'esenciales', etiqueta: 'Solo lo esencial', ayuda: 'Salida de carga, dónde está y no se ha reportado.' },
  { valor: 'completo', etiqueta: 'Ciclo completo', ayuda: 'Todos los hitos del viaje, de la aceptación al regreso.' },
];

/**
 * La zona horaria de la flota es de solo lectura en la pantalla. Si no es la de México (la que se espera por omisión),
 * se avisa en palabras para que nadie lea la ventana horaria como hora de México sin serlo. `null` = es la esperada.
 */
export function avisoZona(zona: string, esperada: string = TZ_MX): string | null {
  if (zona === esperada) return null;
  return `La zona horaria de tu flota es ${zona}, distinta de la esperada (${esperada}). La ventana horaria y los días se leen en ${zona}. Si no es la correcta, avísanos: no se cambia desde esta pantalla.`;
}

type Origen = { get(k: string): unknown };
const marcada = (fd: Origen, k: string): boolean => fd.get(k) !== null && fd.get(k) !== undefined && fd.get(k) !== 'no';
const texto = (fd: Origen, k: string): string => (typeof fd.get(k) === 'string' ? (fd.get(k) as string).trim() : '');

/** «0, 15, 30, 45» → [0, 15, 30, 45]. Un valor que no es número entero no se descarta: se avisa. */
export function leerEscalera(t: string): { ok: number[] } | { error: string } {
  const partes = t.split(/[\s,;]+/).filter((x) => x !== '');
  if (partes.length === 0) return { error: 'Escribe los minutos de la escalera, separados por comas (por ejemplo 0, 15, 30, 45).' };
  const nums = partes.map((p) => (/^\d{1,4}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => Number.isNaN(n))) return { error: 'La escalera solo admite minutos enteros separados por comas (por ejemplo 0, 15, 30, 45).' };
  return { ok: nums };
}

export interface FilaContactoForma { nivel: number; nombre: string; telefono: string; terminalId: string }

/** Las filas de contactos que mandó el formulario, sin las vacías. Una fila a medias NO se descarta: la valida el servidor. */
export function leerFilasContacto(fd: Origen): FilaContactoForma[] {
  const n = Math.min(Math.max(Number(texto(fd, 'c_filas')) || 0, 0), MAX_FILAS_CONTACTO + FILAS_NUEVAS_CONTACTO);
  const filas: FilaContactoForma[] = [];
  for (let i = 0; i < n; i++) {
    const nombre = texto(fd, `c_nombre_${i}`);
    const telefono = texto(fd, `c_tel_${i}`);
    // Vaciar el teléfono y el nombre de una fila existente es QUITAR ese contacto.
    if (nombre === '' && telefono === '') continue;
    filas.push({ nivel: Number(texto(fd, `c_nivel_${i}`)) || 1, nombre, telefono, terminalId: texto(fd, `c_patio_${i}`) });
  }
  return filas;
}

/** El tiempo de descarga por cliente: vaciar los minutos de una fila es QUITARLA. Una fila sin cliente o un cliente repetido se dice. */
export function leerDescargaPorCliente(fd: Origen): { ok: Record<string, string> } | { error: string } {
  const n = Math.min(Math.max(Number(texto(fd, 'e_filas')) || 0, 0), 1000);
  const ok: Record<string, string> = {};
  for (let i = 0; i < n; i++) {
    const cliente = texto(fd, `e_cliente_${i}`).toLowerCase();
    const minutos = texto(fd, `e_min_${i}`);
    if (minutos === '') continue;
    if (cliente === '') return { error: 'Elige el cliente al que le corresponde ese tiempo de descarga, o deja vacíos los minutos.' };
    if (cliente in ok) return { error: 'Hay un cliente repetido en el tiempo de descarga por cliente: deja una sola fila.' };
    ok[cliente] = minutos;
  }
  return { ok };
}

/** El cuerpo con la forma de `PUT /v1/conductor/config`, o el error de lectura en palabras. */
export function cuerpoDesdeFormulario(fd: Origen): { ok: Record<string, unknown> } | { error: string } {
  const cuerpo: Record<string, unknown> = {};
  for (const k of CASILLAS) cuerpo[k] = marcada(fd, `f_${k}`);
  for (const k of NUMEROS) cuerpo[k] = texto(fd, `f_${k}`);
  for (const k of NUMEROS_OPCIONALES) {
    const t = texto(fd, `f_${k}`);
    cuerpo[k] = t === '' ? null : t;
  }
  // 0801: un formulario sin la sección del perfil (el de hoy) NO toca esas llaves: se conservan las vigentes al fusionar.
  const perfil = texto(fd, 'f_perfilSeguimiento');
  if (perfil !== '') {
    cuerpo.perfilSeguimiento = perfil;
    for (const k of CASILLAS_PERFIL) cuerpo[k] = marcada(fd, `f_${k}`);
    for (const k of NUMEROS_UMBRALES) cuerpo[k] = texto(fd, `f_${k}`);
  }
  if (texto(fd, 'f_fase2') !== '') {
    for (const k of CASILLAS_FASE2) cuerpo[k] = marcada(fd, `f_${k}`);
    cuerpo.patioQueManda = texto(fd, 'f_patioQueManda');
    cuerpo.estadiaDescargaSinRespuestaMin = texto(fd, 'f_estadiaDescargaSinRespuestaMin');
    cuerpo.detencionEscalaSinRespuestaMin = texto(fd, 'f_detencionEscalaSinRespuestaMin') || null;
    cuerpo.cohortePiloto = texto(fd, 'f_cohortePiloto') || null;
    const porCliente = leerDescargaPorCliente(fd);
    if ('error' in porCliente) return { error: porCliente.error };
    cuerpo.estadiaDescargaMinPorCliente = porCliente.ok;
  }
  const esc = leerEscalera(texto(fd, 'f_solicitudesMin'));
  if ('error' in esc) return { error: esc.error };
  cuerpo.solicitudesMin = esc.ok;
  cuerpo.diasSemana = [1, 2, 3, 4, 5, 6, 7].filter((d) => fd.get(`f_dia_${d}`) !== null && fd.get(`f_dia_${d}`) !== undefined);
  cuerpo.contactos = leerFilasContacto(fd).map((f) => ({
    nivel: f.nivel, nombre: f.nombre, telefono: f.telefono, terminalId: f.terminalId === '' ? null : f.terminalId,
  }));
  return { ok: cuerpo };
}

/** Los valores de los campos tal como se pintan (todo texto, listo para `defaultValue`). */
export function valoresDeForma(c: ConfigConductor): Record<string, string> {
  const v: Record<string, string> = { solicitudesMin: c.solicitudesMin.join(', ') };
  for (const k of NUMEROS) v[k] = String(c[k] as number);
  for (const k of NUMEROS_OPCIONALES) v[k] = c[k] === null ? '' : String(c[k]);
  v.perfilSeguimiento = c.perfilSeguimiento;
  for (const k of NUMEROS_UMBRALES) v[k] = String(c[k] as number);
  v.patioQueManda = c.patioQueManda ?? 'entregar_en';
  v.estadiaDescargaSinRespuestaMin = String(c.estadiaDescargaSinRespuestaMin ?? CONFIG_CONDUCTOR_DEFAULT.estadiaDescargaSinRespuestaMin);
  v.detencionEscalaSinRespuestaMin = c.detencionEscalaSinRespuestaMin === undefined ? '' : String(c.detencionEscalaSinRespuestaMin);
  v.cohortePiloto = c.cohortePiloto ?? '';
  return v;
}

/** ¿Qué llaves cambiaron? Para la bitácora: nombres y valores de configuración, NUNCA teléfonos. */
export function llavesCambiadas(antes: ConfigConductor, despues: ConfigConductor): string[] {
  return (Object.keys(despues) as Array<keyof ConfigConductor>).filter((k) => JSON.stringify(antes[k]) !== JSON.stringify(despues[k])).sort();
}

export function mismosContactos(a: readonly ContactoTrafico[], b: readonly ContactoTrafico[]): boolean {
  const k = (c: ContactoTrafico) => `${c.terminalId ?? ''}|${c.nivel}|${c.telefono}|${c.nombre}`;
  const A = a.map(k).sort(); const B = b.map(k).sort();
  return A.length === B.length && A.every((x, i) => x === B[i]);
}
