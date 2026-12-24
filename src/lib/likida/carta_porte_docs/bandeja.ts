// ═══════════════════════════════════════════════════════════════════════════
// BANDEJA DE REVISIÓN — corregir, confirmar, aprobar, rechazar y reabrir.
//
// Una persona revisa el documento al lado de lo extraído, corrige campo a campo y
// aprueba. Lo que hace este módulo seguro:
//
//   · NADA se aprueba con un bloqueo vivo ni con un campo crítico dudoso sin
//     confirmar: `aprobarDocumento` revalida SIEMPRE en el servidor (la pantalla
//     puede estar vieja o haber sido manipulada).
//   · Cada cambio exige la `version` que el revisor VIO: dos revisores sobre el
//     mismo documento no se pisan (el segundo recibe «otra persona lo cambió»).
//   · Corregir es distinto de confirmar: una corrección cambia el valor y queda en
//     `cp_correccion` (alimenta el aprendizaje y la métrica «% sin corrección»);
//     confirmar deja el valor y solo lo marca revisado por un humano.
//   · Todo deja evento en la bitácora del documento, sin el contenido de los campos.
//   · Al aprobar, el perfil del cliente-formato aprende (salvo documentos con
//     riesgo de inyección) y se intenta la salida al viaje.
// ═══════════════════════════════════════════════════════════════════════════

import { logger } from '@/lib/logger';
import { anotarBitacora } from '../bitacora_escritura';
import { DatoInvalido, datoInvalido, etiqueta } from '../errores';
import { CAMPOS_DOC, CAMPOS_MERCANCIA, MAX_MERCANCIAS, campoDoc, campoMercancia, etiquetaCampo, type CampoValor, type Extraccion } from './campos';
import { detectarFormato, prepararContenido, type ContenidoDoc } from './contenido';
import { completarDerivados } from './derivar';
import { esCausaRechazo } from './metricas';
import { normalizarValor } from './normalizar';
import { aprender, claveDePerfil, dominioDe, firmaDe } from './perfiles';
import { MENSAJE_FUNCION_NO_DISPONIBLE, flotaBajoPerfil, prepararEnvioTms, type ResultadoEnvio } from './envio';
import { aplicarSalidaViaje, type ResultadoSalida } from './salida';
import { DIAS_RETENCION, reintentarDocumento, rutasPorDefecto, validarDocumento, type DepsServicio } from './servicio';
import { aplicarTramoMexicano, enriquecer, avisosDelCatalogo } from './catalogo_cliente';
import { completarDistancias } from './catalogo_distancias';
import { CODIGOS_SUMA, confianzaMinimaCritica, conservarHallazgosTms, type Hallazgo, type ResultadoValidacion } from './validacion';
import * as repo from './repo';
import { asignarAlLlegarARevision } from './revisor';
import { notificarMovimiento } from './primer_mes';
import type { CorreccionFila, DocumentoFila, EnvioTmsFila } from './repo';
import { TZ_MX, fechaHoraEnZona } from '@/lib/formato';

export class ConflictoDeVersion extends DatoInvalido {
  constructor() { super('Otra persona cambió este documento mientras lo revisabas. Recarga la pantalla y vuelve a intentarlo.'); }
}

/** Más que esto entre abrir y aprobar no es «tiempo de revisión»: es una pestaña olvidada. */
export const MAX_SEGUNDOS_REVISION_MEDIBLE = 2 * 3600;

export interface CambioCampo {
  campo: string;
  /** Índice del renglón de mercancía; `null` = campo del documento; igual al número de renglones = renglón NUEVO. */
  renglon: number | null;
  /** El valor que la persona dejó en el campo. Vacío = «el documento no lo trae». */
  valor: string | null;
  /** Marcar este campo como revisado aunque no cambie. */
  confirmar?: boolean;
}

export interface ResultadoCambios { extraccion: Extraccion; correcciones: CorreccionFila[]; confirmados: number }

const copiar = (e: Extraccion): Extraccion => JSON.parse(JSON.stringify(e)) as Extraccion;

