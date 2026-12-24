import type { DocumentoFila, EstadoEnvioTms } from '@/lib/likida/carta_porte_docs/repo';
import type { ViajeCcp } from '@/lib/likida/carta_porte_datos';
import { ROTULO_CANAL, ROTULO_FORMATO } from '@/lib/likida/carta_porte_docs/presentacion';
import { enEsperaDeIa } from '@/lib/likida/carta_porte_docs/espera_ia';
import { fechaHoraMx, numero, pesoArchivo } from '@/lib/formato';
import type { TonoInsignia } from '@/app/ui-proto/piezas';
import type { TAgentes } from '../i18n-agentes';

// Las tres pestañas de Carta Porte unen dos fuentes: los documentos que mandan los clientes y los viajes en curso cuyo borrador arma Likida.
// PURO: aquí se decide en qué pestaña cae cada uno y qué dice su renglón; la página solo lee y la tabla solo pinta.

export const PESTANAS_CP = ['por-revisar', 'listas', 'fallidas'] as const;
export type PestanaCp = (typeof PESTANAS_CP)[number];

/** El filtro «envío» de Listas (los valores de `?envio=` de la bandeja vieja). `sin_envio` = aprobado que todavía no tiene envío al TMS. */
export const FILTROS_ENVIO = ['todos', 'sin_envio', 'en_curso', 'enviado', 'subido_a_mano'] as const;
export type FiltroEnvio = (typeof FILTROS_ENVIO)[number];
const EN_CURSO: ReadonlySet<EstadoEnvioTms> = new Set<EstadoEnvioTms>(['pendiente_prechequeo', 'pendiente_reque', 'listo', 'enviando', 'error_transitorio']);

export function pasaFiltroEnvio(envio: EstadoEnvioTms | undefined, f: FiltroEnvio): boolean {
  if (f === 'todos') return true;
  if (f === 'sin_envio') return !envio;
  if (!envio) return false;
  return f === 'en_curso' ? EN_CURSO.has(envio) : envio === f;
}

/** A dónde lleva una liga vieja de la bandeja (`?envio=`): lo que el TMS rechazó vive en Fallidas; los demás envíos, en Listas. */
export function pestanaDeEnvioViejo(envio: string | undefined): { tab: PestanaCp; envio?: FiltroEnvio } {
  if (envio === 'rechazado_tms') return { tab: 'fallidas' };
  const f = FILTROS_ENVIO.find((x) => x === envio);
  return f && f !== 'todos' ? { tab: 'listas', envio: f } : { tab: 'por-revisar' };
}

/** La flota sin conector no manda nada solo: lo que está «en curso» se rotula «por conectar». */
export function rotuloEnvio(e: EstadoEnvioTms | undefined, sinConexion: boolean, t: TAgentes): string {
  if (!e || e === 'descartado') return t('cpp.envio.sin_envio');
  if (EN_CURSO.has(e)) return sinConexion ? t('cpp.envio.por_conectar') : t('cpp.envio.en_curso');
  return t(`cpp.envio.${e as 'enviado' | 'rechazado_tms' | 'subido_a_mano'}`);
}

/** En qué pestaña cae un viaje: `no` necesita complemento o ya pasa la validación = lista; si falta declarar o completar algo, por revisar. */
export function pestanaDeViaje(v: Pick<ViajeCcp, 'decision' | 'borrador'>): 'por-revisar' | 'listas' {
  if (v.decision.necesita === 'no') return 'listas';
  return v.decision.necesita === 'si' && v.borrador.borrador !== null && v.borrador.fallas.length === 0 ? 'listas' : 'por-revisar';
}

export interface FilaCp {
  clave: string; tipo: 'documento' | 'viaje'; id: string;
  documento: string; cliente: string | null; clienteId: string | null; viaje: string | null;
  estado: string; tono: TonoInsignia; falta: string | null;
  /** Lo que se lee en el cajón, renglón por renglón. */
  pendientes: string[]; detalle: Array<[string, string | null]>;
  /** `leer`/`reintentar` = la lectura del documento se puede pedir desde aquí. */
  lectura: 'leer' | 'reintentar' | null;
  /** Le falta algo a una persona («Revisar») o solo se consulta («Ver»). */
  porRevisar: boolean; buscable: string;
}

