// ═══════════════════════════════════════════════════════════════════════════
// POST /v1/liquidaciones-externas/desgloses — plan B de la entrada del desglose por bitácora (T-A1-21).
//
// Si el conector del sistema de transporte no está listo, el integrador (o el export de unas ~20 bitácoras) manda el
// desglose en JSON con el mismo contrato interno que usa el conector (`DesgloseBitacora`, desglose_contrato.ts).
//
// Cuerpo: `{ "desgloses": [ … ] }` (1 a 100) o UN desglose suelto (un objeto). Estricto: un campo desconocido en el
// sobre o en un desglose es 400, y TODO se valida antes de escribir nada (si un elemento está mal, no se guarda ninguno).
//
// Cada desglose pasa por `recibirDesglose` (el mismo servicio del conector):
//   · misma clave + mismo contenido → idempotente (no inserta ni reenvía nada);
//   · misma clave + otro contenido  → NO sobrescribe: excepción `correccion_pendiente`. Con `"correccion": { "motivo": "…" }` en el
//     sobre (A37-A1-02) quien administra DECIDE mandarla como corrección: entra como `<clave>-R<n>` (xlsx nuevo; el operador la
//     recibe rotulada «CORRECCIÓN») y la original queda como constancia. Idempotente: reintentar la misma corrección no crea otra.
//     F37: SOLO la manda quien administra (llave de área `administracion` o sesión del dueño); la llave de solo ingesta del TMS recibe
//     403 aunque el sobre sea válido, y para ella el mismo desglose con otro contenido sigue siendo `correccion_pendiente`;
//   · una guarda que retiene        → queda pendiente, sin entregas, con su excepción;
//   · operador que no existe        → excepción `operador_no_encontrado`.
//
// FORMATO ADICIONAL «muestra-tms» (CONTRATO SUPUESTO hasta recibir la especificación oficial del sistema de transporte del cliente):
// `{ "formato": "muestra-tms", "version": 1, "bitacoras": [ … ] }` o una bitácora suelta con `BitacoraID`. APAGADO por defecto y
// falla cerrado (403). El operador llega por NOMBRE y se resuelve contra los operadores del tenant: ausente o ambiguo ⇒ la bitácora
// queda EN REVISIÓN (bandeja de excepciones, `datos.enRevision`) y no se recibe ni se envía. Ver `desglose_muestra_recepcion.ts`.
//
// ESTA RUTA NO ENTREGA: solo recibe y programa. Los correos los manda `procesarEntregasCorreo` (cron).
//
// C11 (auditoría 30-nov-2026): el cuerpo ORIGINAL (los bytes que mandó el TMS) se guarda en Storage privado, por flota y sha256, ANTES
// de validar (un rechazo por formato también deja constancia y se puede reprocesar); su huella queda en el evento «recibida». Mejor
// esfuerzo, y la simulación no lo escribe. En `muestra-tms` las altas de operador ocurren DESPUÉS de validar el sobre.
//
// Respuesta `{ datos: { recibidas, idempotentes, retenidas, excepciones: [{ clave, motivo }], resultados: [{ indice, bitacora, estado, motivos? }] } }`.
//   · `resultados` (piloto 11-nov-2026) trae UNA entrada por bitácora del lote con su estado explícito: recibida | retenida | idempotente |
//     correccion_pendiente | en_revision | no_guardada. Entregada = las cuatro primeras. Los demás campos no cambian. Ver `desglose_resultados.ts`.
//   · MODO SIMULACIÓN: cabecera `Likida-Simular: si` ⇒ mismos `resultados` (y `simulada: true`) sin escribir nada: ni liquidaciones, ni Excel,
//     ni entregas, ni excepciones, ni revisiones. Siempre 200.
//   · 201 si se guardó al menos una liquidación; 200 si todo ya existía o solo hubo excepciones.
//   · Un fallo de infraestructura a mitad (Storage, base) es 500 y es seguro REINTENTAR TODO: lo ya guardado vuelve
//     como idempotente.
//
// Área `administracion`. El tenant sale SIEMPRE de la credencial, nunca del cuerpo.
// ═══════════════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { abrir, errorApi } from '../../_comun';
import { leerCuerpo, respuestaCuerpoIlegible, traducirFalla, CampoInvalido } from '../../_escritura';
import { DatoInvalido } from '@/lib/likida/errores';
import { puedeMandarCorreccion, MENSAJE_CORRECCION_SIN_PERMISO } from '@/lib/likida/liquidacion_externa/correccion_permiso';
import { logger } from '@/lib/logger';
import { registrarRechazoWebhookLiq } from '@/lib/seguridad/registro_acceso';
import { esperarRegistro } from '@/lib/seguridad/esperar_registro';
import { aLiquidacionExterna, validarDesgloseBitacora, type DesgloseBitacora } from '@/lib/likida/liquidacion_externa/desglose_contrato';
import { correosRebotados, insertarOperadorDesdeBitacora, leerOperadoresConCorreo, leerPadronOperadores } from '@/lib/likida/liquidacion_externa/repo';
import { completarPadronConAltas } from '@/lib/likida/liquidacion_externa/alta_operadores_muestra';
import { permiteAltaSinTelefono } from '@/lib/likida/operador_sin_telefono_canal';
import { recibirDesglose } from '@/lib/likida/liquidacion_externa/desglose_recibir';
import { guardarCuerpoWebhook } from '@/lib/likida/liquidacion_externa/cuerpo_webhook';
import { leerBytesAcotados } from '@/lib/http/cuerpo_acotado';
import { CONCURRENCIA_DESGLOSES, mapAcotado, type CachePeticion } from '@/lib/likida/liquidacion_externa/concurrencia';
import {
  estadoDeConflicto, estadoDeRecepcion, leerSimulacion, type AdvertenciaResultado, type ResultadoBitacoraApi,
} from '@/lib/likida/liquidacion_externa/desglose_resultados';
import { aplicarCorreosDeMuestra } from '@/lib/likida/liquidacion_externa/correos_operadores_muestra';
import { reemplazarCorreoRebotado, retenerCambioDeCorreo } from '@/lib/likida/liquidacion_externa/cambio_correo';
import { DesgloseEnConflicto, auditarCorreoOperador, enmascarar, guardarContactoOperador, registrarCorreoSinVigente, abrirExcepcion, listarExcepciones, resolverExcepcion, type ConfigCorreo } from '@/lib/likida/liquidacion_externa/repo_correo';
import { claveDeBitacora, claveDeLiquidacion } from '@/lib/likida/liquidacion_externa/desglose_contrato';
import {
  cerrarRevisionesResueltas, esFormatoMuestraTms, muestraTmsHabilitada, prepararMuestraTms, registrarRevisionesMuestra, resumenRevisiones, SISTEMA_ORIGEN_MUESTRA_TMS,
} from '@/lib/likida/liquidacion_externa/desglose_muestra_recepcion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Hasta 100 desgloses, cada uno con su Excel y su subida a Storage.
export const maxDuration = 60;