/** Aplica los cambios de la persona a la extracción. PURA. Lanza `DatoInvalido` con una frase si algo no se entiende. */
export function aplicarCambiosAExtraccion(base: Extraccion, cambios: CambioCampo[]): ResultadoCambios {
  const e = copiar(base);
  const correcciones: CorreccionFila[] = [];
  let confirmados = 0;

  for (const c of cambios) {
    const def = c.renglon === null ? campoDoc(c.campo) : campoMercancia(c.campo);
    if (!def) throw datoInvalido('bandeja.campo_desconocido', { campo: c.campo, donde: etiqueta(c.renglon === null ? 'bandeja.donde_documento' : 'bandeja.donde_renglon') });
    if (c.renglon !== null) {
      if (!Number.isInteger(c.renglon) || c.renglon < 0 || c.renglon > e.mercancias.length) throw datoInvalido('bandeja.el_renglon_no_existe', { v: (c.renglon ?? 0) + 1 });
      if (c.renglon === e.mercancias.length) {
        if ((c.valor ?? '').trim() === '') continue; // un renglón nuevo sin dato no se crea
        if (e.mercancias.length >= MAX_MERCANCIAS) throw datoInvalido('bandeja.un_documento_admite_hasta_mercancias', { MAX_MERCANCIAS });
        e.mercancias.push({});
      }
    }
    const destino: Record<string, CampoValor> = c.renglon === null ? e.campos : e.mercancias[c.renglon];
    const actual = destino[c.campo];
    const crudo = (c.valor ?? '').trim();
    const rotulo = etiquetaCampo(c.campo, c.renglon);

    if (crudo === '') {
      if (actual && actual.valor !== null && actual.valor !== '') {
        delete destino[c.campo];
        correcciones.push({ campo: c.campo, renglon: c.renglon, valorAntes: actual.valor, valorDespues: null });
      }
      continue;
    }
    const n = normalizarValor(def, crudo);
    if (n.valor === null) throw datoInvalido('bandeja.no_entendi', { rotulo, v: crudo.slice(0, 40) });
    if (n.valor === actual?.valor) {
      if (c.confirmar && actual.origen !== 'humano') {
        destino[c.campo] = { ...actual, confianza: 1, origen: 'humano', notas: [...(actual.notas ?? []), 'Confirmado por una persona.'] };
        confirmados++;
      }
      continue; // sin cambio: no se toca (enviar la forma entera no «confirma» todo)
    }
    destino[c.campo] = { valor: n.valor, confianza: 1, evidencia: actual?.evidencia ?? null, origen: 'humano', notas: ['Corregido por una persona.'] };
    correcciones.push({ campo: c.campo, renglon: c.renglon, valorAntes: actual?.valor ?? null, valorDespues: n.valor });
  }
  // Una mercancía que quedó sin ningún campo no es un renglón.
  e.mercancias = e.mercancias.filter((f) => Object.keys(f).length > 0);
  return { extraccion: completarDerivados(e), correcciones, confirmados };
}

/** Quita un renglón de mercancía (otra clase de corrección: se registra con el campo `mercancia`). PURA. */
export function quitarRenglonDeExtraccion(base: Extraccion, renglon: number): ResultadoCambios {
  if (!Number.isInteger(renglon) || renglon < 0 || renglon >= base.mercancias.length) throw datoInvalido('bandeja.el_renglon_no_existe', { v: renglon + 1 });
  const e = copiar(base);
  const [quitado] = e.mercancias.splice(renglon, 1);
  return {
    extraccion: completarDerivados(e),
    correcciones: [{ campo: 'mercancia', renglon, valorAntes: quitado.descripcion?.valor ?? `renglón ${renglon + 1}`, valorDespues: null }],
    confirmados: 0,
  };
}

async function cargar(tenantId: string, id: string): Promise<DocumentoFila> {
  const d = await repo.leerDocumento(tenantId, id);
  if (!d) throw datoInvalido('bandeja.ese_documento_no_esta_en');
  return d;
}

function exigirEditable(d: DocumentoFila): void {
  if (d.estado !== 'por_revisar') {
    throw d.estado === 'aprobado' ? datoInvalido('bandeja.ya_aprobado') : datoInvalido('bandeja.solo_por_revisar', { estado: d.estado });
  }
  if (!d.extraccion) throw datoInvalido('bandeja.el_documento_todavia_no_tiene');
}

/** Marca la PRIMERA apertura (idempotente): es el inicio del tiempo de revisión medido. No cambia la versión. */
export async function abrirRevision(tenantId: string, id: string, actorId: string | null, ahora = new Date()): Promise<DocumentoFila> {
  const d = await cargar(tenantId, id);
  if (d.estado !== 'por_revisar' || d.abiertoEn) return d;
  const r = await repo.actualizarDocumento(tenantId, id, d.version, { abierto_en: ahora.toISOString(), revisado_por: actorId });
  if (!r) return (await repo.leerDocumento(tenantId, id)) ?? d; // otro lo abrió primero: da igual quién
  await repo.registrarEvento(tenantId, id, 'revision_abierta', actorId, {});
  return r;
}

export async function corregirCampos(
  tenantId: string, id: string, versionVista: number, cambios: CambioCampo[], actorId: string | null,
): Promise<DocumentoFila> {
  const d = await cargar(tenantId, id);
  exigirEditable(d);
  if (d.version !== versionVista) throw new ConflictoDeVersion();
  const r = aplicarCambiosAExtraccion(d.extraccion as Extraccion, cambios);
  return guardarRevision(tenantId, d, versionVista, r, actorId);
}

