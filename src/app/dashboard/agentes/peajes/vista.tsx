import type { ReactNode } from 'react';
import { mxn, numero } from '@/lib/formato';
import { EncabezadoPagina, FilaKpi, Kpi, Pestanas, SinDato } from '@/app/ui-proto/piezas';
import { AvisoCompacto, BotonCajon, BotonEnlace } from '../piezas';
import type { SuperficiePeajes } from '@/lib/likida/peajes/superficie_perfil';
import { SubirDesglose, type AccionSubir } from './subir';
import { BotonEjecutar, type AccionBarrer } from './controles';
import { ConsolidadosDeChofer, type AccionConsolidadoChofer } from './consolidados-chofer';
import type { ConsolidadoEnEspera } from '@/lib/likida/intake/consolidados_en_espera';
import { SubirDesgloseProveedor, type AccionImportar } from './subir-desglose';
import { fraseDelDiaPeajes } from './frase-dia';
import { TR_ES, type TrAgentes } from '../i18n-agentes';
import './peajes.css';

export const PESTANAS_PEAJES = ['conciliacion', 'excepciones', 'reclamaciones', 'catalogo'] as const;
export type PestanaPeajes = (typeof PESTANAS_PEAJES)[number];

export interface CifrasPeajes {
  /** Lo cobrado en el archivo abierto. `null` en cualquiera = no hay lectura: se pinta «sin dato», nunca 0. */
  importe: number | null; periodo: string | null; conciliadoPct: number | null; cobros: number | null;
  porRevisar: number | null;
  /** Cobros del archivo que no concilian con los gastos de viaje (otra revisión: no es lo mismo que «por revisar»). */
  sinConciliar?: number | null; reclamosAbiertos: number | null; reclamosPorVencer: number | null;
}

/**
 * Peajes: el encabezado, las cuatro cifras y las pestañas. Cada pestaña llega ya resuelta en `children` (con su propia puerta). Todo sale
 * del archivo abierto (el de `?desglose=` o el más reciente); los reclamos son de toda la flota, porque su plazo corre aunque cambies de archivo.
 */
