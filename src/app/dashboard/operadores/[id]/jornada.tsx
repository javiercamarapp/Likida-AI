import { revalidatePath } from 'next/cache';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar, puedeEditarCatalogoOperativo, puedeExportar } from '@/lib/auth/permisos';
import { alcanceDePatio, dentroDelAlcance, exigirDentroDelAlcance, type AlcancePatio } from '@/lib/auth/patio';
import { terminalDeJornada, terminalDeRegistro } from '@/lib/likida/terminales';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { logger } from '@/lib/logger';
import { hoyMx } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import {
  anularAsiento, asegurarDiaJornada, asentarMarca, asientosDeJornada, cerrarDia, diaDeJornada, leerJornadas, leerPolitica, RECHAZOS_DEL_REGISTRO,
} from '@/lib/likida/jornada/repo';
import { NOTA_MINIMA, validarCapturaMarca } from '@/lib/likida/jornada/captura';
import { correoDelUsuario } from '@/lib/likida/jornada/firma';
import { componerJornada, type Asiento, type TipoAsiento } from '@/lib/likida/jornada/modelo';
import { evaluarRiesgoDia, type PoliticaFlota } from '@/lib/likida/jornada/riesgo';
import { evaluarSemanas, ventanaDeSemanas } from '@/lib/likida/jornada/semanas';
import { sufijoTenant } from '../../sufijo';
import type { FilaJornada, ResultadoJornada } from './jornada-formas';
import { VistaJornadaOperador, type PropsVistaJornada } from './jornada-vista';

// ═══════════════════════════════════════════════════════════════════════════
// LA JORNADA DEL OPERADOR, EN SU FICHA (LFT 132 fr. XXXIV, mig. 0241).
//
// La pantalla general `/dashboard/jornada` se retiró y con ella las únicas formas de corregir el registro, que los crons siguen
// derivando. Aquí vuelven, por operador: ver sus días, agregar y anular una marca con motivo, cerrar el día y ver la semana contra el tope.
//
// PERMISOS: ver es el área `operacion`; corregir, `puedeEditarCatalogoOperativo` y, para el jefe con patio, solo los operadores de SU
// patio. El patio lo dice la BASE (por id y flota), nunca el formulario, y cada acción lo vuelve a comprobar: es un POST alcanzable
// sin pasar por la pantalla. Lo que no se puede leer se niega.
//
// Las ayudantes viven a nivel de módulo: una función capturada por una acción inline no se serializa (`server_actions_sin_closures`).
// ═══════════════════════════════════════════════════════════════════════════

const RUTA = '/dashboard/operadores';
/** El registro sigue clasificado con su ruta de siempre (área y perfil de la flota), aunque ya no tenga pantalla propia. */
const REGISTRO = '/dashboard/jornada';
const TIPOS: readonly string[] = ['inicio_jornada', 'fin_jornada', 'inicio_descanso', 'fin_descanso'] satisfies TipoAsiento[];

type Sp = { tenant?: string; vista?: string; rol?: string };
type Rechazo = { ok: false; error: string };
type Permiso = { ok: true; tenantId: string; alcance: AlcancePatio; firma: { id: string; email: string } };
type Ref = { jornadaId: string } | { asientoId: string } | { operadorId: string };

/** ¿Este rol, en esta flota, ve el registro de jornada? Con el perfil de cinco agentes está en stand-by y no se pinta ni se opera. */
export async function veJornada(tenantId: string, rol: string): Promise<boolean> {
  return puedeVerRuta(rol, REGISTRO, await perfilDeTenant(tenantId));
}

const campo = (fd: FormData, k: string): string => {
  const v = fd.get(k);
  return typeof v === 'string' ? v.trim() : '';
};

/** Las puertas, otra vez, dentro de la acción: sesión, rol, patio y firma. */
async function puerta(sp: Sp, tenantId: string): Promise<Permiso | Rechazo> {
  const { t } = await getT('operacion');
  const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeVerRuta(s.rol, RUTA) || !(await veJornada(s.tenantId, s.rol))) return { ok: false, error: t('opj.a.rolver') };
  if (!puedeEditarCatalogoOperativo(s.rol)) return { ok: false, error: t('opj.a.corregir') };
  const alcance = await alcanceDePatio(s.tenantId, s.userId, s.rol);
  if (!alcance) return { ok: false, error: t('opj.a.patio') };
  // Una corrección sin firma no vale como anotación (los CHECK de la 0241 la exigen): sin correo no se escribe.
  const email = await correoDelUsuario(s.userId);
  if (email === null) return { ok: false, error: t('opj.a.correo') };
  return { ok: true, tenantId: s.tenantId, alcance, firma: { id: s.userId, email } };
}

