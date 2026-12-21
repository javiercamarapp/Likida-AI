import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { revalidatePath } from 'next/cache';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import {
  validarDeclaracion, declararCcp, validarMercancia, guardarMercancia, borrarMercancia, validarDatosCliente, guardarDatosCliente,
} from '@/lib/likida/carta_porte_datos';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import type { AccionForma, ResultadoForma } from '../../carta-porte/forma';

/** La puerta sigue siendo la de los viajes de Carta Porte (la ruta vieja redirige, su área no cambió); lo que se refresca es la pantalla. */
const RUTA = '/dashboard/carta-porte';
const PANTALLA = '/dashboard/agentes/carta-porte';

export type AccionesCcp = Record<'declarar' | 'agregarMercancia' | 'quitarMercancia' | 'guardarDatosCliente', AccionForma | null>;

/**
 * Lo que se declara de un viaje, atado a la flota que se pintó. Es del jefe de tráfico: conoce la ruta y puede DECLARAR si pisa federal (la
 * «plena certeza» de la regla 2.7.7.2.1 es suya, no del software). Cada acción repite la puerta adentro.
 */
export function accionesDeViajes(sp: { tenant?: string; rol?: string; vista?: string }, tenantId: string) {
  async function declarar(_previo: ResultadoForma, fd: FormData): Promise<ResultadoForma> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tr('cartaPorte.page.tuRolNoPuede') };
    try {
      const d = validarDeclaracion({
        pisaFederal: String(fd.get('pisaFederal') ?? ''),
        radioKm: String(fd.get('radioKm') ?? ''),
      });
      await declararCcp(s.tenantId, String(fd.get('viajeId') ?? ''), d, { id: s.userId });
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.page.declaracionGuardadaElSemafor') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar la declaración', await idiomaActual()) };
    }
  }

  async function agregarMercancia(_previo: ResultadoForma, fd: FormData): Promise<ResultadoForma> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tr('cartaPorte.page.tuRolNoPuede2') };
    try {
      const m = validarMercancia({
        descripcion: String(fd.get('descripcion') ?? ''),
        bienesTransp: String(fd.get('bienesTransp') ?? ''),
        cantidad: String(fd.get('cantidad') ?? ''),
        claveUnidad: String(fd.get('claveUnidad') ?? ''),
        pesoKg: String(fd.get('pesoKg') ?? ''),
        materialPeligroso: String(fd.get('materialPeligroso') ?? ''),
      });
      await guardarMercancia(s.tenantId, String(fd.get('viajeId') ?? ''), m, { id: s.userId });
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.page.mercanciaAgregadaElChecklist') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'agregar la mercancía', await idiomaActual()) };
    }
  }

  async function quitarMercancia(_previo: ResultadoForma, fd: FormData): Promise<ResultadoForma> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tr('cartaPorte.page.tuRolNoPuede2') };
    try {
      await borrarMercancia(s.tenantId, String(fd.get('mercanciaId') ?? ''), { id: s.userId });
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.page.renglonQuitado') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'quitar la mercancía', await idiomaActual()) };
    }
  }

  async function datosCliente(_previo: ResultadoForma, fd: FormData): Promise<ResultadoForma> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tr('cartaPorte.page.tuRolNoPuede3') };
    try {
      const d = validarDatosCliente({
        origenCp: String(fd.get('origenCp') ?? ''),
        destinoCp: String(fd.get('destinoCp') ?? ''),
        origenEstado: String(fd.get('origenEstado') ?? ''),
        destinoEstado: String(fd.get('destinoEstado') ?? ''),
        rfcDestinatario: String(fd.get('rfcDestinatario') ?? ''),
        transpInternac: String(fd.get('transpInternac') ?? ''),
      });
      await guardarDatosCliente(s.tenantId, String(fd.get('viajeId') ?? ''), d, { id: s.userId });
      revalidatePath(PANTALLA);
      return { ok: true, mensaje: tr('cartaPorte.page.datosDelClienteGuardados') };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar los datos del cliente', await idiomaActual()) };
    }
  }

  return { declarar, agregarMercancia, quitarMercancia, guardarDatosCliente: datosCliente };
}
