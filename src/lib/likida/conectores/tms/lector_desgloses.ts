// ═══════════════════════════════════════════════════════════════════════════
// LECTOR DE DESGLOSES SOBRE EL TMS (hallazgo A35-A1-03): el adaptador que faltaba entre el conector (sesión con usuario,
// contraseña y token) y el puerto `LectorDesglosesPuerto` del pull. Con él, `lectoresPull` deja de devolver `[]`.
//
// SOLO LEE. Toda forma concreta de la API vive en `liquidacion_externa/desglose_tms_supuesto.ts` (SUPUESTO-API).
// Garantías:
//   · Opt-in por flota: solo entra una flota con «Activar el envío» encendido (`activa=true`), canal `correo` y una
//     credencial TMS activa, probada y sin error. Sin eso no se hace ni un login (el cursor no se consume).
//   · El cursor nunca salta lo que no se pudo leer: un fallo del TMS a mitad LANZA (tipado) y el pull deja el cursor
//     intacto; lo que no se pudo mapear se devuelve en `rechazadas` (excepción visible), no se descarta.
//   · Nada de red real: el transporte es inyectable (`Http`); por omisión `httpsPublico` dentro de `SesionTms`.
//   · Primer arranque sin cursor: no se pide historial; solo la ventana inicial configurada.
// ═══════════════════════════════════════════════════════════════════════════
import { logger } from '@/lib/logger';
import { CampoInvalido } from '@/lib/http/campos_cuerpo';
import { claveDeBitacora, type DesgloseBitacora } from '../../liquidacion_externa/desglose_contrato';
import { CONFIG_API_DESGLOSE, type ConfigApiDesglose } from '../../liquidacion_externa/desglose_tms_supuesto';
import { leerRuta, mapearBitacoraTms } from '../../liquidacion_externa/desglose_mapeo_tms';
import {
  TmsCredenciales, TmsLimite, TmsNoDisponible,
  type FilaDesgloseRechazada, type LectorDesglosesPuerto, type ListarDesglosesParams, type PaginaDesgloses,
} from '../../liquidacion_externa/desglose_puerto';
import type { CanalEntrega } from '../../liquidacion_externa/repo_correo';
import { seleccionarContratoDesglose, type SeleccionContrato } from '../../liquidacion_externa/desglose_muestra_pull_config';
import type { PadronOperadores } from '../../liquidacion_externa/desglose_muestra_tms';
import { aInstanteMx } from '../../peajes/formatos';
import { jsonObjeto, type FallaLectura } from '../posiciones_comun';
import type { Http, ValoresCredencial } from '../tipos';
import { SesionTms } from './sesion';
import { crearLectorMuestraTms } from './lector_muestra';
import { loginDe, urlBaseHttps, CONECTOR_TMS } from './acceso';
import { crearPresupuestoDeLectura, type TopesDeLectura } from './presupuesto_lectura_tms';

const DIA_MS = 86_400_000;

export interface Entrada {
  desde: string; id: string; desglose?: DesgloseBitacora; rechazada?: FilaDesgloseRechazada;
  /** La fila no trae instante de cursor utilizable: su `desde` es la época 0 y NO cuenta para la ventana de relectura. */
  sinInstante?: true;
}

/**
 * A37-A1-liquidaciones-16: el instante del campo de cursor. Con zona (`Z`/`±hh:mm`) se respeta; SIN zona es hora de México (la del
 * origen), nunca la del servidor donde corre esto. Solo fecha ⇒ medianoche de México. Ilegible ⇒ null (la fila se rechaza visible).
 */
