import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { type Tr } from '@/lib/i18n/dinero_tr';
import { revalidatePath } from 'next/cache';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { rateLimit } from '@/lib/ratelimit';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { generarTokenCp } from '@/lib/likida/carta_porte_docs/correo_entrante';
import { validarConfigExport } from '@/lib/likida/carta_porte_docs/exportacion';
import * as repo from '@/lib/likida/carta_porte_docs/repo';
import { procesarDocumento, recibirDocumento } from '@/lib/likida/carta_porte_docs/servicio';
import type { AccionDoc, ResultadoAccion } from '../../carta-porte/documentos/forma_accion';

/** La puerta sigue siendo la de la bandeja de documentos (la ruta vieja redirige, su área no cambió); lo que se refresca es la pantalla. */
const RUTA = '/dashboard/carta-porte/documentos';
const PANTALLA = '/dashboard/agentes/carta-porte';
/** Las server actions de Next aceptan hasta 10 MB de cuerpo (next.config.ts): 9 MB deja lugar al multipart. */
const MAX_BYTES_SUBIDA = 9 * 1024 * 1024;
/** Lo que se le dice a quien subió un archivo que traía varios embarques. */
const mensajeDeDivision = (tr: Tr, n: number): string =>
  tr('cartaPorte.documentos.page.divisionEmbarques', { n });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AccionesDocumentos = Record<'subir' | 'procesar' | 'activarBuzon' | 'guardarRemitentes' | 'guardarExport' | 'borrarExport' | 'volverVersion', AccionDoc | null>;

/**
 * La sesión y el área, DE NUEVO, dentro de cada acción. A nivel de módulo a propósito: una función declarada en el
 * cuerpo del componente y usada dentro de un `'use server'` se captura por closure y Next no puede serializarla.
 */
async function sesionDeAccion(
  tr: Tr, sp: { tenant?: string; rol?: string; vista?: string }, tenantId: string, opts: { configuracion?: boolean } = {},
): Promise<{ tenantId: string; userId: string } | { error: string }> {
  // MX-002: la flota que se pintó es la que escribe.
  const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeVerRuta(s.rol, RUTA)) return { error: tr('cartaPorte.documentos.page.tuRolNoPuede') };
  // A37-S16-03: la configuración (buzón, remitentes, formatos de exportación, versión del perfil que lee los documentos de cada
  // cliente) es del dueño de la cuenta, no de quien solo ve la ruta (el encargado). Mismo criterio que /dashboard/arco.
  if (opts.configuracion && !puedeAdministrar(s.rol)) return { error: tr('cartaPorte.documentos.page.configurarLosDocumentosDe') };
  return { tenantId: s.tenantId, userId: s.userId };
}

/**
 * Las acciones de los documentos, atadas a la flota que se pintó. Cada una vuelve a resolver la sesión y a exigir el área: la forma de la
 * página no es una puerta. `sp` lleva SOLO de quién es la flota (nunca los filtros de la pantalla).
 */
