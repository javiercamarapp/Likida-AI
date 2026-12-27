import { NextResponse, type NextRequest } from 'next/server';
import { getSessionTenant } from '@/lib/auth/session';
import { rechazoMfaSuperadminApi } from '@/lib/auth/api-superadmin';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { getPerfilCrudo } from '@/lib/likida/repo';
import { responderEntrevista } from '@/lib/likida/perfil/entrevista-agente';
import { estadoEntrevista, textoPregunta } from '@/lib/likida/perfil/entrevista';
import { tenantEfectivoChat } from '@/app/api/dashboard/chat/tenant';
import { rateLimit } from '@/lib/ratelimit';
import { logger } from '@/lib/logger';
import { vieneDeNuestroSitio } from '@/lib/auth/csrf';
import { leerTextoAcotado } from '@/lib/http/cuerpo_acotado';
import { MAX_CHAT_BYTES } from '../chat/limites';
import { respuestaSiPerfilNiegaApi } from '@/lib/auth/perfil_tenant';
import { escrituraVedadaEnVerComo, MENSAJE_VER_COMO_SOLO_LECTURA } from '@/lib/auth/ver_como';
import { getT } from '@/lib/i18n/servidor';

/** El traductor, pedido SOLO cuando hay un texto que decir. */
const T = () => getT('mensajes');

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// BACKEND-19C2-2 — el tope diario en USD (`createLlmBudget`, dentro de
// `responderEntrevista`) ya frena el gasto agregado, pero nada frenaba la
// TASA: un usuario podía golpear esta ruta decenas de veces por segundo,
// agotando el presupuesto compartido del tenant (bloqueando OCR/cuadre del
// resto de la flota) o saturando el servidor con streams concurrentes.
// Mismo patrón que `../ingesta/tope.ts` (SONDAS_POR_MINUTO): un humano
// conversando no pasa de un puñado por minuto.
const TURNOS_POR_MINUTO = 12;

interface Mensaje { rol: 'usuario' | 'asistente'; texto: string }

function validarMensajes(crudo: unknown): Mensaje[] | null {
  if (!Array.isArray(crudo) || crudo.length === 0) return null;
  const limpios: Mensaje[] = [];
  for (const m of crudo.slice(-12)) {
    const rol = (m as { rol?: unknown })?.rol;
    const texto = (m as { texto?: unknown })?.texto;
    if ((rol !== 'usuario' && rol !== 'asistente') || typeof texto !== 'string' || !texto.trim()) return null;
    limpios.push({ rol, texto: texto.trim().slice(0, 2_000) });
  }
  if (limpios[limpios.length - 1].rol !== 'usuario') return null;
  return limpios;
}