/**
 * OLA1-A3 · Asigna (o quita) el cliente de un documento por revisar y le aplica el catálogo de ESE cliente a lo ya leído.
 * Es la salida para los documentos de correo/WhatsApp cuyo remitente no se reconoció solo. Lo escrito por una persona no se
 * pisa (lo garantiza `enriquecer`); revalida y deja el evento. Quitar el cliente no deshace lo que el catálogo ya llenó:
 * eso se corrige campo a campo. Aplica lo mismo que la lectura con cliente: catálogo, regla del tramo mexicano y distancias.
 */
export async function asignarCliente(
  tenantId: string, id: string, versionVista: number, clienteId: string | null, actorId: string | null,
  deps: Pick<DepsServicio, 'rutasDistancia'> = {},
): Promise<DocumentoFila> {
  const d = await cargar(tenantId, id);
  exigirEditable(d);
  if (d.version !== versionVista) throw new ConflictoDeVersion();
  if ((d.clienteId ?? null) === clienteId) return d;
  if (clienteId !== null && !(await repo.clientePropio(tenantId, clienteId))) throw datoInvalido('bandeja.ese_cliente_no_pertenece_a');
  let extraccion = d.extraccion as Extraccion;
  let aplicados = 0;
  const meta = d.extraccion?.meta;
  let avisos = meta?.avisos ?? [];
  if (clienteId !== null) {
    const catalogo = await repo.cargarCatalogoCliente(tenantId, clienteId);
    const e = enriquecer(extraccion, catalogo, { tenantId, clienteId });
    extraccion = e.extraccion;
    aplicados = e.aplicados.length;
    avisos = [...avisos, ...avisosDelCatalogo(e, catalogo.truncado === true)];
    const tramo = await repo.cargarTramoCliente(tenantId, clienteId);
    if (tramo.regla) {
      const t = aplicarTramoMexicano(extraccion, tramo.regla, { ...catalogo, sitios: tramo.sitios }, { tenantId, clienteId });
      extraccion = t.extraccion;
      aplicados += t.aplicados.length;
      avisos = [...avisos, ...t.avisos];
    }
    try {
      const rutas = await (deps.rutasDistancia ?? rutasPorDefecto)(tenantId, clienteId);
      if (rutas.length > 0) {
        const dist = completarDistancias(extraccion, rutas, { tenantId, clienteId });
        extraccion = dist.extraccion;
        aplicados += dist.completados.length;
        if (dist.completados.length > 0) avisos = [...avisos, `La distancia salió del catálogo del cliente (${dist.completados.length}): confírmala.`];
      }
    } catch (err) {
      // La asignación no se pierde por esto: la distancia queda como venía y se dice.
      logger.warn('carta_porte_docs.distancias_fallo', { tenantId, documentoId: id, err: err instanceof Error ? err.message : String(err) });
      avisos = [...avisos, 'No se pudo leer el catálogo de distancias del cliente: la distancia quedó como venía.'];
    }
  }
  const validacion = conservarHallazgosTms(await validarDocumento(tenantId, { ...d, clienteId }, extraccion), d.validacion);
  const guardada = await repo.actualizarDocumento(tenantId, id, versionVista, {
    cliente_id: clienteId,
    extraccion: { campos: extraccion.campos, mercancias: extraccion.mercancias, meta: meta ? { ...meta, avisos } : meta },
    validacion, confianza_min: confianzaMinimaCritica(extraccion), revisado_por: actorId,
  });
  if (!guardada) throw new ConflictoDeVersion();
  await repo.registrarEvento(tenantId, id, 'campo_corregido', actorId, { cliente_asignado: clienteId !== null, cliente_quitado: clienteId === null, corregidos: 0, confirmados: 0, catalogoAplicados: aplicados });
  return guardada;
}

export async function quitarRenglon(tenantId: string, id: string, versionVista: number, renglon: number, actorId: string | null): Promise<DocumentoFila> {
  const d = await cargar(tenantId, id);
  exigirEditable(d);
  if (d.version !== versionVista) throw new ConflictoDeVersion();
  return guardarRevision(tenantId, d, versionVista, quitarRenglonDeExtraccion(d.extraccion as Extraccion, renglon), actorId);
}

async function guardarRevision(tenantId: string, d: DocumentoFila, versionVista: number, r: ResultadoCambios, actorId: string | null): Promise<DocumentoFila> {
  if (r.correcciones.length === 0 && r.confirmados === 0) return d;
  // Los hallazgos del rechazo del TMS no salen del contenido: se arrastran hasta que se corrija el campo al que apuntan.
  const validacion = conservarHallazgosTms(await validarDocumento(tenantId, d, r.extraccion), d.validacion, r.correcciones);
  const guardada = await repo.actualizarDocumento(tenantId, d.id, versionVista, {
    extraccion: { campos: r.extraccion.campos, mercancias: r.extraccion.mercancias, meta: d.extraccion?.meta },
    validacion, confianza_min: confianzaMinimaCritica(r.extraccion), revisado_por: actorId,
  });
  if (!guardada) throw new ConflictoDeVersion();
  // Primero la corrección (alimenta métricas y aprendizaje), después el evento: sin rastro no hay cambio que valga.
  await repo.registrarCorrecciones(tenantId, d.id, actorId, r.correcciones);
  await repo.registrarEvento(tenantId, d.id, 'campo_corregido', actorId, {
    corregidos: r.correcciones.length, confirmados: r.confirmados,
    campos: [...new Set(r.correcciones.map((c) => c.campo))].slice(0, 30),
  });
  return guardada;
}

