import { logger } from '@/lib/logger';
import { hoyMx, inicioDiaMx } from '@/lib/formato';
import { dominioBuzon } from '@/lib/correo/buzon';
import { direccionCp } from '@/lib/likida/carta_porte_docs/correo_entrante';
import { flotaBajoPerfil } from '@/lib/likida/carta_porte_docs/envio';
import { leerConfigSalida } from '@/lib/likida/carta_porte_docs/salida_config';
import { salidaDeFlota } from '@/lib/likida/carta_porte_docs/worker_envios_deps';
import { estadoConexionTms } from '@/lib/likida/carta_porte_docs/tms_puerto';
import { medicionDeRevisor, misCasos, type CasoRevisor, type MedicionRevisor } from '@/lib/likida/carta_porte_docs/mis_casos';
import { evaluarDatosTms, listarViajesSinCcp, type ListadoSinCcp } from '@/lib/likida/carta_porte_docs/viajes_sin_ccp';
import * as repo from '@/lib/likida/carta_porte_docs/repo';
import type { DocumentoFila, EstadoDoc, EstadoEnvioTms } from '@/lib/likida/carta_porte_docs/repo';
import type { BuzonVista, ConfigVista, PerfilVista } from './ajustes';
import type { PestanaCp } from './filas';

// Las lecturas de Carta Porte, fuera del componente («hoy» y «hace 30 días» dependen del reloj y un render no debe leerlo). Cada función
// devuelve `null` / `'no_leido'` si la base no contesta: la pantalla lo dice, nunca pinta una bandeja vacía ni un cero.

/** La ventana de «Enviados al TMS». */
export const DIAS_ENVIADOS = 30;
/** Lo que se trae por pestaña. Lo que pase de aquí se DICE al pie de la tabla. */
const LIMITE = 500;
const ESTADOS: Record<PestanaCp, EstadoDoc[]> = { 'por-revisar': ['por_revisar', 'recibido', 'procesando'], listas: ['aprobado'], fallidas: ['fallido', 'rechazado'] };

export interface DocumentosCp {
  /** Los de la pestaña abierta, del más nuevo al más viejo. */
  filas: DocumentoFila[]; total: number;
  /** Cuántos documentos hay en cada pestaña (conteo exacto de la base). */
  conteos: Record<PestanaCp, number>;
  llegaronHoy: number; enviados: number; aprobados: number;
  envios: Record<string, EstadoEnvioTms>; sinConexion: boolean; folios: Record<string, string>;
  linaje: Record<string, { rol: 'hijo' | 'padre'; indice: number | null; total: number; clave: string | null }>;
  clientes: Array<{ id: string; nombre: string }>;
  /** T-A3-31: solo cuando la flota asigna revisores. */
  asignacion: { asignados: Record<string, string>; revisores: Array<{ id: string; nombre: string }> } | null;
}

/** Los aprobados cuyo ÚLTIMO envío lo rechazó el TMS: van en Fallidas, no en Listas. */
async function rechazadosPorTms(tenantId: string): Promise<DocumentoFila[]> {
  const { documentoIds } = await repo.enviosEnEstado(tenantId, 'rechazado_tms');
  if (documentoIds.length === 0) return [];
  const ultimo = await repo.estadoEnvioPorDocumento(tenantId, documentoIds);
  const ids = documentoIds.filter((id) => ultimo[id] === 'rechazado_tms');
  const filas: DocumentoFila[] = [];
  for (let i = 0; i < ids.length; i += 100) filas.push(...(await repo.listarDocumentos(tenantId, { ids: ids.slice(i, i + 100), estados: ['aprobado'], limite: 100 })).filas);
  return filas;
}