export function accionesDeDocumentos(sp: { tenant?: string; rol?: string; vista?: string }, tenantId: string) {
  async function subir(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId);
    if ('error' in s) return { ok: false, error: s.error };
    try {
      if (!(await rateLimit(`cp-docs-subir:${s.tenantId}`, 30, 60_000))) return { ok: false, error: tr('cartaPorte.documentos.page.demasiadosDocumentosEnPoco') };
      const archivo = fd.get('archivo');
      if (!(archivo instanceof File) || archivo.size === 0) return { ok: false, error: tr('cartaPorte.documentos.page.eligeUnArchivo') };
      if (archivo.size > MAX_BYTES_SUBIDA) return { ok: false, error: tr('cartaPorte.documentos.page.elArchivoPesaMas') };
      const clienteId = String(fd.get('clienteId') ?? '');
      const r = await recibirDocumento(s.tenantId, {
        canal: 'manual', nombre: archivo.name, bytes: new Uint8Array(await archivo.arrayBuffer()), clienteId: UUID.test(clienteId) ? clienteId : null, actorId: s.userId,
      });
      if (!r.ok) return { ok: false, error: r.mensaje };
      if (r.duplicado && r.archivoPurgado) { revalidatePath(PANTALLA); return { ok: false, error: tr('cartaPorte.documentos.page.eseArchivoYaSe') }; }
      if (r.duplicado) { revalidatePath(PANTALLA); return { ok: true, mensaje: tr('cartaPorte.documentos.page.eseArchivoYaEstaba') }; }
      const p = r.estado === 'recibido' ? await procesarDocumento(s.tenantId, r.documentoId, {}) : null;
      revalidatePath(PANTALLA);
      if (p && !p.ok) return { ok: false, error: tr('cartaPorte.documentos.page.seGuardoPeroNo', { mensaje: p.mensaje }) };
      if (p && p.ok && p.estado === 'dividido') return { ok: true, mensaje: mensajeDeDivision(tr, p.embarques) };
      return { ok: true, mensaje: tr('cartaPorte.documentos.page.documentoLeidoYaEsta') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'subir el documento', await idiomaActual()) };
    }
  }

  async function procesar(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId);
    if ('error' in s) return { ok: false, error: s.error };
    try {
      const id = String(fd.get('documentoId') ?? '');
      if (!UUID.test(id)) return { ok: false, error: tr('cartaPorte.documentos.page.noSeReconoceEse') };
      if (!(await repo.leerDocumento(s.tenantId, id))) return { ok: false, error: tr('cartaPorte.documentos.page.eseDocumentoNoEsta') };
      if (!(await rateLimit(`cp-docs-subir:${s.tenantId}`, 30, 60_000))) return { ok: false, error: tr('cartaPorte.documentos.page.demasiadasLecturasEnPoco') };
      const p = await procesarDocumento(s.tenantId, id, {});
      revalidatePath(PANTALLA);
      if (p.ok && p.estado === 'dividido') return { ok: true, mensaje: mensajeDeDivision(tr, p.embarques) };
      return p.ok ? { ok: true, mensaje: tr('cartaPorte.documentos.page.documentoLeido') } : { ok: false, error: p.mensaje };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'leer el documento', await idiomaActual()) };
    }
  }

  async function activarBuzon(): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId, { configuracion: true });
    if ('error' in s) return { ok: false, error: s.error };
    try {
      await repo.crearBuzon(s.tenantId, generarTokenCp());
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.documentos.page.buzonActivado') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'activar el buzón', await idiomaActual()) };
    }
  }

  async function guardarRemitentes(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId, { configuracion: true });
    if ('error' in s) return { ok: false, error: s.error };
    try {
      const lista = String(fd.get('remitentes') ?? '').split(/\r?\n/).map((x) => x.trim().toLowerCase()).filter(Boolean);
      if (lista.length > 50) return { ok: false, error: tr('cartaPorte.documentos.page.maximo50Remitentes') };
      const mala = lista.find((x) => !/^@?[a-z0-9._%+-]*@?[a-z0-9.-]+\.[a-z]{2,}$/.test(x) || x.length > 120);
      if (mala) return { ok: false, error: tr('cartaPorte.documentos.page.noPareceUnCorreo', { v: mala.slice(0, 60) }) };
      await repo.configurarBuzon(s.tenantId, { remitentesPermitidos: [...new Set(lista)] });
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: lista.length === 0 ? tr('cartaPorte.documentos.page.sinListaElBuzon') : (await getT('dashboard_b')).t('doc.guardados', { n: lista.length }) };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar los remitentes', await idiomaActual()) };
    }
  }

  async function guardarExport(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId, { configuracion: true });
    if ('error' in s) return { ok: false, error: s.error };
    try {
      const nombre = String(fd.get('nombre') ?? '').trim();
      const formato = String(fd.get('formato') ?? '');
      if (nombre === '' || nombre.length > 80) return { ok: false, error: tr('cartaPorte.documentos.page.elNombreEsObligatorio') };
      if (formato !== 'csv' && formato !== 'json') return { ok: false, error: tr('cartaPorte.documentos.page.elFormatoEsCsv') };
      let crudo: unknown;
      try { crudo = JSON.parse(String(fd.get('config') ?? '')); } catch { return { ok: false, error: tr('cartaPorte.documentos.page.elMapeoNoEs') }; }
      const v = validarConfigExport(crudo);
      if (!v.ok) return { ok: false, error: tr('cartaPorte.documentos.page.elMapeoNoEs2', { v: v.errores.slice(0, 4).join(' · ') }) };
      await repo.guardarExportConfig(s.tenantId, { nombre, formato, config: v.config as unknown as Record<string, unknown> });
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.documentos.page.formatoGuardadoYaAparece', { nombre }) };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar el formato', await idiomaActual()) };
    }
  }

  async function borrarExport(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId, { configuracion: true });
    if ('error' in s) return { ok: false, error: s.error };
    try {
      const id = String(fd.get('id') ?? '');
      if (!UUID.test(id)) return { ok: false, error: tr('cartaPorte.documentos.page.noSeReconoceEse2') };
      await repo.borrarExportConfig(s.tenantId, id);
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.documentos.page.formatoQuitado') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'quitar el formato', await idiomaActual()) };
    }
  }

  async function volverVersion(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeAccion(tr, sp, tenantId, { configuracion: true });
    if ('error' in s) return { ok: false, error: s.error };
    try {
      const perfilId = String(fd.get('perfilId') ?? '');
      const version = Number(fd.get('version'));
      if (!UUID.test(perfilId) || !Number.isInteger(version) || version < 1) return { ok: false, error: tr('cartaPorte.documentos.page.noSeReconoceEsa') };
      const ok = await repo.activarVersionPerfil(s.tenantId, perfilId, version);
      if (!ok) return { ok: false, error: tr('cartaPorte.documentos.page.esaVersionNoExiste') };
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.documentos.page.elPerfilVolvioA', { version }) };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'cambiar la versión', await idiomaActual()) };
    }
  }

  return { subir, procesar, activarBuzon, guardarRemitentes, guardarExport, borrarExport, volverVersion };
}
