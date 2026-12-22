import { createHash } from 'node:crypto';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { logger } from '@/lib/logger';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { crearCliente, validarCliente } from '@/lib/likida/clientes';
import { leerExportWhatsapp, MAX_MENSAJES_IMPORTACION, salDeFlota, type MensajeHistorial } from './export_whatsapp';
import { esZip, textoDeZip } from './zip_lector';
import { AVISO_SOLO_TEXTO, claveNombre, MAX_ARCHIVOS_LOTE, nombreGrupoDeArchivo, textoAdjuntosSinTexto, type EstadoArchivoLote, type ResultadoArchivoLote, type ResultadoLote } from './lote_nombres';

export { AVISO_SOLO_TEXTO, MAX_ARCHIVOS_LOTE, textoAdjuntosSinTexto };
export type { EstadoArchivoLote, ResultadoArchivoLote, ResultadoLote };
import { aprobarRespuestaRapida, borrarGrupo, crearGrupo, grupoDeFlota, guardarImportacion, leerGrupos, marcarGrupoCritico, retirarRespuestaRapida } from './repo';
import { validarRespuestaRapida } from '../respuestas_rapidas';
import { resumenSinAtenderDeGrupo, resumenSinAtenderDeGrupos, type ResumenGrupoSinAtender } from '../sin_atender_aviso/acciones';

// ═══════════════════════════════════════════════════════════════════════════
// LAS ACCIONES DE LA PANTALLA «GRUPOS E HISTÓRICO» DEL VIGÍA — con puertos para probarlas.
//
// Permiso: dar de alta grupos, marcarlos críticos y subir histórico es decidir sobre datos de clientes finales → el dueño
// (`puedeAdministrar`), comprobado AQUÍ además de en la página (una acción de servidor es un endpoint). El tenant sale de la
// sesión, nunca del formulario. La bitácora lleva ids y conteos: nunca nombres de personas, teléfonos ni texto del chat.
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoGrupos = { ok: true; mensaje: string; sinAtender?: ResumenGrupoSinAtender } | { ok: false; error: string };

export interface ContextoGrupos { tenantId: string; rol: string; usuarioId: string | null; email: string | null }

