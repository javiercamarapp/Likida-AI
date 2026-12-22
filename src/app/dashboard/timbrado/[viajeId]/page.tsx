import { getT } from '@/lib/i18n/servidor';
import type { Metadata } from 'next';
import { redirect, notFound } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { getBorradorViaje } from '@/lib/likida/carta_porte_datos';
import { numero } from '@/lib/formato';
import { sufijoTenant } from '../../sufijo';
import { BotonEnlace, Chip } from '../../agentes/piezas';
import { Tarjeta } from '@/app/ui-proto/piezas';
import { FichaCartaPorte } from '../../agentes/carta-porte/ficha';
import { SeccionTimbrado } from './timbrar';

export const dynamic = 'force-dynamic';
// El PAC puede tardar hasta 20 s de autenticación + 20 s de timbrado (pac/sw.ts): las
// server actions de esta página (cancelar, liberar el bloqueo) corren bajo ESTE límite.
// Sin declararlo dependían del default de la plataforma (auditoría ola 1, #26).
export const maxDuration = 60;

// La ruta REAL es dinámica (/dashboard/timbrado/<uuid>); el gate usa la llave
// de su padre — misma área, mismos datos, mismo criterio que /dashboard/<uuid>
// gateando su área a mano (ver visibilidad.ts).
const RUTA = '/dashboard/timbrado';

/** La pantalla de Carta Porte es del jefe de tráfico (`operacion`); el contador vuelve a la lista de comprobantes. */
const PANTALLA_CP = '/dashboard/agentes/carta-porte';

/**
 * EL COMPROBANTE DE UN VIAJE. Vive en `dinero` y no en `operacion` (0227, auditoría Fable c6-3): consultar o cancelar un CFDI es fiscal y no es del
 * jefe de tráfico. No sustituye al borrador, que sigue siendo suyo: ahí se declara la ruta y se completan los 37 datos. Aquí no se timbra.
 */
export default async function PaginaTimbradoViaje({
  params, searchParams,
}: {
  params: Promise<{ viajeId: string }>;
  searchParams: Promise<{ tenant?: string; rol?: string; vista?: string }>;
}) {
  const { t: tr } = await getT('dinero');
  const [{ viajeId }, sp] = await Promise.all([params, searchParams]);
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  // Un error de lectura LANZA adentro (error boundary); null = no es de esta
  // flota o no existe — 404 honesto, jamás la ficha de otro tenant.
  const v = await getBorradorViaje(tenantId, viajeId);
  if (!v) notFound();

  const rotulo = v.folio ?? v.viajeId.slice(0, 8);
  // El paso 1 es un hecho leído del propio borrador, no una promesa: armado y sin fallas del validador.
  const borradorListo = v.borrador.borrador !== null && v.borrador.fallas.length === 0;

  return (
    <FichaCartaPorte
      titulo={tr('cp3.comprobante_viaje', { rotulo })}
      sub={v.origen && v.destino ? `${v.origen} → ${v.destino}` : tr('timbrado.viajeId.page.rutaSinCapturar')}
      volver={{ href: `${puedeVerRuta(rol, PANTALLA_CP) ? PANTALLA_CP : RUTA}${sufijoTenant(sp)}`, etiqueta: tr('timbrado.viajeId.page.volverATimbrado') }}
      insignias={(
        <>
          <Chip>{tr('e26.timb_mercancias', { n: numero(v.mercancias.length) })}</Chip>
          {v.unidadEconomico ? <Chip>{tr('e26.timb_unidad', { u: v.unidadEconomico })}</Chip> : null}
          {v.operadorNombre ? <Chip>{tr('e26b.timb_operador', { n: v.operadorNombre })}</Chip> : null}
          {v.clienteNombre ? <Chip>{tr('e26b.timb_cliente', { n: v.clienteNombre })}</Chip> : null}
        </>
      )}
    >
      <Tarjeta titulo={tr('e26b.timb_paso_borrador')} accion={<Chip tono={borradorListo ? 'ok' : 'warn'}>{borradorListo ? tr('e26b.timb_paso_hecho') : tr('e26b.timb_paso_revisar')}</Chip>}>
        <div className="stack">
          <p>{borradorListo ? tr('e26b.timb_borrador_ok') : tr('e26b.timb_borrador_falta', { n: numero(v.borrador.faltantes.length + v.borrador.fallas.length) })}</p>
          {puedeVerRuta(rol, '/dashboard/carta-porte') && (
            <div><BotonEnlace href={`/dashboard/carta-porte/borrador/${v.viajeId}${sufijoTenant(sp)}`} variante="secondary" tamano="sm">{tr('cp3.ver_borrador')}</BotonEnlace></div>
          )}
        </div>
      </Tarjeta>
      <SeccionTimbrado v={v} searchParams={sp} />
    </FichaCartaPorte>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t: tr } = await getT('dinero');
  return { title: tr('meta.timbrado.viajeId') };
}
