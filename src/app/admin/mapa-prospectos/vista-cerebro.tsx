'use client';

import Link from 'next/link';
import { useMemo } from 'react';
import { esProspectoTerminal } from '@/lib/admin/prospectos-mapa-client';
import { fechaCorta, fechaHoraMx, numero } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { criterioScoreTr } from '@/lib/i18n/rotulos_tr';
import { BarrasH, Embudo } from '../../ui-proto/graficas';
import { Boton, FilaKpi, Insignia, Kpi, Pila, Rejilla, SinDato, Tabla, Tarjeta, Vacio } from '../../ui-proto/piezas';
import { CifraBo } from '../bo/cifra-bo';
import { SIN_VENDEDOR, textosDelMapa, type EstadoCartera } from './cerebro';
import { UMBRAL_URGENTE, puntajeDe } from './color';
import { Control } from './control';
import { ORDEN_EMBUDO, PASOS, nombreEtapa, sumarEstados, tonoEtapa } from './etapas';
import { plazasDe } from './filtros';
import { MapaCartera } from './mapa-cartera';
import { Preguntale } from './preguntale';
import { Puntaje } from './vista-mapa';

const CIUDADES_EN_MAPA = 40;
const POR_ATENDER = 12;
const EN_EMBUDO = new Set<string>(PASOS.flatMap((p) => [...p.estados]));
const fichaEnMapa = (id: string) => `/admin/mapa-prospectos?vista=mapa&p=${encodeURIComponent(id)}`;