const MAX_DESGLOSES = 100;
/** Tope del cuerpo: 100 desgloses de hasta 200 renglones caben de sobra. */
const MAX_CUERPO_DESGLOSES_BYTES = 2_000_000;

const SISTEMA_ORIGEN = 'desglose-bitacora-api';

export interface RespuestaDesgloses {
  recibidas: number;
  idempotentes: number;
  retenidas: number;
  excepciones: Array<{ clave: string; motivo: string }>;
  /** SOLO con el formato `muestra-tms` (SUPUESTO): bitácoras que NO se recibieron y esperan revisión humana, con motivos genéricos. */
  enRevision?: Array<{ indice: number; bitacora: string | null; motivos: Array<{ codigo: string; campo: string }> }>;
  /** Una entrada por bitácora del lote, en el orden en que se mandaron. Ver `desglose_resultados.ts`. */
  resultados: ResultadoBitacoraApi[];
  /** Solo con `Likida-Simular: si`: nada se escribió. */
  simulada?: true;
}

type Preparado = { ok: true; desgloses: DesgloseBitacora[]; /** Posición en el lote de cada desglose. */ indices: number[]; correccion: { motivo: string } | null } | { ok: false; respuesta: NextResponse };

/** Extrae y valida TODOS los desgloses del cuerpo; el primero que no cumpla el contrato corta la petición con su índice. */
function preparar(cuerpo: Record<string, unknown>): Preparado {
  let crudos: unknown[];
  let correccion: { motivo: string } | null = null;
  if ('desgloses' in cuerpo) {
    const otros = Object.keys(cuerpo).filter((k) => k !== 'desgloses' && k !== 'correccion');
    if (otros.length > 0) {
      return { ok: false, respuesta: errorApi('parametro_invalido', `El cuerpo trae campos que el contrato no tiene: ${otros.map((s) => `\`${s}\``).join(', ')}.`) };
    }
    if (!Array.isArray(cuerpo.desgloses)) {
      return { ok: false, respuesta: errorApi('parametro_invalido', '`desgloses` tiene que ser una lista de desgloses.') };
    }
    crudos = cuerpo.desgloses;
    // A37-A1-02: `correccion: { motivo }` = quien administra DECIDIÓ mandar estas bitácoras como corrección de las ya recibidas.
    if ('correccion' in cuerpo) {
      const c = cuerpo.correccion;
      const motivo = c !== null && typeof c === 'object' && !Array.isArray(c) ? (c as Record<string, unknown>).motivo : undefined;
      const extra = c !== null && typeof c === 'object' && !Array.isArray(c) ? Object.keys(c as object).filter((k) => k !== 'motivo') : ['?'];
      if (typeof motivo !== 'string' || motivo.trim().length < 3 || motivo.trim().length > 300 || extra.length > 0) {
        return { ok: false, respuesta: errorApi('parametro_invalido', '`correccion` tiene que ser `{ "motivo": "…" }` con el motivo de la corrección (3 a 300 caracteres).') };
      }
      correccion = { motivo: motivo.trim() };
    }
  } else {
    crudos = [cuerpo];
  }
  if (crudos.length === 0) {
    return { ok: false, respuesta: errorApi('parametro_invalido', '`desgloses` no puede venir vacía.') };
  }
  if (crudos.length > MAX_DESGLOSES) {
    return { ok: false, respuesta: errorApi('parametro_invalido', `Máximo ${MAX_DESGLOSES} desgloses por petición (mandaste ${crudos.length}); manda el resto en otra petición.`) };
  }

  const validos: DesgloseBitacora[] = [];
  for (let i = 0; i < crudos.length; i++) {
    const donde = Array.isArray(cuerpo.desgloses) ? `desgloses[${i}]` : 'desglose';
    try {
      const d = validarDesgloseBitacora(crudos[i]);
      // Que también pase la conversión al contrato vigente (cuadre del neto, montos): así el 400 llega ANTES de escribir.
      aLiquidacionExterna(d, { sistemaOrigen: SISTEMA_ORIGEN });
      validos.push(d);
    } catch (e) {
      if (e instanceof CampoInvalido || e instanceof DatoInvalido) {
        return { ok: false, respuesta: errorApi('parametro_invalido', `${donde}: ${e.message}`) };
      }
      throw e;
    }
  }
  return { ok: true, desgloses: validos, indices: validos.map((_, i) => i), correccion };
}


async function procesar(req: Request): Promise<Response> {
  const acceso = await abrir(req, 'administracion');
  if (!acceso.ok) return acceso.respuesta;

  // C11: se leen los BYTES (acotados) una sola vez, para guardarlos tal cual; el JSON se interpreta con el mismo `leerCuerpo` de siempre.
  // (Un `req.clone()` no sirve: cancelar una rama de un stream duplicado espera a la otra y el 400 por tamaño se quedaba colgado.)
  const crudo = await leerBytesAcotados(req, MAX_CUERPO_DESGLOSES_BYTES);
  if (!crudo.ok) return respuestaCuerpoIlegible(crudo.motivo, MAX_CUERPO_DESGLOSES_BYTES);
  const cuerpo = await leerCuerpo(new Request(req.url, { method: 'POST', body: crudo.datos }), MAX_CUERPO_DESGLOSES_BYTES);
  if (!cuerpo.ok) return cuerpo.respuesta;

  // F37: la autorización va ANTES de guardar el cuerpo y de validar el sobre: una llave sin permiso de corregir no escribe nada ni
  // sondea el validador, venga la `correccion` bien o mal formada (y en cualquier sobre). Se mira la PRESENCIA de la clave.
  if (Object.prototype.hasOwnProperty.call(cuerpo.cuerpo, 'correccion') && !puedeMandarCorreccion(acceso.rol)) {
    logger.warn('v1.desgloses.correccion_sin_permiso', { tenant: acceso.tenantId, rol: acceso.rol });
    return errorApi('sin_permiso', MENSAJE_CORRECCION_SIN_PERMISO);
  }

  const sim = leerSimulacion(req.headers.get('likida-simular'));
  if (!sim.ok) return errorApi('parametro_invalido', sim.mensaje);
  const simular = sim.simular;

  // Mejor esfuerzo (nunca lanza): sin Storage la recepción sigue y el evento va sin huella.
  const cuerpoSha256 = simular ? null : ((await guardarCuerpoWebhook(acceso.tenantId, crudo.datos, new Date()))?.sha256 ?? null);

  let preparado: Preparado;
  let sistemaOrigen = SISTEMA_ORIGEN;
  let enRevision: NonNullable<RespuestaDesgloses['enRevision']> | undefined;
  let advertenciasMuestra = new Map<number, AdvertenciaResultado[]>();
  let clavesMuestraLimpias: string[] = [];
  try {
    if (esFormatoMuestraTms(cuerpo.cuerpo)) {
      // Formato «muestra-tms» (SUPUESTO hasta la especificación oficial): apagado por defecto y falla cerrado.
      const hab = await muestraTmsHabilitada(acceso.tenantId);
      if (!hab.ok) {
        return errorApi('sin_permiso', 'Este formato de entrega todavía no está habilitado para tu flota. Usa el contrato de desgloses vigente o pide que lo activen.');
      }
      // C11 (H06-09): el sobre se valida (versión, campos, topes) ANTES de dar de alta a nadie: un 400 no deja operadores creados.
      // `prepararMuestraTms` es pura y sus rechazos no dependen del padrón.
      const padronBase = await leerPadronOperadores(acceso.tenantId);
      const previa = prepararMuestraTms(cuerpo.cuerpo, padronBase);
      if (!previa.ok) return errorApi('parametro_invalido', previa.mensaje);
      // Acuerdo del 17-nov: lo que la fuente manda es válido; el número de empleado sin alta se da de alta antes de resolver.
      const padron = await completarPadronConAltas(acceso.tenantId, cuerpo.cuerpo, padronBase, { simular }, {
        permite: permiteAltaSinTelefono, insertar: insertarOperadorDesdeBitacora,
      });
      const m = prepararMuestraTms(cuerpo.cuerpo, padron);
      if (!m.ok) return errorApi('parametro_invalido', m.mensaje);
      // En simulación NO se abre ninguna excepción de revisión.
      if (!simular) await registrarRevisionesMuestra(acceso.tenantId, m.revisiones, (b) => claveDeBitacora(undefined, b), { abrirExcepcion, ahora: () => new Date() });
      preparado = { ok: true, desgloses: m.desgloses, indices: m.indices, correccion: null };
      sistemaOrigen = SISTEMA_ORIGEN_MUESTRA_TMS;
      clavesMuestraLimpias = m.desgloses.map((d) => claveDeBitacora(undefined, d.bitacora));
      enRevision = resumenRevisiones(m.revisiones);
      advertenciasMuestra = m.advertencias;
      // `EmailOperador`: se guarda antes de recibir, para que esta misma entrega ya lo use. Si falla, la bitácora entra igual.
      // La llave de solo ingesta pone el primero; y corrige uno que rebota; cambiar uno que funciona lo aprueba quien administra (`cambio_correo.ts`).
      const administra = puedeMandarCorreccion(acceso.rol);
      try {
        const c = await aplicarCorreosDeMuestra(acceso.tenantId, cuerpo.cuerpo, m, { simular }, {
          porNumero: (t, xs) => leerOperadoresConCorreo(t, 'numero_empleado', xs), porCorreo: (t, xs) => leerOperadoresConCorreo(t, 'correo', xs),
          rebotados: correosRebotados,
          guardar: async (t, id, correo) => {
            if (administra) await guardarContactoOperador(t, id, { correo });
            else if (!(await registrarCorreoSinVigente(t, id, correo))) return;
            await auditarCorreoOperador(t, id, 'operador.correo_desde_origen', { llave: acceso.llaveId ?? null });
          },
          ...(administra ? {} : {
            retenerCambio: async (t: string, p: { operadorId: string; numeroEmpleado: string; correo: string; bitacora: string }) => {
              await retenerCambioDeCorreo(t, { ...p, llaveId: acceso.llaveId ?? null }, {
                listar: (x, clave) => listarExcepciones(x, { clave, tipo: 'correccion_pendiente', soloAbiertas: false, limite: 50 }),
                abrir: abrirExcepcion, auditar: auditarCorreoOperador, ahora: () => new Date(),
              });
            },
            reemplazarRebotado: async (t: string, p: { operadorId: string; numeroEmpleado: string; correo: string; bitacora: string }) => {
              await reemplazarCorreoRebotado(t, { ...p, llaveId: acceso.llaveId ?? null }, {
                registrar: registrarCorreoSinVigente, abrir: abrirExcepcion, auditar: auditarCorreoOperador, enmascarar, ahora: () => new Date(),
              });
            },
          }),
        });
        for (const [i, a] of c.avisos) advertenciasMuestra.set(i, [...(advertenciasMuestra.get(i) ?? []), a]);
        if (c.guardados > 0 || c.avisos.size > 0) logger.info('v1.desgloses.correos_operador', { tenant: acceso.tenantId, simular, guardados: c.guardados, avisos: [...c.avisos.values()].map((a) => a.codigo) });
      } catch (e) { logger.warn('v1.desgloses.correos_operador_falla', { tenant: acceso.tenantId, err: e instanceof Error ? e.name : 'desconocido' }); }
    } else {
      preparado = preparar(cuerpo.cuerpo);
    }
  } catch (e) {
    return traducirFalla('v1.liquidaciones_externas.desgloses.post', acceso.tenantId, e);
  }
  if (!preparado.ok) return preparado.respuesta;

  if (clavesMuestraLimpias.length > 0 && !simular) {
    try {
      await cerrarRevisionesResueltas(acceso.tenantId, clavesMuestraLimpias, {
        ahora: () => new Date(),
        resolverExcepciones: async (t, clave, tipo, ahora) => {
          const l = await listarExcepciones(t, { clave, tipo });
          if (!l.ok) return 0;
          let n = 0;
          for (const e of l.valor) if (await resolverExcepcion(t, e.id, ahora)) n += 1;
          return n;
        },
      });
    } catch (e) { logger.warn('v1.desgloses.muestra_cierre_revisiones', { err: e instanceof Error ? e.message : String(e) }); }
  }

  const salida: RespuestaDesgloses = { recibidas: 0, idempotentes: 0, retenidas: 0, excepciones: [], resultados: [] };
  if (enRevision !== undefined) salida.enRevision = enRevision;
  if (simular) salida.simulada = true;
  const conAdvertencias = (i: number): { advertencias?: AdvertenciaResultado[] } => {
    const a = advertenciasMuestra.get(i);
    return a !== undefined && a.length > 0 ? { advertencias: a.map((x) => ({ codigo: x.codigo, campo: x.campo })) } : {};
  };
  for (const rev of enRevision ?? []) {
    salida.resultados.push({ indice: rev.indice, bitacora: rev.bitacora, estado: 'en_revision', motivos: rev.motivos.map((m) => ({ codigo: m.codigo, campo: m.campo })), ...conAdvertencias(rev.indice) });
  }
  // Se procesan unas cuantas bitácoras a la vez (`CONCURRENCIA_DESGLOSES`): cada una hace ~12 consultas en serie y 70 una tras otra
  // pasaban de los 60 s de la función con la latencia real de la nube. Cada tarea devuelve lo suyo y el conteo se arma después,
  // en el orden del lote, para que la respuesta no dependa de quién termina primero.
  type Procesada = { resultado: ResultadoBitacoraApi; recibidas: number; retenidas: number; idempotentes: number; excepciones: Array<{ clave: string; motivo: string }> };
  const cacheConfig: CachePeticion<ConfigCorreo> = new Map();
  let procesadas: Procesada[];
  try {
    procesadas = await mapAcotado(preparado.desgloses, CONCURRENCIA_DESGLOSES, async (d, pos): Promise<Procesada> => {
      const indice = preparado.indices[pos] ?? pos;
      const base = { indice, bitacora: d.bitacora, ...(d.folio !== undefined ? { folio: d.folio } : {}) };
      const p: Procesada = { resultado: { ...base, estado: 'en_revision' }, recibidas: 0, retenidas: 0, idempotentes: 0, excepciones: [] };
      let r: Awaited<ReturnType<typeof recibirDesglose>>;
      try {
        r = await recibirDesglose(acceso.tenantId, d, undefined, {
          sistemaOrigen, cacheConfig,
          ...(simular ? { simular: true } : {}),
          ...(cuerpoSha256 ? { cuerpoSha256 } : {}),
          ...(preparado.correccion ? { correccion: { motivo: preparado.correccion.motivo, actor: String(acceso.rol) } } : {}),
        });
      } catch (e) {
        // A37-A1-liquidaciones-07: la bitácora ya existe bajo OTRA clave (error de DATOS de este desglose): se reporta y el resto del
        // lote sigue. Cualquier otro error (Storage, base) conserva el comportamiento de antes: 500 y se reintenta todo.
        if (!(e instanceof DesgloseEnConflicto)) throw e;
        const clave = typeof d.numeroLiquidacion === 'string' && d.numeroLiquidacion !== ''
          ? claveDeLiquidacion(d.terminal, d.numeroLiquidacion) : claveDeBitacora(d.terminal, d.bitacora);
        p.excepciones.push({ clave, motivo: 'bitacora_duplicada' });
        p.resultado = { ...base, ...estadoDeConflicto(), ...conAdvertencias(indice) };
        return p;
      }
      const { estado, motivos } = estadoDeRecepcion(r);
      p.resultado = { ...base, estado, ...(motivos.length > 0 ? { motivos } : {}), ...conAdvertencias(indice) };
      switch (r.estado) {
        case 'simulada':
          // Vista previa: cuenta como lo que pasaría, sin haber escrito nada.
          if (r.retenida) p.retenidas += 1;
          else p.recibidas += 1;
          break;
        case 'creada':
          if (r.retenida) p.retenidas += 1;
          else p.recibidas += 1;
          for (const motivo of r.excepciones) p.excepciones.push({ clave: r.claveExterna, motivo });
          break;
        case 'idempotente':
          p.idempotentes += 1;
          break;
        case 'correccion_pendiente':
          p.excepciones.push({ clave: r.claveExterna, motivo: 'correccion_pendiente' });
          break;
        case 'operador_no_encontrado':
          p.excepciones.push({ clave: r.claveExterna, motivo: 'operador_no_encontrado' });
          break;
        case 'sin_poliza':
          p.excepciones.push({ clave: r.claveExterna, motivo: 'sin_poliza' });
          break;
      }
      return p;
    });
  } catch (e) {
    logger.warn('v1.liquidaciones_externas.desgloses.parcial', { tenant: acceso.tenantId, lote: preparado.desgloses.length });
    return traducirFalla('v1.liquidaciones_externas.desgloses.post', acceso.tenantId, e);
  }
  for (const p of procesadas) {
    salida.resultados.push(p.resultado);
    salida.recibidas += p.recibidas; salida.retenidas += p.retenidas; salida.idempotentes += p.idempotentes;
    for (const x of p.excepciones) salida.excepciones.push(x);
  }

  salida.resultados.sort((a, b) => a.indice - b.indice);
  // Simulación: nunca 201 (no se creó nada).
  const status = !simular && salida.recibidas + salida.retenidas > 0 ? 201 : 200;
  return NextResponse.json({ datos: salida }, { status });
}

/**
 * La ruta, con la vigilancia por fuera: todo rechazo (≠ 401, que ya deja `llave_invalida`) o fallo queda contado para las alertas de la
 * guardia. Registrar es best-effort y NO cambia la respuesta; un lanzamiento no capturado sigue siendo el 500 de Next.
 */
export async function POST(req: Request) {
  // El área sigue siendo `abrir(req, 'administracion')`, que llama `procesar` (arriba): el guardia de áreas del OpenAPI la lee de este bloque.
  let res: Response;
  try {
    res = await procesar(req);
  } catch (e) {
    await esperarRegistro(registrarRechazoWebhookLiq({ status: 500, codigo: 'excepcion_no_capturada' }));
    throw e;
  }
  if (res.status >= 400 && res.status !== 401) {
    let codigo: string | null = null;
    try { codigo = ((await res.clone().json()) as { error?: { codigo?: string } })?.error?.codigo ?? null; } catch { /* sin cuerpo JSON */ }
    await esperarRegistro(registrarRechazoWebhookLiq({ status: res.status, codigo }));
  }
  return res;
}
