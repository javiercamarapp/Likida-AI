import { getT } from '@/lib/i18n/servidor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Aviso, BotonEnlace, EstadoError, StatusChip, TablaBase, Tarjeta, type ColumnaBase } from '@/app/ui-v2/componentes';
import { EsqueletoTablaMaestra } from '@/app/ui-v2/esqueletos';
import './timbrado.css';
import '../agentes/agentes.css';
import { selloHoy } from '@/app/dashboard/sello-hoy';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeTimbrar } from '@/lib/auth/permisos';
import { estadoPac } from '@/lib/likida/pac';
import { listarTimbrado, type RenglonTimbrado } from '@/lib/likida/carta_porte_timbre';
import { logger } from '@/lib/logger';
import { sufijoTenant } from '../sufijo';
import { fraseTimbrado } from './frase';
import type { Metadata } from 'next';
export async function generateMetadata(): Promise<Metadata> {
  const { t: tr } = await getT('dinero');
  return { title: tr('meta.timbrado') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/timbrado';

/**
 * TIMBRADO — LA COLA (0227, auditoría Fable c6-3).
 *
 * Por aquí llega el CONTADOR al flujo de timbre desde su propia área. Hasta
 * hoy el único camino era el borrador de Carta Porte, que es `operacion`: el
 * contador —que declara el perfil fiscal en su panel y es quien firma— no
 * podía siquiera abrirlo, y el encargado sí podía timbrar.
 *
 * NO ENSEÑA PESOS aquí a propósito: los importes del CFDI viven un clic más
 * adentro, junto al botón que los emite. Esta pantalla es un índice.
 */
export default async function PaginaTimbrado({
  searchParams,
}: {
  searchParams: Promise<{ tenant?: string; rol?: string; vista?: string; estado?: string }>;
}) {
  const { t: tr } = await getT('dinero');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  const pac = estadoPac();
  const sufijo = sufijoTenant(sp);

  // Un fallo de lectura NO es "no hay nada que timbrar": se dice y se
  // distingue, que es el patrón de la casa para toda cola.
  let filas: RenglonTimbrado[] | null = null;
  try {
    filas = await listarTimbrado(tenantId);
  } catch (e) {
    logger.warn('timbrado.cola_no_leida', { tenantId, err: e instanceof Error ? e.message : String(e) });
  }

  // Filtro de la cola (Rovaq «Tabla maestra»): vive en la URL y mueve la tabla entera.
  const FILTROS = ['todos', 'sin_timbre', 'bloqueados', 'timbrados'] as const;
  type Filtro = typeof FILTROS[number];
  const filtro: Filtro = (FILTROS as readonly string[]).includes(sp.estado ?? '') ? (sp.estado as Filtro) : 'todos';
  const coincide = (f: RenglonTimbrado, x: Filtro) => x === 'todos' || (x === 'sin_timbre' ? f.timbre === null : x === 'bloqueados' ? f.timbre?.estado === 'pendiente' : f.timbre?.estado === 'vigente');
  const visibles = filas ? filas.filter((f) => coincide(f, filtro)) : [];
  const hrefFiltro = (x: Filtro) => {
    const q = new URLSearchParams();
    for (const k of ['tenant', 'vista', 'rol'] as const) { const v = sp[k]; if (v) q.set(k, v); }
    if (x !== 'todos') q.set('estado', x);
    const qs = q.toString();
    return qs ? `${RUTA}?${qs}` : RUTA;
  };
  // La única línea sobre el PAC que queda: `null` en producción (nada que advertir).
  const lineaPac: string | null = !pac.configurado ? tr('timbrado.page.sinPacConfiguradoEl') : pac.pareceSandbox ? tr('timb_frase.pac_pruebas') : null;
  const rotuloFiltro: Record<Filtro, string> = { todos: tr('e26b.timb_todos'), sin_timbre: tr('timbrado.page.sinTimbre'), bloqueados: tr('timbrado.page.bloqueados'), timbrados: tr('timbrado.page.timbrados') };

  const detalleTimbre = (f: RenglonTimbrado): string => (f.timbre === null
    ? tr('timbrado.page.sinTimbre2')
    : f.timbre.estado === 'pendiente'
      ? f.timbre.uuidFiscal !== null
        ? tr('timbrado.page.timbreAMedioRegistrar', { uuidFiscal: f.timbre.uuidFiscal })
        : tr('timbrado.page.intentoDeTimbradoEn')
      : tr('timbrado.page.timbradoFolio', { v: f.timbre.modo === 'sandbox' ? ' ' + tr('timbrado.page.dePruebaNoAmpara') : '', v2: f.timbre.uuidFiscal ?? '—' }));

  const columnas: ColumnaBase<RenglonTimbrado>[] = [
    { id: 'viaje', titulo: tr('e26.timb_viaje'), principal: true, celda: (f) => <Link href={`${RUTA}/${f.viajeId}${sufijo}`} className="rv-timb__enlace">{f.folio ?? f.viajeId.slice(0, 8)}</Link> },
    { id: 'ruta', titulo: tr('e26.timb_ruta'), celda: (f) => <span className="rv-timb__texto">{f.origen && f.destino ? `${f.origen} → ${f.destino}` : tr('timbrado.page.rutaSinCapturar')}</span> },
    { id: 'timbre', titulo: tr('e26.timb_timbre'), celda: (f) => <span className="rv-timb__tenue">{detalleTimbre(f)}</span> },
    {
      id: 'estado', titulo: tr('e26.timb_estado'),
      celda: (f) => (
        <StatusChip tono={f.timbre === null ? 'muted' : f.timbre.estado === 'pendiente' ? 'bad' : f.timbre.modo === 'sandbox' ? 'warn' : 'ok'}>
          {f.timbre === null ? tr('timbrado.page.sinTimbre') : f.timbre.estado === 'pendiente' ? tr('timbrado.page.bloqueado') : tr('timbrado.page.timbrado')}
        </StatusChip>
      ),
    },
  ];

  return (
    <EsqueletoTablaMaestra
      titulo={tr('timbrado.page.cartaPorte')}
      filtros={filas ? (
        // Filtro EXCLUYENTE = segmentado en píldora (30/24), el mismo de /descarga-sat/bandeja; la URL manda y mueve la tabla entera.
        <div className="rv-timb__filtro">
          <nav className="rv-seg rv-bp__seg" data-tam="sm" aria-label={tr('e26b.timb_filtros')}>
            {FILTROS.map((x) => (
              <Link key={x} href={hrefFiltro(x)} prefetch={false} scroll={false} className="rv-seg__btn" aria-current={filtro === x ? 'true' : undefined}>{rotuloFiltro[x]}</Link>
            ))}
          </nav>
        </div>
      ) : undefined}
      apoyo={fraseTimbrado(filas === null ? null : {
        total: filas.length,
        sinTimbre: filas.filter((f) => f.timbre === null).length,
        bloqueados: filas.filter((f) => f.timbre?.estado === 'pendiente').length,
      }, 'es', tr)}
      avisos={(lineaPac || !puedeTimbrar(rol)) ? (
        <>
          {/* Rediseño: el estado del PAC ya no encabeza la pantalla. Solo se dice cuando cambia lo que vale un timbre: sin PAC no se
              timbra, y en un ambiente de prueba los timbres no amparan nada (esa verdad no se esconde). En producción no hay línea. */}
          {lineaPac && <p className="rv-timb__linea"><span className="rv-timb__punto" data-tono="warn" aria-hidden="true" />{lineaPac}</p>}
          {!puedeTimbrar(rol) && <Aviso tono="warn">{tr('timbrado.page.puedesVerEstaCola')}</Aviso>}
        </>
      ) : undefined}
      cifras={filas && filas.length > 0 ? [
        { etiqueta: tr('timbrado.page.enLaCola'), info: 'timbrado.en_cola', valor: filas.length },
        { etiqueta: tr('timbrado.page.sinTimbre'), info: 'timbrado.sin_timbre', valor: filas.filter((f) => f.timbre === null).length },
        { etiqueta: tr('timbrado.page.timbrados'), info: 'timbrado.timbrados', valor: filas.filter((f) => f.timbre?.estado === 'vigente').length },
        { etiqueta: tr('timbrado.page.bloqueados'), info: 'timbrado.bloqueados', valor: filas.filter((f) => f.timbre?.estado === 'pendiente').length, tono: filas.some((f) => f.timbre?.estado === 'pendiente') ? 'bad' : undefined },
      ] : undefined}
      etiquetaCifras={tr('timbrado.page.viajesEnLaCola')} selloCifras={selloHoy(tr('timbrado.page.selloCola'))}
    >
      {/* Fase 4a: cifras sobrias (rótulo, cifra y una línea), las mismas reglas que las páginas de /agentes. */}
      <span className="rv-ag-sin-filete-marca" hidden aria-hidden="true" />
      {filas === null ? (
        <EstadoError>{tr('timbrado.page.noSePudoLeer')}</EstadoError>
      ) : visibles.length === 0 ? (
        <Tarjeta
          titulo={tr('timbrado.page.viajesEnLaCola')} estado="vacio"
          mensaje={filas.length === 0 ? tr('timbrado.page.nadaEnLaCola') : tr('e26b.timb_nada_con_filtro')}
          detalle={filas.length === 0 ? tr('timbrado.page.aquiAparecenLosViajes') : undefined}
          accionVacio={filas.length === 0 && puedeVerRuta(rol, '/dashboard/carta-porte')
            ? <BotonEnlace href={`/dashboard/carta-porte${sufijo}`} variante="secondary" tamano="sm">{tr('timbrado.page.irACartaPorte')}</BotonEnlace>
            : undefined}
          contenida
        />
      ) : (
        <TablaBase
          etiqueta={tr('timbrado.page.viajesEnLaCola')} columnas={columnas} filas={visibles} idFila={(f) => f.viajeId} densa altoMaximo={false} tarjetaMovil
        />
      )}
    </EsqueletoTablaMaestra>
  );
}
