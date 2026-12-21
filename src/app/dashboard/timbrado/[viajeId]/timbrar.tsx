import { getT, idiomaActual } from '@/lib/i18n/servidor';
import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { revalidatePath } from 'next/cache';
import { exigirStepUpAccion } from '@/lib/auth/stepup';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoAccion, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeTimbrar } from '@/lib/auth/permisos';
import type { ViajeCcp } from '@/lib/likida/carta_porte_datos';
import {
  leerContextoTimbre, guardarReceptorFiscal, motivoDeReservaViva,
  liberarReservaTimbre, MINUTOS_MIN_LIBERAR_RESERVA,
} from '@/lib/likida/carta_porte_timbre';
import { solicitarCancelacionTimbre, confirmarCancelacionTimbre } from '@/lib/likida/carta_porte_cancelacion';
import { MOTIVOS_CANCELACION, type MotivoCancelacion } from '@/lib/likida/pac/tipos';
import { mensajeParaPantalla } from '@/lib/likida/administracion';
import { sufijoTenant } from '../../sufijo';
import {
  AvisoCompacto, BotonEnlace, CampoSelect, CampoTexto, Casilla, Chip, Disclosure, FormaConAviso, type ResultadoAccion, type TonoChip,
} from '../../agentes/piezas';
import type { ReactNode } from 'react';
import { Tarjeta } from '@/app/ui-proto/piezas';

/**
 * EL COMPROBANTE DE UN VIAJE. Likida prepara la carta porte y la sube al sistema del cliente: aquí NO se timbra (decisión del dueño, dic-2026; la
 * lógica de `lib/likida/carta_porte_timbre` y sus APIs siguen). Lo que queda es lo que un CFDI ya emitido necesita:
 *   · consultarlo, descargar su XML y pedir (o confirmar) su cancelación;
 *   · una RESERVA viva (0227), que se dice en pantalla y se libera solo con la declaración de haber verificado en el PAC;
 *   · los datos fiscales del cliente del viaje.
 *
 * LAS DOS PUERTAS DE CADA ACCIÓN: el ÁREA (`puedeVerRuta` sobre esta ruta de `dinero`) y el VERBO (`puedeTimbrar`: dueño o contador, nunca el jefe
 * de tráfico). El área sola no bastaba.
 */

const t = (v: FormDataEntryValue | null): string | null => {
  const s = String(v ?? '').trim();
  return s === '' ? null : s;
};

function TarjetaTimbre({ titulo, insignia, tono, children }: { titulo: string; insignia: string; tono: TonoChip; children: ReactNode }) {
  return <Tarjeta titulo={titulo} accion={<Chip tono={tono}>{insignia}</Chip>}><div className="stack">{children}</div></Tarjeta>;
}

