import { Disclosure } from '@/app/dashboard/agentes/piezas';
import './agentes.css';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { correoConfigurado, enviarCorreo } from '@/lib/correo/enviar';
import { avisoDePrueba } from '@/lib/correo/avisos';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import {
  agentePorId, eventosDe, rolesQuePueden, repartoDe,
  leerConfigNotificaciones, guardarConfigNotificaciones, usuariosAvisables,
  CONFIG_NOTIF_DEFAULT, MARCAS_DE_INSISTENCIA, PISO_ENTRE_AVISOS_MS, puedeConfigurarAvisos,
  type AgenteId, type Reparto, type UsuarioAvisable,
} from '@/lib/likida/agentes/notificaciones';
import { reclamarTurnoDePrueba, acuseDeEnvio } from './prueba-correo';
import { FormaNotificaciones, type EstadoNotificaciones } from './notificaciones-forma';
import { BotonPrueba, type EstadoPrueba } from './boton-prueba';
import { getT } from '@/lib/i18n/servidor';
import { ahoraMs } from '@/lib/saludo';

// ═══════════════════════════════════════════════════════════════════════════
// LA SECCIÓN «NOTIFICACIONES» — una sola, montada por los seis agentes.
//
// Cada agente necesita su Notificaciones. Aquí no
// hay pestañas —las páginas de agente de Likida son secciones apiladas— así
// que es la última sección de cada una: se llega bajando, no cambiando de
// vista, y el estado del canal se ve junto a la cola que lo dispara.
//
// ── POR QUÉ UN COMPONENTE COMPARTIDO Y NO SEIS COPIAS ────────────────────
//
// La razón es la puerta, no el ahorro de líneas. Esta sección monta una server
// action que ESCRIBE a quién le llegan los correos de una flota: seis copias
// del gateo son seis lugares donde el día que alguien agregue un agente se
// puede olvidar una línea, y el modo de falla dominante del código escrito por
// agentes es exactamente ése (IDOR de autorización, no de SQL). Una sola
// puerta es una sola que auditar, y tiene su prueba.
//
// El gateo NO se hereda de la página. La action es alcanzable por POST directo
// sin pasar por el render, así que re-verifica sesión, permiso y tenant
// ADENTRO, con el tenantId cerrado en el closure cruzado contra el de la
// sesión.
// ═══════════════════════════════════════════════════════════════════════════

/** Falla del lado del "no se pudo leer", que NO es lo mismo que "no hay
 *  nadie": la primera se arregla mirando el log, la segunda capturando
 *  correos. Se distinguen en pantalla porque llevan a acciones opuestas. */
type Lectura =
  | { ok: true; usuarios: UsuarioAvisable[] }
  | { ok: false; error: string };

async function leerUsuarios(tenantId: string, agenteId: string): Promise<Lectura> {
  const { t } = await getT('resto');
  try {
    return { ok: true, usuarios: await usuariosAvisables(tenantId) };
  } catch (err) {
    logger.error('notificaciones.usuarios_ilegibles', {
      tenantId, agente: agenteId, err: err instanceof Error ? err.message : String(err),
    });
    return { ok: false, error: t('ch.no_se_pudieron_leer_las_cuentas') };
  }
}

/** Cuántas cuentas hay por rol y cuántas sin correo: es todo lo que el formulario necesita, así que es todo lo que se le manda. */
function conteoPorRol(usuarios: readonly UsuarioAvisable[]): Record<string, { total: number; sinCorreo: number }> {
  const m: Record<string, { total: number; sinCorreo: number }> = {};
  for (const u of usuarios) {
    const c = m[u.rol] ?? { total: 0, sinCorreo: 0 };
    c.total++;
    if (!u.email?.trim()) c.sinCorreo++;
    m[u.rol] = c;
  }
  return m;
}