// ── Aprobar ─────────────────────────────────────────────────────────────────

export const MENSAJE_APROBADO_SIN_FOLIO = 'El documento no trae folio del cliente: no se podrá ligar con su viaje del TMS y seguirá apareciendo como «sin Carta Porte». Captura el folio o la referencia del TMS al subirlo.';

export interface ResultadoAprobacion {
  documento: DocumentoFila;
  /** Flotas sin perfil: el viaje de siempre. Bajo el perfil «cinco_agentes» es null. */
  salida: ResultadoSalida | null;
  /** Bajo el perfil «cinco_agentes»: el envío preparado al TMS. Para las demás flotas es null. */
  envio: ResultadoEnvio | null;
  perfil: { accion: 'creado' | 'nueva_version' | 'sin_cambios' | 'omitido'; version?: number; cambios?: string[]; motivo?: string };
  /**
   * A3-02 (cierre100): bajo el perfil, un documento aprobado SIN folio del cliente nunca se liga con un viaje del TMS (el folio es la
   * única llave): el tablero «sin Carta Porte» lo seguirá mostrando. Mensaje para la persona; ausente = nada que avisar.
   */
  avisoSinFolio?: string;
  /**
   * A3-09 (cierre100): el documento YA se envió o se subió al TMS antes (se reabrió y se volvió a aprobar): esta aprobación genera una
   * segunda carga del mismo folio. Mensaje con la fecha y la referencia de la carga previa; ausente = no había ninguna.
   */
  avisoEnvioPrevio?: string;
}

/** A3-09: ¿qué carga previa ya salió de este documento? (enviada por el sistema o subida a mano). */
export function avisoDeEnvioPrevio(previos: ReadonlyArray<Pick<EnvioTmsFila, 'estado' | 'referenciaTms' | 'enviadoEn' | 'creadoEn'>>): string | undefined {
  const salio = previos.find((e) => e.estado === 'enviado' || e.estado === 'subido_a_mano');
  if (!salio) return undefined;
  const cuando = salio.enviadoEn ?? salio.creadoEn;
  const fecha = cuando && Number.isFinite(Date.parse(cuando)) ? ` el ${fechaHoraEnZona(new Date(cuando), TZ_MX)}` : '';
  const ref = salio.referenciaTms ? ` (ref. ${salio.referenciaTms})` : '';
  return `Este documento ya se ${salio.estado === 'enviado' ? 'envió' : 'subió a mano'} al TMS${fecha}${ref}. Al aprobarlo de nuevo se genera una segunda carga del mismo folio: la corrección debe cancelarse o actualizarse en el TMS.`;
}

/** Los motivos por los que NO se puede aprobar, en frases (los 5 primeros). */
export function motivosDeBloqueo(d: DocumentoFila): string[] {
  const v = d.validacion;
  if (!v) return ['El documento todavía no se ha validado.'];
  // `peso_suma` (confirmar) dice lo mismo que el bloqueo `suma_peso`: se muestra una sola vez.
  const haySumaPeso = v.hallazgos.some((h) => h.codigo === 'suma_peso');
  return v.hallazgos.filter((h) => h.severidad !== 'aviso' && !(haySumaPeso && h.codigo === 'peso_suma')).map((h) => h.mensaje).slice(0, 5);
}

/** `suma_no_cuadra` si el documento tiene abierto un bloqueo de suma (piezas, kg o m³); si no, `null`. Es una sugerencia. */
export function causaSugeridaDeRechazo(d: DocumentoFila): 'suma_no_cuadra' | null {
  return d.validacion?.hallazgos.some((h) => h.severidad === 'bloqueo' && CODIGOS_SUMA.includes(h.codigo)) ? 'suma_no_cuadra' : null;
}

async function contenidoDeDocumento(d: DocumentoFila): Promise<ContenidoDoc | null> {
  if (!d.storageRuta) return null;
  try {
    const bytes = await repo.descargarArchivo(d.storageRuta);
    const f = detectarFormato(bytes);
    return f.ok ? await prepararContenido(bytes, f.clase) : null;
  } catch {
    return null;
  }
}

const FORMATOS_APRENDIBLES = new Set(['excel', 'csv', 'xml', 'pdf_texto', 'correo']);