export function VistaAgentePeajes({ tr = TR_ES, tab, pestanas, sufijo, desgloseId, archivos, cifras, conteos, avisos, superficie, colaTickets, deChofer, porRevisarCorreo = 0, subirDesglose, ejecutarAhora, importarDesglose, children }: {
  tr?: TrAgentes; tab: PestanaPeajes;
  /** Las que el rol puede ver. */
  pestanas: readonly PestanaPeajes[]; sufijo: string; desgloseId: string | null;
  /** Archivos importados; `null` = no se pudo leer. */
  archivos: number | null; cifras: CifrasPeajes; conteos: Partial<Record<PestanaPeajes, number | null>>;
  avisos?: { aviso?: string | null; error?: string | null }; superficie: SuperficiePeajes;
  /** Cargos del estado de cuenta (CFDI) que esperan a una persona; `null` = no se leyó. Solo sin perfil. */
  colaTickets: number | null;
  /** Los estados de cuenta que mandó un chofer y esperan a la oficina; `archivos: null` = no se pudo leer. */
  deChofer?: { archivos: ConsolidadoEnEspera[] | null; resolver: AccionConsolidadoChofer };
  /** Archivos llegados por correo sin remitente comprobado, detenidos hasta que alguien los acepte; `null` = no se pudo leer. */
  porRevisarCorreo?: number | null;
  subirDesglose: AccionSubir; ejecutarAhora: AccionBarrer; importarDesglose: AccionImportar; children: ReactNode;
}) {
  const { t: tx } = tr;
  const n = (x: number) => numero(x, tr.idioma);
  const dato = (v: number | null, f: (x: number) => string = n) => (v === null ? <SinDato /> : f(v));
  const liga = (t: PestanaPeajes) => {
    const u = new URLSearchParams(sufijo.replace(/^\?/, ''));
    u.set('tab', t);
    if (desgloseId) u.set('desglose', desgloseId);
    return `/dashboard/agentes/peajes?${u.toString()}`;
  };
  return (
    <div className="pj">
      <EncabezadoPagina titulo={tx('pjp.titulo')} sub={fraseDelDiaPeajes({ porRevisar: archivos === 0 ? 0 : cifras.porRevisar, archivos, sinConciliar: cifras.sinConciliar, reclamos: cifras.reclamosAbiertos }, tr.idioma, tx)}
        acciones={(
          <>
            {desgloseId && <BotonEnlace href={`/api/export/peajes-revision?desglose=${desgloseId}${sufijo ? `&${sufijo.slice(1)}` : ''}`}>{tx('pjp.exportar')}</BotonEnlace>}
            <BotonCajon id="subir-peaje" variante="primary" tamano="md" titulo={tx('pjp.subir_titulo')} disparador={tx('pjp.subir')}>
              <SubirDesgloseProveedor importar={importarDesglose} />
              {superficie.cfdiYTickets && (
                <section className="pj-cfdi">
                  <h3>{tx('peajes.vista.subir_estado_de_cuenta')}</h3>
                  <SubirDesglose subirDesglose={subirDesglose} />
                  {deChofer && <ConsolidadosDeChofer {...deChofer} />}
                  <h3>{tx('peajes.vista.esperan_a_un_humano_2')}</h3>
                  <p className="muted sm">{colaTickets === null ? tx('peajes.vista.no_se_pudo_leer_la') : colaTickets === 0 ? tx('peajes.vista.nada_espera_a_un_humano') : tx('pjp.cola', { n: n(colaTickets) })}</p>
                  <div className="row">
                    <BotonEjecutar ejecutarAhora={ejecutarAhora} pendientes={colaTickets} />
                    {(colaTickets ?? 0) > 0 && <BotonEnlace tamano="sm" href={`/dashboard/combustible-casetas${sufijo}`}>{tx('pjp.mesa')}</BotonEnlace>}
                  </div>
                </section>
              )}
            </BotonCajon>
          </>
        )} />
      {(avisos?.aviso || avisos?.error) && (
        <div className="mb">
          {avisos.aviso && <AvisoCompacto tono="ok" resumen={avisos.aviso} />}
          {avisos.error && <AvisoCompacto tono="error" resumen={avisos.error} />}
        </div>
      )}
      {porRevisarCorreo !== 0 && (
        <div className="mb" role="status">
          <AvisoCompacto tono="warn" resumen={porRevisarCorreo === null ? tx('pjp.revisar.ilegible') : tx(porRevisarCorreo === 1 ? 'pjp.revisar.uno' : 'pjp.revisar.otros', { n: n(porRevisarCorreo) })} />
          {pestanas.includes('catalogo') && <BotonEnlace tamano="sm" href={`${liga('catalogo')}&sec=conexion`}>{tx('pjp.revisar.ver')}</BotonEnlace>}
        </div>
      )}
      <div className="mb">
        <Pestanas etiqueta={tx('pjp.pestanas')} items={pestanas.map((p) => ({ href: liga(p), nombre: tx(`pjp.t.${p}`), n: conteos[p], activo: p === tab }))} />
      </div>
      <FilaKpi>
        <Kpi tono="dark" icono="toll" etiqueta={tx('pjp.k.importe')} valor={dato(cifras.importe, (x) => mxn(x, tr.idioma))} sub={cifras.periodo ?? tx('pjp.k.sin_periodo')} />
        <Kpi icono="checkc" etiqueta={tx('pjp.k.conciliado')} valor={dato(cifras.conciliadoPct, (x) => `${n(x)}%`)} sub={cifras.cobros === null ? undefined : tx('pjp.k.de_cobros', { n: n(cifras.cobros) })} />
        <Kpi icono="eye" etiqueta={tx('pjp.k.por_revisar')} valor={dato(cifras.porRevisar)} sub={tx('pjp.k.por_revisar_sub')} />
        <Kpi icono="clock" etiqueta={tx('pjp.k.por_vencer')} valor={dato(cifras.reclamosPorVencer)} sub={cifras.reclamosAbiertos === null ? undefined : tx('pjp.k.abiertos', { n: n(cifras.reclamosAbiertos) })} />
      </FilaKpi>
      <div className="mt">{children}</div>
    </div>
  );
}
