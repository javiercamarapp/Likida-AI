import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { ipDeCabeceras } from '@/lib/http/ip_cliente';
import { rateLimit } from '@/lib/ratelimit';
import { logger } from '@/lib/logger';
import { getT } from '@/lib/i18n/servidor';
import type { TrPublico } from '@/lib/i18n/publico_tr';
import { leerONull } from '@/lib/observability/leer_o_null';
import {
  accesosDeCorreo, archivosEnRevision, facturasDelProveedor, nombreFlota, type Acceso, type ArchivoEnRevision,
} from '@/lib/likida/portal_proveedor/repo';
import { MINUTOS_CODIGO } from '@/lib/likida/portal_proveedor/puro';
import { correoDelReto, sesionProveedor } from '@/lib/likida/portal_proveedor/sesion';
import { Boton } from '../ui-proto/piezas';
import { otroCorreoAccion } from './acciones';
import { ContenidoPanel } from './contenido';
import { FormaCodigo, FormaCorreo } from './formas';
import { MarcoProveedor } from './marco';

// ═══════════════════════════════════════════════════════════════════════════
// /proveedor — el portal del proveedor de una flota (1045). Sin cuenta: correo, código y una sesión corta propia.
//
// El alcance no viaja en la URL ni en un formulario: sale de la fila del acceso que la sesión resuelve en cada carga, y con ella se leen
// SOLO las facturas de esa flota emitidas por ese RFC. Una base que no contesta dice «no pudimos abrir», nunca «no hay facturas».
// ═══════════════════════════════════════════════════════════════════════════

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('publico')).t('prv.rotulo'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function PaginaProveedor() {
  const tr = await getT('publico');
  const { t } = tr;
  if (!(await rateLimit(`proveedor-vista:${ipDeCabeceras(await headers())}`, 120, 10 * 60_000))) {
    return <MarcoProveedor tr={tr} titulo={t('prv.falla.titulo')} apoyo={t('prv.limite')} />;
  }
  const sesion = await sesionProveedor();
  if (sesion.estado === 'no_disponible') return <MarcoProveedor tr={tr} titulo={t('prv.falla.titulo')} apoyo={t('prv.falla.texto')} />;
  if (sesion.estado === 'ok') return <Panel acceso={sesion.acceso} tr={tr} />;

  const correo = await correoDelReto();
  if (!correo) return <MarcoProveedor tr={tr} titulo={t('prv.entrar.titulo')} apoyo={t('prv.entrar.texto')}><FormaCorreo /></MarcoProveedor>;
  return (
    <MarcoProveedor tr={tr} titulo={t('prv.codigo.titulo')} apoyo={t('prv.codigo.texto', { correo, minutos: MINUTOS_CODIGO })}>
      <FormaCodigo />
      <form action={otroCorreoAccion}><Boton type="submit" variante="g">{t('prv.codigo.otro')}</Boton></form>
    </MarcoProveedor>
  );
}

async function Panel({ acceso, tr }: { acceso: Acceso; tr: TrPublico }) {
  const { t } = tr;
  let datos: Awaited<ReturnType<typeof facturasDelProveedor>>;
  let archivos: ArchivoEnRevision[];
  try {
    [datos, archivos] = await Promise.all([facturasDelProveedor(acceso), archivosEnRevision(acceso)]);
  } catch (e) {
    logger.error('portal_proveedor.panel', { acceso: acceso.id, err: e instanceof Error ? e.message : String(e) });
    return <MarcoProveedor tr={tr} titulo={t('prv.falla.titulo')} apoyo={t('prv.falla.texto')} />;
  }
  const [flota, otros] = await Promise.all([
    nombreFlota(acceso.tenantId),
    leerONull('portal_proveedor.otros_accesos', accesosDeCorreo(acceso.correo)),
  ]);
  const ajenos = (otros ?? []).filter((a) => a.id !== acceso.id);
  const nombres = await Promise.all(ajenos.map((a) => nombreFlota(a.tenantId)));
  return (
    <MarcoProveedor tr={tr} ancho="medio" titulo={flota ? t('prv.panel.titulo', { flota }) : t('prv.panel.titulo_sin')} apoyo={t('prv.panel.apoyo', { rfc: acceso.rfc })}>
      <ContenidoPanel tr={tr} facturas={datos.facturas} hayMas={datos.hayMas} archivos={archivos}
        otros={ajenos.map((a, i) => ({ id: a.id, rfc: a.rfc, flota: nombres[i] }))} />
    </MarcoProveedor>
  );
}
