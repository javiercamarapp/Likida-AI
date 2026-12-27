import type { ReactNode } from 'react';
import { numero } from '@/lib/formato';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Kpi, Pestanas, Chips, SinDato } from '@/app/ui-proto/piezas';
import { Aviso, EstadoError, Tarjeta } from '../piezas';
import { Anillo } from '@/app/ui-proto/visual/graficas-visual';
import { trVisCuenta } from '../vis-cuenta-tr';
import type { AccionDoc } from '../../carta-porte/documentos/forma_accion';
import { PESTANAS_CP, type FilaCp, type PestanaCp } from './filas';
import { FiltrosCartaPorte, TablaCartaPorte } from './tabla';
import { TR_ES, type TrAgentes } from '../i18n-agentes';
import './carta-porte.css';

export const RUTA_CP = '/dashboard/agentes/carta-porte';
/** Renglones por página de la tabla (como el prototipo). */
export const POR_PAGINA = 60;

export interface CifrasCp {
  /** `null` en cualquiera = no hay lectura: se pinta «sin dato», nunca 0. */
  llegaronHoy: number | null; porRevisar: number | null; enviados: number | null; fallidas: number | null;
}

/**
 * Carta Porte: encabezado, cuatro cifras, tres pestañas y la tabla con su tarjeta al lado. Likida prepara, valida y sube al sistema del cliente;
 * no timbra. Lo que se abre en cajones (subir, ajustes, el viaje) llega ya armado por la página. Pura props.
 */
