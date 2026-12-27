import { revalidatePath } from 'next/cache';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { correoDelUsuario } from '@/lib/likida/jornada/firma';
import { guardarConfigAlerta, leerConfigAlerta } from '@/lib/likida/jornada/alerta_tope_datos';
import { guardarPolitica, leerPolitica } from '@/lib/likida/jornada/repo';
import type { PoliticaFlota } from '@/lib/likida/jornada/riesgo';
import { logger } from '@/lib/logger';
import { getT } from '@/lib/i18n/servidor';
import { Tarjeta } from '@/app/ui-proto/piezas';
import { EstadoError } from '../../piezas';
import { FormaAlertaJornada, FormaUmbralesJornada, type ConfigAlertaForma, type ResultadoUmbrales } from './jornada-forma';

/** La puerta de la acción: la pantalla donde vive la forma. */
const RUTA = '/dashboard/agentes/liquidacion/configuracion';
type Sp = { vista?: string; tenant?: string; rol?: string };

/** Vacío = «no declarado» (`null`), jamás 0: un tope de cero horas marcaría excedido todo. `NaN` = no es un número y se rechaza. */
function umbral(fd: FormData, k: string): number | null {
  const v = fd.get(k);
  const s = typeof v === 'string' ? v.trim() : '';
  return s === '' ? null : Number(s);
}
const entre = (n: number | null, min: number, max: number) => n === null || (Number.isFinite(n) && n >= min && n <= max);

/** Los umbrales de la flota son configuración de la cuenta: solo quien administra. Sesión, rol y perfil se resuelven de nuevo aquí. */
async function ejecutarGuardar(sp: Sp, tenantId: string, fd: FormData): Promise<ResultadoUmbrales> {
  const { t } = await getT('operacion');
  const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeVerRuta(s.rol, '/dashboard/jornada', await perfilDeTenant(s.tenantId))) return { ok: false, error: t('opj.a.rolver') };
  if (!puedeAdministrar(s.rol)) return { ok: false, error: t('opj.a.umbrales') };
  const email = await correoDelUsuario(s.userId);
  if (email === null) return { ok: false, error: t('opj.a.correo') };

  const horasMaxJornada = umbral(fd, 'horasMaxJornada');
  const minutosMinDescanso = umbral(fd, 'minutosMinDescanso');
  const horasMinEntreJornadas = umbral(fd, 'horasMinEntreJornadas');
  if (horasMaxJornada === 0 || !entre(horasMaxJornada, 0, 24) || !entre(minutosMinDescanso, 0, 1440) || !entre(horasMinEntreJornadas, 0, 24)
    || (minutosMinDescanso !== null && !Number.isInteger(minutosMinDescanso))) {
    return { ok: false, error: t('opj.a.rango') };
  }
  const f = fd.get('fundamento');
  const fundamento = (typeof f === 'string' ? f.trim().slice(0, 300) : '') || null;

  const r = await guardarPolitica({ tenantId: s.tenantId, horasMaxJornada, minutosMinDescanso, horasMinEntreJornadas, fundamento, usuarioId: s.userId, usuarioEmail: email });
  if (!r.ok) return { ok: false, error: t('opj.a.noguardo') };
  await anotarBitacora({
    tenantId: s.tenantId, actor: { id: s.userId, email }, accion: 'jornada.politica_declarada', entidad: 'jornada_dia', entidadId: s.tenantId,
    detalle: { horasMaxJornada, minutosMinDescanso, horasMinEntreJornadas },
  }, { evento: 'jornada.bitacora_no_escribio' });
  revalidatePath(RUTA);
  return { ok: true, mensaje: t('opj.a.umbrales.ok') };
}

