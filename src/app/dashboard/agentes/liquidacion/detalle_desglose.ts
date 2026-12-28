// ═══════════════════════════════════════════════════════════════════════════
// EL DETALLE DE UN DESGLOSE (T-A1-29): de las filas de la base a lo que el panel pinta.
//
// `armarDetalle` es PURA (sin base, sin Storage): recibe lo ya leído. `cargarDetalle` lee y firma la descarga.
// Reglas:
//   · nada de esto va en la URL salvo el id del desglose (sin cifras);
//   · un correo se enseña enmascarado (`an***@dominio`): el panel dice A QUIÉN, no regala la dirección;
//   · una lectura que falla es `error`, jamás «no hay entregas»;
//   · la descarga es una URL firmada de 24 h; si no se pudo firmar, el detalle sigue y lo dice (`descargaUrl: null`).
// ═══════════════════════════════════════════════════════════════════════════

import { POLIZA_PROVISIONAL } from '@/lib/likida/liquidacion_externa/poliza_provisional';
import { bitacoraVisible } from '@/lib/likida/liquidacion_externa/desglose_contrato';
import type { LiquidacionExterna } from '@/lib/likida/liquidacion_externa/repo';
import { conceptosLegibles } from '@/lib/likida/liquidacion_externa/conceptos_legibles';
import type { ConfigCorreo, Desglose, EntregaCorreo, Excepcion, TipoExcepcion } from '@/lib/likida/liquidacion_externa/repo_correo';
import { ACCION_CANCELAR } from '@/lib/likida/liquidacion_externa/atencion';
import type { DestinoVista, EstadoDestino } from './desgloses';

export type RolDetalle = 'operador' | 'coordinador' | 'rh' | 'archivo' | 'revisor';

export interface DestinatarioDetalle {
  rol: RolDetalle;
  /** Enmascarado: `an***@dominio`. */
  correo: string;
  destino: DestinoVista;
  /** Cuándo pasó el último cambio (rebote, entrega o salida). */
  en: string | null;
}

export interface GeneracionDetalle {
  generacion: number;
  /** Cómo nació: salió sola, por el reclamo de un operador, o a mano. */
  origen: 'auto' | 'reclamo' | 'manual';
  creadaEn: string;
  entregas: number;
}

export interface ExcepcionDetalle { tipo: TipoExcepcion; desde: string; /** Solo el `motivo` (baja / ambiguo / no_existe): nada más del detalle de la excepción sale a pantalla. */ detalle?: { motivo: string } }

export interface RenglonDetalle { descripcion: string; monto: number }

/** 1040: por qué ya no cuenta. `vigenteId`: la versión que hoy vale. */
export type FueraDetalle =
  | { tipo: 'cancelada'; en: string | null; por: string | null; motivo: string | null }
  | { tipo: 'reemplazada'; vigenteId: string | null };

export interface DetalleDesglose {
  /** Cancelada o reemplazada por una corrección: no se reenvía, no se libera y no suma. */
  fuera?: FueraDetalle | null;
  liquidacionId: string;
  bitacora: string;
  terminal: string | null;
  operador: string | null;
  periodoDesde: string;
  periodoHasta: string;
  moneda: 'MXN' | 'USD';
  neto: number;
  /** A37-A1-liquidaciones-13: `calculado` = la suma de los renglones (chequeo tautológico), no un neto que trajo el sistema. */
  totalOrigen: 'tms' | 'calculado';
  percepciones: RenglonDetalle[];
  deducciones: RenglonDetalle[];
  destinatarios: DestinatarioDetalle[];
  generaciones: GeneracionDetalle[];
  /** Por rol: ya hay un envío saliendo (jamás se reenvía encima). */
  enCurso: Record<'operador' | 'coordinador' | 'rh', boolean>;
  retenido: null | { por: 'neto' | 'revision' | 'poliza_provisional'; liberable: boolean };
  excepciones: ExcepcionDetalle[];
  /** Cuándo llegó del sistema de la flota. */
  recibidaEn: string | null;
  /** ¿La base guarda un PDF de esta liquidación? */
  pdf: boolean;
  descargaUrl: string | null;
  /** El almacén contestó que el archivo NO existe (no es una falla pasajera: recargar no lo arregla). */
  sinArchivo?: boolean;
  /** `desglose-<bitacora>.xlsx`, ya saneado. */
  descargaNombre: string;
}

export type LecturaDetalle =
  | { estado: 'error' }
  | { estado: 'no_encontrado' }
  | { estado: 'ok'; detalle: DetalleDesglose };