/** Los datos del complemento que la validación nombra con su clave técnica, en palabras de la operación. */
const CAMPOS_CCP = ['PesoBrutoTotal', 'NumTotalMercancias', 'Ubicaciones', 'DistanciaRecorrida', 'TotalDistRec', 'PlacaVM', 'AseguraMedAmbiente', 'FiguraTransporte', 'NumLicencia', 'PartesTransporte', 'SubTotal', 'Total', 'Moneda', 'UsoCFDI', 'Receptor.Rfc'] as const;

/** El nombre corto de un dato: sin el paréntesis con la clave del catálogo ni la explicación tras el guion (esas se leen al abrir el viaje). */
export function datoCorto(texto: string): string {
  return texto.split(' — ')[0].replace(/\s+\([^)]*\)/g, '').replace(/(\d+) (rengl)(.)n\(es\)/g, (_, n: string, r: string, o: string) => `${n} ${r}${n === '1' ? `${o}n` : 'ones'}`)
    .replace(/\bc_ClaveProdServCP\b/g, 'de producto').replace(/\s*\bc_\w+/g, '').replace(/[.\s]+$/, '');
}

/** Qué le falta al borrador de un viaje, por nombre y sin repetir. */
export function datosQueFaltan(v: Pick<ViajeCcp, 'borrador'>, t: TAgentes): string[] {
  const nombres = v.borrador.borrador === null ? v.borrador.faltantes.map(datoCorto)
    : v.borrador.fallas.map((f) => { const c = CAMPOS_CCP.find((x) => x === f.campo); return c ? t(`cpp.campo.${c}`) : datoCorto(f.detalle); });
  return [...new Set(nombres)];
}

const TONO_DOC: Record<DocumentoFila['estado'], TonoInsignia> = {
  por_revisar: 'alerta', aprobado: 'ok', rechazado: 'gris', fallido: 'critico', recibido: 'gris', procesando: 'gris', dividido: 'gris',
};

export interface ContextoFilas {
  t: TAgentes; clientes: ReadonlyMap<string, string>; folios: Readonly<Record<string, string>>; envios: Readonly<Record<string, EstadoEnvioTms>>;
  sinConexion: boolean; asignados?: Readonly<Record<string, string>>; revisores?: ReadonlyMap<string, string>;
  linaje?: Readonly<Record<string, { rol: 'hijo' | 'padre'; indice: number | null; total: number; clave: string | null }>>;
}