/** El Cerebro de ventas: cuántos hay y cómo van, dónde se concentran (toca una ciudad para verla en 3D) y a quién atender primero. */
export function VistaCerebro({ c }: { c: EstadoCartera }) {
  const { tx, idioma, listo, errorCarga, vista, ordenados, porEtapa, filtros, vendedores, resumen, entidad } = c;
  const tr = useT('shell', shellEs);
  const sd = tx('ven21.sin_dato');
  const hayLectura = listo || resumen !== null;
  const espera = errorCarga ? tr.t('mapa.errorCarga') : tr.t('mapa.cargando');
  const paso = (estados: readonly string[]) => (hayLectura ? sumarEstados(porEtapa, estados) : null);

  const abiertos = useMemo(() => ordenados.filter((p) => !esProspectoTerminal(p.estado)), [ordenados]);
  const altas = useMemo(() => abiertos.filter((p) => p.urgencia >= UMBRAL_URGENTE).length, [abiertos]);
  const ciudades = useMemo(() => plazasDe(vista), [vista]);
  const enMapa = useMemo(() => ciudades.slice(0, CIUDADES_EN_MAPA), [ciudades]);
  const textos = useMemo(() => ({ ...textosDelMapa(tx, idioma), leyendaCiudades: tx('ven21.leyenda_ciudades') }), [tx, idioma]);
  const otras = ORDEN_EMBUDO.filter((e) => !EN_EMBUDO.has(e) && (porEtapa.get(e) ?? 0) > 0);

  /** La cartera por vendedor: solo con el detalle (el resumen no trae el vendedor) y solo si la lista de vendedores se leyó. */
  const porVendedor = useMemo(() => {
    if (!listo || vendedores === null) return [];
    const nombre = new Map(vendedores.map((v) => [v.id, v.nombre]));
    const m = new Map<string, number>();
    for (const p of vista) { const k = p.vendedorId ?? SIN_VENDEDOR; m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m.entries()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]))
      .map(([k, n]) => ({ etiqueta: k === SIN_VENDEDOR ? tx('cer17.sin_vendedor') : nombre.get(k) ?? tx('cer17.vendedor_sin_cuenta'), valor: n }));
  }, [listo, vendedores, vista, tx]);

  return (
    <>
      <FilaKpi>
        <Kpi icono="users" tono="dark" etiqueta={tx('mapa_prospectos_cerebro.prospectos')} valor={<CifraBo valor={c.total} sinDato={sd} />}
          sub={c.conTelefono === null || c.conDecisor === null ? tr.t('mapa.sinLectura') : tx('ven21.kpi_prospectos_sub', { tel: numero(c.conTelefono, idioma), dec: numero(c.conDecisor, idioma) })} />
        <Kpi icono="flag" etiqueta={tx('ven21.kpi_altas')} valor={<CifraBo valor={listo ? altas : null} sinDato={sd} ayuda={criterioScoreTr('urgencia', tx)} />} sub={listo ? tx('ven21.kpi_altas_sub', { n: UMBRAL_URGENTE }) : espera} />
        <Kpi icono="eye" etiqueta={tx('ven21.kpi_demo')} valor={<CifraBo valor={paso(['demo', 'proposal', 'negociacion'])} sinDato={sd} />} sub={tx('ven21.kpi_demo_sub')} />
        <Kpi icono="award" etiqueta={tx('ven21.kpi_ganados')} valor={<CifraBo valor={paso(['won', 'cerrado'])} sinDato={sd} />} sub={tx('ven21.kpi_ganados_sub')} />
      </FilaKpi>

      <Rejilla cols="g21" clase="mt">
        {enMapa.length > 0 ? (
          <MapaCartera puntos={[]} ciudades={enMapa} encuadre={c.encuadre} nota={tx('ven21.toca_ciudad')} etiqueta={tx('ven21.mapa_ciudades')} textos={textos} idioma={idioma} />
        ) : (
          <div className="mapa-w cer-mapa cer-mapa--espera" role="status">
            <p className="muted">{listo ? tx('ven21.sin_puntos') : espera}</p>
            {errorCarga ? <Boton tam="sm" onClick={() => void c.cargarDetalle()} disabled={c.cargando}>{tr.t('mapa.reintentar')}</Boton> : null}
          </div>
        )}
        <Pila>
          <Tarjeta titulo={tx('ven21.embudo')}>
            {hayLectura ? <Embudo filas={PASOS.map((p) => ({ etiqueta: tx(`ven21.paso_${p.clave}`), valor: sumarEstados(porEtapa, p.estados) }))} /> : <p className="muted sm">{tr.t('mapa.sinLectura')}</p>}
            {otras.length > 0 ? <p className="muted sm cer-otras">{tx('ven21.otras_etapas')} {otras.map((e) => `${nombreEtapa(e, tx)} ${numero(porEtapa.get(e) ?? 0, idioma)}`).join(' · ')}</p> : null}
          </Tarjeta>
          <Preguntale />
          <Tarjeta titulo={tx('cer17.por_vendedor_titulo')}>
            {porVendedor.length > 0 ? <div className="cer-tope"><BarrasH filas={porVendedor} /></div>
              : <p className="muted sm">{vendedores === null ? tx('cer17.vendedores_sin_lectura') : listo ? tx('mapa_prospectos_cerebro.ningun_prospecto_pasa_el_filtro') : espera}</p>}
          </Tarjeta>
        </Pila>
      </Rejilla>

      <Tarjeta titulo={tx('ven21.por_atender')} variante="flush" clase="mt cer-por-atender">
        {listo ? (
          <Tabla
            etiqueta={tx('ven21.por_atender')}
            vacio={{ titulo: c.prospectos.length === 0 ? tx('ven21.vacio_titulo') : tx('ven21.sin_resultados'), sub: c.prospectos.length === 0 ? tx('ven21.vacio_sub') : tx('ven21.sin_resultados_sub'), icono: 'brain' }}
            columnas={[
              { titulo: tx('ven21.puntaje') }, { titulo: tx('ven21.empresa') }, { titulo: tx('ven21.ciudad') }, { titulo: tx('ven21.unidades'), num: true },
              { titulo: tx('ven21.senal') }, { titulo: tx('ven21.etapa') }, { titulo: tx('ven21.ultimo_contacto') },
            ]}
            filas={abiertos.slice(0, POR_ATENDER).map((p) => ({
              clave: p.id,
              celdas: [
                <Puntaje key="p" n={puntajeDe(p, filtros.orden)} />,
                <Link key="e" href={fichaEnMapa(p.id)}><b>{p.empresa}</b></Link>,
                p.ciudad ?? <SinDato key="c" texto={sd} />,
                p.numUnidades === null ? <SinDato key="u" texto={sd} /> : numero(p.numUnidades, idioma),
                p.vacante ? <span key="s" className="sm">{p.vacante}</span> : <SinDato key="s" texto={sd} />,
                <Insignia key="i" tono={tonoEtapa(p.estado)}>{nombreEtapa(p.estado, tx)}</Insignia>,
                p.ultimoToque ? fechaCorta(p.ultimoToque) : <SinDato key="t" texto={tx('ven21.sin_contacto')} />,
              ],
            }))}
          />
        ) : <Vacio titulo={espera} icono="brain" />}
      </Tarjeta>

      <Tarjeta titulo={tx('mapa_prospectos_cerebro.cobertura_por_estado')} variante="flush" clase="mt"
        accion={c.sinPlaza > 0 ? <span className="muted sm">{tr.t('mapa.sinPlaza', { n: numero(c.sinPlaza, idioma) })}</span> : undefined}>
        <div className="cer-tope cer-tope--tabla">
          <Tabla
            etiqueta={tx('mapa_prospectos_cerebro.prospectos_por_estado')} vacio={{ titulo: tr.t('mapa.rankingVacio'), icono: 'map' }}
            columnas={[{ titulo: tx('a1r4.col_estado') }, { titulo: tx('mapa_prospectos_cerebro.prospectos'), num: true }, { titulo: tx('mapa_prospectos_cerebro.con_telefono'), num: true }, { titulo: tx('mapa_prospectos_cerebro.con_decisor'), num: true }]}
            filas={c.filasEstado.map((f) => ({
              clave: f.nombre,
              celdas: [
                <Control key="n" clase="chip" activo={entidad === f.nombre} onClick={() => c.setEntidad(entidad === f.nombre ? null : f.nombre)}>{f.nombre}</Control>,
                numero(f.n, idioma), f.tel === null ? <SinDato key="t" texto={sd} /> : numero(f.tel, idioma), f.dec === null ? <SinDato key="d" texto={sd} /> : numero(f.dec, idioma),
              ],
            }))}
          />
        </div>
      </Tarjeta>

      <details className="card mt cer-criterios">
        <summary>{tx('mapa_prospectos_cerebro.como_se_calculan_los_porcentajes')} <span className="muted sm">{tx('mapa_prospectos_cerebro.estimaciones_deterministas_no_mediciones')}</span></summary>
        <div className="card-b">
          {(['urgencia', 'cierre', 'datos', 'similitud', 'necesidad'] as const).map((k) => <p key={k} className="sm">{criterioScoreTr(k, tx)}</p>)}
          <p className="muted sm" suppressHydrationWarning>{tx('mapa_prospectos_cerebro.puntos_en_el_mapa_solo_prospectos', { fechaHoraMx: fechaHoraMx(c.generadoEn, idioma) })}</p>
        </div>
      </details>
    </>
  );
}
