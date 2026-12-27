// ═══════════════════════════════════════════════════════════════════════════
// EL PUERTO REAL DE LOS AVISOS DE VIAJE (CT-A345-03): lo que `/api/cron/vigia` le da a `pasadaAvisos`.
//
// Todo sale de NUESTRA base: el programa de despacho ya cargado, el catálogo de unidades y cajas, lo capturado a mano y los viajes
// abiertos (incluidos los que el conector del TMS ya importó). Aquí no se llama a ningún sistema externo; lo único que sale es el
// WhatsApp de la entrega, y solo con las dos llaves de `llaves.ts`.
//
//   · Solo entran las flotas con la llave 1 (armar), el Vigía encendido y fuera de «Próximamente». Una flota que no se puede leer se
//     salta y se reporta; las demás siguen.
//   · Un aviso que se aprobó solo exige la llave 2 (enviar) DOS veces: al listarlo y al reclamarlo. Apagarla lo detiene.
//   · Nunca se reenvía a ciegas: si un envío quedó a medias (arriendo vencido), el aviso pasa a «no se pudo enviar» para que lo
//     revise una persona.
//   · Un aviso cuya cita ya pasó se descarta; uno cuya fila cambió se queda quieto hasta que la revisión de cambios lo resuelva.
//
// Disciplina de la casa: toda consulta lleva `tenant_id`, pasa por `acotada`, y un error de la base LANZA. Sin contenido en logs.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { moduloEnStandBy, perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { TZ_MX } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { acotada } from '../../presupuesto';
import type { ContextoAvisosFlota, PuertoAvisosCron } from '../puertos';
import { aContacto, COLS_CONTACTO, crearRepoVigia } from '../repo';
import type { Contacto } from '../tipos';
import { paraEntrega, aAviso, COLS_AVISO_BANDEJA, crearDepsCopia } from './bandeja';
import { crearRepoCambios, MOTIVO_VENCIDO, MOTIVOS_DE_LA_PASADA } from './cambios';
import type { AvisoParaEntrega, DepsEntrega } from './entrega';
import type { AliasCliente, CampoAlias } from './equivalencias';
import { evaluarTiempo, fechaLocal, zonaValida } from './generar';
import { flotasConArmado, leerLlaves } from './llaves';
import { crearAutonomoPermitido, type ContextoAutonomia, type ResultadoConfirmacion } from './politica';
import { politicaDeReglas, type PoliticaPrivacidad, type ReglaPolitica } from './privacidad';
import { AvisoSinMigrar, crearRepoAviso, type ConfigAviso } from './repo';
import { elegirContacto, type CajaDelCatalogo, type DatoViajeManual, type DepsResolver, type OperadorDato, type UnidadCatalogo } from './resolver';

type Fila = Record<string, unknown>;
type Respuesta = { data: unknown; error: { message: string; code?: string } | null };

const SIN_TABLA = new Set(['42P01', 'PGRST205']);
const ESTATUS_EN_CURSO = ['abierto', 'en_cuadre'];
const PAGINA_POLITICA = 1_000;
const MAX_PAGINAS_POLITICA = 10;
/** Cuántos avisos del cliente se miran para saber si ya ganó el envío sin revisión. */
const TOPE_HISTORIAL = 200;
/** Defecto de `autonomo_min_confirmaciones` (0797). */
const MIN_CONFIRMACIONES = 5;
export const ERROR_INTERRUMPIDO = 'El envío se interrumpió y no se sabe si salió: confírmalo con el cliente.';

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const mayus = (v: unknown): string => (typeof v === 'string' ? v.trim().toUpperCase() : '');
const variantes = (v: string): string[] => [...new Set([v, v.trim(), v.trim().toUpperCase(), v.trim().toLowerCase()])];

function filas(op: string, r: Respuesta): Fila[] {
  if (r.error) throw new Error(`aviso.puerto.${op}: ${r.error.message}`);
  return Array.isArray(r.data) ? (r.data as Fila[]) : r.data ? [r.data as Fila] : [];
}
/** Igual, pero una tabla que aún no existe no aporta dato (0796/1047 sin aplicar). */
function filasOpcionales(op: string, r: Respuesta): Fila[] {
  return r.error?.code && SIN_TABLA.has(r.error.code) ? [] : filas(op, r);
}

