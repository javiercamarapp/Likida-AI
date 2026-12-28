import type { Metadata } from 'next';
import { etiquetaEvento } from '../compliance/etiqueta-evento';
import { requireSuperadmin } from '@/lib/auth/guard';
import { sentryActivo } from '@/lib/observability/sentry';
import { alertaConfigurada } from '@/lib/observability/alerta';
import { leerONull } from '@/lib/observability/leer_o_null';
import { correoConfigurado } from '@/lib/correo/enviar';
import { cofreConfigurado } from '@/lib/likida/conectores/cofre';
import { envHealth, faltantes, type EnvGroup } from '@/lib/env';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { redisConfigurado } from '@/lib/ratelimit';
import { getAgentesParados } from '@/lib/admin/agentes-parados';
import { leerResumenBandeja } from '@/lib/admin/cola-aprobacion';
import { CRONS, detalleLatidos, leerEstado30Dias, type ComponenteEstado, type DiaEstado } from '@/lib/admin/salud';
import { getSLOs } from '@/lib/admin/slo';
import { getEventosSeguridad } from '@/lib/seguridad/eventos';
import { evaluarFuentes, resumirFuentes } from '@/lib/likida/fuentes/estado';
import { entradasDeLatidos, RELOJ_DE_FUENTE } from '@/lib/likida/fuentes/desde_latidos';
import { filasDeEvaluaciones } from '@/lib/likida/fuentes/texto';
import { leerSilencioWebhook } from '@/lib/likida/fuentes/leer';
import { fechaCorta, fechaHoraMx, hoyMx, numero, porcentaje } from '@/lib/formato';
import { Calendario } from '@/app/ui-proto/visual/graficas-visual';
import { getT } from '@/lib/i18n/servidor';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import { ahoraMs } from '@/lib/saludo';
import { BotonEnlace, EncabezadoPagina, FilaLista, Insignia, Lista, Pila, Rejilla, SinDato, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { PestanasBo } from '../bo/piezas-bo';
import { Plegado, VacioCorto } from '../bo/por-mes';
import { TablaServicios, TONO_RENGLON, type RenglonSistema } from '../bo/renglones';
import { cadaCuanto, desdeHace, nombreReloj } from '../crons/estado-relojes';
import { QuemaSlo, leerQuema } from '../quema-slo';
import { BloqueAgentesParados } from './agentes-parados';
import '../bo/bo.css';
import { LogosMarca } from '@/app/ui-proto/logo-marca';
import type { MarcaId } from '@/app/ui-v2/componentes/marca-integracion';

export const dynamic = 'force-dynamic';

// ═══════════════════════════════════════════════════════════════════════════
// Salud del sistema / SRE — cada renglón está MEDIDO o dice "no medido".
//
// La versión anterior pintaba `<Semaphore estado="ok" etiqueta="Conectado">`
// FIJO para Sentry, Vercel y Supabase (auditoría 4, D3): un semáforo que no
// puede ponerse en rojo no es un semáforo, es decoración — y en la única
// pantalla que existe para preguntar "¿está vivo el sistema?", un verde de
// adorno es la mentira más cara posible. Regla del repo: un rótulo tiene que
// ser verdad.
//
// Qué puede afirmar cada renglón sin mentir:
//   · Sentry: solo que el DSN ESTÁ configurado. Que Sentry reciba de verdad no
//     se puede probar desde aquí sin mandar un evento — por eso el rótulo dice
//     "configurado", nunca "conectado".
//   · Supabase: una consulta real y barata (HEAD + count sobre `tenant`), con
//     el error comprobado POR VALOR y bajo el tope de `acotada` — una base
//     caída se dice, no se lee como "todo bien".
//   · Vercel: NO hay medición disponible desde adentro (medirse a sí mismo
//     respondiendo no dice nada: si esta página renderiza, Vercel contestó).
//     Neutral honesto con el link al panel, que es donde sí se mide.
//
// AUDITORÍA DEL 14-AGO — cuatro dependencias que sí tienen medición y estaban
// fuera del radar de esta pantalla entraron como renglones:
//   · `LIKIDA_COFRE_LLAVE` (`cofreConfigurado()`): sin ella el cofre no puede
//     cifrar y guardar credenciales de conectores — `cifrar()` LANZA a
//     propósito, porque guardarlas en claro no es una opción.
//   · `CRON_SECRET`: los tres crons (escalar, facturar, purgar) devuelven 500
//     SIN él, a propósito — un 200 dejaría el cron verde en Vercel sin haber
//     hecho nada.
//   · QStash (`UPSTASH_QSTASH_TOKEN` + las dos signing keys): la cola que
//     rompe el techo de 300 s del cron de facturación. El caso peligroso es el
//     PARCIAL: con token pero sin llaves, el cron encola y el callback rechaza
//     con 503 — el lote se queda encolado sin procesarse.
//   · Stripe / Facturapi / CLABE ya se miden en Costos & Facturación — se
//     enlaza, no se duplica la medición (dos copias del mismo semáforo se
//     desincronizan al primer cambio).
//
// AUDITORÍA EXTERNA DEL 15-AGO (P1) — una quinta: `redisConfigurado()`
// (Upstash Redis, `UPSTASH_REDIS_REST_URL`/`TOKEN`). Sin ella `rateLimit`
// sigue funcionando pero cae al Map en memoria de cada instancia: en Vercel,
// "10 intentos" se vuelven "10 × instancias en paralelo". Se mide con la
// MISMA función que ya usa `ratelimit.ts` para decidir su backend — ver la
// nota de `renglonRatelimit()`.
// ═══════════════════════════════════════════════════════════════════════════

/** `j***@dominio` — el renglón confirma A DÓNDE alertan los cron sin dejar el
 *  correo completo en una pantalla que puede acabar en una captura. */
function ofuscado(correo: string): string {
  const arroba = correo.indexOf('@');
  if (arroba <= 0) return '***';
  return `${correo[0]}***@${correo.slice(arroba + 1)}`;
}

/**
 * La consulta más barata que prueba el camino completo hasta Postgres: HEAD + count no trae filas, solo la cabecera con el conteo.
 */
async function medirSupabase(): Promise<RenglonSistema> {
  const { t: tx } = await getT('admin_sistema');
  const base = {
    titulo: tx('salud_sistema.base_de_datos_supabase'),
    link: { href: 'https://supabase.com/dashboard', texto: tx('salud_sistema.abrir_el_panel_de_supabase') },
  };
  try {
    // supabase-js reporta POR VALOR: sin comprobar `error`, una base caída se leería como "respondió". Ver `exigir()` en analytics.ts.
    const { error } = await acotada(
      supabaseAdmin().from('tenant').select('id', { count: 'exact', head: true }),
      'salud.tenant',
    );
    if (error) {
      return { ...base, tono: 'bad', etiqueta: tx('salud_sistema.no_respondio'), detalle: tx('salud_sistema.no_respondio_2', { message: error.message }) };
    }
    return { ...base, tono: 'ok', etiqueta: tx('salud_sistema.respondio'), detalle: tx('salud_sistema.se_hizo_una_consulta_real_al') };
  } catch (e) {
    // `supabaseAdmin()` lanza si faltan sus variables; también es "no respondió".
    return { ...base, tono: 'bad', etiqueta: tx('salud_sistema.no_respondio'), detalle: tx('salud_sistema.no_respondio_3', { v: e instanceof Error ? e.message : String(e) }) };
  }
}

function renglonAlerta(tx: TSistema = T_SISTEMA_ES): RenglonSistema {
  const titulo = tx('salud_sistema.aviso_al_operador_cuando_algo_falla');
  const correo = process.env.ALERTA_EMAIL;
  if (alertaConfigurada() && correo) {
    return {
      titulo, tono: 'ok', etiqueta: tx('salud_sistema.avisos_a', { correo: ofuscado(correo) }),
      detalle: tx('salud_sistema.cuando_un_reloj_falla_sale_un'),
    };
  }
  if (!correo) {
    return {
      titulo, tono: 'warn', etiqueta: tx('salud_sistema.sin_destinatario'),
      detalle: tx('salud_sistema.los_fallos_de_los_relojes_no'),
      arreglo: tx('salud_sistema.falta_la_variable_alerta_email_en'),
    };
  }
  // Hay dirección pero el correo (Resend) no está configurado: la alerta no tiene por dónde salir. Decirlo "listo" sería el mismo verde de adorno.
  return {
    titulo, tono: 'warn', etiqueta: tx('salud_sistema.correo_sin_configurar'),
    detalle: tx('salud_sistema.hay_direccion_de_aviso_pero_el'),
    arreglo: tx('salud_sistema.faltan_resend_api_key_o_resend'),
  };
}

/** El cofre de credenciales de conectores. La medición es la misma que usa la pantalla de conectores: `cofreConfigurado()` — presente Y
 *  de al menos 32 caracteres, no solo presente. */
function renglonCofre(tx: TSistema = T_SISTEMA_ES): RenglonSistema {
  const titulo = tx('salud_sistema.cofre_de_credenciales');
  return cofreConfigurado()
    ? { titulo, tono: 'ok', etiqueta: tx('salud_sistema.llave_puesta'), detalle: tx('salud_sistema.las_credenciales_de_los_conectores_rastreo') }
    : {
      titulo, tono: 'warn', etiqueta: tx('salud_sistema.ausente_o_demasiado_corta'),
      detalle: tx('salud_sistema.el_cofre_no_puede_guardar_credenciales'),
      arreglo: tx('salud_sistema.falta_likida_cofre_llave_o_tiene'),
    };
}

/** Sin `CRON_SECRET`, TODOS los relojes devuelven error A PROPÓSITO (`puertaCron`): un 200 dejaría el reloj verde en Vercel sin haber
 *  hecho nada. La cuenta sale de `CRONS`, la misma constante que `salud.test.ts` cruza contra vercel.json: no se puede desfasar. */
function renglonCronSecret(tx: TSistema = T_SISTEMA_ES): RenglonSistema {
  const titulo = tx('salud_sistema.clave_de_los_relojes');
  return process.env.CRON_SECRET
    ? {
      titulo, tono: 'ok', etiqueta: tx('salud_sistema.configurada'),
      detalle: tx('salud_sistema.los_relojes_la_exigen_en_cada', { length: CRONS.length }),
    }
    : {
      titulo, tono: 'bad', etiqueta: tx('salud_sistema.sin_clave_los_relojes_no_corren'),
      detalle: tx('salud_sistema.los_relojes_devuelven_error_sin_ella', { length: CRONS.length }),
      arreglo: tx('salud_sistema.falta_cron_secret_en_el_servidor'),
    };
}

/** QStash: presencia de las TRES variables. El estado parcial (token sin llaves) es el peligroso: el reloj encola y la respuesta de vuelta se rechaza. */
function renglonQstash(tx: TSistema = T_SISTEMA_ES): RenglonSistema {
  const titulo = tx('salud_sistema.cola_de_facturacion_qstash');
  const token = !!process.env.UPSTASH_QSTASH_TOKEN;
  const llaves = !!process.env.QSTASH_CURRENT_SIGNING_KEY && !!process.env.QSTASH_NEXT_SIGNING_KEY;
  if (token && llaves) {
    return {
      titulo, tono: 'ok', etiqueta: tx('salud_sistema.token_y_llaves_de_firma_presentes'),
      detalle: tx('salud_sistema.el_reloj_de_facturacion_puede_encolar'),
    };
  }
  if (token && !llaves) {
    return {
      titulo, tono: 'bad', etiqueta: tx('salud_sistema.token_sin_llaves_de_firma'),
      detalle: tx('salud_sistema.el_reloj_encola_el_lote_pero'),
      arreglo: tx('salud_sistema.faltan_qstash_current_signing_key_y_qstash_next_signing_key'),
    };
  }
  return {
    titulo, tono: 'warn', etiqueta: tx('salud_sistema.sin_configurar'),
    detalle: tx('salud_sistema.sin_la_cola_el_reloj_de'),
    arreglo: tx('salud_sistema.falta_upstash_qstash_token'),
  };
}

/** Límite de intentos distribuido (auditoría externa 15-ago, P1). Sin las dos variables de Upstash Redis, `rateLimit` sigue funcionando
 *  pero cae al Map en memoria de CADA instancia — en Vercel, "10 intentos" se vuelven "10 × instancias en paralelo": no hay límite
 *  global. Mismo `bad` que Sentry: no es "un lote grande se corta", es "la protección contra fuerza bruta no protege". */
function renglonRatelimit(tx: TSistema, etiquetaParcial: string): RenglonSistema {
  const titulo = tx('salud_sistema.limite_de_intentos_upstash_redis');
  return redisConfigurado()
    ? {
      titulo, tono: 'ok', etiqueta: tx('salud_sistema.configurado'),
      detalle: tx('salud_sistema.el_conteo_de_intentos_de_login'),
    }
    : {
      titulo, tono: 'bad', etiqueta: etiquetaParcial,
      detalle: tx('salud_sistema.el_limite_vive_en_la_memoria'),
      arreglo: tx('salud_sistema.faltan_upstash_redis_rest_url_y_token'),
    };
}

const nombreGrupo = (tx: TSistema = T_SISTEMA_ES): Record<EnvGroup, string> => ({
  llm: tx('salud_sistema.ia_openrouter'),
  whatsapp: 'WhatsApp Cloud API',
  supabase: tx('salud_sistema.supabase_llaves'),
});

const MARCAS_FUENTE: Record<string, readonly MarcaId[]> = { whatsapp: ['whatsapp'], correo: ['gmail', 'outlook'], gps: ['samsara', 'geotab', 'wialon', 'navixy'], sat: ['sat'] };
const logoFuente = (id: string) => (MARCAS_FUENTE[id] ? <LogosMarca ids={MARCAS_FUENTE[id]} tam="m" /> : undefined);

const DIA_MS = 86_400_000;
/** Cuántas tareas se listan en la portada: primero las que tienen algo; las demás viven en su pestaña. */
const TOPE_TAREAS = 7;

/** La disponibilidad de 30 días de un componente (muestras buenas entre muestras tomadas). Sin muestras no hay cifra. */
function disponibilidadDe(dias: DiaEstado[] | null, componente: ComponenteEstado): string | undefined {
  const suyos = (dias ?? []).filter((d) => d.componente === componente);
  const muestras = suyos.reduce((n, d) => n + d.muestras, 0);
  return muestras === 0 ? undefined : porcentaje((suyos.reduce((n, d) => n + d.ok, 0) / muestras) * 100, 2);
}

/**
 * Salud del sistema (prototipo `bo-salud`): si algo falla, se ve aquí antes de que lo note una flota. Cada lectura cae por su lado y NINGUNA
 * tumba la pantalla: una fuente ciega dice «sin dato», nunca un cero ni un verde de cortesía. Absorbió de la consola `/admin` los objetivos en
 * quema y los agentes parados, y de «Incidentes» los eventos de seguridad de severidad alta.
 */
export default async function SaludSistemaPage() {
  const { t: tx } = await getT('admin_sistema');
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const { t: tb } = await getT('admin_bo');
  const { t: ti } = await getT('admin_inicio');
  const { t: td } = await getT('admin_dinero');
  const { t: tf } = await getT('fuentes');
  const { t: tMon } = await getT('monitoreo');
  const { t: tv, idioma } = await getT('vis_admin');
  const ahora = ahoraMs();
  const salud = envHealth();
  const NOMBRE_GRUPO = nombreGrupo(tx);
  const falta = faltantes();
  const [supabase, latidos, slos, quemaSlo, silencio, dias, eventos, parados, cola] = await Promise.all([
    medirSupabase(),
    leerONull('admin.salud.latidos', () => detalleLatidos()),
    leerONull('admin.salud.slos', () => getSLOs()),
    leerQuema(),
    leerONull('admin.salud.sin_silencio_webhook', () => leerSilencioWebhook()),
    leerONull('admin.salud.sin_30_dias', () => leerEstado30Dias()),
    leerONull('admin.salud.sin_eventos', () => getEventosSeguridad(200)),
    getAgentesParados(ahora),
    leerResumenBandeja(ahora),
  ]);
  const evalsFuentes = evaluarFuentes(entradasDeLatidos(latidos), ahora);
  const resumenFuentes = resumirFuentes(evalsFuentes);
  const noLeido = tb('comun.no_se_pudo_leer');

  const renglones: RenglonSistema[] = [
    sentryActivo()
      ? {
        titulo: tx('salud_sistema.errores_sentry'), tono: 'ok', etiqueta: tx('salud_sistema.destino_de_errores_puesto'),
        detalle: tx('salud_sistema.hay_a_donde_mandar_los_errores'),
        link: { href: 'https://sentry.io', texto: tx('salud_sistema.abrir_sentry') },
      }
      : {
        titulo: tx('salud_sistema.errores_sentry'), tono: 'bad', etiqueta: tb('sal.sin_rastreo'),
        detalle: tx('salud_sistema.los_errores_solo_quedan_en_el'),
        arreglo: tx('salud_sistema.falta_el_dsn_de_sentry_en'),
        link: { href: 'https://sentry.io', texto: tx('salud_sistema.abrir_sentry') },
      },
    { ...supabase, disponibilidad: disponibilidadDe(dias, 'base') },
    { disponibilidad: disponibilidadDe(dias, 'correo'), ...(correoConfigurado()
      ? { titulo: tx('salud_sistema.correo_resend'), tono: 'ok', etiqueta: tx('salud_sistema.configurado'), detalle: tx('salud_sistema.hay_llave_y_dominio_remitente_los') }
      : {
        titulo: tx('salud_sistema.correo_resend'), tono: 'warn', etiqueta: tx('salud_sistema.sin_configurar'),
        detalle: tx('salud_sistema.ningun_aviso_por_correo_sale_esperado'),
        arreglo: tx('salud_sistema.faltan_resend_api_key_o_resend'),
      } satisfies RenglonSistema) } as RenglonSistema,
    renglonAlerta(tx),
    { ...renglonCronSecret(tx), disponibilidad: disponibilidadDe(dias, 'crons') },
    renglonCofre(tx),
    renglonQstash(tx),
    renglonRatelimit(tx, tb('sal.limite_parcial')),
    {
      titulo: tx('salud_sistema.disponibilidad_y_despliegues_vercel'), tono: 'neutral', disponibilidad: disponibilidadDe(dias, 'app'), etiqueta: tx('salud_sistema.no_medido'),
      // Un verde fijo aquí es mentira; un neutral honesto no. Desde adentro no hay nada que medir: si esta página renderiza, Vercel ya contestó.
      detalle: tx('salud_sistema.no_se_mide_desde_aqui_abre'),
      link: { href: 'https://vercel.com/dashboard', texto: tx('salud_sistema.abrir_el_panel_de_vercel') },
    },
    {
      titulo: tx('salud_sistema.cobro_timbrado_y_cuenta_de_transferencias'), tono: 'neutral', etiqueta: tx('salud_sistema.medidos_en_planes_y_cobro'),
      // Se ENLAZA, no se duplica: esos tres ya tienen semáforo medido allá, y dos copias del mismo semáforo se desincronizan al primer cambio.
      detalle: tx('salud_sistema.el_cobro_stripe_el_timbrado_de'),
      link: { href: '/admin/costos-facturacion', texto: tx('salud_sistema.ir_a_planes_y_cobro') },
    },
    ...(Object.keys(NOMBRE_GRUPO) as EnvGroup[]).map((g): RenglonSistema => (
      salud[g]
        ? { titulo: tx('salud_sistema.variables_de', { grupo: NOMBRE_GRUPO[g] }), tono: 'ok', disponibilidad: g === 'whatsapp' ? disponibilidadDe(dias, 'whatsapp') : undefined, etiqueta: tx('salud_sistema.completas'), detalle: tx('salud_sistema.todas_las_variables_del_grupo_estan') }
        : {
          titulo: tx('salud_sistema.variables_de', { grupo: NOMBRE_GRUPO[g] }), tono: 'bad', etiqueta: tx('salud_sistema.incompletas'),
          detalle: tx('salud_sistema.faltan_variables_de_este_grupo_en'),
          arreglo: tx('salud_sistema.faltan_variables', { lista: (falta[g] ?? []).join(', ') }),
        }
    )),
  ];

  // Los «no medido» (neutral) no cuentan ni a favor ni en contra.
  const mal = renglones.filter((r) => r.tono === 'bad' || r.tono === 'warn');
  const resto = renglones.filter((r) => !mal.includes(r));
  const nBien = resto.filter((r) => r.tono === 'ok').length;
  const tabla = (filas: RenglonSistema[], abrirPrimero = false) => (
    <TablaServicios
      renglones={filas} abrirPrimero={abrirPrimero} etiqueta={tb('sal.servicios')} sinDato={<SinDato texto={tb('comun.sin_dato')} />}
      columnas={{ servicio: tx('salud_sistema.col_servicio'), estado: tx('salud_sistema.estado'), disponibilidad: tb('sal.disponibilidad'), enlace: tx('salud_sistema.col_enlace') }}
      comoArreglar={tx('crons_vista.como_arreglarlo')}
    />
  );

  // ── Tareas programadas: primero las que no laten o fallaron ──
  const nombres = nombreReloj(tx);
  const tareas = latidos === null ? null : CRONS.map((c) => {
    const l = latidos[c];
    const tono = l.estado === 'vencido' || l.ultimoEstado === 'fallo' ? 'critico' as const : l.estado === 'sin_latido' || l.ultimoEstado === 'parcial' ? 'alerta' as const : 'ok' as const;
    const texto = l.estado === 'vencido' ? tb('sal.retraso') : l.estado === 'sin_latido' ? tb('sal.nunca') : l.ultimoEstado === 'fallo' ? tb('sal.fallo') : l.ultimoEstado === 'parcial' ? tb('sal.parcial') : tb('sal.correcta');
    return { c, l, tono, texto, orden: tono === 'critico' ? 0 : tono === 'alerta' ? 1 : 2 };
  }).sort((a, b) => a.orden - b.orden);

  const tareasMal = (tareas ?? []).filter((x) => x.tono !== 'ok');
  const listaTareas = (filas: NonNullable<typeof tareas>) => (
    <Lista etiqueta={tb('tab.tareas')}>
      {filas.map(({ c, l, tono, texto }) => (
        <FilaLista key={c} icono="clock" titulo={nombres[c]} sub={`${cadaCuanto(l.cadenciaMs, tx)} · ${tb('sal.ultima', { hace: desdeHace(l.haceMin, tx) })}`} fin={<Insignia tono={tono}>{texto}</Insignia>} />
      ))}
    </Lista>
  );

  // ── Incidentes de 7 días: días con caídas medidas, señales de seguridad de severidad alta y el silencio de WhatsApp ──
  const desde = ahora - 7 * DIA_MS;
  // Las caídas medidas de cada uno de los 30 días (hora de México, como las guarda la base). Un día sin revisiones es «sin medición», no cero.
  const caidasPorDia = dias === null || dias.length === 0 ? null : Array.from({ length: 30 }, (_, i) => {
    const dia = hoyMx(new Date(ahora - (29 - i) * DIA_MS));
    const suyos = dias.filter((d) => d.dia === dia && d.muestras > 0);
    const valor = suyos.length === 0 ? null : suyos.reduce((n, d) => n + d.caidas, 0);
    return { dia, valor, texto: valor === null ? tv('salud.dia_sin', { dia: fechaCorta(dia, idioma) }) : tv('salud.dia', { dia: fechaCorta(dia, idioma), n: numero(valor) }) };
  });
  const incidentes = [
    ...(silencio?.hayAlerta ? [{ clave: 'silencio', cuando: ahora, titulo: tf('conexiones.silencio', { horas: silencio.umbralHoras, viajes: silencio.viajesAbiertos ?? 0 }), sub: '', tono: 'alerta' as const }] : []),
    ...(dias ?? []).filter((d) => d.caidas > 0 && Date.parse(`${d.dia}T12:00:00Z`) >= desde)
      .map((d) => ({ clave: `${d.componente}-${d.dia}`, cuando: Date.parse(`${d.dia}T12:00:00Z`), titulo: tb('sal.caida', { que: tb(`sal.comp_${d.componente}`) }), sub: `${fechaCorta(d.dia)} · ${tb('sal.caida_sub', { n: d.caidas, total: d.muestras })}`, tono: 'critico' as const })),
    ...(eventos ?? []).filter((e) => e.severidad === 'alta' && Date.parse(e.creadoEn) >= desde)
      .map((e) => ({ clave: e.id, cuando: Date.parse(e.creadoEn), titulo: `${etiquetaEvento(tb, e.tipo)}${e.repeticiones > 1 ? ` ×${e.repeticiones}` : ''}`, sub: `${fechaHoraMx(e.creadoEn)} · ${e.origen}`, tono: 'critico' as const })),
  ].sort((a, b) => b.cuando - a.cuando);
  const sinIncidentes = dias === null || eventos === null;
  const enQuema = quemaSlo?.filter((e) => e.nivel === 'pagina' || e.nivel === 'ticket').length ?? 0;
  const incumplidos = slos?.filter((x) => x.cumple === false) ?? [];

  return (
    <>
      <EncabezadoPagina titulo={tb('sal.titulo')} sub={tb('sal.sub')} acciones={<BotonEnlace href="/admin/salud-sistema" icono="refresh">{tb('comun.actualizar')}</BotonEnlace>} />
      <PestanasBo grupo="salud" activa="/admin/salud-sistema" t={tb} />

      <Tarjeta variante={mal.length || tareasMal.length ? 'soft' : undefined}>
        <div className="row bo-resumen">
          <Insignia tono={mal.length || tareasMal.length ? 'alerta' : 'ok'}>{mal.length === 0 ? (tareasMal.length === 0 ? tb('sal.todo_bien') : tareasMal.length === 1 ? tb('sal.tarea_aviso_una') : tb('sal.tareas_aviso', { n: tareasMal.length })) : mal.length === 1 ? tb('sal.degradado_uno') : tb('sal.degradados', { n: mal.length })}</Insignia>
          <span className="muted sp">{(mal.length ? mal.map((r) => r.titulo) : tareasMal.map((x) => nombres[x.c])).join(' · ')}</span>
        </div>
      </Tarjeta>

      <Rejilla cols="g21" clase="mt bo-arriba">
        <Pila>
          <Tarjeta titulo={tb('sal.servicios')} variante="flush">
            {mal.length > 0 ? tabla(mal, true) : <div className="bo-pie"><VacioCorto titulo={tb('sal.todo_en_orden')} icono="checkc" /></div>}
            <Plegado clase="" titulo={tb(nBien === 1 ? 'sal.bien_uno' : 'sal.bien_n', { n: nBien })} resumen={<Insignia tono="gris">{tb('sal.sin_medir', { n: resto.length - nBien })}</Insignia>}>{tabla(resto)}</Plegado>
          </Tarjeta>
          <Tarjeta titulo={tb('sal.incidentes')}>
            {incidentes.length === 0
              ? <VacioCorto titulo={sinIncidentes ? noLeido : tb('sal.sin_incidentes')} sub={sinIncidentes ? tb('sal.sin_leer_incidentes') : tb('sal.sin_incidentes_sub')} icono={sinIncidentes ? 'alert' : 'checkc'} />
              : (
                <>
                  <Lista etiqueta={tb('sal.incidentes')}>
                    {incidentes.slice(0, 6).map((i) => <FilaLista key={i.clave} icono="alert" titulo={i.titulo} sub={i.sub} fin={<Insignia tono={i.tono}>{tb(i.tono === 'critico' ? 'sal.grave' : 'sal.atencion')}</Insignia>} />)}
                  </Lista>
                  {incidentes.length > 6 || sinIncidentes ? <p className="muted sm mt">{incidentes.length > 6 ? tb('sal.y_mas', { n: incidentes.length - 6 }) : tb('sal.sin_leer_incidentes')}</p> : null}
                </>
              )}
          </Tarjeta>
        </Pila>
        <Pila>
        <Tarjeta titulo={tb('tab.tareas')} accion={<BotonEnlace href="/admin/crons" variante="g" tam="sm">{tb('comun.ver_todas')}</BotonEnlace>}>
          {tareas === null ? <Vacio titulo={noLeido} icono="alert" /> : (
            <>
              {tareasMal.length > 0 ? listaTareas(tareasMal.slice(0, TOPE_TAREAS)) : <VacioCorto titulo={tb('sal.tareas_todas_bien')} icono="checkc" />}
              {tareasMal.length > TOPE_TAREAS ? <p className="muted sm mt">{tb('sal.y_mas', { n: tareasMal.length - TOPE_TAREAS })}</p> : null}
              {tareas.length > tareasMal.length ? <Plegado titulo={tb('sal.tareas_bien', { n: tareas.length - tareasMal.length })}>{listaTareas(tareas.filter((x) => x.tono === 'ok'))}</Plegado> : null}
            </>
          )}
        </Tarjeta>
        {caidasPorDia ? (
          <Tarjeta titulo={tv('salud.calendario')}>
            <Calendario
              dias={caidasPorDia} iniciales={tv('salud.iniciales').split(',')} aria={tv('salud.calendario')}
              leyenda={{ menos: tv('salud.ninguna'), mas: tv('salud.mas'), sinDato: tv('salud.sin_medicion') }}
            />
          </Tarjeta>
        ) : null}
        </Pila>
      </Rejilla>

      <Rejilla cols="g2" clase="mt">
        <Plegado
          clase="" titulo={tMon('quema.titulo')}
          resumen={quemaSlo === null || slos === null ? <Insignia tono="alerta">{noLeido}</Insignia>
            : enQuema + incumplidos.length > 0 ? <Insignia tono="critico">{tb('sal.slo_mal', { n: enQuema + incumplidos.length })}</Insignia>
              : quemaSlo.every((e) => e.nivel === 'sin_medir') ? <Insignia tono="gris">{tx('salud_sistema.no_medido')}</Insignia> : <Insignia tono="ok">{tb('sal.slo_ok')}</Insignia>}
        >
          <QuemaSlo evaluaciones={quemaSlo} t={tMon} />
          {slos === null ? <p className="muted sm mt">{tx('salud_sistema.no_se_pudieron_medir_los_objetivos')}</p> : null}
          {incumplidos.length > 0 ? (
            <>
              <h3 className="mt">{tx('salud_sistema.objetivos_que_no_se_cumplen')}</h3>
              <Lista>
                {incumplidos.map((x) => <FilaLista key={x.clave} icono="alert" titulo={x.nombre} sub={`${x.medido} · ${tb('sal.objetivo', { objetivo: x.objetivo })} · ${x.ventana}`} fin={<Insignia tono="critico">{tb('sal.no_cumple')}</Insignia>} />)}
              </Lista>
            </>
          ) : null}
        </Plegado>
        <Plegado clase="" titulo={tf('admin.titulo')} resumen={<Insignia>{tf('conexiones.resumen', { alDia: resumenFuentes.alDia, total: resumenFuentes.total })}</Insignia>}>
          <Lista etiqueta={tf('admin.titulo')}>
            {filasDeEvaluaciones(evalsFuentes, tf, (e) => tf('admin.reloj', { cron: RELOJ_DE_FUENTE[e.id] })).map((f) => (
              <FilaLista key={f.id} icono="plug" logo={logoFuente(f.id)} titulo={f.nombre} sub={f.detalle} fin={<Insignia tono={TONO_RENGLON[f.tono]}>{f.rotulo}</Insignia>} />
            ))}
          </Lista>
        </Plegado>
      </Rejilla>

      <div className="mt"><BloqueAgentesParados datos={parados} cola={cola} t={ti} td={td} tv={tv} /></div>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('sal.titulo') };
}