export function filaDeDocumento(d: DocumentoFila, c: ContextoFilas): FilaCp {
  const { t } = c;
  const envio = d.estado === 'aprobado' ? c.envios[d.id] : undefined;
  const v = d.estado === 'por_revisar' ? d.validacion : null;
  const falta = v
    ? [v.bloqueos > 0 ? t('cpp.f.por_corregir', { n: numero(v.bloqueos) }) : null, v.porConfirmar > 0 ? t('cpp.f.por_confirmar', { n: numero(v.porConfirmar) }) : null].filter((x) => x !== null).join(' · ') || t('cpp.f.lista_para_aprobar')
    : d.estado === 'fallido' ? d.ultimoError ?? t('cpp.f.no_se_pudo_leer')
      : d.estado === 'rechazado' ? d.rechazoMotivo ?? null
        : d.estado === 'aprobado' ? (envio === 'rechazado_tms' ? t('cpp.f.tms_rechazo') : !d.viajeId ? t('cpp.f.sin_viaje') : null)
          : t('cpp.f.en_lectura');
  const lin = c.linaje?.[d.id];
  const cliente = d.clienteId ? c.clientes.get(d.clienteId) ?? null : null;
  const viaje = d.viajeId ? c.folios[d.viajeId] ?? d.viajeId.slice(0, 8) : null;
  const detalle: FilaCp['detalle'] = [
    [t('cpp.col.cliente'), cliente], [t('cpp.col.viaje'), viaje], [t('cpp.d.formato'), ROTULO_FORMATO[d.formato] ?? d.formato],
    [t('cpp.d.canal'), ROTULO_CANAL[d.canal] ?? d.canal], [t('cpp.d.peso'), pesoArchivo(d.bytes)], [t('cpp.d.recibido'), fechaHoraMx(d.createdAt)],
  ];
  if (d.estado === 'aprobado') detalle.push([t('cpp.d.envio'), rotuloEnvio(envio, c.sinConexion, t)]);
  if (lin?.rol === 'hijo') detalle.push([t('cpp.d.embarque'), `${t('cpp.d.embarque_de', { n: numero(lin.indice ?? 0), total: numero(lin.total) })}${lin.clave ? ` · ${lin.clave}` : ''}`]);
  if (c.asignados) detalle.push([t('cpp.d.asignado'), c.asignados[d.id] ? c.revisores?.get(c.asignados[d.id]) ?? t('cpp.d.otra_persona') : t('cpp.d.todos')]);
  return {
    clave: `d-${d.id}`, tipo: 'documento', id: d.id, documento: d.nombreArchivo, cliente, clienteId: d.clienteId, viaje,
    estado: enEsperaDeIa(d) ? t('cpp.e.en_espera') : envio === 'rechazado_tms' ? t('cpp.envio.rechazado_tms') : envio === 'enviado' || envio === 'subido_a_mano' ? rotuloEnvio(envio, c.sinConexion, t) : t(`cpp.e.${d.estado}`),
    tono: enEsperaDeIa(d) ? 'alerta' : envio === 'rechazado_tms' ? 'critico' : TONO_DOC[d.estado], falta,
    pendientes: [
      ...(v?.hallazgos ?? []).filter((h) => h.severidad !== 'aviso').map((h) => h.mensaje),
      ...(d.riesgoInyeccion ? [t('cpp.f.instrucciones')] : []),
      ...(!v && falta && d.estado !== 'recibido' && d.estado !== 'procesando' ? [falta] : []),
    ],
    detalle, lectura: d.estado === 'recibido' ? 'leer' : d.estado === 'fallido' && d.intentos < 5 ? 'reintentar' : null,
    porRevisar: d.estado === 'por_revisar', buscable: [d.nombreArchivo, cliente, viaje].filter(Boolean).join(' '),
  };
}

export function filaDeViaje(v: ViajeCcp, t: TAgentes): FilaCp {
  const ruta = v.origen && v.destino ? `${v.origen} → ${v.destino}` : v.origen ?? v.destino ?? null;
  const datos = datosQueFaltan(v, t);
  const visibles = datos.slice(0, 2).join(', ');
  const lista = pestanaDeViaje(v) === 'listas';
  const falta = lista ? null : v.decision.necesita === 'falta_declarar' ? v.decision.pendientes.map(datoCorto).join(' · ') || t('cpp.v.falta_declarar')
    : datos.length <= 2 ? t('cpp.v.falta_uno', { datos: visibles }) : t('cpp.v.faltan', { datos: visibles, n: numero(datos.length - 2) });
  const folio = v.folio ?? v.viajeId.slice(0, 8);
  return {
    clave: `v-${v.viajeId}`, tipo: 'viaje', id: v.viajeId, documento: t('cpp.v.borrador'), cliente: v.clienteNombre, clienteId: null, viaje: folio,
    estado: v.decision.necesita === 'no' ? t('cpp.v.no_necesita') : lista ? t('cpp.v.lista') : v.decision.necesita === 'falta_declarar' ? t('cpp.v.falta_declarar') : t('cpp.v.incompleta'),
    tono: v.decision.necesita === 'no' ? 'gris' : lista ? 'ok' : 'alerta', falta, pendientes: [], detalle: [], lectura: null, porRevisar: !lista,
    buscable: [folio, ruta, v.clienteNombre].filter(Boolean).join(' '),
  };
}

const norm = (x: string) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Cliente y búsqueda mueven TODO lo que se ve en la tabla. Un viaje no trae el id del cliente: se compara por nombre. */
export function filtrarFilas(filas: readonly FilaCp[], f: { cliente?: { id: string; nombre: string } | null; q?: string }): FilaCp[] {
  const q = norm((f.q ?? '').trim());
  return filas.filter((x) => (!f.cliente || (x.tipo === 'documento' ? x.clienteId === f.cliente.id : x.cliente === f.cliente.nombre)) && (!q || norm(x.buscable).includes(q)));
}