/** Una consulta por clave y por pasada: muchas filas del programa comparten cliente, unidad y caja. Un fallo no se recuerda. */
function conMemoria<T>(leer: (clave: string) => Promise<T>): (clave: string) => Promise<T> {
  const memo = new Map<string, Promise<T>>();
  return (clave) => {
    let p = memo.get(clave);
    if (!p) {
      p = leer(clave);
      memo.set(clave, p);
      p.catch(() => memo.delete(clave));
    }
    return p;
  };
}

function aOperador(tenantId: string, f: Fila): OperadorDato {
  return { tenantId, nombre: str(f.nombre), licencia: str(f.licencia), licenciaVence: str(f.licencia_vence), telefono: str(f.telefono) };
}

/** Los accesos del resolver sobre la base, de UNA flota. */
export function crearResolverReal(tenantId: string): DepsResolver & { contacto(clienteId: string): Promise<Contacto | null> } {
  const db = () => supabaseAdmin();

  const alias = conMemoria(async (clave) => {
    const [campo, texto] = JSON.parse(clave) as [CampoAlias, string];
    const fs = filasOpcionales('alias', await acotada(db().from('vigia_cliente_alias')
      .select('cliente_id, campo, texto_normalizado').eq('tenant_id', tenantId).eq('campo', campo).eq('texto_normalizado', texto).order('id').limit(5), 'aviso.puerto.alias'));
    return fs.map((f): AliasCliente => ({ tenantId, clienteId: String(f.cliente_id), campo, textoNormalizado: String(f.texto_normalizado) }));
  });
  const contactosDeCliente = conMemoria(async (clienteId) => filas('contactos', await acotada(db().from('vigia_contacto')
    .select(COLS_CONTACTO).eq('tenant_id', tenantId).eq('cliente_id', clienteId).eq('estado', 'activo').order('id').limit(100), 'aviso.puerto.contactos')).map(aContacto));
  const unidadesPorNumero = conMemoria(async (numero) => filas('unidad', await acotada(db().from('unidad')
    .select('id, numero_economico, placas').eq('tenant_id', tenantId).eq('activo', true).in('numero_economico', variantes(numero)).order('id').limit(5), 'aviso.puerto.unidad'))
    .map((f): UnidadCatalogo => ({ tenantId, id: String(f.id), numero: String(f.numero_economico), placas: str(f.placas) })));
  const cajaPorNumero = conMemoria(async (numero): Promise<CajaDelCatalogo | null> => {
    const f = filasOpcionales('caja', await acotada(db().from('vigia_caja')
      .select('numero, placas, estado').eq('tenant_id', tenantId).in('numero', variantes(numero)).order('id').limit(5), 'aviso.puerto.caja'))
      .find((c) => mayus(c.numero) === mayus(numero));
    return f ? { tenantId, numero: String(f.numero), placas: str(f.placas), estado: str(f.estado) } : null;
  });
  const operadorPorId = conMemoria(async (id): Promise<OperadorDato | null> => {
    const [f] = filas('operador', await acotada(db().from('operador')
      .select('nombre, telefono, licencia, licencia_vence').eq('tenant_id', tenantId).eq('id', id).maybeSingle(), 'aviso.puerto.operador'));
    return f ? aOperador(tenantId, f) : null;
  });
  const operadorDelViaje = conMemoria(async (clave): Promise<OperadorDato | null> => {
    const [unidadId, fecha] = JSON.parse(clave) as [string, string];
    const viajes = filas('viaje', await acotada(db().from('viaje')
      .select('operador_id').eq('tenant_id', tenantId).eq('unidad_id', unidadId).eq('fecha_inicio', fecha).in('estatus', ESTATUS_EN_CURSO)
      .is('regreso_en', null).is('rechazado_en', null).order('id').limit(10), 'aviso.puerto.viaje'));
    // Dos operadores para la misma unidad el mismo día (o un viaje sin operador): no se adivina cuál lleva este servicio.
    const ids = new Set(viajes.map((v) => str(v.operador_id)));
    const [id] = [...ids];
    if (ids.size !== 1 || !id) return null;
    const o = await operadorPorId(id);
    return o ? { ...o, servicio: { fecha, reque: null } } : null;
  });

  return {
    tenantId,
    aliasDe: (texto, campo) => alias(JSON.stringify([campo, texto])),
    contactosDeCliente,
    unidadesPorNumero,
    cajaPorNumero,
    operadorPorId,
    operadorDeUnidad: async (unidadId, fecha) => (fecha ? operadorDelViaje(JSON.stringify([unidadId, fecha])) : null),
    async datoManual(filaId): Promise<DatoViajeManual | null> {
      const [f] = filasOpcionales('manual', await acotada(db().from('vigia_dato_viaje_manual')
        .select('operador_id, operador_nombre, licencia, licencia_vence, telefono, placas_unidad, placas_caja, estado_caja')
        .eq('tenant_id', tenantId).eq('fila_id', filaId).maybeSingle(), 'aviso.puerto.manual'));
      return f ? {
        tenantId, filaId, operadorId: str(f.operador_id), operadorNombre: str(f.operador_nombre), licencia: str(f.licencia),
        licenciaVence: str(f.licencia_vence), telefono: str(f.telefono), placasUnidad: str(f.placas_unidad),
        placasCaja: str(f.placas_caja), estadoCaja: str(f.estado_caja),
      } : null;
    },
    contacto: async (clienteId) => elegirContacto(await contactosDeCliente(clienteId), tenantId, clienteId),
  };
}