export async function SeccionNotificaciones({ tenantId, agenteId, sp }: {
  tenantId: string;
  /** Los `?tenant=`/`?vista=`/`?rol=` de la página: las acciones los reusan para atarse a la flota pintada (MX-002).
   *  Obligatorio: sin ellos la sección pregunta por la flota activa y puede sacar al superadmin de la que está mirando. */
  sp: { vista?: string; tenant?: string; rol?: string };
  agenteId: AgenteId;
}) {
  const { t } = await getT('resto');
  const agente = agentePorId(agenteId);
  // No debería pasar —el id es un literal del catálogo—, pero un agente que no
  // existe no puede tener config: se calla en vez de renderizar una pantalla
  // que escribiría a una llave inventada.
  if (!agente) return null;

  // F70: la lista de cuentas de la flota (nombres y correos) es de quien decide los avisos. Quien no puede configurarlos no ve la sección:
  // las páginas de agente también las abren roles acotados, y lo que se pasa a un componente de cliente viaja entero al navegador.
  if (puedeConfigurarAvisos(await resolverTenantEfectivo(agente.ruta, sp), tenantId, agente)) return null;

  const [lectura, usuarios] = await Promise.all([
    leerConfigNotificaciones(tenantId, agente),
    leerUsuarios(tenantId, agente.id),
  ]);

  const config = 'ok' in lectura ? lectura.ok : null;
  const errorConfig = 'error' in lectura
    ? lectura.error
    : usuarios.ok ? null : usuarios.error;

  // El reparto se calcula sobre la config GUARDADA, nunca sobre lo que hay
  // marcado en pantalla: lo que se enseña es lo que de verdad va a pasar hoy.
  const reparto: Reparto = config && usuarios.ok
    ? repartoDe(usuarios.usuarios, config, agente)
    : { reciben: [], excluidos: [] };

  async function guardar(_prev: EstadoNotificaciones, fd: FormData): Promise<EstadoNotificaciones> {
    'use server';
    const { t } = await getT('resto');
    const objetivo = agentePorId(agenteId);
    if (!objetivo) return { error: 'Ese agente no existe.' };

    const sesion = await resolverTenantAtadoOLanza(objetivo.ruta, sp, tenantId);
    const negado = puedeConfigurarAvisos(sesion, tenantId, objetivo);
    if (negado) {
      logger.warn('notificaciones.acceso_negado', { tenantId, agente: objetivo.id, rol: sesion.rol });
      return { error: negado };
    }

    // El `agente` del formulario se IGNORA para decidir sobre qué se escribe:
    // se usa el del closure. Si se confiara en el campo oculto, un POST
    // fabricado reconfiguraría los avisos de otro agente desde esta página.
    // Se compara, eso sí, y se rechaza el desajuste: es señal de un bug o de
    // un intento, y ninguno de los dos debe guardarse en silencio.
    if (String(fd.get('agente') ?? '') !== objetivo.id) {
      logger.warn('notificaciones.agente_no_coincide', {
        tenantId, esperado: objetivo.id, recibido: String(fd.get('agente') ?? ''),
      });
      return { error: t('ch.la_forma_no_corresponde_a_este') };
    }

    const r = await guardarConfigNotificaciones(tenantId, objetivo, {
      eventos: fd.getAll('eventos').map(String),
      roles: fd.getAll('roles').map(String),
    });
    if (r.error) return { error: r.error };

    logger.info('notificaciones.guardadas', { tenantId, agente: objetivo.id });
    // SIN REDIRECT, a diferencia del resto de las actions de estos agentes.
    // Dos razones: esta sección vive al FINAL de una página larga y un
    // redirect devolvería al usuario arriba; y al no navegar, el query string
    // (?tenant=…&rol=…) lo conserva el navegador solo — no hace falta arrastrar
    // el `sufijo` para esquivar el redirect de `requireSessionTenant`, que es
    // la trampa que documenta `dashboard/sufijo.ts`.
    // Se contesta que SÍ quedó: sin esto el botón no decía nada y parecía no servir.
    return { ok: true };
  }

  /**
   * «Mándate una prueba» (auditoría 4, B5) — el correo que confirma que el
   * canal llega ANTES de que algo se rompa de verdad. Hasta hoy la única
   * forma de saberlo era esperar un incidente real.
   *
   * VA AL PROPIO USUARIO A PROPÓSITO, nunca al reparto: la pregunta que este
   * botón contesta es «¿me llega a MÍ?», y un botón que le manda correos de
   * mentira a todo el equipo entrena a ignorar los reales — el daño exacto
   * que el anti-ruido del motor existe para evitar.
   *
   * NO pasa por `avisar()`: no hay incidente que contar ni marcas que
   * consultar. Su freno es el turno por (usuario, agente) de
   * `prueba-correo.ts` — en memoria y POR INSTANCIA, documentado allá.
   */
  async function mandarPrueba(_prev: EstadoPrueba, _fd: FormData): Promise<EstadoPrueba> {
    'use server';
    const { t } = await getT('resto');
    const objetivo = agentePorId(agenteId);
    if (!objetivo) return { error: 'Ese agente no existe.' };

    // EL MISMO GATEO QUE `guardar`, y por la misma razón: la action es
    // alcanzable por POST directo sin pasar por el render.
    const sesion = await resolverTenantAtadoOLanza(objetivo.ruta, sp, tenantId);
    const negado = puedeConfigurarAvisos(sesion, tenantId, objetivo);
    if (negado) {
      logger.warn('notificaciones.prueba_negada', { tenantId, agente: objetivo.id, rol: sesion.rol });
      return { error: negado };
    }

    // El turno se reclama ANTES de tocar la base: el freno es del botón
    // entero, no solo del envío, y un envío que luego falle lo consume igual
    // (mismo criterio que `reclamarAviso` en el motor).
    const turno = reclamarTurnoDePrueba(`${sesion.userId}:${objetivo.id}`, ahoraMs());
    if (!turno.ok) {
      return { error: t('ch.acabas_de_mandarte_una_prueba_la', { faltanSegundos: turno.faltanSegundos }) };
    }

    // El correo del PROPIO usuario. La sesión no lo trae (`SessionTenant` no
    // tiene email), así que se lee de `app_user` por su userId — y el error
    // se mira POR VALOR: sin esto, una base caída se leería como «no tienes
    // correo» y mandaría a la persona a capturar un dato que sí tiene.
    const { data, error } = await supabaseAdmin()
      .from('app_user').select('email').eq('id', sesion.userId).maybeSingle();
    if (error) {
      logger.error('notificaciones.prueba_correo_ilegible', { tenantId, agente: objetivo.id, err: error.message });
      return { error: t('op.no_se_pudo_leer_el_correo') };
    }
    const correo = ((data?.email as string | null) ?? '').trim();
    if (!correo) {
      return { error: t('ch.tu_cuenta_no_tiene_correo_capturado') };
    }

    // El nombre de la flota es cosmético aquí: si no se puede leer, la
    // prueba sale igual diciendo «tu flota» (mismo criterio que el despacho
    // real, `nombreDeFlota` en el motor).
    const flotaLeida = await supabaseAdmin()
      .from('tenant').select('nombre').eq('id', tenantId).maybeSingle();
    const flota = flotaLeida.error ? null : ((flotaLeida.data?.nombre as string | null) ?? null);

    const envio = await enviarCorreo(correo, avisoDePrueba({ flota, agente: objetivo.nombre }));
    if (envio.ok) {
      logger.info('notificaciones.prueba_enviada', { tenantId, agente: objetivo.id });
    } else {
      logger.warn('notificaciones.prueba_no_enviada', { tenantId, agente: objetivo.id, motivo: envio.motivo });
    }
    const acuse = acuseDeEnvio(envio, correo, t);
    return acuse.enviado ? { enviado: acuse.mensaje } : { error: acuse.mensaje };
  }

  return (
    <Disclosure titulo={t('ch.notificaciones')} resumen={t('ch.de_que_avisa_este_agente_por')}>
      <FormaNotificaciones
        guardar={guardar}
        datos={{
          agente: { id: agente.id, nombre: agente.nombre },
          eventos: eventosDe(agente),
          config,
          errorConfig,
          configDefault: CONFIG_NOTIF_DEFAULT,
          rolesPosibles: rolesQuePueden(agente),
          porRol: conteoPorRol(usuarios.ok ? usuarios.usuarios : []),
          reparto,
          canalListo: correoConfigurado(),
          antiRuido: {
            marcas: MARCAS_DE_INSISTENCIA,
            pisoMinutos: Math.round(PISO_ENTRE_AVISOS_MS / 60_000),
          },
        }}
      />
      <BotonPrueba mandarPrueba={mandarPrueba} canalListo={correoConfigurado()} />
    </Disclosure>
  );
}
