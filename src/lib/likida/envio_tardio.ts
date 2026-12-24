import { logger } from '@/lib/logger';
import { alertarOperador } from '@/lib/observability/alerta';
import { canalDeEnvio } from '@/lib/meta/canal_envio';
import { sendTemplate, payloadPlantilla, conCanal } from '@/lib/meta/client';
import { armarComponentesPlantilla } from '@/lib/meta/plantilla_payload';
import { esFueraDeVentana, fueEncoladoPorMeta } from '@/lib/meta/enviar_con_fallback';
import { guardarRespaldoEnvio, reclamarRespaldoEnvio, type RespaldoEnvio } from '@/lib/meta/respaldo_envio';
import { encolarSalidaWhatsApp } from './wa_outbox';
import { registrarDecisionEnvio } from './wa_ventana';
import { crearRepoVigia } from './vigia/repo';
import { respaldarPorCorreo } from './vigia/respaldo_correo';
import type { DepsVigia } from './vigia/puertos';
import type { DatosAvisoCorreo } from './vigia/tipos';

// ═══════════════════════════════════════════════════════════════════════════
// META ACEPTÓ EL MENSAJE Y DESPUÉS REPORTÓ QUE NO LO ENTREGÓ.
//
// Lo llama el webhook con cada acuse `failed`. Si el envío dejó respaldo (`respaldo_envio.ts`):
//   · fuera de ventana (131047/131026) y había salido como texto o botones → se manda su plantilla;
//   · si no hay plantilla que lo salve (131049 tope de mercadotecnia, 131050 no acepta mercadotecnia, 131042 pago, …) → el aviso
//     de escalamiento pasa a correo si la persona tiene y la flota lo encendió; con 131049 y sin correo, espera 24 h en la cola;
//   · en todos los casos se corrige el registro que decía «enviado».
// Lo que salió por la cola (`wa_outbox`) no tiene respaldo aquí: esa cola ya concilia sus acuses. Nunca lanza: el 200 a Meta no
// depende de esto.
// ═══════════════════════════════════════════════════════════════════════════

const TOPE_MERCADOTECNIA = 131049;
/** Problema de pago de la cuenta de WhatsApp. No es de ventana: ninguna plantilla lo arregla. */
const PAGO_META = 131042;
/** El acuse puede llegar antes de que quien envió guarde el wamid en su registro. */
const ESPERA_REGISTRO_MS = 2_000;

export type ResultadoTardio = 'sin_respaldo' | 'por_plantilla' | 'en_cola' | 'por_correo' | 'fallido';

export async function atenderEnvioFallido(
  wamid: string, codigo: number | undefined, detalle: string, deps: Partial<Pick<DepsVigia, 'repo' | 'enviarCorreo' | 'esperar'>> = {},
): Promise<ResultadoTardio> {
  try {
    if (codigo === PAGO_META) {
      await alertarOperador('whatsapp.pago_meta', {
        error: 'Meta frenó los envíos de WhatsApp por un problema de pago de la cuenta (131042). Mientras no se arregle el método de pago no salen plantillas.', codigo: String(PAGO_META),
      });
    }
    const r = await reclamarRespaldoEnvio(wamid);
    if (!r) return 'sin_respaldo';
    const d: DepsVigia = { ...deps, repo: deps.repo ?? crearRepoVigia() };
    if (esFueraDeVentana(codigo) && r.via !== 'plantilla') {
      const p = await mandarPlantilla(r);
      if (p) return p === 'en_cola' ? p : await corregirAPlantilla(r, p.id, d);
    }
    return await darPorFallido(r, codigo, detalle, d);
  } catch (e) {
    logger.error('wa.envio_tardio_fallo', { id: wamid, codigo, err: e instanceof Error ? e.message : String(e) });
    return 'fallido';
  }
}

