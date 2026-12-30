import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoAccion, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { rateLimit } from '@/lib/ratelimit';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { leerONull } from '@/lib/observability/leer_o_null';
import { lineasDeTenant } from '@/lib/meta/linea_repo';
import { activarLinea, conectarNumero, lineaDeFlota, plantillasDeLinea, prepararLinea, volverANumeroDeLikida, type ResultadoConexion } from '@/lib/meta/registro_insertado';
import { getT } from '@/lib/i18n/servidor';
import type { TResto } from '@/lib/i18n/resto_tr';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { sufijoTenant } from '../../sufijo';
import { AccionesLinea } from './acciones-linea';
import { ConectarWhatsApp } from './conectar';
import { VistaConectarWhatsApp, type NumeroPantalla } from './vista';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('resto');
  return { title: t('cxwa.titulo') };
}

export const dynamic = 'force-dynamic';
/** Conectar crea en Meta las plantillas que falten: son decenas de llamadas cortas. */
export const maxDuration = 60;

const RUTA = '/dashboard/conexiones/whatsapp';

function mensaje(r: ResultadoConexion, t: TResto): ResultadoAccion {
  if (!r.ok) return { error: t(`cxwa.e.${r.codigo}`) };
  return { ok: r.plantillas.listas === r.plantillas.total ? t('cxwa.ok.listo') : t('cxwa.ok.conectado') };
}

/**
 * Conectar el número de WhatsApp propio de la flota con el registro de Meta. Es del dueño: da permisos sobre su cuenta y cambia de qué número
 * salen los mensajes. Conectar NO lo pone en uso; eso es un botón aparte, con las plantillas ya aprobadas.
 */
export default async function PaginaConectarWhatsApp({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const { t } = await getT('resto');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  const perfil = await perfilDeTenant(tenantId);
  if (!puedeVerRuta(rol, RUTA, perfil)) redirect('/dashboard');
  const administra = puedeAdministrar(rol);

  async function conectar(p: { code: string; phoneNumberId: string | null }): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('resto');
    const s = await resolverTenantAtadoAccion(RUTA, sp, tenantId);
    if (!s) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA) || !puedeAdministrar(s.rol)) return { error: t('cxwa.solo_dueno') };
    if (!(await rateLimit(`wa:conectar:${s.tenantId}`, 10, 10 * 60_000))) return { error: t('cxwa.e.limite') };
    // El argumento llega del navegador: el tipo no lo garantiza.
    const code = typeof p?.code === 'string' ? p.code : '';
    const phoneNumberId = typeof p?.phoneNumberId === 'string' && /^\d{6,32}$/.test(p.phoneNumberId) ? p.phoneNumberId : null;
    const r = await conectarNumero({ tenantId: s.tenantId, code, phoneNumberId });
    if (r.lineaId) {
      await anotarBitacora({ tenantId: s.tenantId, actor: { id: s.userId }, accion: 'whatsapp.numero_conectado', entidad: 'tenant_whatsapp_linea', entidadId: r.lineaId, detalle: { resultado: r.ok ? 'ok' : r.codigo } });
    }
    revalidatePath(RUTA);
    return mensaje(r, t);
  }

  async function operar(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('resto');
    const s = await resolverTenantAtadoAccion(RUTA, sp, tenantId);
    if (!s) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA) || !puedeAdministrar(s.rol)) return { error: t('cxwa.solo_dueno') };
    if (!(await rateLimit(`wa:conectar:${s.tenantId}`, 10, 10 * 60_000))) return { error: t('cxwa.e.limite') };
    const lineaId = String(fd.get('linea') ?? '').slice(0, 64);
    const que = fd.get('que');
    let salida: ResultadoAccion;
    try {
      if (que === 'preparar') {
        const l = await lineaDeFlota(s.tenantId, lineaId);
        salida = mensaje(l ? await prepararLinea(l) : { ok: false, codigo: 'no_encontrada' }, t);
      } else if (que === 'usar') {
        const r = await activarLinea(s.tenantId, lineaId);
        salida = r.ok ? { ok: t('cxwa.ok.usar') } : mensaje(r, t);
      } else if (que === 'dejar') {
        salida = (await volverANumeroDeLikida(s.tenantId, lineaId)) ? { ok: t('cxwa.ok.dejar') } : { error: t('cxwa.e.guardar') };
      } else return { error: t('cxwa.e.guardar') };
    } catch { return { error: t('cxwa.e.guardar') }; }
    if (salida?.ok) {
      await anotarBitacora({ tenantId: s.tenantId, actor: { id: s.userId }, accion: `whatsapp.numero_${que}`, entidad: 'tenant_whatsapp_linea', entidadId: lineaId });
    }
    revalidatePath(RUTA);
    return salida;
  }

  const lineas = await leerONull('dashboard.conexiones.whatsapp.lineas', () => lineasDeTenant(tenantId));
  const numeros: NumeroPantalla[] | null = lineas === null ? null : await Promise.all(lineas.map(async (l) => ({
    id: l.id, numero: l.numeroVisible, nombre: l.etiqueta, estado: l.estado,
    plantillas: l.estado === 'token_vencido' ? null : await plantillasDeLinea(l),
  })));

  return (
    <VistaConectarWhatsApp t={t} numeros={numeros} hrefVolver={`/dashboard/conexiones${sufijoTenant(sp)}`}
      boton={administra ? <ConectarWhatsApp conectar={conectar} otro={(numeros?.length ?? 0) > 0} /> : <p className="muted">{t('cxwa.solo_dueno')}</p>}
      acciones={(n, b) => (administra ? <AccionesLinea lineaId={n.id} accion={operar} {...b} /> : null)} />
  );
}
