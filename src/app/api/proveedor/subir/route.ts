import { NextResponse } from 'next/server';
import { vieneDeNuestroSitio } from '@/lib/auth/csrf';
import { bodyExcede, clientIp, rateLimit } from '@/lib/ratelimit';
import { leerBytesAcotados } from '@/lib/http/cuerpo_acotado';
import { MAX_ARCHIVO_SUBIDA_BYTES } from '@/lib/http/subidas_formulario';
import { leerONull } from '@/lib/observability/leer_o_null';
import { logger } from '@/lib/logger';
import { getFiscalDeFlota } from '@/lib/likida/facturacion/flota_fiscal';
import { sesionProveedor } from '@/lib/likida/portal_proveedor/sesion';
import { subirDelProveedor } from '@/lib/likida/portal_proveedor/subida';
import type { AdjuntoBuzon } from '@/lib/likida/buzon/ingesta';

// ═══════════════════════════════════════════════════════════════════════════
// EL PROVEEDOR SUBE SUS XML Y PDF (1045). Candados, en este orden: mismo origen, tamaño declarado, límite por IP, cookie y sesión releída en
// la base, límite por acceso, y SOLO entonces se lee el cuerpo (acotado). La flota y el RFC salen de la sesión; del formulario no se lee
// nada más que los archivos. Lo que pasa entra por la misma ingesta que el correo (`subida.ts`).
// ═══════════════════════════════════════════════════════════════════════════

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const MAX_ARCHIVOS = 5;
/** Los archivos más la envoltura multipart; por debajo del tope de 4.5 MB de la plataforma. */
const MAX_CUERPO = MAX_ARCHIVO_SUBIDA_BYTES + 100_000;

const no = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
/** Solo para enseñarlo y registrarlo: sin rutas ni caracteres de control. */
const nombreLimpio = (n: string) => (n.split(/[\\/]/).pop() ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 120) || 'archivo';

export async function POST(req: Request) {
  if (!vieneDeNuestroSitio(req)) return no('origen_no_permitido', 403);
  if (bodyExcede(req, MAX_CUERPO)) return no('demasiado_grande', 413);
  if (!(await rateLimit(`proveedor-subir-ip:${clientIp(req)}`, 30, 10 * 60_000))) return no('limite', 429);
  const sesion = await sesionProveedor();
  if (sesion.estado === 'no_disponible') return no('no_disponible', 503);
  if (sesion.estado !== 'ok') return no('sin_sesion', 401);
  const { acceso } = sesion;
  // La lectura de un PDF escaneado la paga la flota: tope por hora y por día para cada proveedor.
  if (!(await rateLimit(`proveedor-subir:${acceso.id}`, 30, 60 * 60_000)) || !(await rateLimit(`proveedor-subir-dia:${acceso.id}`, 100, 24 * 60 * 60_000))) {
    return no('limite', 429);
  }

  const cuerpo = await leerBytesAcotados(req, MAX_CUERPO);
  if (!cuerpo.ok) return cuerpo.motivo === 'demasiado_grande' ? no('demasiado_grande', 413) : no('cuerpo_invalido', 400);
  const archivos: AdjuntoBuzon[] = [];
  try {
    const fd = await new Response(cuerpo.datos, { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData();
    for (const v of fd.getAll('archivo')) {
      if (typeof v === 'string' || v.size === 0) continue;
      archivos.push({ nombre: nombreLimpio(v.name), bytes: new Uint8Array(await v.arrayBuffer()) });
    }
  } catch {
    return no('cuerpo_invalido', 400);
  }
  if (archivos.length === 0) return no('sin_archivos', 400);
  if (archivos.length > MAX_ARCHIVOS) return no('demasiado_grande', 413);

  try {
    const rfcFlota = (await leerONull('portal_proveedor.sin_fiscal', getFiscalDeFlota(acceso.tenantId)))?.flota?.rfc || null;
    return NextResponse.json({ archivos: await subirDelProveedor(acceso, archivos, rfcFlota) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    logger.error('portal_proveedor.subir', { tenantId: acceso.tenantId, acceso: acceso.id, err: e instanceof Error ? e.message : String(e) });
    return no('no_disponible', 503);
  }
}