export async function SeccionTimbrado({ v, searchParams }: {
  v: ViajeCcp;
  searchParams: { tenant?: string; rol?: string; vista?: string };
}) {
  const { t: tr } = await getT('dinero');
  const { t: tb } = await getT('dashboard_b');
  const RUTA = '/dashboard/timbrado';
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, searchParams);

  // Un error de lectura aquí LANZA (error boundary de la página): operar el
  // timbre a ciegas es peor que no pintar la sección.
  const ctx = await leerContextoTimbre(tenantId, v.viajeId);
  if (ctx === null) return null;

  const rutaActual = `${RUTA}/${v.viajeId}`;
  const puedeEmitir = puedeTimbrar(rol);

  // AUDITORÍA OLA 1, #26: una reserva ambigua del PAC bloqueaba el viaje SIN salida.
  // Quien la libera DECLARA que verificó en el panel del PAC que no hay CFDI.
  async function liberarReserva(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoAccion(RUTA, searchParams, tenantId);
    if (!s) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { error: tr('timbrado.viajeId.timbrar.tuRolNoVe') };
    if (!puedeTimbrar(s.rol)) {
      return { error: tr('timbrado.viajeId.timbrar.tuRolNoPuede2') };
    }
    try {
      const r = await liberarReservaTimbre(s.tenantId, v.viajeId, { id: s.userId }, fd.get('verificadoEnPac') === 'on');
      if (!r.ok) return { error: r.motivo };
      return { ok: tr('timbrado.viajeId.timbrar.bloqueoLiberadoYaPuedes') };
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'liberar el bloqueo de timbrado', await idiomaActual()) };
    } finally {
      revalidatePath(rutaActual);
    }
  }

  // 0541: CANCELAR el CFDI vía PAC. Mismas dos puertas (área + verbo) y bitácora.
  async function cancelarTimbre(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoAccion(RUTA, searchParams, tenantId);
    if (!s) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { error: tr('timbrado.viajeId.timbrar.tuRolNoVe') };
    if (!puedeTimbrar(s.rol)) return { error: tr('timbrado.viajeId.timbrar.tuRolNoPuede3') };
    const pasoMfa = await exigirStepUpAccion(s.rol, 'emitir_cfdi', { tenantId: s.tenantId, userId: s.userId });
    if (pasoMfa) return { error: pasoMfa };
    const motivo = String(fd.get('motivo') ?? '') as MotivoCancelacion;
    try {
      const r = await solicitarCancelacionTimbre(s.tenantId, v.viajeId, { id: s.userId }, { motivo, folioSustitucion: t(fd.get('folioSustitucion')) });
      return r.ok ? { ok: r.mensaje } : { error: r.motivo };
    } catch (e) {
      return { error: tr('timbrado.viajeId.timbrar.noDesLaCancelacion', { v: mensajeParaPantalla(e, 'cancelar el CFDI', await idiomaActual()) }) };
    } finally {
      revalidatePath(rutaActual);
    }
  }

  async function confirmarCancelacion(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoAccion(RUTA, searchParams, tenantId);
    if (!s) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { error: tr('timbrado.viajeId.timbrar.tuRolNoVe') };
    if (!puedeTimbrar(s.rol)) return { error: tr('timbrado.viajeId.timbrar.tuRolNoPuede4') };
    try {
      const r = await confirmarCancelacionTimbre(s.tenantId, v.viajeId, { id: s.userId }, fd.get('verificadoEnSat') === 'on');
      return r.ok ? { ok: r.mensaje } : { error: r.motivo };
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'confirmar la cancelación', await idiomaActual()) };
    } finally {
      revalidatePath(rutaActual);
    }
  }

  async function guardarReceptor(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t: tr } = await getT('dinero');
    const s = await resolverTenantAtadoAccion(RUTA, searchParams, tenantId);
    if (!s) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { error: tr('timbrado.viajeId.timbrar.tuRolNoVe') };
    // Mismo verbo que timbrar: la razón social, el régimen y el uso CFDI del
    // receptor VAN DENTRO del comprobante. Capturarlos es declarar, y quien
    // declara es quien firma.
    if (!puedeTimbrar(s.rol)) {
      return { error: tr('timbrado.viajeId.timbrar.tuRolNoPuede5') };
    }
    // A37-A3-21 / A37-S20-07: el cliente sale del VIAJE (leído aquí, anclado al tenant), nunca del formulario:
    // un POST con el clienteId de otro cliente de la flota reescribiría sus datos fiscales.
    let clienteId: string | null;
    try {
      clienteId = (await leerContextoTimbre(s.tenantId, v.viajeId))?.clienteId ?? null;
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'leer el cliente del viaje', await idiomaActual()) };
    }
    if (clienteId === null) return { error: tr('timbrado.viajeId.timbrar.elViajeNoTiene') };
    try {
      await guardarReceptorFiscal(s.tenantId, clienteId, {
        razonSocial: t(fd.get('razonSocial')),
        regimenFiscal: t(fd.get('regimenFiscal')),
        usoCfdi: t(fd.get('usoCfdi'))?.toUpperCase() ?? null,
        cpFiscal: t(fd.get('cpFiscal')),
      }, { id: s.userId });
    } catch (e) {
      return { error: mensajeParaPantalla(e, 'guardar los datos fiscales del cliente', await idiomaActual()) };
    }
    revalidatePath(rutaActual);
    return { ok: tr('timbrado.viajeId.timbrar.datosFiscalesDelCliente2') };
  }

  // ── Timbre ya emitido: el hecho, citable, con su descarga ────────────────
  if (ctx.timbreVigente !== null) {
    const tv = ctx.timbreVigente;
    return (
      <TarjetaTimbre titulo={tr('timbrado.viajeId.timbrar.timbre')} insignia={tr('e26b.timb_paso_hecho')} tono="ok">
        <>
          <p>
            {tv.modo === 'sandbox' ? tr('timbrado.viajeId.timbrar.timbreDePruebaSandbox') + ' ' : tr('timbrado.viajeId.timbrar.timbrado') + ' '}
            {tr('timbrado.viajeId.timbrar.folioFiscal')} <span className="cpp-romper">{tv.uuidFiscal}</span> · {tv.fechaTimbrado} · {tr('timbrado.viajeId.timbrar.pac', { proveedor: tv.proveedor.toUpperCase() })}.
          </p>
          <div>
            <BotonEnlace variante="secondary" tamano="sm"
              href={`/api/export/carta-porte-xml${sufijoTenant(searchParams) ? `${sufijoTenant(searchParams)}&` : '?'}viaje=${v.viajeId}&timbrado=1`}>
              {tr('timbrado.viajeId.timbrar.descargarXmlTimbrado')}
            </BotonEnlace>
          </div>
          {puedeEmitir && <CancelacionDelTimbre tr={tr} cancelacion={tv.cancelacion} cancelar={cancelarTimbre} confirmar={confirmarCancelacion} />}
        </>
      </TarjetaTimbre>
    );
  }

  // ── Reserva viva (0227): un intento en curso, o uno ambiguo ──────────────
  // Sin botón a propósito: volver a llamar al PAC podría emitir un SEGUNDO
  // CFDI real. El bloqueo real es el unique de la base; esto solo lo explica.
  if (ctx.reservaPendiente !== null) {
    return (
      <TarjetaTimbre titulo={tr('timbrado.viajeId.timbrar.timbre')} insignia={tr('e26b.timb_paso_revisar')} tono="warn">
        <>
          <AvisoCompacto tono="warn" resumen={motivoDeReservaViva(ctx.reservaPendiente)} />
          {ctx.reservaPendiente.reservadoEn !== null && (
            <p className="muted sm">{tr('timbrado.viajeId.timbrar.apartadoDesde', { reservadoEn: ctx.reservaPendiente.reservadoEn })}</p>
          )}
          {/* Sin folio fiscal (el PAC no contestó): la salida existe, con candado. */}
          {ctx.reservaPendiente.uuidFiscal === null && puedeEmitir && (
            <>
              <p>
                {tr('timbrado.viajeId.timbrar.siYaVerificasteEn', { MINUTOS_MIN_LIBERAR_RESERVA })}
              </p>
              <FormaConAviso accion={liberarReserva} boton={tb('tm.liberar')} columnas="md:grid-cols-1">
                <Casilla name="verificadoEnPac" etiqueta={tr('timbrado.viajeId.timbrar.verifiqueEnElPanel')} />
              </FormaConAviso>
            </>
          )}
        </>
      </TarjetaTimbre>
    );
  }

  // ── Sin comprobante: se timbra en el sistema del cliente, no aquí ─────────
  return (
    <TarjetaTimbre titulo={tr('timbrado.viajeId.timbrar.timbre')} insignia={tr('cp3.sin_comprobante')} tono="neutral">
      <p>{tr('cp3.sin_comprobante_txt')}</p>
      {ctx.clienteId !== null && puedeEmitir && (
        <Disclosure variante="linea" titulo={tr('timbrado.viajeId.timbrar.datosFiscalesDelCliente')}>
          <FormaConAviso accion={guardarReceptor} boton={tb('tm.guardar_cliente')} columnas="md:grid-cols-2">
            <CampoTexto id="razonSocial" name="razonSocial" etiqueta={tr('timbrado.viajeId.timbrar.razonSocialExactaA')} defaultValue={ctx.receptor.razonSocial ?? ''} />
            <CampoTexto id="regimenFiscal" name="regimenFiscal" etiqueta={tr('timbrado.viajeId.timbrar.regimenFiscalClave')} defaultValue={ctx.receptor.regimenFiscal ?? ''} placeholder="601" />
            <CampoTexto id="usoCfdi" name="usoCfdi" etiqueta={tr('timbrado.viajeId.timbrar.usoCfdi')} defaultValue={ctx.receptor.usoCfdi ?? ''} placeholder="S01 o G03" />
            <CampoTexto id="cpFiscal" name="cpFiscal" etiqueta={tr('timbrado.viajeId.timbrar.cpFiscal')} defaultValue={ctx.receptor.cpFiscal ?? ''} placeholder="64000" />
          </FormaConAviso>
        </Disclosure>
      )}
    </TarjetaTimbre>
  );
}

