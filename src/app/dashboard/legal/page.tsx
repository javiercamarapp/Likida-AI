import { getT } from '@/lib/i18n/servidor';
import { type Tr } from '@/lib/i18n/dinero_tr';
import { rico } from '@/lib/i18n/rico';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import Link from 'next/link';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { fechaHoraMx, fechaMx } from '@/lib/formato';
import {
  aceptacionesDeFlota, registrarAceptacion, revocarMandato, pendientesDeUsuario, mandatoDe,
  type AceptacionFila,
} from '@/lib/legal/aceptacion';
import { guardarDatosResponsable, leerDatosResponsable, type CamposResponsable } from '@/lib/legal/datos_responsable';
import {
  ETIQUETA_DOCUMENTO, MANDATO_AUTOFACTURACION, VIGENTE_DESDE_TERMINOS, VIGENTE_DESDE_AVISO_PRIVACIDAD,
} from '@/lib/legal/documentos';
import type { Metadata } from 'next';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { BotonEnlace, EncabezadoPagina, Insignia, Pila, Rejilla, Tarjeta } from '@/app/ui-proto/piezas';
import { AvisoResultado } from '@/app/admin/ui/aviso-resultado';
import { FormaCuenta } from '../forma-cuenta';
import { sufijoTenant } from '../sufijo';
import '../cuenta.css';
export async function generateMetadata(): Promise<Metadata> {
  const { t: tr } = await getT('dinero');
  return { title: tr('meta.legal') };
}


export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/legal';
const soloDueno = (tr: Tr): string => tr('legal.page.soloElDuenoDe');
// El mandato da poder de operar portales de facturación (Facturas), que un perfil restringido deja en stand-by.
// Otorgarlo se niega bajo perfil; RETIRARLO sigue disponible: quitarle a la flota la forma de retirar un mandato ya
// otorgado sería peor que el hueco original.
const mandatoNoDisponible = (tr: Tr): string => tr('legal.page.elMandatoDeAutofacturacion');

/**
 * TÉRMINOS, AVISO Y MANDATO DE LA FLOTA (auditoría ola 1, #48).
 *
 * Aquí el dueño acepta la versión VIGENTE de los Términos y del Aviso de
 * privacidad —con quién y cuándo— y, aparte, otorga (o retira) el MANDATO para
 * que Likida opere portales de facturación en nombre de la empresa. Sin el
 * mandato vigente de ESTA flota la emisión de CFDI se queda en ensayo, aunque el
 * interruptor global esté puesto (`modoDeFlota`, al_vuelo.ts).
 *
 * Las server actions repiten el chequeo (un action es un POST directo) y el
 * `tenantId` sale de la sesión, no del formulario. La base vuelve a validar
 * pertenencia y rol (0443).
 */
async function sesionDeDueno(sp: { vista?: string; tenant?: string; rol?: string }, tenantId: string) {
  const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeVerRuta(s.rol, RUTA) || !puedeAdministrar(s.rol) || (s.rolReal ?? s.rol) === 'superadmin') return null;
  return s;
}