/** Lo que la flota decidió dar o no dar de cada viaje. Se lee COMPLETO o lanza: una regla de «no dar» perdida sería una fuga. */
export async function leerPolitica(tenantId: string): Promise<PoliticaPrivacidad | null> {
  const reglas: ReglaPolitica[] = [];
  for (let p = 0; p < MAX_PAGINAS_POLITICA; p++) {
    const fs = filasOpcionales('politica', await acotada(supabaseAdmin().from('vigia_politica_datos')
      .select('cliente_id, campo, visible, updated_by, created_at').eq('tenant_id', tenantId).order('id')
      .range(p * PAGINA_POLITICA, (p + 1) * PAGINA_POLITICA - 1), 'aviso.puerto.politica'));
    reglas.push(...fs.map((f) => ({
      clienteId: str(f.cliente_id), campo: String(f.campo), visible: f.visible === true, por: str(f.updated_by), cuando: str(f.created_at),
    })));
    if (fs.length < PAGINA_POLITICA) return reglas.length > 0 ? politicaDeReglas(reglas) : null;
  }
  throw new Error('aviso.puerto.politica: demasiadas reglas para leerlas completas');
}

/** Qué dice un aviso ya resuelto sobre si las personas están de acuerdo con lo que se arma. `null` = no dice nada. PURA. */
export function resultadoDeAviso(a: { estado: string; aprobadoPor: string | null; motivo: string | null; datos: unknown }): ResultadoConfirmacion | null {
  const datos = (typeof a.datos === 'object' && a.datos !== null ? a.datos : {}) as Fila;
  if (a.estado === 'fallido') return 'fallido';
  if (datos.editado_por_persona === true) return 'editado';
  // Lo que descartó la propia pasada (cancelación, valor que volvió, cita vencida) no es una corrección de nadie.
  if (a.estado === 'descartado') return a.motivo !== null && MOTIVOS_DE_LA_PASADA.has(a.motivo) ? null : 'editado';
  return a.estado === 'enviado' && a.aprobadoPor !== null ? 'confirmado_sin_editar' : null;
}

