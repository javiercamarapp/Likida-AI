// ═══════════════════════════════════════════════════════════════════════════
// POST /api/mcp/oauth/registro — Dynamic Client Registration (RFC 7591).
//
// Claude y ChatGPT se registran solos ANTES de la primera autorización: nos
// mandan su nombre y sus redirect_uris y reciben un client_id. El registro es
// ABIERTO a propósito — así lo consumen ambos clientes— y eso NO regala nada:
// un cliente registrado no es una credencial, es un par (id, redirect_uris)
// que acota a dónde puede viajar un código. Sin sesión del panel y sin PKCE
// correcto, un client_id no compra nada.
//
// Lo que sí se acota es la TASA (10/min por IP): un registro es un insert, y
// un escáner en bucle no tiene por qué escribir mil filas por hora. Y, desde F18
// (escaneo 2-dic-2026), el TOTAL: el tope por IP no frena a quien rota IPs, así que
// `registrarCliente` lleva sus propios techos GLOBALES (cola de pendientes y altas
// automáticas por hora, ver `lib/mcp/oauth.ts`) y cuando se llenan contesta 503.
// ═══════════════════════════════════════════════════════════════════════════

import { NextResponse } from 'next/server';
import { rateLimit, clientIp } from '@/lib/ratelimit';
import { verificarTurnstile } from '@/lib/seguridad/turnstile';
import { registrarCliente } from '@/lib/mcp/oauth';
import { leerTextoAcotado } from '@/lib/http/cuerpo_acotado';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TASA_REGISTRO = 10;
const VENTANA_MS = 60_000;
// F76: cuota de altas NUEVAS por origen, muy por debajo de los techos de toda la plataforma (120 por hora; 50 en cola), para que un solo
// origen no los llene. `clientIp` ya agrupa las direcciones IPv6 por prefijo. Un registro que se reutiliza no la gasta.
const ALTAS_POR_HORA = 12;
const ALTAS_POR_DIA = 30;
const HORA_MS = 60 * 60_000;

export async function POST(req: Request) {
  const ip = clientIp(req);
  if (!(await rateLimit(`mcp:oauth:registro:${ip}`, TASA_REGISTRO, VENTANA_MS))) {
    return NextResponse.json(
      { error: 'invalid_client_metadata', error_description: `Máximo ${TASA_REGISTRO} registros por minuto.` },
      { status: 429 },
    );
  }

  let cuerpo: Record<string, unknown>;
  try {
    const lectura = await leerTextoAcotado(req, 16 * 1024);
    if (!lectura.ok) {
      return NextResponse.json({ error: 'invalid_client_metadata', error_description: 'La metadata excede el tamaño permitido.' }, { status: 400 });
    }
    cuerpo = JSON.parse(lectura.texto) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'invalid_client_metadata', error_description: 'El cuerpo tiene que ser JSON.' }, { status: 400 });
  }

  // S-03: Turnstile en OBSERVACION para esta superficie (los clientes OAuth son maquinas que no resuelven retos; ver
  // `lib/seguridad/turnstile.ts`). Si alguien la pone en TURNSTILE_SUPERFICIES, el token va en `turnstile_token` o en
  // la cabecera `x-turnstile-token`.
  const tokenTs = typeof cuerpo.turnstile_token === 'string' ? cuerpo.turnstile_token : req.headers.get('x-turnstile-token');
  const turnstile = await verificarTurnstile({ token: tokenTs, superficie: 'mcp_register' });
  if (!turnstile.ok) {
    return NextResponse.json({ error: 'access_denied', error_description: 'Verificación fallida.' }, { status: 403 });
  }

  const r = await registrarCliente(cuerpo.client_name, cuerpo.redirect_uris, {
    cupoDeOrigen: async () => (await rateLimit(`mcp:oauth:altas-hora:${ip}`, ALTAS_POR_HORA, HORA_MS, { fallaCerrado: false }))
      && rateLimit(`mcp:oauth:altas-dia:${ip}`, ALTAS_POR_DIA, 24 * HORA_MS, { fallaCerrado: false }),
  });
  if (!r.ok) {
    if (r.error === 'no_disponible') {
      return NextResponse.json({ error: 'invalid_client_metadata', error_description: r.detalle }, { status: 503 });
    }
    return NextResponse.json({ error: 'invalid_redirect_uri', error_description: r.detalle }, { status: 400 });
  }

  // RFC 7591 §3.2.1: se devuelve la metadata registrada tal cual quedó.
  return NextResponse.json(
    {
      client_id: r.cliente.clientId,
      ...(r.cliente.nombre ? { client_name: r.cliente.nombre } : {}),
      redirect_uris: r.cliente.redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    { status: 201 },
  );
}