/** Aprende el mapeo de lo que la persona aprobó. NUNCA lanza: el aprendizaje no puede tumbar una aprobación. */
async function aprenderDeAprobado(tenantId: string, d: DocumentoFila, actorId: string | null): Promise<ResultadoAprobacion['perfil']> {
  try {
    if (!FORMATOS_APRENDIBLES.has(d.formato)) return { accion: 'omitido', motivo: 'Fotos y escaneos no tienen columnas ni etiquetas que aprender.' };
    if (d.riesgoInyeccion) return { accion: 'omitido', motivo: 'El documento traía texto con forma de instrucción: no se aprende de él.' };
    const contenido = await contenidoDeDocumento(d);
    if (!contenido) return { accion: 'omitido', motivo: 'No se pudo volver a leer el archivo.' };
    const perfiles = await repo.listarPerfiles(tenantId);
    const existente = d.perfilId ? perfiles.find((p) => p.id === d.perfilId) : undefined;
    const final = d.extraccion as Extraccion;
    const r = aprender({ contenido, final, previa: existente?.activa ?? null, riesgoInyeccion: false });
    if (r.cambios.length === 0) return { accion: 'sin_cambios' };
    const nota = r.cambios.join(' · ').slice(0, 300);

    if (existente) {
      const version = await repo.crearVersionPerfil(tenantId, existente.id, existente.versionActiva, { mapeos: r.mapeos, ejemplos: r.ejemplos, nota, documentoId: d.id, actorId });
      if (version === null) return { accion: 'omitido', motivo: 'Otra aprobación actualizó el perfil al mismo tiempo; la siguiente lo reintenta.' };
      await repo.registrarEvento(tenantId, d.id, 'perfil_aprendido', actorId, { perfilId: existente.id, version, cambios: r.cambios.length });
      return { accion: 'nueva_version', version, cambios: r.cambios };
    }
    if (r.mapeos.length < 3) return { accion: 'omitido', motivo: 'Con menos de tres campos reconocidos todavía no hay un formato que recordar.' };
    const clientes = d.clienteId ? await repo.listarClientes(tenantId) : [];
    const cliente = clientes.find((c) => c.id === d.clienteId)?.nombre ?? dominioDe(d.remitente) ?? 'cliente';
    const baseClave = claveDePerfil(`${cliente}-${d.formato}`);
    for (let i = 0; i < 5; i++) {
      const clave = i === 0 ? baseClave : `${baseClave.slice(0, 55)}-${i + 1}`;
      const id = await repo.crearPerfil(tenantId, {
        clave, nombre: `${cliente} · ${d.formato}`.slice(0, 120), clienteId: d.clienteId, formato: contenido.formato,
        firma: firmaDe(contenido, d.remitente), mapeos: r.mapeos, ejemplos: r.ejemplos, nota, documentoId: d.id, actorId,
      });
      if (id) {
        await repo.registrarEvento(tenantId, d.id, 'perfil_aprendido', actorId, { perfilId: id, version: 1, cambios: r.cambios.length });
        return { accion: 'creado', version: 1, cambios: r.cambios };
      }
    }
    return { accion: 'omitido', motivo: 'No se pudo asignar una clave libre al perfil.' };
  } catch (e) {
    logger.warn('carta_porte_docs.aprendizaje_fallo', { documentoId: d.id, err: e instanceof Error ? e.message : String(e) });
    return { accion: 'omitido', motivo: 'El aprendizaje falló; la aprobación sí quedó.' };
  }
}