/**
 * 0541 — CANCELAR EL CFDI. Tres estados honestos (nunca «cancelado» sin que el SAT lo diga):
 *   · sin cancelación: el formulario (motivo SAT + folio de sustitución si es 01);
 *   · en proceso: el SAT recibió la solicitud pero el CFDI sigue vigente hasta ver el acuse;
 *     quien lo vio lo confirma aquí y recién entonces el viaje queda libre para re-timbrar;
 *   · rechazada / sin respuesta: se muestra el mensaje del PAC tal cual y se puede volver a pedir.
 */
function CancelacionDelTimbre({ cancelacion, cancelar, confirmar, tr = trEs }: {
  cancelacion: import('@/lib/likida/carta_porte_timbre').CancelacionTimbre | null;
  cancelar: (p: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>;
  confirmar: (p: ResultadoAccion, fd: FormData) => Promise<ResultadoAccion>; tr?: Tr;
}) {
  if (cancelacion?.estado === 'en_proceso') {
    return (
      <div className="stack">
        <AvisoCompacto tono="warn" resumen={tr('timbrado.viajeId.timbrar.cancelacionEnProcesoCodigo', { v: cancelacion.codigoSat ?? 's/d', motivo: cancelacion.motivo ?? '' })}
          mas={tr('timbrado.viajeId.timbrar.elSatRecibioLa')} />
        <FormaConAviso accion={confirmar} boton={tr('timbrado.viajeId.timbrar.confirmarQueYaEsta')} columnas="md:grid-cols-1">
          <Casilla name="verificadoEnSat" etiqueta={tr('timbrado.viajeId.timbrar.viElAcuseO')} />
        </FormaConAviso>
      </div>
    );
  }
  return (
    <Disclosure variante="linea" titulo={tr('timbrado.viajeId.timbrar.cancelarEsteCfdi')}>
      <div className="stack">
        {cancelacion?.estado === 'rechazada' && (
          <AvisoCompacto tono="error" resumen={tr('timbrado.viajeId.timbrar.elPacNoCancelo', { v: cancelacion.error ?? tr('timbrado.viajeId.timbrar.sinDetalle') })} />
        )}
        {cancelacion?.estado === 'solicitada' && (
          <AvisoCompacto tono="warn" resumen={tr('timbrado.viajeId.timbrar.laUltimaSolicitudNo', { v: cancelacion.error ? ` (${cancelacion.error})` : '' })} />
        )}
        <p className="muted sm">
          {tr('timbrado.viajeId.timbrar.laCancelacionTieneVentana')}
        </p>
        <FormaConAviso accion={cancelar} boton={tr('timbrado.viajeId.timbrar.pedirLaCancelacion')} columnas="md:grid-cols-2">
          <CampoSelect id="motivo" name="motivo" etiqueta={tr('timbrado.viajeId.timbrar.motivoSat')} defaultValue="02">
            {(Object.keys(MOTIVOS_CANCELACION) as MotivoCancelacion[]).map((k) => (
              <option key={k} value={k}>{`${k} — ${MOTIVOS_CANCELACION[k]}`}</option>
            ))}
          </CampoSelect>
          <CampoTexto id="folioSustitucion" name="folioSustitucion" etiqueta={tr('timbrado.viajeId.timbrar.folioFiscalDelCfdi')} placeholder="UUID" />
        </FormaConAviso>
      </div>
    </Disclosure>
  );
}