export interface DepsGrupos {
  /** Alta rápida de cliente (solo el nombre): el mismo `crearCliente` de la pantalla de clientes, que ya asienta la bitácora. */
  crearCliente: typeof crearCliente;
  crearGrupo: typeof crearGrupo;
  marcarCritico: typeof marcarGrupoCritico;
  grupoDeFlota: typeof grupoDeFlota;
  guardarImportacion: typeof guardarImportacion;
  borrarGrupo: typeof borrarGrupo;
  bitacora: typeof anotarBitacora;
  /** Opcional: revisa lo sin atender del grupo recién subido. Sin él, la importación responde como antes. */
  sinAtenderDeGrupo?: (tenantId: string, grupoId: string, equipo: readonly string[]) => Promise<ResumenGrupoSinAtender | null>;
}
export const depsGruposReales: DepsGrupos = {
  crearCliente, crearGrupo, marcarCritico: marcarGrupoCritico, grupoDeFlota, guardarImportacion, borrarGrupo, bitacora: anotarBitacora,
  sinAtenderDeGrupo: (t, g, e) => resumenSinAtenderDeGrupo(t, g, e),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIN_PERMISO = { ok: false as const, error: 'Solo el dueño de la flota administra los grupos y el histórico de sus clientes.' };

/**
 * El archivo más grande que se acepta desde el formulario: 4 MB, el tope REAL de la plataforma (Vercel Functions corta en 4.5 MB;
 * el `bodySizeLimit` de 10 MB de Next no lo alarga). Prometer 9 MB hacía que un chat de 6 MB muriera sin mensaje (CT-A345-21).
 */
export const MAX_ARCHIVO_BYTES = 4 * 1024 * 1024;

const texto = (fd: FormData, k: string): string => String(fd.get(k) ?? '').trim();

/**
 * Alta rápida de cliente desde esta pantalla (A1): solo el nombre, para poder crear grupos y subir chats sin pasar por la pantalla de
 * clientes. Mismo permiso (`puedeAdministrar`) y misma validación (`validarCliente`) que el alta completa; el tenant sale de la sesión.
 * Los demás datos (RFC, crédito, contacto) quedan vacíos y se completan después en clientes. La bitácora la asienta `crearCliente`.
 */
export async function altaClienteRapidaPanel(ctx: ContextoGrupos, fd: FormData, d: DepsGrupos = depsGruposReales): Promise<ResultadoGrupos> {
  if (!puedeAdministrar(ctx.rol)) return SIN_PERMISO;
  try {
    const valores = validarCliente({ nombre: texto(fd, 'nombre').replace(/\s+/g, ' '), rfc: '', contacto: '', correo: '', telefono: '', diasCredito: '', activo: true });
    await d.crearCliente(ctx.tenantId, valores, { id: ctx.usuarioId ?? undefined, email: ctx.email ?? undefined });
    return { ok: true, mensaje: `Cliente «${valores.nombre}» agregado. Ya puedes elegirlo al agregar un grupo.` };
  } catch (e) {
    logger.error('vigia.cliente_alta_rapida_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'agregar el cliente') };
  }
}

export async function altaGrupoPanel(ctx: ContextoGrupos, fd: FormData, d: DepsGrupos = depsGruposReales): Promise<ResultadoGrupos> {
  if (!puedeAdministrar(ctx.rol)) return SIN_PERMISO;
  const clienteId = texto(fd, 'clienteId');
  const nombre = texto(fd, 'nombre').replace(/\s+/g, ' ');
  if (!UUID.test(clienteId)) return { ok: false, error: 'Elige el cliente del grupo.' };
  if (nombre.length < 1 || nombre.length > 120) return { ok: false, error: 'Escribe el nombre del grupo tal como aparece en WhatsApp (hasta 120 letras).' };
  try {
    const r = await d.crearGrupo(ctx.tenantId, { clienteId, nombre, critico: fd.get('critico') === 'on' });
    if (!r.ok) return r;
    await d.bitacora({ tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.grupo_creado', entidad: 'vigia_grupo', entidadId: r.id, detalle: { critico: fd.get('critico') === 'on' } });
    return { ok: true, mensaje: 'Grupo agregado.' };
  } catch (e) {
    logger.error('vigia.grupo_alta_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'agregar el grupo') };
  }
}

export async function criticoGrupoPanel(ctx: ContextoGrupos, fd: FormData, d: DepsGrupos = depsGruposReales): Promise<ResultadoGrupos> {
  if (!puedeAdministrar(ctx.rol)) return SIN_PERMISO;
  const id = texto(fd, 'grupoId');
  if (!UUID.test(id)) return { ok: false, error: 'Grupo no válido.' };
  const critico = texto(fd, 'critico') === 'si';
  try {
    if (!(await d.marcarCritico(ctx.tenantId, id, critico))) return { ok: false, error: 'No encuentro ese grupo en tu flota.' };
    await d.bitacora({ tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.grupo_critico', entidad: 'vigia_grupo', entidadId: id, detalle: { critico } });
    return { ok: true, mensaje: critico ? 'Grupo marcado como crítico: ese cliente se atiende con el plazo corto.' : 'Grupo desmarcado como crítico.' };
  } catch (e) {
    logger.error('vigia.grupo_critico_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'cambiar el grupo') };
  }
}

export async function borrarGrupoPanel(ctx: ContextoGrupos, fd: FormData, d: DepsGrupos = depsGruposReales): Promise<ResultadoGrupos> {
  if (!puedeAdministrar(ctx.rol)) return SIN_PERMISO;
  const id = texto(fd, 'grupoId');
  if (!UUID.test(id)) return { ok: false, error: 'Grupo no válido.' };
  try {
    if (!(await d.borrarGrupo(ctx.tenantId, id))) return { ok: false, error: 'No encuentro ese grupo en tu flota.' };
    await d.bitacora({ tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.grupo_borrado', entidad: 'vigia_grupo', entidadId: id, detalle: {} });
    return { ok: true, mensaje: 'Grupo borrado con todo su histórico.' };
  } catch (e) {
    logger.error('vigia.grupo_borrar_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'borrar el grupo') };
  }
}

/** Los nombres del equipo, separados por coma o salto de línea, sin duplicados ni vacíos. */
export function nombresDelEquipo(crudo: string): string[] {
  return [...new Set(crudo.split(/[,\n;]/).map((n) => n.replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 100);
}

export interface ArchivoSubido { nombre: string; bytes: Uint8Array }

type ArchivoProcesado =
  | { ok: true; grupoNombre: string; mensajes: number; autores: number; notas: string[]; adjuntosSinTexto: number; sinAtender: ResumenGrupoSinAtender | null }
  | { ok: false; error: string; duplicado?: true };

type Lectura = ReturnType<typeof leerExportWhatsapp>;
type ArchivoPreparado = { ok: true; crudo: string; lectura: Lectura } | { ok: false; error: string };

/**
 * Valida y lee UN archivo SIN tocar la base (tope, zip, lectura, equipo): así el lote no crea un grupo para un archivo que luego
 * resulta ilegible. No usa el grupo, solo el equipo y la sal de la flota.
 */
function prepararArchivo(tenantId: string, equipo: readonly string[], archivo: ArchivoSubido | null): ArchivoPreparado {
  if (!archivo || archivo.bytes.length === 0) return { ok: false, error: 'Adjunta el archivo del chat exportado (.txt o .zip).' };
  if (archivo.bytes.length > MAX_ARCHIVO_BYTES) return { ok: false, error: 'El archivo pesa más de 4 MB. Exporta el chat «sin multimedia» o divídelo por periodos.' };

  let crudo: string;
  if (esZip(archivo.bytes)) {
    const z = textoDeZip(archivo.bytes);
    if (!z.ok) return { ok: false, error: z.error };
    crudo = z.texto;
  } else if (/\.txt$/i.test(archivo.nombre)) {
    crudo = new TextDecoder('utf-8').decode(archivo.bytes);
  } else {
    return { ok: false, error: 'El archivo debe ser el .txt de «Exportar chat» o el .zip que lo trae.' };
  }

  const lectura = leerExportWhatsapp(crudo, { equipo, sal: salDeFlota(tenantId) });
  if (lectura.mensajes.length === 0) {
    return { ok: false, error: 'No pude leer ningún mensaje en ese archivo. Revisa que sea el chat exportado de WhatsApp (en iPhone o Android) y no una captura ni otro documento.' };
  }
  // A37-S58-02: un chat más largo que el tope NO se guarda cortado (las FAQs, los tiempos de respuesta y los pendientes se
  // calcularían sobre un periodo viejo y se presentarían como el chat completo).
  if (lectura.truncado) {
    return { ok: false, error: `Ese chat tiene más de ${MAX_MENSAJES_IMPORTACION} mensajes y no se guardó: se habría cortado y los números saldrían de un periodo viejo. Exporta un periodo más corto (por ejemplo los últimos meses) y súbelo.` };
  }
  const hayCliente = lectura.mensajes.some((m: MensajeHistorial) => m.rol === 'cliente');
  const hayEquipo = lectura.mensajes.some((m: MensajeHistorial) => m.rol === 'equipo');
  if (!hayCliente || !hayEquipo) {
    return { ok: false, error: hayEquipo
      ? 'Todos los mensajes salieron como de tu equipo: revisa que los nombres que escribiste sean solo los de tu gente.'
      : 'Ningún mensaje coincide con los nombres de tu equipo: escríbelos exactamente como salen en el chat.' };
  }
  return { ok: true, crudo, lectura };
}

/** Guarda un chat ya validado en UN grupo ya elegido: lo comparten la subida de un archivo y la de varios. */
async function guardarPreparado(ctx: ContextoGrupos, grupoId: string, equipo: readonly string[], p: { crudo: string; lectura: Lectura }, d: DepsGrupos, revisarAqui = true): Promise<ArchivoProcesado> {
  const { crudo, lectura } = p;
  try {
    const grupo = await d.grupoDeFlota(ctx.tenantId, grupoId);
    if (!grupo) return { ok: false, error: 'No encuentro ese grupo en tu flota.' };
    const sha256 = createHash('sha256').update(crudo).digest('hex');
    const r = await d.guardarImportacion(ctx.tenantId, { grupoId, sha256, usuarioId: ctx.usuarioId, mensajes: lectura.mensajes });
    if (!r.ok) return { ok: false, duplicado: true, error: 'Ese mismo chat ya se había subido a este grupo: no se duplicó nada.' };
    // El conteo de adjuntos va a la bitácora (solo el número) y a la respuesta; no hay columna donde guardarlo ni hace falta.
    await d.bitacora({
      tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.historial_importado', entidad: 'vigia_historial', entidadId: r.id,
      detalle: { grupo: grupoId, mensajes: lectura.mensajes.length, descartados: lectura.descartados, autores: lectura.autores, fechasInvalidas: lectura.fechasInvalidas, adjuntosSinTexto: lectura.adjuntosOmitidos },
    });
    const notas = [`${lectura.mensajes.length} mensajes de ${lectura.autores} personas`];
    if (lectura.descartados > 0) notas.push(`${lectura.descartados} líneas de sistema o multimedia omitidas`);
    if (lectura.fechasInvalidas > 0) notas.push(`${lectura.fechasInvalidas} con fecha ilegible`);
    if (lectura.adjuntosOmitidos > 0) notas.push(textoAdjuntosSinTexto(lectura.adjuntosOmitidos));
    const sinAtender = revisarAqui && d.sinAtenderDeGrupo ? await d.sinAtenderDeGrupo(ctx.tenantId, grupoId, equipo).catch(() => null) : null;
    return { ok: true, grupoNombre: grupo.nombre, mensajes: lectura.mensajes.length, autores: lectura.autores, notas, adjuntosSinTexto: lectura.adjuntosOmitidos, sinAtender };
  } catch (e) {
    logger.error('vigia.historial_importar_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'guardar el histórico') };
  }
}

/** Valida y guarda UN archivo en un grupo ya elegido (la subida de un solo chat). */
async function procesarArchivo(ctx: ContextoGrupos, grupoId: string, equipo: readonly string[], archivo: ArchivoSubido | null, d: DepsGrupos): Promise<ArchivoProcesado> {
  let p: ArchivoPreparado;
  try { p = prepararArchivo(ctx.tenantId, equipo, archivo); } catch (e) {
    logger.error('vigia.historial_importar_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'leer el archivo') };
  }
  if (!p.ok) return p;
  return guardarPreparado(ctx, grupoId, equipo, p, d);
}

function revisionSinAtender(sinAtender: ResumenGrupoSinAtender | null): string {
  if (sinAtender === null) return '';
  if (sinAtender.alertas === 0) return ' Revisión de sin atender: este grupo no tiene conversaciones pendientes de respuesta con las reglas de tu flota (se midió contra la hora de la exportación).';
  return ` Revisión de sin atender: ${sinAtender.alertas} ${sinAtender.alertas === 1 ? 'conversación' : 'conversaciones'} de este grupo sin atender (${sinAtender.altas} de prioridad alta). Ábrelas en «Conversaciones sin atender».`;
}

/**
 * Importa el chat exportado de un grupo. El equipo se declara POR NOMBRE (como sale en el chat): todo otro autor es cliente; si
 * no se declara ninguno, se rechaza (sin saber quién es la flota, «respuestas del equipo» y «tiempos de respuesta» serían inventados).
 */
export async function importarHistorialPanel(ctx: ContextoGrupos, fd: FormData, archivo: ArchivoSubido | null, d: DepsGrupos = depsGruposReales): Promise<ResultadoGrupos> {
  if (!puedeAdministrar(ctx.rol)) return SIN_PERMISO;
  const grupoId = texto(fd, 'grupoId');
  if (!UUID.test(grupoId)) return { ok: false, error: 'Elige el grupo al que pertenece el chat.' };
  const equipo = nombresDelEquipo(String(fd.get('equipo') ?? ''));
  if (equipo.length === 0) return { ok: false, error: 'Escribe los nombres de tu equipo tal como salen en el chat (separados por coma). Sin eso no se puede distinguir lo que contestó tu gente de lo que escribió el cliente.' };
  const r = await procesarArchivo(ctx, grupoId, equipo, archivo, d);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, ...(r.sinAtender ? { sinAtender: r.sinAtender } : {}), mensaje: `Histórico guardado en «${r.grupoNombre}»: ${r.notas.join(' · ')}. Se tapan teléfonos y correos y el nombre de cada autor se guarda solo como huella; pero el texto de los mensajes se conserva tal cual, así que puede incluir nombres, placas o licencias que se hayan dicho en el chat (se purga a los 180 días).${revisionSinAtender(r.sinAtender)}` };
}

// ═══════════════════════════════════════════════════════════════════════════
// VARIOS CHATS A LA VEZ. Un solo campo de nombres del equipo para todo el lote y un nombre de grupo por archivo (por omisión el
// del archivo). Cada archivo se procesa solo, uno tras otro, y responde por separado: uno que falle no tira a los demás.
//
// El grupo se busca por NOMBRE entre los de la flota (sin importar mayúsculas ni acentos). Si no existe y se eligió un cliente
// para el lote, se crea (no crítico); si no hay cliente, ese archivo se rechaza con el motivo. Nunca se busca fuera del tenant
// de la sesión.
// ═══════════════════════════════════════════════════════════════════════════

/** Tope del peso TOTAL del lote: el cuerpo de una petición no pasa de 4.5 MB en la plataforma (igual que el tope por archivo). */
export const MAX_LOTE_BYTES = MAX_ARCHIVO_BYTES;

export interface DepsLote extends DepsGrupos {
  /** Opcional: revisa lo sin atender de TODOS los grupos importados con una sola lectura, al final del lote. Sin él, el lote no revisa. */
  sinAtenderDeGrupos?: (tenantId: string, grupoIds: readonly string[], equipo: readonly string[]) => Promise<Map<string, ResumenGrupoSinAtender> | null>;
  /** Los grupos de la flota (para buscar por nombre). `null` = la lectura no estuvo disponible. */
  gruposDeFlota: (tenantId: string) => Promise<Array<{ id: string; nombre: string; clienteId: string }> | null>;
}
export const depsLoteReales: DepsLote = { ...depsGruposReales, gruposDeFlota: (t) => leerGrupos(t), sinAtenderDeGrupos: (t, g, e) => resumenSinAtenderDeGrupos(t, g, e) };

export interface EntradaLote { archivo: ArchivoSubido; grupoNombre: string }

export async function importarLotePanel(ctx: ContextoGrupos, fd: FormData, entradas: readonly EntradaLote[], d: DepsLote = depsLoteReales): Promise<ResultadoLote> {
  if (!puedeAdministrar(ctx.rol)) return SIN_PERMISO;
  const equipo = nombresDelEquipo(String(fd.get('equipo') ?? ''));
  if (equipo.length === 0) return { ok: false, error: 'Escribe los nombres de tu equipo tal como salen en el chat (separados por coma). Sin eso no se puede distinguir lo que contestó tu gente de lo que escribió el cliente.' };
  const clienteRaw = texto(fd, 'clienteId');
  if (clienteRaw !== '' && !UUID.test(clienteRaw)) return { ok: false, error: 'Cliente no válido.' };
  if (entradas.length === 0) return { ok: false, error: 'Adjunta al menos un archivo del chat exportado (.txt o .zip).' };
  if (entradas.length > MAX_ARCHIVOS_LOTE) return { ok: false, error: `Son demasiados archivos: sube hasta ${MAX_ARCHIVOS_LOTE} por envío.` };
  const total = entradas.reduce((n, e) => n + e.archivo.bytes.length, 0);
  if (total > MAX_LOTE_BYTES) return { ok: false, error: 'Los archivos juntos pesan más de 4 MB, el máximo por envío. Súbelos en dos o más envíos, o exporta los chats «sin multimedia».' };

  let grupos: Array<{ id: string; nombre: string; clienteId: string }> | null;
  try {
    grupos = await d.gruposDeFlota(ctx.tenantId);
  } catch (e) {
    logger.error('vigia.historial_lote_grupos_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'leer los grupos') };
  }
  if (grupos === null) return { ok: false, error: 'Los grupos de clientes todavía no están disponibles en tu cuenta.' };
  const porNombre = new Map<string, Array<{ id: string; nombre: string }>>();
  for (const g of grupos) { const k = claveNombre(g.nombre); porNombre.set(k, [...(porNombre.get(k) ?? []), g]); }

  const resultados: ResultadoArchivoLote[] = [];
  // Grupo de cada fila importada: la revisión de «sin atender» se hace UNA vez al final (una lectura del histórico de la flota),
  // no tras cada archivo (R7-A4). Así cada grupo se mide ya con todo lo que trajo el lote.
  const grupoDeFila = new Map<ResultadoArchivoLote, string>();
  for (const { archivo, grupoNombre: nombreCrudo } of entradas) {
    const nombreGrupo = nombreCrudo.replace(/\s+/g, ' ').trim() || nombreGrupoDeArchivo(archivo.nombre);
    const fila = (estado: EstadoArchivoLote, detalle: string, extra: Partial<ResultadoArchivoLote> = {}): void => { resultados.push({ archivo: archivo.nombre, grupo: nombreGrupo, estado, detalle, ...extra }); };
    if (nombreGrupo === '' || nombreGrupo.length > 120) { fila('error', 'Escribe el nombre del grupo para este archivo (hasta 120 letras).'); continue; }
    if (archivo.bytes.length === 0) { fila('error', 'El archivo está vacío.'); continue; }

    // El archivo se valida ANTES de crear nada: un zip corrupto o un chat ilegible no deja un grupo vacío creado.
    let prep: ArchivoPreparado;
    try { prep = prepararArchivo(ctx.tenantId, equipo, archivo); } catch (e) {
      logger.error('vigia.historial_importar_fallo', { err: e instanceof Error ? e.message : String(e) });
      fila('error', mensajeParaPantalla(e, 'leer el archivo')); continue;
    }
    if (!prep.ok) { fila('error', prep.error); continue; }

    let grupoId: string | null = null;
    let grupoNuevo = false;
    const hallados = porNombre.get(claveNombre(nombreGrupo)) ?? [];
    if (hallados.length > 1) { fila('error', 'Hay más de un grupo con ese nombre en tu flota: cámbialo en «Grupos» para distinguirlos, o súbelo por separado.'); continue; }
    if (hallados.length === 1) grupoId = hallados[0].id;
    else if (clienteRaw !== '') {
      try {
        const c = await d.crearGrupo(ctx.tenantId, { clienteId: clienteRaw, nombre: nombreGrupo, critico: false });
        if (!c.ok) { fila('error', c.error); continue; }
        grupoId = c.id;
        grupoNuevo = true;
        porNombre.set(claveNombre(nombreGrupo), [{ id: c.id, nombre: nombreGrupo }]);
        await d.bitacora({ tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.grupo_creado', entidad: 'vigia_grupo', entidadId: c.id, detalle: { critico: false, desdeLote: true } });
      } catch (e) {
        logger.error('vigia.historial_lote_alta_fallo', { err: e instanceof Error ? e.message : String(e) });
        fila('error', mensajeParaPantalla(e, 'agregar el grupo')); continue;
      }
    } else { fila('error', 'No hay un grupo con ese nombre en tu flota. Escribe el nombre de uno existente, o elige el cliente para que se cree.'); continue; }

    const r = await guardarPreparado(ctx, grupoId, equipo, prep, d, false);
    if (r.ok) {
      fila('importado', `${grupoNuevo ? 'Grupo nuevo creado con ese nombre (si fue un error de escritura, bórralo en «Grupos»). ' : ''}${r.notas.join(' · ')}.`, { grupoNuevo, mensajes: r.mensajes, adjuntosSinTexto: r.adjuntosSinTexto });
      grupoDeFila.set(resultados[resultados.length - 1], grupoId);
    } else fila(r.duplicado ? 'duplicado' : 'error', r.error);
  }

  if (grupoDeFila.size > 0 && d.sinAtenderDeGrupos) {
    const porGrupo = await d.sinAtenderDeGrupos(ctx.tenantId, [...grupoDeFila.values()], equipo).catch(() => null);
    for (const [f, g] of grupoDeFila) {
      const res = porGrupo?.get(g) ?? null;
      if (res === null) continue;
      f.detalle += revisionSinAtender(res);
      f.sinAtender = res;
    }
  }

  const importados = resultados.filter((r) => r.estado === 'importado').length;
  const duplicados = resultados.filter((r) => r.estado === 'duplicado').length;
  const errores = resultados.filter((r) => r.estado === 'error').length;
  const partes = [`${importados} ${importados === 1 ? 'importado' : 'importados'}`];
  if (duplicados > 0) partes.push(`${duplicados} ya ${duplicados === 1 ? 'estaba subido' : 'estaban subidos'}`);
  if (errores > 0) partes.push(`${errores} con error`);
  const mensaje = `Listo: ${partes.join(' · ')}. ${AVISO_SOLO_TEXTO} Se tapan teléfonos y correos y el nombre de cada autor se guarda solo como huella; el texto de los mensajes se conserva tal cual (se purga a los 180 días).`;
  if (importados === 0 && duplicados === 0) return { ok: false, error: `No se importó ningún archivo (${errores} con error). Revisa el motivo de cada uno.`, archivos: resultados };
  return { ok: true, mensaje, archivos: resultados, importados, hayImportados: importados > 0 };
}

// ═══════════════════════════════════════════════════════════════════════════
// RESPUESTAS RÁPIDAS (0647). A diferencia de dar de alta grupos o subir histórico, aprobar el texto que el Vigía usará como base
// de un borrador es del GERENTE (el mismo que aprueba cada mensaje a un cliente con un toque): dueño o encargado. Cada envío
// sigue pasando por su aprobación; esto solo decide qué texto se propone.
// ═══════════════════════════════════════════════════════════════════════════

const ROLES_QUE_APRUEBAN_RESPUESTAS = new Set(['superadmin', 'flota_admin', 'encargado']);
const SIN_PERMISO_RAPIDAS: ResultadoGrupos = { ok: false, error: 'Solo el dueño o el encargado de la flota aprueban respuestas rápidas.' };

export interface DepsRapidas {
  aprobar: typeof aprobarRespuestaRapida;
  retirar: typeof retirarRespuestaRapida;
  bitacora: typeof anotarBitacora;
}
export const depsRapidasReales: DepsRapidas = { aprobar: aprobarRespuestaRapida, retirar: retirarRespuestaRapida, bitacora: anotarBitacora };

export async function aprobarRespuestaRapidaPanel(ctx: ContextoGrupos, fd: FormData, d: DepsRapidas = depsRapidasReales): Promise<ResultadoGrupos> {
  if (!ROLES_QUE_APRUEBAN_RESPUESTAS.has(ctx.rol)) return SIN_PERMISO_RAPIDAS;
  const v = validarRespuestaRapida({ tema: fd.get('tema'), pregunta: fd.get('pregunta'), texto: fd.get('texto') });
  if (!v.ok) return { ok: false, error: v.error };
  try {
    const r = await d.aprobar(ctx.tenantId, { ...v.valor, usuarioId: ctx.usuarioId });
    if (!r.ok) return { ok: false, error: r.error };
    // La bitácora lleva el tema y los largos: nunca el texto (puede nombrar tarifas o instrucciones de la flota).
    await d.bitacora({
      tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.respuesta_rapida_aprobada', entidad: 'vigia_respuesta_rapida', entidadId: r.id,
      detalle: { tema: v.valor.tema, largoPregunta: v.valor.pregunta.length, largoTexto: v.valor.texto.length },
    });
    return { ok: true, mensaje: 'Respuesta aprobada. Cuando un cliente escriba algo parecido que el agente no entienda, el borrador saldrá con este texto (siempre con tu aprobación antes de enviarse).' };
  } catch (e) {
    logger.error('vigia.respuesta_rapida_aprobar_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'guardar la respuesta') };
  }
}

export async function retirarRespuestaRapidaPanel(ctx: ContextoGrupos, fd: FormData, d: DepsRapidas = depsRapidasReales): Promise<ResultadoGrupos> {
  if (!ROLES_QUE_APRUEBAN_RESPUESTAS.has(ctx.rol)) return SIN_PERMISO_RAPIDAS;
  const id = texto(fd, 'respuestaId');
  if (!UUID.test(id)) return { ok: false, error: 'Respuesta no válida.' };
  try {
    if (!(await d.retirar(ctx.tenantId, id))) return { ok: false, error: 'No encuentro esa respuesta en tu flota (o ya estaba retirada).' };
    await d.bitacora({ tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'vigia.respuesta_rapida_retirada', entidad: 'vigia_respuesta_rapida', entidadId: id, detalle: {} });
    return { ok: true, mensaje: 'Respuesta retirada: el agente ya no la propone.' };
  } catch (e) {
    logger.error('vigia.respuesta_rapida_retirar_fallo', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, error: mensajeParaPantalla(e, 'retirar la respuesta') };
  }
}
