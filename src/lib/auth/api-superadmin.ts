// La puerta compartida de TODAS las rutas /api/admin/* — mapa-prospectos, qa
// y copiloto la reexportan. Las rutas /api no pasan por el layout de /admin
// (su `requireSuperadmin()` no las cubre), así que cada familia re-chequea
// sesión, y hasta esta migración cada una traía su PROPIA copia del chequeo.
//
// AUDITORÍA 25, SEGURIDAD (ALTO, línea 166, REINCIDENTE). SEG-3 (auditoría
// 24) cierra /admin con el segundo factor cuando
// `LIKIDA_SUPERADMIN_MFA=obligatorio` (`guard.ts`, `requireSuperadmin`), pero
// las TRES copias de esta puerta solo comprobaban `rol === 'superadmin'` —
// nunca el veredicto del factor. Una cookie de superadmin phishada (sin el
// factor) seguía entregando la cartera comercial completa
// (mapa-prospectos), las corridas de QA con gasto real de modelo, y el
// historial del copiloto. Consolidar las tres copias en un solo archivo es
// lo que impide que la próxima ruta /api/admin/* vuelva a copiar la versión
// vieja: hay un solo sitio que decide "¿esta sesión de API es un superadmin
// verificado?", y `guard.ts` es la fuente del mismo veredicto para /admin.
//
// Sin sesión: 401. Otro rol: 403. Con MFA exigido y sin verificar: 403.
// Ninguna respuesta dice qué hay detrás.
import { NextResponse } from 'next/server';
import { getSessionTenant, type SessionTenant } from './session';
import { veredictoMfaDeSesion } from './superadmin-mfa';
import { evaluarStepUpAccion, rutaVerificacion, CODIGO_SEGUNDO_FACTOR, type AccionRiesgo } from './stepup';
import { logger } from '@/lib/logger';

function respuestaSegundoFactor(mensaje: string, verificar: string): NextResponse {
  return NextResponse.json({ error: mensaje, codigo: CODIGO_SEGUNDO_FACTOR, verificar }, { status: 403 });
}

/**
 * LA puerta del segundo factor de las APIs que leen la sesión directo (`/api/dashboard/*`, `/api/admin/*`): superadmin por su política,
 * dueño y contador por la de `stepup.ts`. Hasta el 24-dic-2026 solo miraba al superadmin (F51, F52, F55, F82, F83, F99, F117) y el chat
 * contestaba el dinero de la flota a una cookie que el panel ya no dejaba pasar. Conserva el nombre: lo que creció es a quién alcanza.
 */
export async function rechazoMfaSuperadminApi(sesion: SessionTenant, accion: AccionRiesgo = 'acceso_api'): Promise<NextResponse | null> {
  const veredicto = await veredictoMfaDeSesion(sesion);
  if (veredicto !== 'ok') {
    logger.warn('mfa.superadmin_exigido_api', { veredicto });
    return respuestaSegundoFactor('Verifica tu segundo factor para continuar.', rutaVerificacion(veredicto));
  }
  const paso = await evaluarStepUpAccion(sesion.rol, accion, { tenantId: sesion.tenantId, userId: sesion.userId }, { factorInscrito: sesion.factorInscrito });
  return paso ? respuestaSegundoFactor(paso.mensaje, paso.verificar) : null;
}

export async function sesionSuperadmin(): Promise<
  { error: NextResponse; sesion: null } | { error: null; sesion: SessionTenant }
> {
  const s = await getSessionTenant();
  if (!s) return { error: new NextResponse(null, { status: 401 }), sesion: null };
  if (s.rol !== 'superadmin') return { error: new NextResponse(null, { status: 403 }), sesion: null };
  const rechazoMfa = await rechazoMfaSuperadminApi(s);
  if (rechazoMfa) return { error: rechazoMfa, sesion: null };
  return { error: null, sesion: s };
}