/** ¿Este cliente ya ganó el envío sin revisión? Solo con la llave 2, por WhatsApp directo, y nunca bajo el perfil restringido. */
function crearAutonomia(tenantId: string, leerConfig: () => Promise<ConfigAviso | null>, ahora: () => Date) {
  const historialDe = conMemoria(async (clienteId): Promise<ResultadoConfirmacion[]> => filas('historial', await acotada(supabaseAdmin().from('vigia_aviso')
    .select('estado, aprobado_por, motivo, datos').eq('tenant_id', tenantId).eq('cliente_id', clienteId).eq('canal', 'cliente_1a1')
    .in('estado', ['enviado', 'fallido', 'descartado']).order('creado_en', { ascending: false }).order('id').limit(TOPE_HISTORIAL), 'aviso.puerto.historial'))
    .map((f) => resultadoDeAviso({ estado: String(f.estado), aprobadoPor: str(f.aprobado_por), motivo: str(f.motivo), datos: f.datos }))
    .filter((x): x is ResultadoConfirmacion => x !== null).reverse());
  return async (t: string, ctx?: ContextoAutonomia): Promise<boolean> => {
    if (t !== tenantId) return false;
    const c = await leerConfig();
    if (!c?.enviarDesde || c.canalDefault !== 'cliente_1a1' || (await perfilDeTenant(tenantId)) === 'cinco_agentes') return false;
    return crearAutonomoPermitido({
      config: { modo: c.modo, habilitado: c.habilitado, autonomoMinConfirmaciones: c.autonomoMinConfirmaciones ?? MIN_CONFIRMACIONES },
      // Sin `autonomoDesde`: un reenvío por cambio de operador siempre lo confirma una persona.
      cliente: async (_t, clienteId) => ({ cliente: {}, historial: await historialDe(clienteId) }),
      ahora,
    })(t, ctx);
  };
}

/** ¿El aviso sigue diciendo lo mismo que el programa? */
function mismaCajaYUnidad(a: AvisoParaEntrega, f: { caja: string | null; unidad: string | null }): boolean {
  const v = (typeof a.datos.valores === 'object' && a.datos.valores !== null ? a.datos.valores : {}) as Fila;
  return (!v.caja || mayus(v.caja) === mayus(f.caja)) && (!v.unidad || mayus(v.unidad) === mayus(f.unidad));
}

export interface OpcionesPuerto {
  /** `true` = ya no queda tiempo para otra unidad de trabajo en esta corrida. */
  sinTiempo?: () => boolean;
  ahora?: () => Date;
}