export function VistaCartaPorte({ tr = TR_ES, tab, cifras, conteos, base, filtros, filas, totalFiltrado, pagina, sinTraer, fuentesCaidas, vacioInicial, procesar, avisos, acciones, misCasos, lateral, cajonViaje }: {
  tr?: TrAgentes; tab: PestanaCp; cifras: CifrasCp; conteos: Record<PestanaCp, number | null>;
  /** `?tenant=&rol=&vista=`: viaja en cada enlace. */
  base: Record<string, string>;
  filtros: { cliente: string; q: string; envio: string; opcionesEnvio: Array<{ valor: string; rotulo: string }>; clientes: Array<{ id: string; nombre: string }>; mios: boolean | null };
  filas: FilaCp[]; totalFiltrado: number; pagina: number;
  /** Cuántos registros de la pestaña no se trajeron (pasa del tope de lectura): se dice al pie. */
  sinTraer: number;
  /** Lo que no se pudo leer. Con una fuente caída la tabla enseña lo demás y lo dice. */
  fuentesCaidas: Array<'documentos' | 'viajes'>;
  /** No hay nada en ninguna pestaña: el vacío dice cómo empezar. */
  vacioInicial: boolean;
  procesar: AccionDoc | null; avisos?: ReactNode; acciones?: ReactNode; misCasos?: ReactNode; lateral?: ReactNode; cajonViaje?: ReactNode;
}) {
  const { t: tx } = tr;
  const dato = (v: number | null) => (v === null ? <SinDato /> : numero(v, tr.idioma));
  const params = { ...base, tab, ...(filtros.cliente ? { cliente: filtros.cliente } : {}), ...(filtros.q ? { q: filtros.q } : {}), ...(filtros.envio !== 'todos' ? { envio: filtros.envio } : {}), ...(filtros.mios ? { mios: '1' } : {}) };
  const liga = (x: Record<string, string>) => `${RUTA_CP}?${new URLSearchParams(x).toString()}`;
  const paginas = Math.max(1, Math.ceil(totalFiltrado / POR_PAGINA));
  const sinFiltro = Object.fromEntries(Object.entries(params).filter(([k]) => k !== 'mios'));
  const qsBase = new URLSearchParams(base).toString();
  const sufijo = qsBase ? `?${qsBase}` : '';
  const tv = trVisCuenta(tr.idioma);
  // Las tres pestañas son excluyentes: su suma es el total. Con una sin leer no hay proporción que enseñar.
  const cuentas = PESTANAS_CP.map((p) => conteos[p]);
  const totalCp = cuentas.some((c) => c === null) ? 0 : cuentas.reduce<number>((a, c) => a + (c ?? 0), 0);
  const listas = conteos.listas ?? 0;
  return (
    <div className="cpp">
      <EncabezadoPagina titulo={tx('cpp.titulo')} sub={tx('cpp.sub')} acciones={acciones} />
      {avisos && <div className="cpp-avisos">{avisos}</div>}
      <FilaKpi>
        <Kpi icono="mail" tono="dark" etiqueta={tx('cpp.k.hoy')} valor={dato(cifras.llegaronHoy)} sub={tx('cpp.k.hoy_sub')} />
        <Kpi icono="eye" etiqueta={tx('cpp.k.por_revisar')} valor={dato(cifras.porRevisar)} sub={tx('cpp.k.por_revisar_sub')} />
        <Kpi icono="send" etiqueta={tx('cpp.k.enviados')} valor={dato(cifras.enviados)} sub={tx('cpp.k.enviados_sub')} />
        <Kpi icono="alert" etiqueta={tx('cpp.k.fallidas')} valor={dato(cifras.fallidas)} sub={tx('cpp.k.fallidas_sub')} />
      </FilaKpi>
      <div className="toolbar mt">
        <Pestanas etiqueta={tx('cpp.titulo')} items={PESTANAS_CP.map((p) => ({ href: liga({ ...base, tab: p }), nombre: tx(`cpp.tab.${p}`), n: conteos[p], activo: p === tab }))} />
        <span className="sp" />
        <FiltrosCartaPorte ocultos={[...Object.entries(base), ['tab', tab], ...(filtros.mios ? [['mios', '1'] as [string, string]] : [])]}
          clientes={filtros.clientes} cliente={filtros.cliente} q={filtros.q} envio={tab === 'listas' ? { valor: filtros.envio, opciones: filtros.opcionesEnvio } : undefined} />
      </div>
      {filtros.mios !== null && tab === 'por-revisar' && (
        <div className="mb"><Chips etiqueta={tx('cpp.d.asignado')} items={[
          { href: liga(sinFiltro), nombre: tx('cpp.todos'), activo: !filtros.mios }, { href: liga({ ...sinFiltro, mios: '1' }), nombre: tx('cpp.mis_casos'), activo: filtros.mios },
        ]} /></div>
      )}
      {misCasos}
      <div className={lateral ? 'grid g21' : undefined}>
        <section className="card flush cpp-tabla" aria-label={tx(`cpp.tab.${tab}`)}>
          {fuentesCaidas.map((f) => <div key={f} className="cpp-aviso"><EstadoError reintentar>{tx(`cpp.no_leido.${f}`)}</EstadoError></div>)}
          {(fuentesCaidas.length === 0 || filas.length > 0) && (
            <TablaCartaPorte filas={filas} sufijo={sufijo} procesar={procesar}
              hrefViaje={Object.fromEntries(filas.filter((f) => f.tipo === 'viaje').map((f) => [f.id, liga({ ...params, viaje: f.id })]))}
              vacio={vacioInicial ? { titulo: tx('cpp.vacio.inicial'), sub: tx('cpp.vacio.inicial_sub') } : { titulo: tx('cpp.vacio.pestana'), sub: tx('cpp.vacio.pestana_sub') }} />
          )}
          {(paginas > 1 || sinTraer > 0) && (
            <div className="row cpp-pie">
              <span className="muted sm">{tx('cpp.pagina', { a: numero((pagina - 1) * POR_PAGINA + 1), b: numero(Math.min(pagina * POR_PAGINA, totalFiltrado)), total: numero(totalFiltrado) })}{sinTraer > 0 ? ` ${tx('cpp.sin_traer', { n: numero(sinTraer) })}` : ''}</span>
              <span className="sp" />
              {pagina > 1 && <BotonEnlace tam="sm" href={liga({ ...params, pag: String(pagina - 1) })}>{tx('cpp.anterior')}</BotonEnlace>}
              {pagina < paginas && <BotonEnlace tam="sm" href={liga({ ...params, pag: String(pagina + 1) })}>{tx('cpp.siguiente')}</BotonEnlace>}
            </div>
          )}
        </section>
        {lateral ? (
          <div className="stack">
            {totalCp > 0 && (
              <Tarjeta titulo={tv('cp.anillo.titulo')}>
                <Anillo hecho={listas} total={totalCp} aria={tv('cp.anillo.titulo')} lado={112} sub={<p className="muted sm">{tv('cp.anillo.sub', { n: numero(listas, tr.idioma), total: numero(totalCp, tr.idioma) })}</p>} />
              </Tarjeta>
            )}
            {lateral}
          </div>
        ) : null}
      </div>
      {cajonViaje}
    </div>
  );
}

/** Lo que la flota declaró en su perfil y cambia el veredicto de TODOS los viajes. */
export function AvisosDeViajes({ hazmat, dedicado }: { hazmat: ReactNode | null; dedicado: ReactNode | null }) {
  return <>{hazmat && <Aviso tono="warn">{hazmat}</Aviso>}{dedicado && <Aviso tono="warn">{dedicado}</Aviso>}</>;
}