/** `{id}` si Meta la aceptó, `en_cola` si quedó para reintento, `null` si no hay forma. */
async function mandarPlantilla(r: RespaldoEnvio): Promise<{ id: string | null } | 'en_cola' | null> {
  const elegido = await canalDeEnvio(r.tenantId);
  if ('error' in elegido) { logger.warn('wa.envio_tardio_sin_linea', { contexto: r.contexto }); return null; }
  const { nombre, ...opciones } = r.plantilla;
  const p = await sendTemplate(r.telefono, nombre, { ...opciones, ...(elegido.canal ? { canal: elegido.canal } : {}) });
  await registrarDecisionEnvio({
    tenantId: r.tenantId, contexto: r.contexto, telefono: r.telefono, ventana: 'cerrada', canal: p.ok ? 'plantilla' : 'ninguno',
    motivo: 'acuse_fuera_de_ventana', plantilla: nombre, ok: p.ok, codigoMeta: p.ok ? null : p.codigo ?? null,
  });
  if (p.ok) return { id: p.id };
  return fueEncoladoPorMeta(p.codigo, p.status) ? 'en_cola' : null;
}

async function corregirAPlantilla(r: RespaldoEnvio, id: string | null, deps: DepsVigia): Promise<ResultadoTardio> {
  const ref = r.referencia;
  if (ref?.tipo === 'vigia_mensaje' && r.tenantId) await corregirMensaje(r.tenantId, ref.mensajeId, r.wamid, { via: 'plantilla', wamid: id }, deps);
  // Si también esta falla después, su acuse encuentra a quién corregir (y a qué correo pasar).
  if (ref && id) await guardarRespaldoEnvio({ ...r, wamid: id, via: 'plantilla' });
  return 'por_plantilla';
}

async function darPorFallido(r: RespaldoEnvio, codigo: number | undefined, detalle: string, deps: DepsVigia): Promise<ResultadoTardio> {
  const ref = r.referencia;
  const motivo = `Meta no lo entregó${codigo ? ` (${codigo})` : ''}: ${detalle}`.slice(0, 300);
  if (ref && r.tenantId) {
    if (ref.tipo === 'vigia_mensaje') {
      const corregido = await corregirMensaje(r.tenantId, ref.mensajeId, r.wamid, { error: motivo }, deps);
      if (corregido) {
        await deps.repo.reanudarEspera(r.tenantId, ref.conversacionId, new Date());
        await deps.repo.evento(r.tenantId, { conversacionId: ref.conversacionId, tipo: 'fallo_envio', detalle: { motivo: 'acuse_fallido', codigo: codigo ?? null } });
      }
      return 'fallido';
    }
    await deps.repo.evento(r.tenantId, {
      conversacionId: ref.conversacionId, tipo: 'fallo_envio', nivel: ref.nivel, destinatarioHash: ref.destinatarioHash,
      detalle: { motivo: 'acuse_fallido', codigo: codigo ?? null, aviso: 'escalamiento', ...(ref.servicio ? { destino: 'servicio' } : {}) },
    });
    if (ref.correo) {
      const c = ref.correo;
      const res = await respaldarPorCorreo({
        tenantId: r.tenantId, conversacionId: ref.conversacionId, clave: c.clave, nivel: c.datos.nivel, directorId: c.directorId, correo: c.correo,
        datos: c.datos as DatosAvisoCorreo,
      }, deps);
      if (res === 'enviado' || res === 'duplicado') return 'por_correo';
    }
  }
  if (codigo === TOPE_MERCADOTECNIA) {
    const { nombre, idioma, ...opciones } = r.plantilla;
    const armado = armarComponentesPlantilla(opciones);
    const elegido = await canalDeEnvio(r.tenantId);
    if (armado.ok && !('error' in elegido)) {
      // La espera de 24 h la pone la base al ver el código (disparador de la 1042).
      await encolarSalidaWhatsApp(conCanal(payloadPlantilla(r.telefono, nombre, idioma ?? 'es_MX', armado.componentes), elegido.canal), `retryable:${TOPE_MERCADOTECNIA} ${detalle}`);
      return 'en_cola';
    }
  }
  return 'fallido';
}

async function corregirMensaje(
  tenantId: string, mensajeId: string, wamid: string, cambio: { via: 'plantilla'; wamid: string | null } | { error: string }, deps: DepsVigia,
): Promise<boolean> {
  if (await deps.repo.corregirEnvio(tenantId, mensajeId, wamid, cambio)) return true;
  await (deps.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))))(ESPERA_REGISTRO_MS);
  return deps.repo.corregirEnvio(tenantId, mensajeId, wamid, cambio);
}