/** ¿Lo que se va a tocar es de esta flota y del patio de quien corrige? Devuelve la jornada REAL leída de la base. */
async function comprobarAlcance(p: Permiso, ref: Ref): Promise<{ ok: true; jornadaId: string | null } | Rechazo> {
  const { t, idioma } = await getT('operacion');
  try {
    const r = 'operadorId' in ref
      ? { ...(await terminalDeRegistro('operador', p.tenantId, ref.operadorId)), jornadaId: null }
      : await terminalDeJornada(p.tenantId, ref);
    if (!r.encontrado) return { ok: false, error: t('opj.a.noexiste') };
    exigirDentroDelAlcance(p.alcance, r.terminalId);
    return { ok: true, jornadaId: r.jornadaId };
  } catch (e) {
    return { ok: false, error: mensajeParaPantalla(e, 'comprobar el patio', idioma) };
  }
}

async function anotar(p: Permiso, accion: string, entidadId: string, detalle?: Record<string, string | null>): Promise<void> {
  await anotarBitacora({
    tenantId: p.tenantId, actor: p.firma, accion, entidad: 'jornada_dia', entidadId, ...(detalle ? { detalle } : {}),
  }, { evento: 'jornada.bitacora_no_escribio' });
}

async function ejecutarAnular(sp: Sp, tenantId: string, operadorId: string, fd: FormData): Promise<ResultadoJornada> {
  const { t } = await getT('operacion');
  const p = await puerta(sp, tenantId);
  if (!p.ok) return p;
  const asientoId = campo(fd, 'asientoId');
  const a = await comprobarAlcance(p, { asientoId });
  if (!a.ok) return a;
  const motivo = campo(fd, 'motivo');
  if (motivo.length < NOTA_MINIMA) return { ok: false, error: t('opj.a.motivo') };
  const r = await anularAsiento({ tenantId: p.tenantId, asientoId, motivo, usuarioId: p.firma.id, usuarioEmail: p.firma.email });
  if (!r.ok) return { ok: false, error: RECHAZOS_DEL_REGISTRO.has(r.error) ? r.error : t('opj.a.noguardo') };
  await anotar(p, 'jornada.marca_anulada', a.jornadaId ?? asientoId, { asiento: asientoId, motivo });
  revalidatePath(`${RUTA}/${operadorId}`);
  return { ok: true, mensaje: t('opj.a.anulada') };
}

async function ejecutarCapturar(sp: Sp, tenantId: string, operadorId: string, fd: FormData): Promise<ResultadoJornada> {
  const { t } = await getT('operacion');
  const p = await puerta(sp, tenantId);
  if (!p.ok) return p;
  const pedida = campo(fd, 'jornadaId');
  const a = await comprobarAlcance(p, pedida ? { jornadaId: pedida } : { operadorId });
  if (!a.ok) return a;
  const tipo = campo(fd, 'tipo');
  if (!TIPOS.includes(tipo)) return { ok: false, error: t('opj.a.tipo') };

  // El día y las marcas salen de la base. Sin expediente pedido, el día es el de la fecha escrita y se abre al final, ya validada la
  // marca: un rechazo no puede dejar un expediente vacío.
  const cuando = campo(fd, 'momento');
  const corrigeA = campo(fd, 'corrigeA') || null;
  const dia = pedida ? await diaDeJornada(p.tenantId, pedida) : cuando.slice(0, 10);
  const asientos: Asiento[] | null = pedida && corrigeA ? await asientosDeJornada(p.tenantId, pedida) : [];
  if (dia === null || asientos === null) return { ok: false, error: t('opj.a.noleyo') };
  const v = validarCapturaMarca({ cuando, dia, nota: campo(fd, 'nota'), corrigeA, asientos });
  if (!v.ok) return v;
  if (v.momento.getTime() > Date.now()) return { ok: false, error: t('opj.a.futuro') };

  let jornadaId = pedida;
  if (!jornadaId) {
    const exp = await asegurarDiaJornada(p.tenantId, operadorId, dia);
    if ('error' in exp) return { ok: false, error: t('opj.a.noguardo') };
    jornadaId = exp.id;
  }
  const r = await asentarMarca({
    jornadaId, tenantId: p.tenantId, tipo: tipo as TipoAsiento, momento: v.momento, procedencia: 'capturado_contralor',
    registradoPor: p.firma.id, registradoPorEmail: p.firma.email, nota: v.nota, corrigeA: v.corrigeA,
  });
  if (r !== 'asentado') return { ok: false, error: r === 'ya_estaba' ? t('opj.a.duplicada') : t('opj.a.noguardo') };
  await anotar(p, 'jornada.marca_capturada', jornadaId, { tipo, corrige_a: v.corrigeA });
  revalidatePath(`${RUTA}/${operadorId}`);
  return { ok: true, mensaje: t('opj.a.capturada') };
}