export default async function PaginaLegal({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }>;
}) {
  const { t: tr, idioma } = await getT('dinero');
  const { t } = await getT('resto');
  const sp = await searchParams;
  const { tenantId, rol, rolReal, userId } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  async function accionAceptarVigentes(_previo: ResultadoAccion, _fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeDueno(sp, tenantId);
    if (!s) return { error: soloDueno(tr) };
    const r1 = await registrarAceptacion(s.tenantId, s.userId, 'terminos');
    if (!r1.ok) return { error: r1.motivo ?? tr('legal.page.noSePudoRegistrar') };
    const r2 = await registrarAceptacion(s.tenantId, s.userId, 'aviso_privacidad');
    if (!r2.ok) return { error: r2.motivo ?? tr('legal.page.noSePudoRegistrar') };
    revalidatePath(RUTA);
    return { ok: tr('legal.page.quedoRegistradaTuAceptacion') };
  }

  async function accionOtorgarMandato(_previo: ResultadoAccion, _fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeDueno(sp, tenantId);
    if (!s) return { error: soloDueno(tr) };
    if (await perfilDeTenant(s.tenantId)) return { error: mandatoNoDisponible(tr) };
    const r = await registrarAceptacion(s.tenantId, s.userId, 'mandato_autofacturacion');
    if (!r.ok) return { error: r.motivo ?? tr('legal.page.noSePudoRegistrar2') };
    revalidatePath(RUTA);
    return { ok: r.registrada ? tr('legal.page.mandatoOtorgadoQuedoRegistra') : tr('legal.page.elMandatoYaEstaba') };
  }

  async function accionRetirarMandato(_previo: ResultadoAccion, _fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeDueno(sp, tenantId);
    if (!s) return { error: soloDueno(tr) };
    const r = await revocarMandato(s.tenantId, s.userId);
    if (!r.ok) return { error: r.motivo ?? tr('legal.page.noSePudoRetirar') };
    revalidatePath(RUTA);
    return { ok: tr('legal.page.mandatoRetiradoLikidaVuelve') };
  }

  async function accionGuardarDatos(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await sesionDeDueno(sp, tenantId);
    if (!s) return { error: soloDueno(tr) };
    // El tenant sale de la SESIÓN; del formulario solo vienen los tres textos.
    const r = await guardarDatosResponsable(s.tenantId, {
      razonSocial: fd.get('razonSocial'),
      domicilio: fd.get('domicilio'),
      contactoPrivacidad: fd.get('contactoPrivacidad'),
    }, { id: s.userId });
    if (!r.ok) return { error: r.error };
    revalidatePath(RUTA);
    // A37-S19-07: no se promete un reenvío que no ocurrió (sin cambios) ni se calla que el aviso saldrá incompleto.
    const ROTULO = { razonSocial: tr('legal.page.laRazonSocial'), domicilio: tr('legal.page.elDomicilio'), contactoPrivacidad: tr('legal.page.elContactoDePrivacidad') } as const;
    const falta = (r.vacios ?? []).length > 0
      ? ' ' + tr('legal.page.ojoFalta', { datos: (r.vacios ?? []).map((c) => ROTULO[c]).join(', ') })
      : '';
    if (r.sinCambios) return { ok: tr('legal.page.noHuboCambiosLos', { falta }) };
    return { ok: tr('legal.page.datosGuardadosElAviso', { falta }) };
  }

  // Error DICHO: una base caída no se pinta como «no has aceptado nada».
  let filas: AceptacionFila[] | null = null;
  try {
    filas = await aceptacionesDeFlota(tenantId);
  } catch {
    filas = null;
  }
  let responsable: CamposResponsable | null = null;
  try {
    responsable = await leerDatosResponsable(tenantId);
  } catch {
    responsable = null;
  }
  const pendientes = filas ? pendientesDeUsuario(filas, userId) : null;
  const mandato = filas ? mandatoDe(filas) : null;
  // Por el rol REAL: un superadmin que mira la cuenta como el dueño (`?rol=flota_admin`) no acepta ni otorga nada en su nombre.
  const esDueno = puedeAdministrar(rol) && (rolReal ?? rol) !== 'superadmin';
  const conPerfil = (await perfilDeTenant(tenantId)) !== null;

  return (
    <>
      <EncabezadoPagina titulo={tr('legal.page.legalYPrivacidad')} sub={tr('legal.page.aceptacionDeTerminosY')}
        acciones={<BotonEnlace href={`/dashboard/soporte${sufijoTenant(sp)}`}>{t('cta.so.volver')}</BotonEnlace>} />
      {filas === null ? <AvisoResultado estado={{ ok: false, error: tr('legal.page.noPudeLeerEl') }} /> : (
        <Rejilla cols="g2">
          <Pila>
            <Tarjeta id="documentos" titulo={tr('legal.page.documentosVigentes')}>
              <p className="cta-texto cta-ficha">
                {rico(tr('legal.page.linkLinkVersionY', { terminos: ETIQUETA_DOCUMENTO.terminos, desdeTerminos: fechaMx(VIGENTE_DESDE_TERMINOS, idioma), aviso_privacidad: ETIQUETA_DOCUMENTO.aviso_privacidad, desdeAviso: fechaMx(VIGENTE_DESDE_AVISO_PRIVACIDAD, idioma) }), { link: (c) => <Link href="/terminos">{c}</Link>, link2: (c) => <Link href="/privacidad">{c}</Link> })}
              </p>
              {pendientes && pendientes.length === 0 ? (
                <p>{rico(tr('legal.page.statuschipAlDiaStatuschip'), { statuschip: (c) => <Insignia tono="ok">{c}</Insignia> })}</p>
              ) : esDueno ? (
                <FormaCuenta accion={accionAceptarVigentes} boton={tr('legal.page.aceptoLosTerminosY')} variante="p">{null}</FormaCuenta>
              ) : <p className="muted">{soloDueno(tr)}</p>}
            </Tarjeta>
            <Tarjeta id="responsable" titulo={tr('legal.page.responsableDePrivacidadDe')}>
              <p className="muted cta-ficha">{rico(tr('legal.page.elAvisoDePrivacidad'), { strong: (c) => <strong>{c}</strong> })}</p>
              {responsable === null ? (
                <AvisoResultado estado={{ ok: false, error: tr('legal.page.noPudeLeerLos') }} />
              ) : esDueno ? (
                <FormaCuenta accion={accionGuardarDatos} boton={t('cta.so.guardar_responsable')} variante={pendientes?.length ? 's' : 'p'}>
                  <div className="fld"><label htmlFor="razonSocial">{tr('legal.page.razonSocialComoEn')}</label>
                    <input className="inp" id="razonSocial" name="razonSocial" defaultValue={responsable.razonSocial ?? ''} /></div>
                  <div className="fld"><label htmlFor="contactoPrivacidad">{tr('legal.page.contactoDePrivacidadCorreo')}</label>
                    <input className="inp" id="contactoPrivacidad" name="contactoPrivacidad" defaultValue={responsable.contactoPrivacidad ?? ''} /></div>
                  <div className="fld"><label htmlFor="domicilio">{tr('legal.page.domicilioFiscal')}</label>
                    <input className="inp" id="domicilio" name="domicilio" defaultValue={responsable.domicilio ?? ''} /></div>
                </FormaCuenta>
              ) : <p className="muted">{soloDueno(tr)}</p>}
            </Tarjeta>
          </Pila>
          <Tarjeta id="mandato" titulo={tr('legal.page.mandatoDeAutofacturacion')} accion={mandato ? <Insignia tono="ok">{tr('legal.page.vigente')}</Insignia> : undefined}>
            <details className="cta-det cta-ficha" open={!mandato}>
              <summary>{tr('legal.page.textoDelMandato')}</summary>
              <blockquote className="cta-cita">{MANDATO_AUTOFACTURACION.texto}</blockquote>
              <p className="muted sm">{tr('legal.page.versionSinEsteMandato', { version: MANDATO_AUTOFACTURACION.version })}</p>
            </details>
            {mandato ? (
              <>
                <p className="cta-ficha">
                  {tr('legal.page.mandatoVigenteOtorgadoEl')} {fechaHoraMx(mandato.aceptadoEn, idioma)}
                  {mandato.userId === null ? ' ' + tr('legal.page.laCuentaQueLo') : ''}.
                </p>
                {esDueno ? <FormaCuenta accion={accionRetirarMandato} boton={t('cta.so.retirar_mandato')}>{null}</FormaCuenta> : null}
              </>
            ) : conPerfil ? (
              <p className="muted">{mandatoNoDisponible(tr)}</p>
            ) : esDueno ? (
              <FormaCuenta accion={accionOtorgarMandato} boton={tr('legal.page.otorgoElMandatoEn')}>{null}</FormaCuenta>
            ) : <p className="muted">{tr('legal.page.aunNoEstaOtorgado', { SOLO_DUENO: soloDueno(tr) })}</p>}
          </Tarjeta>
        </Rejilla>
      )}
    </>
  );
}