export async function aprobarDocumento(
  tenantId: string, id: string, versionVista: number, actor: { id: string | null; email?: string },
  opciones: { operadorId?: string | null; aprender?: boolean; ahora?: Date } = {},
): Promise<ResultadoAprobacion> {
  const ahora = opciones.ahora ?? new Date();
  const d = await cargar(tenantId, id);
  exigirEditable(d);
  if (d.version !== versionVista) throw new ConflictoDeVersion();

  // SIEMPRE se revalida en el servidor: lo que la pantalla creía hace tres minutos no es lo que hay ahora.
  const validacion = conservarHallazgosTms(await validarDocumento(tenantId, d, d.extraccion as Extraccion), d.validacion);
  if (!validacion.listoParaAprobar) {
    const motivos = validacion.hallazgos.filter((h) => h.severidad !== 'aviso').map((h) => h.mensaje).slice(0, 5);
    throw datoInvalido('bandeja.no_se_puede_aprobar_todavia', { v: motivos.join(' ') });
  }
  const segundos = d.abiertoEn ? Math.round((ahora.getTime() - new Date(d.abiertoEn).getTime()) / 1000) : null;
  const medible = segundos !== null && segundos >= 0 && segundos <= MAX_SEGUNDOS_REVISION_MEDIBLE ? segundos : null;
  const aprobado = await repo.actualizarDocumento(tenantId, id, versionVista, {
    estado: 'aprobado', validacion, aprobado_en: ahora.toISOString(), aprobado_por: actor.id, revisado_por: actor.id,
    tiempo_revision_seg: medible, retener_hasta: new Date(ahora.getTime() + DIAS_RETENCION.aprobado * 86_400_000).toISOString(),
  });
  if (!aprobado) throw new ConflictoDeVersion();
  await repo.registrarEvento(tenantId, id, 'aprobado', actor.id, { revisionSeg: medible, avisos: validacion.hallazgos.length });
  await notificarMovimiento(tenantId, id, 'aprobado', aprobado.version);

  const perfil = opciones.aprender === false ? { accion: 'omitido' as const, motivo: 'Aprendizaje desactivado.' } : await aprenderDeAprobado(tenantId, aprobado, actor.id);
  // Bajo el perfil «cinco_agentes» aprobar = preparar el envío al TMS (sin operador ni viaje); si no, el viaje de siempre.
  let salida: ResultadoSalida | null = null;
  let envio: ResultadoEnvio | null = null;
  let avisoSinFolio: string | undefined;
  // A3-09: se lee ANTES de preparar el envío nuevo (que ya no cuenta como «previo»).
  const avisoEnvioPrevio = avisoDeEnvioPrevio(await enviosPreviosSeguros(tenantId, id));
  if (await flotaBajoPerfil(tenantId)) {
    envio = await intentarEnvio(tenantId, aprobado, actor);
    const folio = (aprobado.extraccion as Extraccion | null)?.campos?.folio_cliente?.valor;
    if (folio === null || folio === undefined || String(folio).trim() === '') {
      avisoSinFolio = MENSAJE_APROBADO_SIN_FOLIO;
      await repo.registrarEvento(tenantId, id, 'aprobado', actor.id, { avisoSinFolio: true });
    }
  } else salida = await intentarSalida(tenantId, aprobado, actor, opciones.operadorId ?? null);
  return { documento: (await repo.leerDocumento(tenantId, id)) ?? aprobado, salida, envio, perfil, ...(avisoSinFolio ? { avisoSinFolio } : {}), ...(avisoEnvioPrevio ? { avisoEnvioPrevio } : {}) };
}

/**
 * H759-14: lectura SOLO informativa (el aviso «ya había una carga al TMS»). Corre después de aplicar el cambio de estado: si lanzara, la persona
 * vería un error con la aprobación/reapertura YA hecha. Un fallo de lectura se trata como «sin envíos previos» (no avisa), nunca como error.
 */
async function enviosPreviosSeguros(tenantId: string, id: string): ReturnType<typeof repo.enviosDeDocumento> {
  try { return await repo.enviosDeDocumento(tenantId, id); } catch { return []; }
}

/** Prepara el envío al TMS; un fallo NO deshace la aprobación (el documento sigue aprobado y se puede reintentar). */
async function intentarEnvio(tenantId: string, d: DocumentoFila, actor: { id: string | null; email?: string }): Promise<ResultadoEnvio> {
  try {
    return await prepararEnvioTms(tenantId, d, actor);
  } catch (e) {
    logger.error('carta_porte_docs.envio_fallo', { documentoId: d.id, err: e instanceof Error ? e.message : String(e) });
    return { ok: false, motivo: 'error', mensaje: 'No se pudo preparar el envío por un error del sistema. El documento sigue aprobado; reintenta desde su pantalla.' };
  }
}

/** La salida al viaje de un documento YA aprobado (también se llama sola desde «Crear viaje» cuando faltaba el operador). */
export async function intentarSalida(
  tenantId: string, d: DocumentoFila, actor: { id: string | null; email?: string }, operadorId: string | null,
): Promise<ResultadoSalida | null> {
  try {
    const r = await aplicarSalidaViaje(tenantId, d, { operadorId, actor: { id: actor.id ?? undefined, email: actor.email } });
    if (r.ok) await repo.registrarEvento(tenantId, d.id, 'salida_viaje', actor.id, { accion: r.accion, mercancias: r.mercancias, columnasCompletadas: r.columnasCompletadas });
    return r;
  } catch (e) {
    // El documento YA está aprobado: un fallo de la salida no lo deshace, se dice y se puede reintentar.
    logger.error('carta_porte_docs.salida_fallo', { documentoId: d.id, err: e instanceof Error ? e.message : String(e) });
    return { ok: false, motivo: 'datos_invalidos', mensaje: 'No se pudo crear el viaje por un error del sistema. El documento sigue aprobado; reintenta desde su pantalla.' };
  }
}

export async function crearViajeDeDocumento(
  tenantId: string, id: string, actor: { id: string | null; email?: string }, operadorId: string | null,
): Promise<ResultadoSalida> {
  // Stand-by bajo el perfil: se responde ANTES de leer nada de la base.
  if (await flotaBajoPerfil(tenantId)) return { ok: false, motivo: 'datos_invalidos', mensaje: MENSAJE_FUNCION_NO_DISPONIBLE };
  const d = await cargar(tenantId, id);
  if (d.estado !== 'aprobado') throw datoInvalido('bandeja.solo_se_crea_el_viaje');
  return (await intentarSalida(tenantId, d, actor, operadorId)) as ResultadoSalida;
}