async function leerAsignacion(tenantId: string, ids: string[]): Promise<DocumentosCp['asignacion']> {
  // Es un adorno de la bandeja: si la base aún no tiene la 0790 (o la lectura falla) la bandeja sale como siempre.
  try {
    const [config, asignados, revisores] = await Promise.all([leerConfigSalida(tenantId), repo.revisoresDeDocumentos(tenantId, ids), repo.usuariosRevisores(tenantId)]);
    if (config.destinatarioRevisionUsuario === null && asignados.size === 0) return null;
    return { asignados: Object.fromEntries(asignados), revisores: revisores.map((r) => ({ id: r.id, nombre: r.nombre ?? r.email })) };
  } catch (e) {
    logger.warn('carta_porte_docs.asignacion_no_disponible', { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

export async function leerDocumentosCp(tenantId: string, tab: PestanaCp): Promise<DocumentosCp | null> {
  try {
    const lista = (p: PestanaCp) => repo.listarDocumentos(tenantId, { estados: ESTADOS[p], limite: p === tab ? LIMITE : 1 });
    const [porRevisar, aprobados, fallidos, hoy, enviados, tms, clientes] = await Promise.all([
      lista('por-revisar'), lista('listas'), lista('fallidas'),
      repo.listarDocumentos(tenantId, { desde: inicioDiaMx(hoyMx()), limite: 1 }),
      repo.enviosEnEstado(tenantId, 'enviado', { desde: new Date(Date.now() - DIAS_ENVIADOS * 86_400_000).toISOString(), limite: 1 }),
      rechazadosPorTms(tenantId), repo.listarClientes(tenantId),
    ]);
    const idsTms = new Set(tms.map((d) => d.id));
    const conteos = { 'por-revisar': porRevisar.total, listas: Math.max(0, aprobados.total - idsTms.size), fallidas: fallidos.total + idsTms.size };
    const filas = tab === 'por-revisar' ? porRevisar.filas
      : tab === 'listas' ? aprobados.filas.filter((d) => !idsTms.has(d.id))
        : [...tms, ...fallidos.filas].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    const ids = filas.map((d) => d.id);
    const [envios, folios, linaje, asignacion] = await Promise.all([
      repo.estadoEnvioPorDocumento(tenantId, filas.filter((d) => d.estado === 'aprobado').map((d) => d.id)),
      repo.foliosDeViajes(tenantId, filas.flatMap((d) => (d.viajeId ? [d.viajeId] : []))),
      repo.linajeDeDocumentos(tenantId, ids),
      leerAsignacion(tenantId, ids),
    ]);
    // Solo se consulta al proveedor si hay envíos que rotular.
    const sinConexion = Object.keys(envios).length > 0 ? estadoConexionTms(await salidaDeFlota(tenantId)) === 'por_conectar' : false;
    return {
      filas, total: conteos[tab], conteos, llegaronHoy: hoy.total, enviados: enviados.total, aprobados: aprobados.total, envios, sinConexion, folios, clientes, asignacion,
      linaje: Object.fromEntries([...linaje].map(([id, l]) => [id, { rol: l.rol, indice: l.indice, total: l.total, clave: l.clave }])),
    };
  } catch (e) {
    logger.error('carta_porte_docs.pagina_lectura', { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

export interface AjustesCp { buzon: BuzonVista | null; perfiles: PerfilVista[]; configs: ConfigVista[] }

/** Lo del cajón de ajustes: el buzón de la flota, los formatos que ya lee y las exportaciones declaradas. `null` = no se pudo leer. */
export async function leerAjustesCp(tenantId: string): Promise<AjustesCp | null> {
  try {
    const [buzon, perfiles, configs] = await Promise.all([repo.buzonDeFlota(tenantId), repo.listarPerfiles(tenantId), repo.listarExportConfigs(tenantId)]);
    const versiones = await Promise.all(perfiles.map((p) => repo.listarVersionesPerfil(tenantId, p.id)));
    const dominio = dominioBuzon();
    return {
      buzon: buzon ? { direccion: direccionCp(buzon.token, dominio), activo: buzon.activo, remitentes: buzon.remitentesPermitidos, dominioConfigurado: dominio !== null } : null,
      perfiles: perfiles.map((p, i) => ({ id: p.id, nombre: p.nombre, formato: p.formato, versionActiva: p.versionActiva, mapeos: p.activa.mapeos.length, versiones: versiones[i].map((v) => ({ version: v.version, nota: v.nota, mapeos: v.mapeos })) })),
      configs: configs.map((c) => ({ id: c.id, nombre: c.nombre, formato: c.formato, config: c.config })),
    };
  } catch (e) {
    logger.warn('carta_porte.ajustes_no_leidos', { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** «Mis casos»: lo que le toca a ESTA persona y cómo va su revisión (90 días). La medición es `null` si no se pudo calcular. */
export async function leerMisCasos(tenantId: string, filas: DocumentoFila[], asignados: Record<string, string>, userId: string): Promise<{ casos: CasoRevisor[]; medicion: MedicionRevisor | null; parcial?: { leidos: number; total: number } }> {
  const casos = misCasos(filas, asignados, userId, new Date());
  try {
    const v = await repo.listarDocumentos(tenantId, { desde: new Date(Date.now() - 90 * 86_400_000).toISOString(), estados: ['aprobado'], limite: LIMITE });
    const correcciones = await repo.contarCorreccionesPorDocumento(tenantId, v.filas.map((d) => d.id));
    return { casos, medicion: medicionDeRevisor(v.filas, correcciones, userId), ...(v.filas.length < v.total ? { parcial: { leidos: v.filas.length, total: v.total } } : {}) };
  } catch (e) {
    logger.warn('carta_porte.mis_casos_no_leidos', { error: e instanceof Error ? e.message : String(e) });
    return { casos, medicion: null };
  }
}

/** Viajes salidos sin Carta Porte (T-A3-66). `'no_leido'` = la lectura falló: la vista lo dice, no pinta «sin pendientes». */
export async function leerSinCcp(tenantId: string): Promise<ListadoSinCcp | 'no_leido'> {
  try {
    const ahora = new Date();
    const delTms = await flotaBajoPerfil(tenantId);
    const lectura = await repo.leerSalidasParaSinCcp(tenantId, ahora, { viajesDelTms: delTms });
    const { viajes, conCcp, truncado } = lectura;
    // A3-01/A3-02 (cierre100): bajo el perfil los viajes solo vienen del TMS; sin viajes importados (o con la importación vieja) la
    // pantalla dice «Sin datos del TMS», no «cero pendientes», y muestra cuántos viajes ligaron por folio.
    const sinDatosTms = delTms ? evaluarDatosTms(lectura, ahora) : null;
    const ligadosPorFolio = delTms && viajes.length > 0 ? { ligados: conCcp.size, total: viajes.length } : undefined;
    return { ...listarViajesSinCcp(viajes, conCcp, ahora, undefined, { sinDatosTms, ...(ligadosPorFolio ? { ligadosPorFolio } : {}) }), ...(truncado ? { truncado: true } : {}) };
  } catch (e) {
    logger.warn('carta_porte.sin_ccp_no_leido', { tenantId, error: e instanceof Error ? e.message : String(e) });
    return 'no_leido';
  }
}