async function ejecutarCerrar(sp: Sp, tenantId: string, operadorId: string, fd: FormData): Promise<ResultadoJornada> {
  const { t } = await getT('operacion');
  const p = await puerta(sp, tenantId);
  if (!p.ok) return p;
  const jornadaId = campo(fd, 'jornadaId');
  const a = await comprobarAlcance(p, { jornadaId });
  if (!a.ok) return a;
  const r = await cerrarDia({ tenantId: p.tenantId, jornadaId, usuarioId: p.firma.id, usuarioEmail: p.firma.email });
  if (!r.ok) return { ok: false, error: RECHAZOS_DEL_REGISTRO.has(r.error) ? r.error : t('opj.a.noguardo') };
  await anotar(p, 'jornada.dia_cerrado', jornadaId);
  revalidatePath(`${RUTA}/${operadorId}`);
  return { ok: true, mensaje: t('opj.a.cerrado') };
}

/** La lectura de la ventana. `null` = la base no contestó. El cálculo va FUERA del `try`: un error del motor no se disfraza de base caída. */
async function leerVentana(tenantId: string, operadorId: string, desde: string, hasta: string): Promise<PropsVistaJornada['lectura']> {
  let leido: Awaited<ReturnType<typeof leerJornadas>>;
  let politica: PoliticaFlota | null;
  try {
    [leido, politica] = await Promise.all([leerJornadas(tenantId, desde, hasta, operadorId), leerPolitica(tenantId)]);
  } catch (e) {
    logger.warn('jornada.ficha_no_leida', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
  const filas: FilaJornada[] = leido.dias.map((d) => {
    const jornada = componerJornada(d.asientos);
    return {
      jornadaId: d.id, dia: d.dia, estado: d.estado, cerradoPorEmail: d.cerradoPorEmail, conformeOperadorEn: d.conformeOperadorEn,
      jornada, riesgo: evaluarRiesgoDia(jornada, politica),
    };
  }).sort((x, y) => y.dia.localeCompare(x.dia));
  // Sobre una lectura recortada no se concluye ninguna semana: los días que faltan podrían ser justo los que rebasan.
  const semanas = leido.truncada ? null
    : evaluarSemanas(filas.map((f) => ({ operadorId, operadorNombre: '', dia: f.dia, jornada: f.jornada })), politica, desde, hasta).reverse();
  return { filas, semanas, truncada: leido.truncada, politica };
}

export async function SeccionJornada({ sp, tenantId, rol, userId, operadorId, hasta }: {
  sp: Sp; tenantId: string; rol: string; userId: string;
  /** Ya comprobado por la ficha: existe en esta flota. */
  operadorId: string;
  /** `?jh=`: el último día de la ventana. */
  hasta?: string;
}) {
  const ventana = ventanaDeSemanas(hasta, hoyMx());
  const [tr, vis, lectura, alcance] = await Promise.all([
    getT('operacion'), getT('vis_operacion'), leerVentana(tenantId, operadorId, ventana.desde, ventana.hasta), alcanceDePatio(tenantId, userId, rol),
  ]);
  // Solo decide qué se pinta; cada acción lo vuelve a comprobar. Patio ilegible = no se ofrece corregir.
  let editable = alcance?.tipo === 'flota';
  if (alcance?.tipo === 'patio') {
    try {
      const r = await terminalDeRegistro('operador', tenantId, operadorId);
      editable = r.encontrado && dentroDelAlcance(alcance, r.terminalId);
    } catch (e) {
      logger.warn('jornada.ficha_patio_no_leido', { tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }

  async function anular(_previo: ResultadoJornada, fd: FormData): Promise<ResultadoJornada> {
    'use server';
    return ejecutarAnular(sp, tenantId, operadorId, fd);
  }
  async function capturar(_previo: ResultadoJornada, fd: FormData): Promise<ResultadoJornada> {
    'use server';
    return ejecutarCapturar(sp, tenantId, operadorId, fd);
  }
  async function cerrar(_previo: ResultadoJornada, fd: FormData): Promise<ResultadoJornada> {
    'use server';
    return ejecutarCerrar(sp, tenantId, operadorId, fd);
  }

  const sufijo = sufijoTenant(sp);
  const con = (extra: Record<string, string>) => `${sufijo}${sufijo ? '&' : '?'}${new URLSearchParams(extra).toString()}`;
  return (
    <VistaJornadaOperador
      tr={tr} vis={vis} lectura={lectura} ventana={ventana} acciones={editable ? { anular, capturar, cerrar } : null}
      otroPatio={alcance?.tipo === 'patio' && !editable}
      hrefVentana={(h) => `${con({ jh: h })}#jornada`}
      hrefCsv={puedeExportar(rol) ? `/api/export/jornada${con({ desde: ventana.desde, hasta: ventana.hasta, operador: operadorId })}` : null}
      hrefPolitica={puedeAdministrar(rol) ? `/dashboard/agentes/liquidacion/configuracion${sufijo}#jornada` : null}
    />
  );
}
