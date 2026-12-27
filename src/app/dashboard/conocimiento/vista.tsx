'use client';

import { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { buscarNormas, PUEDE_AFIRMARSE, JERARQUIA_ROTULO, type Norma } from '@/lib/likida/normas/tipos';
import { Aviso, Boton, BotonEnlace, Chip, Drawer, Icono, PantallaAgente, StatusChip } from '../agentes/piezas';
import { ChipBoton, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import './conocimiento.css';
import { useFormato, useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';

/** Filas por tramo (Rovaq: «25 de N» y «Ver más»). */
const PAGINA = 25;

type FiltroEstado = 'todas' | 'afirmables' | 'sin_verificar';

/**
 * CONOCIMIENTO NORMATIVO — de dónde saca Likida el fundamento, y de dónde saca la duda.
 *
 * El contador de una flota necesita saber con qué texto legal se calculó el estímulo de su liquidación: en un producto que emite
 * una opinión con consecuencias económicas, es justo lo que debe poder auditar. La pantalla enseña el ESTADO DE VERIFICACIÓN al
 * mismo nivel que el título: una ficha `sin_verificar` es una sobre la que Likida NO afirma nada, y quien la lea se entera antes
 * de decidir con ella (por eso el estado va en un `StatusChip` con texto, y el filtro «Sin verificar» existe).
 */
export function VistaConocimiento({ normas }: { normas: readonly Norma[] }) {
  const { t } = useT('resto', restoEs);
  const { fechaMx } = useFormato();
  const [q, setQ] = useState('');
  const [estado, setEstado] = useState<FiltroEstado>('todas');
  const [abierta, setAbierta] = useState<string | null>(null);
  const [visibles, setVisibles] = useState(PAGINA);

  const porEstado = (n: Norma) => {
    if (estado === 'todas') return true;
    const puede = PUEDE_AFIRMARSE[n.estado_verificacion]?.puede === true;
    return estado === 'afirmables' ? puede : !puede;
  };

  const lista = useMemo(() => {
    const t = q.trim();
    // Sin búsqueda: por jerarquía (la ley primero) y luego por instrumento.
    const base = t === ''
      ? [...normas].sort((a, b) => (a.jerarquia - b.jerarquia) || a.instrumento.localeCompare(b.instrumento, 'es'))
      : buscarNormas(normas, t);
    return base.filter(porEstado);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `porEstado` solo depende de `estado`.
  }, [normas, q, estado]);

  const buscando = q.trim() !== '';
  const conteo = (f: FiltroEstado) =>
    f === 'todas' ? normas.length : normas.filter((n) => (PUEDE_AFIRMARSE[n.estado_verificacion]?.puede === true) === (f === 'afirmables')).length;

  const celdas = (n: Norma) => {
    const v = PUEDE_AFIRMARSE[n.estado_verificacion];
    return [
      <span key="n" className="con-norma">
        <b>{n.titulo ?? n.instrumento}</b>
        <span className="muted sm">{n.instrumento}{n.articulo_o_regla ? ` · Art./regla ${n.articulo_o_regla}` : ''}</span>
      </span>,
      <Chip key="j">{JERARQUIA_ROTULO[n.jerarquia] ?? `Nivel ${n.jerarquia}`}</Chip>,
      <StatusChip key="e" tono={v?.puede ? 'ok' : 'warn'}>{v?.rotulo ?? n.estado_verificacion}</StatusChip>,
      <span key="r" className="muted sm con-fecha">{n.verificado_el ? fechaMx(n.verificado_el) : t('e26.con_sin_fecha')}</span>,
      <Boton key="v" variante="ghost" tamano="sm" onClick={() => setAbierta(n.id)} aria-label={`${t('e26.con_ver')}: ${n.titulo ?? n.instrumento}`}>{t('e26.con_ver')}</Boton>,
    ];
  };
  const elegida = abierta ? normas.find((n) => n.id === abierta) ?? null : null;
  const vElegida = elegida ? PUEDE_AFIRMARSE[elegida.estado_verificacion] : undefined;

  return (
    <PantallaAgente
      titulo={t('cfg.conocimiento_normativo')} apoyo={t('cfg.las_fichas_de_las_que_depende')}
      avisos={<Aviso tono="info">{t('cfg.esto_es_de_donde_sale_el')}</Aviso>}
      filtros={(
        <div className="toolbar">
          <input type="search" id="norma-q" className="inp sp" aria-label={t('cfg.buscar_una_norma')} value={q}
            onChange={(e) => { setQ(e.target.value); setVisibles(PAGINA); }} placeholder={t('cfg.peaje_20_a_diesel_carta_porte')} />
          <div className="row chips" role="group" aria-label={t('cfg.estado_de_verificacion')}>
            {([['todas', t('cfg.todas')], ['afirmables', t('cfg.se_puede_afirmar')], ['sin_verificar', t('cfg.sin_verificar')]] as const).map(([valor, rotulo]) => (
              <ChipBoton key={valor} className={estado === valor ? 'on' : undefined} aria-pressed={estado === valor}
                onClick={() => { setEstado(valor); setVisibles(PAGINA); }}>{rotulo} <b>{conteo(valor)}</b></ChipBoton>
            ))}
          </div>
        </div>
      )}
      cifras={[
        { placa: 'book', etiqueta: t('cfg.fichas'), info: 'conocimiento.ficha', valor: normas.length },
        { placa: 'checkc', etiqueta: t('cfg.se_puede_afirmar'), valor: conteo('afirmables') },
        { placa: 'alert', etiqueta: t('cfg.sin_verificar'), valor: conteo('sin_verificar') },
      ]}
      etiquetaCifras={t('cfg.fichas')}
      pie={(
        <>
          {t('e26.con_pie', { n: Math.min(visibles, lista.length), total: lista.length })}
          {visibles < lista.length ? (
            <Boton variante="ghost" tamano="sm" onClick={() => setVisibles((v) => v + PAGINA)}>{t('r6.con_mas')}</Boton>
          ) : null}
        </>
      )}
      vistaRapida={(
        <Drawer abierto={elegida !== null} onCerrar={() => setAbierta(null)} titulo={elegida ? (elegida.titulo ?? elegida.instrumento) : t('cfg.fichas')} descripcion={elegida ? elegida.instrumento : undefined}
          pie={elegida ? (
            <div className="row">
              <Boton variante="secondary" tamano="sm" onClick={() => setAbierta(null)}>{t('e26.con_cerrar')}</Boton>
              {elegida.fuente_url ? (
                <BotonEnlace href={elegida.fuente_url} tamano="sm" variante="suave" target="_blank" rel="noopener noreferrer">{t('cfg.leer_la_fuente')}{' '}<Icono icono={ExternalLink} tam={14} /></BotonEnlace>
              ) : null}
            </div>
          ) : undefined}>
          {elegida ? (
            <div className="ag-pila">
              <dl className="kv mb">
                <div className="ag-kv"><dt>{t('e26.con_nivel')}</dt><dd>{JERARQUIA_ROTULO[elegida.jerarquia] ?? `Nivel ${elegida.jerarquia}`}</dd></div>
                <div className="ag-kv"><dt>{t('llaves.estado')}</dt><dd>{vElegida?.rotulo ?? elegida.estado_verificacion}</dd></div>
                <div className="ag-kv"><dt>{t('cfg.revisada_el')}</dt><dd>{elegida.verificado_el ? fechaMx(elegida.verificado_el) : t('e26.con_sin_fecha')}</dd></div>
                <div className="ag-kv"><dt>{t('e26.con_articulo')}</dt><dd>{elegida.articulo_o_regla ?? '—'}</dd></div>
              </dl>
              {vElegida ? <Aviso tono={vElegida.puede ? 'info' : 'warn'}>{vElegida.nota}</Aviso> : null}
              {elegida.citasEnCodigo.length > 0 ? <p className="muted sm">{t('cfg.se_aplica_como')}{' '}{elegida.citasEnCodigo.join(' · ')}</p> : null}
            </div>
          ) : null}
        </Drawer>
      )}
    >
      <Tarjeta variante="flush" etiqueta={t('cfg.fichas')}>
        <Tabla
          etiqueta={t('cfg.fichas')}
          columnas={[
            { titulo: t('e26.con_norma') }, { titulo: t('e26.con_nivel') }, { titulo: t('llaves.estado') }, { titulo: t('cfg.revisada_el') },
            { titulo: t('e27.con_detalle'), num: true },
          ]}
          filas={lista.slice(0, visibles).map((n) => ({ clave: n.id, celdas: celdas(n) }))}
          vacio={{
            titulo: buscando ? t('cfg.ninguna_ficha_habla_de_eso') : t('cfg.no_hay_fichas_con_ese_estado'),
            sub: buscando ? t('cfg.no_se_muestra_la_mas_parecida') : t('cfg.prueba_con_otro_estado_de_verificacion'),
          }}
        />
      </Tarjeta>
    </PantallaAgente>
  );
}