export function instanteDeCursor(campo: unknown): string | null {
  if (typeof campo !== 'string') return null;
  const t = campo.trim();
  // eslint-disable-next-line security/detect-unsafe-regex -- patrón anclado de formato fijo, sin cuantificadores anidados ni retroceso exponencial; la entrada es un valor corto de un campo
  const sinZona = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(t);
  if (sinZona) {
    const iso = aInstanteMx(sinZona[1], `${sinZona[2] ?? '00:00'}:${sinZona[3] ?? '00'}`);
    return iso;
  }
  const ms = Date.parse(t);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

export const orden = (a: Entrada, b: Entrada): number => {
  const ta = Date.parse(a.desde); const tb = Date.parse(b.desde);
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/**
 * F26: el mensaje cuando se acaba el tiempo que la pasada le concedió a esta flota (ver `SesionTms.acotarTiempo`). No es culpa del TMS y no
 * se lee como tal: la lectura se rechaza completa, el cursor no avanza y la siguiente pasada la retoma.
 */
export const MENSAJE_TIEMPO_DE_FLOTA_AGOTADO = 'Se agotó el tiempo que la pasada le concedió a esta flota antes de terminar de leer; la siguiente pasada continúa desde el cursor';

/**
 * La falla de una petición de lectura, como el error tipado del puerto. Compartida por `muestra-tms`. `falla` ausente = se agotó el reloj
 * de la corrida (`llamar` no culpa al proveedor): antes caía en el `TmsNoDisponible()` genérico, que dice «el TMS no está disponible».
 */
export function errorDeLectura(r: { motivo: string; falla?: FallaLectura }): Error {
  if (r.falla === 'credencial') return new TmsCredenciales();
  if (r.falla === undefined) return new TmsNoDisponible(MENSAJE_TIEMPO_DE_FLOTA_AGOTADO);
  if (/429|l[ií]mite/i.test(r.motivo)) return new TmsLimite();
  return new TmsNoDisponible();
}

export interface OpcionesLectorTms {
  sesion: SesionTms;
  ahora: () => number;
  config?: ConfigApiDesglose;
  /** Pruebas: topes de lectura más chicos (F14). Por omisión, `TOPES_DE_LECTURA`. */
  topes?: Partial<TopesDeLectura>;
}

export function crearLectorDesglosesTms(o: OpcionesLectorTms): LectorDesglosesPuerto {
  const cfg = o.config ?? CONFIG_API_DESGLOSE;

  // F14: el presupuesto es de ESTE lector (una flota en una pasada); cada `leerVentana` abre su propia ventana dentro de él.
  const presupuesto = crearPresupuestoDeLectura(o.topes);

  async function leerVentana(desde: string, hasta: string): Promise<Entrada[]> {
    const crudas: unknown[] = [];
    const ventana = presupuesto.abrirVentana();
    for (let pagina = 1; pagina <= cfg.maxPaginas; pagina++) {
      const r = await o.sesion.peticion({
        ruta: cfg.ruta,
        query: { [cfg.params.desde]: desde, [cfg.params.hasta]: hasta, [cfg.params.pagina]: pagina, [cfg.params.tam]: cfg.tamano },
      });
      if (!r.ok) throw errorDeLectura(r);
      // F14: el peso se cuenta ANTES de interpretar (JSON.parse es síncrono) y las filas ANTES de guardarlas (y del spread).
      ventana.pesar(r.r.cuerpo);
      const cuerpo = jsonObjeto(r.r.cuerpo);
      const items = cuerpo ? leerRuta(cuerpo, cfg.rutaItems) : undefined;
      if (!Array.isArray(items)) throw new TmsNoDisponible('La respuesta del sistema de transporte no trae la lista esperada');
      ventana.contar(items.length);
      crudas.push(...items);
      const total = Number(cuerpo ? leerRuta(cuerpo, cfg.rutaTotalPaginas) : undefined);
      // A37-S38-06: sin total numérico NO se da por completa la primera página; se sigue hasta una página
      // vacía o más corta que el tamaño pedido (o el tope de páginas, que lanza).
      const fin = items.length === 0 || (Number.isFinite(total) && total >= 1 ? pagina >= total : items.length < cfg.tamano);
      if (fin) return crudas.map((c) => aEntrada(c, cfg));
    }
    // Más páginas que el tope: no se declara completa una lectura que no lo es (el cursor no avanza).
    throw new TmsNoDisponible('La lectura excedió el tope de páginas');
  }

  // `cfg.marcar` es null (no hay endpoint): sin `marcarEnviadas`, el pull no marca y su verdad sigue siendo Likida.
  return crearLectorDeVentana({ ahora: o.ahora, ventanaInicialDias: cfg.ventanaInicialDias, leerVentana });
}

/**
 * R4-T1 (F14): cuánto vale la lectura que el lector guardó de la pasada. Más que lo que dura una pasada (el cron corre con `maxDuration` 60 s)
 * y poco: es la red de seguridad de un lector que se reutilice entre pasadas (hoy `lectoresDesglosesTms` crea uno nuevo por flota y por
 * pasada), que de otro modo serviría la misma instantánea para siempre. Vencida, se lee de nuevo (y esa lectura sí cuenta en el presupuesto).
 */
export const VIGENCIA_DE_LECTURA_MS = 5 * 60_000;

/**
 * La parte común a todo lector por consulta: dada una función que lee COMPLETA una ventana `[desde, hasta]` (o lanza), arma la
 * paginación por cursor `(desde, id)`, la relectura y el reporte de filas rechazadas. Compartida por el contrato supuesto y `muestra-tms`.
 *
 * LA VENTANA SE LEE UNA VEZ POR PASADA (R4-T1). `pullDesgloses` llama a `listar` varias veces por pasada —la relectura ampliada de 14 días
 * por una póliza tardía (hasta 1 500 filas en páginas de 100) y lo nuevo, ~16 llamadas— y cada una pedía al TMS la ventana ENTERA desde su
 * cursor: con R filas en 14 días la pasada «leía» 16·R − 12 000 y con R > ~3 250 el presupuesto de la pasada se agotaba EN CADA PASADA (el
 * cursor no avanzaba y la flota no recibía nada nuevo hasta el aviso de atasco). Ahora el lector guarda la última lectura REAL (una
 * instantánea de la pasada): una llamada cuya ventana empieza donde la guardada o después se contesta de memoria, sin pedir nada al TMS;
 * una que empieza ANTES, o cuando la guardada ya venció, es otra lectura de verdad. Solo esas cuentan en el presupuesto (`leerVentana`
 * abre su ventana en él), así que sigue acotando lo que de verdad se descarga y se interpreta. Una fila que el TMS recibe durante la pasada
 * entra en la siguiente; el cursor, que solo avanza sobre lo que se entregó, no se salta nada.
 */
export function crearLectorDeVentana(o: {
  ahora: () => number; ventanaInicialDias: number; leerVentana: (desde: string, hasta: string) => Promise<Entrada[]>;
}): LectorDesglosesPuerto {
  let guardada: { desdeMs: number; tomadaEn: number; entradas: Entrada[] } | null = null;
  return {
    async listar(p: ListarDesglosesParams): Promise<PaginaDesgloses> {
      if (!Number.isInteger(p.limite) || p.limite < 1) throw new RangeError('limite debe ser un entero >= 1');
      const ahora = o.ahora();
      const desde = p.reLeerDesde ?? p.cursor?.desde ?? new Date(ahora - o.ventanaInicialDias * DIA_MS).toISOString();
      const desdeMs = Date.parse(desde);
      let leidas: Entrada[];
      // Una fecha ilegible (`NaN`) nunca cabe en la guardada: se lee de verdad (falla cerrado), igual que antes.
      if (guardada !== null && desdeMs >= guardada.desdeMs && ahora - guardada.tomadaEn <= VIGENCIA_DE_LECTURA_MS) {
        // Lo mismo que habría devuelto el TMS para esta ventana: lo que cae desde `desde` (las filas sin instante no tienen lugar en una fecha).
        leidas = guardada.entradas.filter((e) => e.sinInstante === true || Date.parse(e.desde) >= desdeMs);
      } else {
        leidas = await o.leerVentana(desde, new Date(ahora).toISOString());
        guardada = { desdeMs, tomadaEn: ahora, entradas: leidas };
      }
      // A37-S38-08: una fila SIN fecha utilizable no tiene lugar en el cursor: no entra en la secuencia (jamás lo lleva a 1970);
      // se reporta como rechazada, en la PRIMERA página de toda lectura sin cursor y de toda relectura (A37-A1-liquidaciones-18;
      // A37-O7-04: antes solo con !hayMas, y las páginas siguientes ya no traen reLeerDesde: con más de una página se perdían).
      const todas = leidas.filter((e) => e.sinInstante !== true).sort(orden);
      let candidatas = todas;
      if (p.reLeerDesde !== undefined) {
        const t = Date.parse(p.reLeerDesde);
        candidatas = todas.filter((e) => Date.parse(e.desde) >= t);
      } else if (p.cursor) {
        const c: Entrada = { desde: p.cursor.desde, id: p.cursor.despuesDe };
        candidatas = todas.filter((e) => orden(e, c) > 0);
      }
      const pagina = candidatas.slice(0, p.limite);
      const ultima = pagina[pagina.length - 1];
      const hayMas = candidatas.length > pagina.length;
      const sinFecha = (!p.cursor || p.reLeerDesde !== undefined) ? leidas.filter((e) => e.sinInstante === true) : [];
      return {
        items: pagina.flatMap((e) => (e.desglose ? [e.desglose] : [])),
        rechazadas: [...pagina, ...sinFecha].flatMap((e) => (e.rechazada ? [e.rechazada] : [])),
        siguiente: ultima ? { desde: ultima.desde, despuesDe: ultima.id } : p.cursor,
        hayMas,
      };
    },
  };
}

function aEntrada(cruda: unknown, cfg: ConfigApiDesglose): Entrada {
  const campo = leerRuta(cruda, cfg.campoCursor);
  const m = cfg.mapeo;
  const bit = leerRuta(cruda, m.bitacora);
  const term = m.terminal ? leerRuta(cruda, m.terminal) : undefined;
  const clave = typeof bit === 'string' && bit !== '' ? claveDeBitacora(typeof term === 'string' ? term : undefined, bit) : 'BIT-DESCONOCIDA';
  // Sin instante utilizable no hay dónde colocarla en el cursor: se rechaza (visible) en vez de inventar una fecha.
  const desde = instanteDeCursor(campo);
  if (desde === null) return { desde: new Date(0).toISOString(), id: clave, sinInstante: true, rechazada: { clave, campo: cfg.campoCursor } };
  try {
    const { desglose } = mapearBitacoraTms(cruda, m);
    return { desde, id: claveDeBitacora(desglose.terminal, desglose.bitacora), desglose };
  } catch (e) {
    if (!(e instanceof CampoInvalido)) throw e;
    return { desde, id: clave, rechazada: { clave, campo: e.campo } };
  }
}

// ── Qué flotas leen ─────────────────────────────────────────────────────────

export interface CredencialTmsFlota { valores: ValoresCredencial; probadaEn: string | null; ultimoError: string | null }

export interface DependenciasLectoresTms {
  ahora: () => number;
  /** Flotas con «Activar el envío» encendido (`activa=true`) y canal de correo/ambos en su configuración. */
  tenantsConEnvioActivo: () => Promise<string[]>;
  /** Canal REAL de la flota (perfil + config), el mismo que usa el servicio. */
  canalDeEntrega: (tenantId: string) => Promise<CanalEntrega>;
  /** La credencial TMS activa de la flota con su estado de prueba, o `null`. */
  credencial: (tenantId: string) => Promise<CredencialTmsFlota | null>;
  /** Transporte por flota (pruebas: el servidor falso); por omisión `httpsPublico`. */
  http?: (tenantId: string) => Http;
  dormir?: (ms: number) => Promise<void>;
  /** Pruebas: otra forma de API (p. ej. páginas más chicas). Por omisión, `CONFIG_API_DESGLOSE`. */
  config?: ConfigApiDesglose;
  /**
   * INT-01 (A40): el TMS rechazó la credencial de la flota. Se llama UNA vez (la pasada que lo vio) para marcarla con el error y
   * avisar; la flota deja de listarse (`ultimoError`) hasta que alguien la pruebe de nuevo. Sin esto el pull repetía el login con
   * la clave mala cada pasada (~12 por hora) y podía bloquear la cuenta de servicio del cliente. Opcional (pruebas).
   */
  degradar?: (tenantId: string, detalle: string) => Promise<void>;
  /**
   * r13p: qué contrato de desglose lee el pull. Por omisión sale de la configuración de plataforma
   * (`seleccionarContratoDesglose`): `supuesto` salvo que se elija `muestra-tms`. `invalido` ⇒ ningún lector (falla cerrado).
   */
  seleccion?: SeleccionContrato;
  /** r13p: padrón de operadores de la flota (nombre ↔ nº de empleado), para resolver el operador de `muestra-tms`. */
  padron?: (tenantId: string) => Promise<PadronOperadores>;
  /** r13p: ¿esta flota puede leer `muestra-tms`? Por omisión: bandera de plataforma + interruptores + «Activar el envío» (apagado por defecto). */
  muestraHabilitada?: (tenantId: string) => Promise<boolean>;
}

/**
 * INT-01: envuelve un lector para que, ante `TmsCredenciales`, degrade la credencial UNA vez por lector (un mismo lector no vuelve a
 * degradar ni a pedir login dentro de la misma pasada) y relance el error (el pull deja el cursor intacto y guarda el error).
 */
function conDegradacion(lector: LectorDesglosesPuerto, tenantId: string, degradar: (tenantId: string, detalle: string) => Promise<void>): LectorDesglosesPuerto {
  let rechazada = false;
  return {
    ...lector,
    async listar(p) {
      if (rechazada) throw new TmsCredenciales();
      try {
        return await lector.listar(p);
      } catch (e) {
        if (e instanceof TmsCredenciales) {
          rechazada = true;
          try {
            await degradar(tenantId, 'El sistema de transporte rechazó el usuario o la clave al leer desgloses. Revisa la conexión y vuelve a probarla.');
          } catch (err) {
            logger.warn('liqcorreo.tms_degradar_fallo', { tenantId, tipo: err instanceof Error ? err.name : 'desconocido' });
          }
        }
        throw e;
      }
    },
  };
}

async function habilitadaPorOmision(tenantId: string): Promise<boolean> {
  const { muestraTmsHabilitada } = await import('../../liquidacion_externa/desglose_muestra_recepcion');
  return (await muestraTmsHabilitada(tenantId)).ok;
}

async function padronPorOmision(tenantId: string): Promise<PadronOperadores> {
  return (await import('../../liquidacion_externa/repo')).leerPadronOperadores(tenantId);
}

/**
 * Una flota con su lector. `acotarTiempo` (F26) le dice a la sesión hasta cuándo puede trabajar EN ESTA PASADA: el cron reparte el reloj
 * de la fase entre las flotas cuando le toca a cada una, y el lector (reintentos, esperas, páginas) se detiene ahí en vez de seguir con
 * un presupuesto propio ilimitado. Solo acota; nunca estira un vencimiento anterior.
 */
export interface LectorDeFlotaTms { tenantId: string; lector: LectorDesglosesPuerto; acotarTiempo: (venceEn: number) => void }

/** Los lectores de las flotas que cumplen TODO el opt-in. Una flota que falla se salta y se dice; no tumba a las demás. */
export async function lectoresDesglosesTms(deps: DependenciasLectoresTms): Promise<LectorDeFlotaTms[]> {
  const salida: LectorDeFlotaTms[] = [];
  const seleccion = deps.seleccion ?? seleccionarContratoDesglose();
  if (seleccion.contrato === 'invalido') {
    logger.warn('liqcorreo.tms_contrato_invalido', { motivo: seleccion.motivo });
    return [];
  }
  for (const tenantId of await deps.tenantsConEnvioActivo()) {
    try {
      if ((await deps.canalDeEntrega(tenantId)) !== 'correo') continue;
      const c = await deps.credencial(tenantId);
      if (!c || c.probadaEn === null || c.ultimoError !== null) continue; // sin credencial probada y sana no se lee
      const base = urlBaseHttps(c.valores.base_url);
      if (base === null) { logger.warn('liqcorreo.tms_base_invalida', { tenantId }); continue; }
      const sesion = new SesionTms({
        ...(deps.http ? { http: deps.http(tenantId) } : {}),
        base,
        login: loginDe(c.valores),
        credenciales: { usuario: (c.valores.usuario ?? '').trim(), clave: c.valores.clave ?? '' },
        reloj: { ahora: deps.ahora, ...(deps.dormir ? { dormir: deps.dormir } : {}) },
      });
      let lector: LectorDesglosesPuerto;
      if (seleccion.contrato === 'muestra-tms') {
        if (!(await (deps.muestraHabilitada ?? habilitadaPorOmision)(tenantId))) continue;
        lector = crearLectorMuestraTms({ sesion, ahora: deps.ahora, config: seleccion.config, padron: () => (deps.padron ?? padronPorOmision)(tenantId) });
      } else {
        lector = crearLectorDesglosesTms({ sesion, ahora: deps.ahora, ...(deps.config ? { config: deps.config } : {}) });
      }
      salida.push({
        tenantId,
        lector: deps.degradar ? conDegradacion(lector, tenantId, deps.degradar) : lector,
        acotarTiempo: (venceEn) => sesion.acotarTiempo(venceEn),
      });
    } catch (e) {
      logger.warn('liqcorreo.tms_lector_omitido', { tenantId, tipo: e instanceof Error ? e.name : 'desconocido' });
    }
  }
  return salida;
}

/** Cableado real (lo importa el servicio solo cuando la fase de pull corre). */
export async function lectoresDesglosesTmsPorOmision(): Promise<LectorDeFlotaTms[]> {
  const [{ flotasConEnvioActivo }, { dependenciasPorOmision }, { leerCredencial, listarCredenciales, marcarProbada }, { alertarOperador }] = await Promise.all([
    import('../../liquidacion_externa/trabajo'), import('../../liquidacion_externa/servicio'), import('../credenciales'), import('@/lib/observability/alerta'),
  ]);
  return lectoresDesglosesTms({
    ahora: Date.now,
    tenantsConEnvioActivo: flotasConEnvioActivo,
    canalDeEntrega: dependenciasPorOmision.canalDeEntrega,
    credencial: async (tenantId) => {
      const fila = (await listarCredenciales(tenantId)).find((c) => c.conectorId === CONECTOR_TMS && c.activo);
      if (!fila) return null;
      const valores = await leerCredencial(tenantId, CONECTOR_TMS);
      return valores ? { valores, probadaEn: fila.probadaEn, ultimoError: fila.ultimoError } : null;
    },
    // INT-01: misma salida que el sincronizador (`degradarReal`): la credencial queda marcada con el error y SALE del listado hasta
    // la próxima prueba exitosa; una alerta (un solo envío por degradación). `marcarProbada` falla si ya no hay credencial activa.
    degradar: async (tenantId, detalle) => {
      try {
        await marcarProbada(tenantId, CONECTOR_TMS, { ok: false, detalle, verificadoContra: null });
      } catch (e) {
        logger.warn('liqcorreo.tms_degradar_sin_credencial', { tenantId, tipo: e instanceof Error ? e.name : 'desconocido' });
      }
      await alertarOperador('cron.tms.credencial', { tenantId, detalle });
    },
  });
}