const EN_CURSO = new Set(['pendiente', 'enviando']);
const ORDEN_ROL: Record<RolDetalle, number> = { operador: 0, coordinador: 1, rh: 2, archivo: 3, revisor: 4 };
const ESTADO_DE_ENTREGA: Record<EntregaCorreo['estado'], EstadoDestino> = {
  rebotada: 'no_entregado', queja: 'no_entregado', fallida: 'no_entregado', pendiente: 'pendiente', enviando: 'pendiente',
  enviada: 'enviado', entregada: 'entregado', omitida: 'omitido',
};
/** Las retenciones que una persona puede decidir enviar (espejo de `TIPOS_LIBERABLES` de `liberar_envio.ts`). */
const LIBERABLES: readonly TipoExcepcion[] = ['neto_negativo', 'tipo_sin_regla'];

/** `ana.prueba@ejemplo.test` ⇒ `an***@ejemplo.test`. */
export function enmascararCorreo(correo: string): string {
  const i = correo.lastIndexOf('@');
  if (i < 1) return '***';
  return `${correo.slice(0, Math.min(2, i))}***${correo.slice(i)}`;
}

/** `desglose-<bitacora>.xlsx` sin nada que un sistema de archivos o un encabezado HTTP no acepte. */
export function nombreDescarga(bitacora: string): string {
  const limpia = bitacora.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return `desglose-${limpia || 'bitacora'}.xlsx`;
}

export interface EntradaDetalle {
  /** La configuración de la flota: con ella los conceptos se nombran como en el Excel (renombres y renglón de viaje). Sin ella, como llegaron. */
  config?: ConfigCorreo | null;
  liq: LiquidacionExterna;
  desglose: Desglose;
  entregas: EntregaCorreo[];
  excepciones: Excepcion[];
  descargaUrl: string | null;
  sinArchivo?: boolean;
  fuera?: FueraDetalle | null;
}