export async function rechazarDocumento(
  tenantId: string, id: string, versionVista: number, motivo: string, actorId: string | null, ahora = new Date(), causaElegida: string | null = null,
): Promise<DocumentoFila> {
  // T-A3-37: la causa clasificada que elige la persona manda sobre la sugerida; vacía = se usa la sugerida (si la hay).
  const elegida = causaElegida?.trim() || null;
  if (elegida !== null && !esCausaRechazo(elegida)) throw datoInvalido('bandeja.elige_una_causa_de_rechazo');
  const m = motivo.replace(/\s+/g, ' ').trim();
  if (m.length < 3 || m.length > 500) throw datoInvalido('bandeja.escribe_el_motivo_del_rechazo');
  const d = await cargar(tenantId, id);
  if (d.estado !== 'por_revisar' && d.estado !== 'fallido') throw datoInvalido('bandeja.un_documento_no_se_rechaza', { estado: d.estado });
  if (d.version !== versionVista) throw new ConflictoDeVersion();
  const causa = elegida ?? causaSugeridaDeRechazo(d);
  const r = await repo.actualizarDocumento(tenantId, id, versionVista, {
    estado: 'rechazado', rechazo_motivo: m, revisado_por: actorId, retener_hasta: new Date(ahora.getTime() + DIAS_RETENCION.cerrado * 86_400_000).toISOString(),
    ...(causa ? { rechazo_causa: causa } : {}),
  });
  if (!r) throw new ConflictoDeVersion();
  await repo.registrarEvento(tenantId, id, 'rechazado', actorId, { motivo: m });
  await notificarMovimiento(tenantId, id, 'rechazado', r.version);
  return r;
}

/**
 * A37-A3-04 · «Reintentar lectura»: un documento `fallido` (intentos agotados) vuelve a la cola con los intentos en cero.
 * Con tope de reaperturas y bitácora; no toca el archivo. Lanza `DatoInvalido` con una frase si no procede.
 */
export async function reintentarLectura(tenantId: string, id: string, versionVista: number, actorId: string | null): Promise<DocumentoFila> {
  const d = await cargar(tenantId, id);
  if (d.estado !== 'fallido') throw datoInvalido('bandeja.un_documento_no_se_reintenta', { estado: d.estado });
  if (d.version !== versionVista) throw new ConflictoDeVersion();
  const r = await reintentarDocumento(tenantId, d, actorId, 'Reintentar lectura (botón)');
  if (!r.ok) throw new DatoInvalido(r.mensaje);
  return cargar(tenantId, id);
}

/** Reabre un aprobado o rechazado: vuelve a «por revisar» sin tocar el viaje que ya se haya creado. */
export async function reabrirDocumento(tenantId: string, id: string, versionVista: number, actorId: string | null): Promise<DocumentoFila> {
  return reabrir(tenantId, id, versionVista, actorId, {});
}

async function reabrir(
  tenantId: string, id: string, versionVista: number, actorId: string | null,
  extra: { cambios?: (d: DocumentoFila) => Record<string, unknown>; evento?: Record<string, unknown> },
): Promise<DocumentoFila> {
  const d = await cargar(tenantId, id);
  if (d.estado !== 'aprobado' && d.estado !== 'rechazado') throw datoInvalido('bandeja.solo_se_reabren_los_documentos');
  if (!d.extraccion) throw datoInvalido('bandeja.este_documento_no_tiene_extraccion');
  if (d.version !== versionVista) throw new ConflictoDeVersion();
  const r = await repo.actualizarDocumento(tenantId, id, versionVista, {
    estado: 'por_revisar', aprobado_en: null, aprobado_por: null, rechazo_motivo: null, tiempo_revision_seg: null, exportado_en: null,
    abierto_en: null, revisado_por: actorId,
    retener_hasta: new Date(Date.now() + DIAS_RETENCION.recibido * 86_400_000).toISOString(),
    ...(extra.cambios ? extra.cambios(d) : {}),
  });
  if (!r) throw new ConflictoDeVersion();
  // A3-09: queda en la bitácora que ya había una carga al TMS (sin valores del documento).
  const cargaPrevia = (await enviosPreviosSeguros(tenantId, id)).some((e) => e.estado === 'enviado' || e.estado === 'subido_a_mano');
  await repo.registrarEvento(tenantId, id, 'reabierto', actorId, { teniaViaje: d.viajeId !== null, ...(cargaPrevia ? { cargaPreviaAlTms: true } : {}), ...extra.evento });
  return r;
}