export async function POST(req: NextRequest) {
  // Auditoría 21, BAJO-MEDIO: el chequeo CSRF explícito (SEG-9) solo cubría
  // /api/admin/palette y /v1/*. Autenticada solo por cookie de sesión.
  if (!vieneDeNuestroSitio(req)) {
    logger.warn('onboarding_chat.origen_ajeno', { origen: req.headers.get('origin'), sitio: req.headers.get('sec-fetch-site') });
    return NextResponse.json({ error: (await T()).t('dash.otro_sitio') }, { status: 403 });
  }

  const sesion = await getSessionTenant();
  if (!sesion) return NextResponse.json({ error: 'sin sesion' }, { status: 401 });
  // La entrevista escribe el perfil fiscal: mismo paso que el formulario equivalente (F82/F117).
  const rechazoMfa = await rechazoMfaSuperadminApi(sesion, 'perfil_fiscal');
  if (rechazoMfa) return rechazoMfa;
  if (!puedeVerRuta(sesion.rol, '/dashboard/onboarding')) {
    return NextResponse.json({ error: 'sin acceso' }, { status: 403 });
  }

  const efectivo = await tenantEfectivoChat(sesion, req.nextUrl.searchParams.get('tenant'));
  // AUDITORÍA 24 (auth): `null` con `?tenant=` presente es "no se pudo
  // verificar la flota" (lectura caída), no "sin permiso" — 503, como
  // `resolverTenantApi`. Sin `?tenant=` sigue siendo 403 real.
  if (!efectivo) return NextResponse.json({ error: 'sin acceso' },
    { status: req.nextUrl.searchParams.get('tenant') ? 503 : 403 });
  const negadoPerfil = await respuestaSiPerfilNiegaApi(efectivo.tenantId, req.url);
  if (negadoPerfil) return negadoPerfil;
  // Cada turno guarda en el perfil de la flota: en «ver como» de solo lectura no se escribe.
  if (escrituraVedadaEnVerComo(sesion.rol, efectivo.tenantId)) {
    return NextResponse.json({ error: MENSAJE_VER_COMO_SOLO_LECTURA, codigo: 'solo_lectura' }, { status: 403 });
  }


  if (!(await rateLimit(`onboarding-chat:${sesion.userId}`, TURNOS_POR_MINUTO, 60_000))) {
    return NextResponse.json({ error: 'demasiados turnos seguidos; espera un minuto' }, { status: 429 });
  }

  const lectura = await leerTextoAcotado(req, MAX_CHAT_BYTES);
  if (!lectura.ok) return NextResponse.json({ error: (await T()).t(lectura.motivo === 'demasiado_grande' ? 'dash.cuerpo_grande' : 'dash.cuerpo_invalido') },
    { status: lectura.motivo === 'demasiado_grande' ? 413 : 400 });
  let cuerpo: unknown;
  try { cuerpo = JSON.parse(lectura.texto); } catch { return NextResponse.json({ error: (await T()).t('dash.cuerpo_invalido') }, { status: 400 }); }
  const mensajes = validarMensajes((cuerpo as { mensajes?: unknown })?.mensajes);
  if (!mensajes) return NextResponse.json({ error: (await T()).t('dash.mensajes_invalidos') }, { status: 400 });

  // Mismo recorte que /api/dashboard/chat: el cliente no es frontera.
  const docCrudo = (cuerpo as { documento?: { nombre?: unknown; extracto?: unknown } | null })?.documento;
  const documento = docCrudo && typeof docCrudo.nombre === 'string' && typeof docCrudo.extracto === 'string' && docCrudo.extracto.trim()
    ? { nombre: docCrudo.nombre.trim().slice(0, 120), extracto: docCrudo.extracto.slice(0, 16_000) }
    : null;
  const ultimo = documento
    ? `${mensajes[mensajes.length - 1].texto}\n\nDocumento «${documento.nombre}»:\n${documento.extracto}`
    : mensajes[mensajes.length - 1].texto;
  // A36-R01-03: la pregunta que el cliente creía estar contestando. `undefined`
  // = cliente viejo, sin verificación; `null` = «no queda nada pendiente».
  const idCrudo = (cuerpo as { preguntaId?: unknown })?.preguntaId;
  const preguntaId = typeof idCrudo === 'string' ? idCrudo.slice(0, 80) : idCrudo === null ? null : undefined;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controlador) {
      const manda = (ev: unknown) => {
        try { controlador.enqueue(encoder.encode(`${JSON.stringify(ev)}\n`)); } catch { /* cliente cerró */ }
      };
      try {
        manda({ t: 'paso', fase: 'inicio', tool: 'leer_perfil' });
        let perfil: unknown = {};
        try { perfil = await getPerfilCrudo(efectivo.tenantId); }
        finally { manda({ t: 'paso', fase: 'fin', tool: 'leer_perfil' }); }
        const vigente = estadoEntrevista(perfil);
        if (preguntaId !== undefined && (vigente.siguiente?.id ?? null) !== preguntaId) {
          // El turno anterior SÍ se guardó (la pantalla se cortó antes de verlo):
          // aplicar este «sí» a la pregunta de ahora sería una declaración fiscal
          // que el dueño no hizo. No se interpreta nada.
          manda({
            t: 'fin',
            texto: vigente.siguiente
              ? (await T()).t('dash.onb.ya_guardada', { pregunta: textoPregunta(vigente.siguiente) })
              : (await T()).t('dash.onb.nada_pendiente'),
            chips: vigente.siguiente?.chips ?? [],
            perfilListo: vigente.perfilListo,
            elegiblePeaje: vigente.elegiblePeaje,
            guardado: false,
            siguienteId: vigente.siguiente?.id ?? null,
          });
          return;
        }
        const r = await responderEntrevista({
          tenantId: efectivo.tenantId,
          userId: sesion.userId,
          perfilCrudo: perfil,
          texto: ultimo,
          historial: mensajes.slice(0, -1),
          onPaso: (p) => manda({ t: 'paso', fase: p.fase, tool: p.tool }),
        });
        let siguienteId: string | null | undefined;
        try { siguienteId = estadoEntrevista(await getPerfilCrudo(efectivo.tenantId)).siguiente?.id ?? null; }
        catch { siguienteId = undefined; /* el cliente deja de verificar este turno */ }
        manda({
          t: 'fin',
          siguienteId,
          texto: r.texto,
          chips: r.chips,
          perfilListo: r.perfilListo,
          elegiblePeaje: r.elegiblePeaje,
          guardado: r.guardado,
        });
      } catch (e) {
        // OPERABILIDAD-19C2-6: sin tenantId/userId, un fallo aquí es un
        // issue de log genérico sin forma de saber a qué flota afectó.
        logger.error('onboarding_chat.turno', { tenantId: efectivo.tenantId, userId: sesion.userId, err: e instanceof Error ? e.message : String(e) });
        manda({ t: 'error', error: (await T()).t('dash.onb.no_guardo') });
      } finally {
        try { controlador.close(); } catch { /* ya cerrado */ }
      }
    },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