/** La alerta de tope: quién recibe el aviso y a qué porcentaje. Misma puerta que los umbrales; apagada mientras nadie la encienda. */
async function ejecutarGuardarAlerta(sp: Sp, tenantId: string, fd: FormData): Promise<ResultadoUmbrales> {
  const { t } = await getT('operacion');
  const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeVerRuta(s.rol, '/dashboard/jornada', await perfilDeTenant(s.tenantId))) return { ok: false, error: t('opj.a.rolver') };
  if (!puedeAdministrar(s.rol)) return { ok: false, error: t('opj.al.solo') };
  const email = await correoDelUsuario(s.userId);
  if (email === null) return { ok: false, error: t('opj.a.correo') };

  const texto = (k: string) => { const v = fd.get(k); return typeof v === 'string' ? v.trim() : ''; };
  const activa = fd.get('activa') === 'on';
  const topeHoras = umbral(fd, 'topeHoras');
  const umbralAvisoPct = umbral(fd, 'umbralAvisoPct');
  const umbralCriticoPct = umbral(fd, 'umbralCriticoPct');
  const canalEncargado = texto('canalEncargado');
  const canalOperador = texto('canalOperador');
  const correoEncargado = texto('correoEncargado') || null;
  if (topeHoras !== null && !(topeHoras >= 0.25 && topeHoras <= 12)) return { ok: false, error: t('opj.al.tope.mal') };
  const pct = (n: number | null, min: number, max: number) => n !== null && Number.isInteger(n) && n >= min && n <= max;
  if (!pct(umbralAvisoPct, 1, 98) || !pct(umbralCriticoPct, 2, 99) || Number(umbralAvisoPct) >= Number(umbralCriticoPct)) return { ok: false, error: t('opj.al.pct.mal') };
  if ((canalEncargado === 'correo' || canalEncargado === 'ambos') && correoEncargado === null) return { ok: false, error: t('opj.al.correo.falta') };
  if (activa && canalEncargado === 'ninguno' && canalOperador === 'ninguno') return { ok: false, error: t('opj.al.nadie') };

  const datos = { activa, topeHoras, umbralAvisoPct, umbralCriticoPct, canalEncargado, canalOperador, correoEncargado };
  const motivo = await guardarConfigAlerta(s.tenantId, datos, { id: s.userId, email });
  if (motivo !== null) return { ok: false, error: t('opj.al.noguardo') };
  await anotarBitacora({
    tenantId: s.tenantId, actor: { id: s.userId, email }, accion: 'jornada.alerta_configurada', entidad: 'jornada_dia', entidadId: s.tenantId,
    detalle: { activa, topeHoras, umbralAvisoPct, umbralCriticoPct, canalEncargado, canalOperador },
  }, { evento: 'jornada.bitacora_no_escribio' });
  revalidatePath(RUTA);
  return { ok: true, mensaje: t(activa ? 'opj.al.ok.encendida' : 'opj.al.ok.apagada') };
}

/** Los umbrales de jornada que la flota se fija a sí misma, además de los de la ley. Guardarlos no enciende ningún aviso. */
export async function SeccionUmbralesJornada({ sp, tenantId }: { sp: Sp; tenantId: string }) {
  const { t } = await getT('operacion');
  let politica: PoliticaFlota | null = null;
  let ilegible = false;
  try {
    politica = await leerPolitica(tenantId);
  } catch (e) {
    ilegible = true;
    logger.warn('jornada.umbrales_no_leidos', { tenantId, err: e instanceof Error ? e.message : String(e) });
  }

  async function guardar(_previo: ResultadoUmbrales, fd: FormData): Promise<ResultadoUmbrales> {
    'use server';
    return ejecutarGuardar(sp, tenantId, fd);
  }

  return (
    <Tarjeta id="jornada" clase="liqp-sec" titulo={t('opj.cfg.titulo')}>
      {/* Sin poder leerlos no se ofrece la forma: guardarla vacía borraría los que sí están declarados. */}
      {ilegible ? <EstadoError reintentar>{t('opj.cfg.error')}</EstadoError> : <FormaUmbralesJornada politica={politica} guardar={guardar} />}
    </Tarjeta>
  );
}

/** Quién recibe el aviso cuando una jornada en curso se acerca a su tope. Nace apagada. */
export async function SeccionAlertaJornada({ sp, tenantId }: { sp: Sp; tenantId: string }) {
  const { t } = await getT('operacion');
  let config: ConfigAlertaForma | null = null;
  let ilegible = false;
  try {
    config = await leerConfigAlerta(tenantId);
  } catch (e) {
    ilegible = true;
    logger.warn('jornada.alerta_config_no_leida', { tenantId, err: e instanceof Error ? e.message : String(e) });
  }

  async function guardarAlerta(_previo: ResultadoUmbrales, fd: FormData): Promise<ResultadoUmbrales> {
    'use server';
    return ejecutarGuardarAlerta(sp, tenantId, fd);
  }

  return (
    <Tarjeta id="jornada-alerta" clase="liqp-sec" titulo={t('opj.al.titulo')}>
      {ilegible ? <EstadoError reintentar>{t('opj.al.error')}</EstadoError> : <FormaAlertaJornada config={config} guardar={guardarAlerta} />}
    </Tarjeta>
  );
}