/**
 * El sistema del cliente rechazó la carga (T-A3-29): el documento vuelve a «por revisar» con los hallazgos del rechazo como
 * BLOQUEOS visibles y `rechazo_causa = 'tms_rechazo'`. Es el MISMO camino de «reabrir» (no hay otra RPC ni otro estado).
 *
 *   · Reemplaza los hallazgos `origen: 'tms'` de un rechazo anterior; los que calculó la validación se conservan.
 *   · No toca la extracción: lo que la persona corrija sube la versión ⇒ llave nueva ⇒ envío nuevo; el rechazo viejo queda
 *     en la bitácora del documento y en su envío `rechazado_tms`.
 *   · `ubicaciones` (hoja!fila!columna) va al evento: jamás el valor de un campo.
 */
export async function reabrirPorRechazoTms(
  tenantId: string, id: string, versionDoc: number, hallazgos: ReadonlyArray<Hallazgo>, ubicaciones: ReadonlyArray<string> = [],
): Promise<DocumentoFila> {
  const reabierto = await reabrir(tenantId, id, versionDoc, null, {
    cambios: (d) => {
      const propios = (d.validacion?.hallazgos ?? []).filter((h) => h.origen !== 'tms');
      const todos = [...propios, ...hallazgos];
      const validacion: ResultadoValidacion = {
        hallazgos: todos,
        bloqueos: todos.filter((h) => h.severidad === 'bloqueo').length,
        porConfirmar: todos.filter((h) => h.severidad === 'confirmar').length,
        listoParaAprobar: false,
      };
      return { validacion, rechazo_causa: 'tms_rechazo' };
    },
    evento: { causa: 'tms_rechazo', hallazgos: hallazgos.length, ubicaciones: ubicaciones.slice(0, 30) },
  });
  // T-A3-31: el rechazo del sistema del cliente es un caso para una persona; si nadie lo tenía, le llega al destinatario de revisión.
  await asignarAlLlegarARevision(tenantId, id, reabierto.validacion);
  return reabierto;
}

/**
 * Elimina un documento y su archivo (derecho de cancelación del titular, o un documento subido por error). Primero el
 * archivo: si Storage no lo borra, la fila se queda (declarar eliminado un archivo que sigue ahí sería mentir).
 * No se elimina uno que se está leyendo. Los renglones de mercancía que ya pasaron al viaje se conservan (son datos
 * del viaje), sin la liga al documento.
 */
export async function eliminarDocumento(tenantId: string, id: string, actor: { id: string | null; email?: string }): Promise<void> {
  const d = await cargar(tenantId, id);
  if (d.estado === 'procesando' && d.procesandoHasta && new Date(d.procesandoHasta) > new Date()) {
    throw datoInvalido('bandeja.el_documento_se_esta_leyendo');
  }
  // Un archivo dividido (0670): sus hijos contienen los MISMOS datos personales y la base los arrastra en cascada, pero sus
  // archivos en Storage no: se borran uno por uno ANTES, o quedarían huérfanos con datos de terceros.
  let hijosBorrados = 0;
  if (d.estado === 'dividido') {
    for (const h of await repo.hijosDeDocumento(tenantId, id)) {
      if (h.documento.estado === 'procesando' && h.documento.procesandoHasta && new Date(h.documento.procesandoHasta) > new Date()) {
        throw datoInvalido('bandeja.uno_de_los_embarques_de');
      }
    }
    for (const h of await repo.hijosDeDocumento(tenantId, id)) {
      if (h.documento.storageRuta) await repo.borrarArchivo(h.documento.storageRuta);
      if (await repo.borrarDocumento(tenantId, h.documento.id)) hijosBorrados++;
    }
  }
  // A37-A3-13: el CCP timbrado recibido (PDF/XML con RFC y nombres) vive en Storage y su fila cae por cascada: se borran los
  // objetos ANTES (si Storage falla, la fila se queda) y los UUID fiscales quedan en la bitácora de la flota como constancia.
  const ccpUuidsEliminados: string[] = [];
  for (const x of await repo.ccpDeDocumento(tenantId, id)) {
    await repo.borrarArchivo(x.pdfRuta);
    await repo.borrarArchivo(x.xmlRuta);
    ccpUuidsEliminados.push(x.uuid);
  }
  if (d.storageRuta) await repo.borrarArchivo(d.storageRuta);
  if (!(await repo.borrarDocumento(tenantId, id))) throw datoInvalido('bandeja.ese_documento_ya_no_existe');
  await anotarBitacora(
    { tenantId, actor: { id: actor.id ?? undefined, email: actor.email }, accion: 'ccp.documento_eliminado', entidad: 'tenant', entidadId: tenantId, detalle: { documentoId: id, formato: d.formato, estado: d.estado, conViaje: d.viajeId !== null, ...(d.estado === 'dividido' ? { hijosBorrados } : {}), ...(ccpUuidsEliminados.length > 0 ? { ccpUuidsEliminados } : {}) } },
    { evento: 'carta_porte_docs.bitacora_no_escribio' },
  );
}

/** Lo que la pantalla de revisión necesita para pintar los rótulos de los campos. */
export const CAMPOS_PANTALLA = { doc: CAMPOS_DOC, mercancia: CAMPOS_MERCANCIA } as const;