function crearFlota(tenantId: string, o: Required<OpcionesPuerto>): ContextoAvisosFlota {
  const repo = crearRepoAviso();
  const cambios = crearRepoCambios();
  const vigia = crearRepoVigia();
  const resolver = crearResolverReal(tenantId);
  const base = crearDepsCopia(tenantId, false, TZ_MX);
  /** Los que se aprobaron solos: al reclamarlos se vuelve a mirar la llave 2. */
  const autoaprobados = new Set<string>();

  const entrega: DepsEntrega = {
    tenantId,
    ahora: o.ahora,
    async contexto() {
      const [c, v, nombreFlota] = await Promise.all([repo.leerConfig(tenantId), vigia.config(tenantId), vigia.nombreFlota(tenantId)]);
      return {
        agenteHabilitado: v?.habilitado === true, avisoHabilitado: c?.habilitado === true, nombreFlota,
        ventanaEnvio: c?.ventanaEnvio, zona: c?.zona ?? TZ_MX, telefonoEjecutivo: null, urlBandeja: null,
      };
    },
    async reclamar(avisoId) {
      if (autoaprobados.has(avisoId) && !(await leerLlaves(tenantId)).enviarDesde) return null;
      return base.reclamar(avisoId);
    },
    cerrar: base.cerrar,
    // Sin la memoria de la pasada: entre armar y enviar pasan minutos, y quien se dio de baja en medio ya no recibe nada.
    contactoDeCliente: (clienteId) => crearResolverReal(tenantId).contacto(clienteId),
  };

  return {
    tenantId,
    generar: {
      repo, resolver, cargarPolitica: () => leerPolitica(tenantId), sinTiempo: o.sinTiempo,
      autonomoPermitido: crearAutonomia(tenantId, () => repo.leerConfig(tenantId), o.ahora),
    },
    cambios,
    entrega,
    async aprobados(limite) {
      const ahora = o.ahora();
      const config = await repo.leerConfig(tenantId);
      if (!config?.habilitado || !config.armarDesde) return [];
      const db = supabaseAdmin();

      const rotos = filas('interrumpidos', await acotada(db.from('vigia_aviso')
        .update({ estado: 'fallido', error: ERROR_INTERRUMPIDO }).eq('tenant_id', tenantId).eq('estado', 'aprobado').eq('canal', 'cliente_1a1')
        .lt('reclamo_expira_en', ahora.toISOString()).select('id'), 'aviso.puerto.interrumpidos'));
      if (rotos.length > 0) logger.warn('vigia.aviso.envio_interrumpido', { tenant: tenantId, avisos: rotos.length });

      let q = db.from('vigia_aviso').select(COLS_AVISO_BANDEJA).eq('tenant_id', tenantId).eq('estado', 'aprobado').eq('canal', 'cliente_1a1')
        .is('reclamo_token', null).eq('intentos', 0).gte('creado_en', config.armarDesde);
      // Sin la llave 2 solo sale lo que aprobó una persona.
      q = config.enviarDesde ? q.or(`aprobado_por.not.is.null,creado_en.gte."${config.enviarDesde}"`) : q.not('aprobado_por', 'is', null);
      const avisos = filas('aprobados', await acotada(q.order('creado_en').order('id').limit(limite), 'aviso.puerto.aprobados')).map(aAviso);
      if (avisos.length === 0) return [];

      const programa = new Map((await cambios.filasPorIds(tenantId, [...new Set(avisos.map((a) => a.filaId))])).map((f) => [f.id, f]));
      const hoy = fechaLocal(ahora, zonaValida(config.zona) ? config.zona : TZ_MX);
      const listos: AvisoParaEntrega[] = [];
      for (const a of avisos) {
        const f = programa.get(a.filaId);
        if (f && (f.fecha < hoy || evaluarTiempo(f.citaEn, null, ahora) === 'cita_pasada')) {
          await cambios.cambiarEstado(tenantId, a.id, 'aprobado', 'descartado', MOTIVO_VENCIDO);
          continue;
        }
        const e = paraEntrega(tenantId, a);
        // Cancelado o cambiado: no sale como está; la revisión de cambios lo cierra o arma la versión nueva.
        if (!f || !f.visible || f.tipo === 'CANCELACIONES' || !mismaCajaYUnidad(e, f)) continue;
        if (!a.aprobadoPor) autoaprobados.add(a.id);
        listos.push(e);
      }
      return listos;
    },
  };
}

/** No toca la base al construirse. */
export function crearPuertoAvisosCron(opciones: OpcionesPuerto = {}): PuertoAvisosCron {
  const o: Required<OpcionesPuerto> = { sinTiempo: opciones.sinTiempo ?? (() => false), ahora: opciones.ahora ?? (() => new Date()) };
  let conError = false;
  return {
    huboError: () => conError,
    async flotas(limite) {
      conError = false;
      const ids = await flotasConArmado(limite);
      // Cada pasada empieza por otra flota: si el tiempo no alcanza, no es siempre la misma la que se queda sin turno.
      const giro = ids.length > 0 ? Math.floor(o.ahora().getTime() / 300_000) % ids.length : 0;
      const out: ContextoAvisosFlota[] = [];
      for (const tenantId of [...ids.slice(giro), ...ids.slice(0, giro)]) {
        if (o.sinTiempo()) break;
        try {
          if (await moduloEnStandBy(tenantId, 'vigia')) continue;
          const [v, c] = await Promise.all([crearRepoVigia().config(tenantId), crearRepoAviso().leerConfig(tenantId)]);
          if (v?.habilitado === true && c?.habilitado === true) out.push(crearFlota(tenantId, o));
        } catch (e) {
          if (e instanceof AvisoSinMigrar) continue;
          conError = true;
          logger.error('vigia.aviso.flota_ilegible', { tenant: tenantId, codigo: codigoDeError(e) });
        }
      }
      return out;
    },
  };
}