export function armarDetalle(e: EntradaDetalle): DetalleDesglose {
  const { liq, desglose, entregas } = e;

  // Cada (rol, correo) enseña SU última generación: una reposición reemplaza a la anterior.
  const ultima = new Map<string, EntregaCorreo>();
  for (const x of entregas) {
    const k = `${x.rol}|${x.correo.toLowerCase()}`;
    const previa = ultima.get(k);
    if (!previa || x.generacion > previa.generacion) ultima.set(k, x);
  }
  const destinatarios: DestinatarioDetalle[] = [...ultima.values()]
    .sort((a, b) => ORDEN_ROL[a.rol] - ORDEN_ROL[b.rol] || a.correo.localeCompare(b.correo))
    .map((x) => ({
      rol: x.rol,
      correo: enmascararCorreo(x.correo),
      destino: { estado: ESTADO_DE_ENTREGA[x.estado], en: x.rebotadaEn ?? x.entregadaEn ?? x.enviadaEn },
      en: x.rebotadaEn ?? x.entregadaEn ?? x.enviadaEn,
    }));

  const porGen = new Map<number, GeneracionDetalle>();
  for (const x of entregas) {
    const g = porGen.get(x.generacion);
    if (g) { g.entregas += 1; if (x.creadaEn < g.creadaEn) g.creadaEn = x.creadaEn; continue; }
    porGen.set(x.generacion, {
      generacion: x.generacion, origen: x.disparo === 'reclamo' ? 'reclamo' : x.disparo === 'manual' ? 'manual' : 'auto',
      creadaEn: x.creadaEn, entregas: 1,
    });
  }
  const generaciones = [...porGen.values()].sort((a, b) => b.generacion - a.generacion);

  const enCurso = { operador: false, coordinador: false, rh: false };
  for (const x of entregas) if (x.rol !== 'archivo' && x.rol !== 'revisor' && EN_CURSO.has(x.estado)) enCurso[x.rol] = true;

  const abiertas = e.excepciones.filter((x) => x.resueltaEn === null);
  const retenido = desglose.retenidaMotivo && !e.fuera
    ? {
      por: (desglose.poliza === POLIZA_PROVISIONAL ? 'poliza_provisional' : /neto/i.test(desglose.retenidaMotivo) ? 'neto' : 'revision') as 'neto' | 'revision' | 'poliza_provisional',
      liberable: abiertas.filter((x) => ['neto_negativo', 'tipo_sin_regla', 'concepto_prohibido'].includes(x.tipo)).every((x) => LIBERABLES.includes(x.tipo)),
    }
    : null;

  const conceptos = conceptosLegibles(liq.conceptos, desglose.tipoOperador, e.config ?? null);
  return {
    liquidacionId: liq.id, bitacora: bitacoraVisible(desglose), terminal: desglose.terminal, operador: liq.operadorNombre,
    periodoDesde: liq.periodoDesde, periodoHasta: liq.periodoHasta, moneda: liq.moneda, neto: liq.total, totalOrigen: desglose.totalOrigen,
    ...conceptos, recibidaEn: liq.creadaEn ?? null, pdf: !!liq.pdfRuta,
    destinatarios, generaciones, enCurso, retenido,
    excepciones: abiertas.map((x) => ({ tipo: x.tipo, desde: x.primeraVez, ...(x.detalle && typeof x.detalle.motivo === 'string' ? { detalle: { motivo: x.detalle.motivo } } : {}) })),
    ...(e.fuera ? { fuera: e.fuera } : {}),
    descargaUrl: e.descargaUrl, ...(e.sinArchivo ? { sinArchivo: true } : {}), descargaNombre: nombreDescarga(bitacoraVisible(desglose)),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const leerIdDetalle = (v: string | undefined): string | null => (v && UUID.test(v) ? v.toLowerCase() : null);

const DIA_SEG = 24 * 3600;

/** Quién la canceló, cuándo y por qué (del evento de la base), o cuál es la versión que la reemplazó. */
async function leerFuera(tenantId: string, liq: LiquidacionExterna): Promise<FueraDetalle | null> {
  if (!liq.fueraDeTotales) return null;
  const [repo, rc] = await Promise.all([import('@/lib/likida/liquidacion_externa/repo'), import('@/lib/likida/liquidacion_externa/repo_correo')]);
  if (liq.fueraDeTotales === 'reemplazada') {
    const vigente = (await repo.versionesDe(tenantId, liq.claveExterna)).at(-1);
    return { tipo: 'reemplazada', vigenteId: vigente && vigente.id !== liq.id ? vigente.id : null };
  }
  const { nombresDeActores } = await import('@/lib/likida/liquidacion_externa/atencion_lectura');
  const ev = (await rc.leerEventosAtencionDe(tenantId, [liq.id], [ACCION_CANCELAR])).at(-1);
  const actor = typeof ev?.detalle.actor === 'string' ? ev.detalle.actor : null;
  return {
    tipo: 'cancelada', en: liq.canceladaEn ?? null, por: actor ? ((await nombresDeActores(tenantId, [actor])).get(actor) ?? null) : null,
    motivo: typeof ev?.detalle.nota === 'string' ? ev.detalle.nota : null,
  };
}

/**
 * Lee y arma el detalle de UN desglose de esta flota. `error` si algo no se pudo leer (nunca un detalle recortado);
 * `no_encontrado` si el id no existe en la flota (un id de otra flota cae aquí: todo va anclado al tenant).
 */
export async function cargarDetalle(tenantId: string, id: string): Promise<LecturaDetalle> {
  try {
    const [{ leerPorId }, rc] = await Promise.all([
      import('@/lib/likida/liquidacion_externa/repo'), import('@/lib/likida/liquidacion_externa/repo_correo'),
    ]);
    const liq = await leerPorId(tenantId, id);
    if (!liq) return { estado: 'no_encontrado' };
    const [cab, ent, exc] = await Promise.all([
      rc.leerDesglose(tenantId, id), rc.entregasDe(tenantId, id), rc.listarExcepciones(tenantId, { clave: liq.claveExterna, limite: 100 }),
    ]);
    if (!cab.ok || !ent.ok || !exc.ok) return { estado: 'error' };
    if (!cab.valor) return { estado: 'no_encontrado' };

    // El archivo: el de la generación más reciente que lo tenga; un desglose retenido aún no tiene entregas y su archivo
    // ya está subido en la ruta direccionada por contenido.
    const conArchivo = [...ent.valor].filter((x) => x.xlsxRuta).sort((a, b) => b.generacion - a.generacion)[0];
    const ruta = conArchivo?.xlsxRuta ?? rc.rutaXlsxDesglose(tenantId, liq.claveExterna, liq.huella);
    // Las tres a la vez: ninguna depende de otra. Que falle la firma o la configuración no tumba el detalle; que falle `leerFuera`, sí.
    const [archivo, config, fuera] = await Promise.all([
      rc.firmarXlsx(tenantId, ruta, DIA_SEG, nombreDescarga(bitacoraVisible(cab.valor)))
        .then((descargaUrl) => ({ descargaUrl, sinArchivo: false }), (e: unknown) => ({ descargaUrl: null, sinArchivo: rc.esArchivoInexistente(e) })),
      // Los nombres legibles son un agregado: si la configuración no se lee, el detalle sigue con los nombres del sistema de la flota.
      rc.leerConfigCorreo(tenantId).then((c) => (c.ok ? c.valor : null)).catch(() => null),
      leerFuera(tenantId, liq),
    ]);
    return { estado: 'ok', detalle: armarDetalle({ config, liq, desglose: cab.valor, entregas: ent.valor, excepciones: exc.valor, ...archivo, fuera }) };
  } catch {
    return { estado: 'error' };
  }
}
