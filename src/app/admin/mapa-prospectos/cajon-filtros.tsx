'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { TAMANOS, type Giro, type Tamano } from '@/lib/admin/prospectos-mapa-client';
import { numero } from '@/lib/formato';
import { criterioScoreTr, nombreGiroTr } from '@/lib/i18n/rotulos_tr';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import { Cajon } from '../../ui-proto/capas';
import { Boton } from '../../ui-proto/piezas';
import { SIN_VENDEDOR, type EstadoCartera } from './cerebro';
import { Control } from './control';
import { ORDEN_EMBUDO, nombreEtapa } from './etapas';
import { alternarEnSet, type Filtros } from './filtros';

// El cajón con TODOS los filtros, el orden y la exportación. Mueven las dos vistas (mapa, lista, cifras, embudo, tablas y el CSV).

const GIROS: Giro[] = ['transportista', 'embotelladora', 'abarrotes_mayoreo', 'flota_propia', 'logistica', 'otro'];
const TAMANOS_UI: Array<Tamano | 'n/d'> = [...TAMANOS, 'n/d'];
const fuentes = (tx: TSistema) => [
  ['censo', tx('mapa_prospectos_cerebro.censo_vacantes')], ['denue', tx('mapa_prospectos_cerebro.universo_denue')],
  ['canacar', tx('mapa_prospectos_cerebro.directorio_canacar')], ['bolsa', tx('mapa_prospectos_cerebro.bolsas_historico')],
  ['aaag', tx('mapa_prospectos_cerebro.padron_aaag')], ['scribd-tampico', tx('mapa_prospectos_cerebro.directorio_tampico')],
  ['manual', tx('mapa_prospectos_cerebro.cuentas_a_mano')], ['landing', tx('mapa_prospectos_cerebro.landing_organica')],
  ['campana', tx('mapa_prospectos_cerebro.campana_directa')], ['ads-meta', 'Ads Meta'], ['ads-google', 'Ads Google'],
] as const;

function Grupo({ titulo, ayuda, children }: { titulo: string; ayuda?: string; children: ReactNode }) {
  return (
    <fieldset className="fld cer-grupo">
      <legend>{titulo}</legend>
      <div className="row">{children}</div>
      {ayuda ? <p className="muted sm">{ayuda}</p> : null}
    </fieldset>
  );
}

function Opcion({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: ReactNode }) {
  return <Control clase="chip" activo={activo} onClick={onClick}>{children}</Control>;
}

/** Elección única entre pocos valores («Todas», ≥40 %, ≥65 %…). Elegir el primero apaga el criterio. */
function Elige<T extends number>({ valor, valores, rotulo, onChange }: { valor: T; valores: readonly T[]; rotulo: (v: T) => string; onChange: (v: T) => void }) {
  return <>{valores.map((v) => <Opcion key={v} activo={v === valor} onClick={() => onChange(v)}>{rotulo(v)}</Opcion>)}</>;
}

export function CajonFiltros({ c, abierto, alCerrar }: { c: EstadoCartera; abierto: boolean; alCerrar: () => void }) {
  const { tx, idioma, filtros, setFiltros, vista, prospectos } = c;
  const poner = (cambio: Partial<Filtros>) => setFiltros((f) => ({ ...f, ...cambio }));
  /** Lo que se está tecleando en «cerca de»; `null` = lo que dice el filtro. */
  const [plazaTexto, setPlazaTexto] = useState<string | null>(null);
  const porGiro = useMemo(() => {
    const m = new Map<Giro, number>();
    for (const p of prospectos) m.set(p.giro, (m.get(p.giro) ?? 0) + 1);
    return m;
  }, [prospectos]);
  const minimo = (v: number) => (v === 0 ? tx('mapa_prospectos_cerebro.todas') : `≥${v}%`);
  return (
    <Cajon
      abierto={abierto} titulo={tx('ven21.filtros')} alCerrar={alCerrar}
      pie={(
        <>
          <Boton variante="g" onClick={() => { setPlazaTexto(null); c.quitarFiltros(); }}>{tx('mapa_prospectos_cerebro.limpiar_todo')}</Boton>
          <Boton variante="p" icono="download" disabled={c.exportando || !c.listo} onClick={() => void c.exportarCsv()}>
            {c.exportando ? tx('mapa_prospectos_cerebro.preparando') : tx('mapa_prospectos_cerebro.exportar_csv', { n: numero(vista.length, idioma) })}
          </Boton>
        </>
      )}
    >
      <p className="muted sm cer-conteo" role="status">{tx('mapa_prospectos_cerebro.de_prospectos_pasan_el_filtro', { numero: numero(vista.length, idioma), numero2: numero(prospectos.length, idioma) })}</p>
      {c.errorExport ? <p role="alert" className="sm cer-error">{c.errorExport}</p> : null}
      <div className="frow">
        <div className="fld">
          <label htmlFor="cer-estado">{tx('cer17.filtro_estado')}</label>
          <select id="cer-estado" className="sel" value={c.entidad ?? ''} onChange={(e) => c.setEntidad(e.target.value || null)}>
            <option value="">{tx('cer17.todos_los_estados')}</option>
            {c.entidad !== null && !c.filasEstado.some((f) => f.nombre === c.entidad) ? <option value={c.entidad}>{c.entidad}</option> : null}
            {c.filasEstado.map((f) => <option key={f.nombre} value={f.nombre}>{`${f.nombre} · ${numero(f.n, idioma)}`}</option>)}
          </select>
        </div>
        {c.vendedores !== null ? (
          <div className="fld">
            <label htmlFor="cer-vendedor">{tx('cer17.filtro_vendedor')}</label>
            <select id="cer-vendedor" className="sel" value={c.vendedor} onChange={(e) => c.setVendedor(e.target.value)}>
              <option value="">{tx('cer17.todos_los_vendedores')}</option>
              <option value={SIN_VENDEDOR}>{tx('cer17.sin_vendedor')}</option>
              {c.vendedores.map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </div>
        ) : null}
      </div>
      <div className="fld">
        <label htmlFor="cer-orden">{tx('mapa_prospectos_cerebro.ordenar_por')}</label>
        <select id="cer-orden" className="sel" value={filtros.orden} onChange={(e) => poner({ orden: e.target.value as Filtros['orden'] })}>
          <option value="urgencia">{tx('mapa_prospectos_cerebro.urgencia')}</option>
          <option value="cierre">{tx('mapa_prospectos_cerebro.cierre')}</option>
          <option value="similitud">{tx('mapa_prospectos_cerebro.similitud_icp')}</option>
          <option value="necesidad">{tx('mapa_prospectos_cerebro.necesidad')}</option>
          <option value="completos">{tx('mapa_prospectos_cerebro.datos_completos')}</option>
          <option value="recientes">{tx('mapa_prospectos_cerebro.recientes')}</option>
        </select>
      </div>
      <Grupo titulo={tx('cer17.filtro_segmento')}>
        {GIROS.map((g) => (
          <Opcion key={g} activo={filtros.giros?.has(g) ?? false} onClick={() => poner({ giros: alternarEnSet(filtros.giros, g) })}>
            {nombreGiroTr(g, tx)} · {numero(porGiro.get(g) ?? 0, idioma)}
          </Opcion>
        ))}
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.etapa_del_embudo')}>
        {ORDEN_EMBUDO.map((e) => (
          <Opcion key={e} activo={filtros.etapas?.has(e) ?? false} onClick={() => poner({ etapas: alternarEnSet(filtros.etapas, e) })}>{nombreEtapa(e, tx)}</Opcion>
        ))}
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.tamano_personal_denue')}>
        {TAMANOS_UI.map((t) => (
          <Opcion key={t} activo={filtros.tamanos?.has(t) ?? false} onClick={() => poner({ tamanos: alternarEnSet(filtros.tamanos, t) })}>
            {t === 'n/d' ? tx('mapa_prospectos_cerebro.sin_dato') : t}
          </Opcion>
        ))}
      </Grupo>
      <Grupo titulo={tx('trust_safety.fuente')}>
        {fuentes(tx).map(([clave, nombre]) => (
          <Opcion key={clave} activo={filtros.fuentes?.has(clave) ?? false} onClick={() => poner({ fuentes: alternarEnSet(filtros.fuentes, clave) })}>{nombre}</Opcion>
        ))}
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.alcanzables')}>
        <Opcion activo={filtros.soloTel} onClick={() => poner({ soloTel: !filtros.soloTel })}>{tx('mapa_prospectos_cerebro.con_telefono')}</Opcion>
        <Opcion activo={filtros.soloDecisor} onClick={() => poner({ soloDecisor: !filtros.soloDecisor })}>{tx('mapa_prospectos_cerebro.con_decisor')}</Opcion>
        <Opcion activo={filtros.soloMensajeIA} onClick={() => poner({ soloMensajeIA: !filtros.soloMensajeIA })}>{tx('mapa_prospectos_cerebro.mensaje_listo')}</Opcion>
        <Opcion activo={filtros.soloVacante} onClick={() => poner({ soloVacante: !filtros.soloVacante })}>{tx('mapa_prospectos_cerebro.con_vacante')}</Opcion>
        <Opcion activo={filtros.soloPendientes} onClick={() => poner({ soloPendientes: !filtros.soloPendientes })}>{tx('cer61.filtro')}</Opcion>
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.urgencia_minima')}>
        <Elige valor={filtros.minUrgencia} valores={[0, 50, 70] as const} rotulo={minimo} onChange={(v) => poner({ minUrgencia: v })} />
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.similitud_icp_minima')} ayuda={criterioScoreTr('similitud', tx)}>
        <Elige valor={filtros.minSimilitud} valores={[0, 40, 65, 85] as const} rotulo={minimo} onChange={(v) => poner({ minSimilitud: v })} />
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.necesidad_minima')} ayuda={criterioScoreTr('necesidad', tx)}>
        <Elige valor={filtros.minNecesidad} valores={[0, 40, 65, 85] as const} rotulo={minimo} onChange={(v) => poner({ minNecesidad: v })} />
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.datos_completos')}>
        <Elige valor={filtros.minCompletitud} valores={[0, 50, 75] as const} rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todos') : `≥${v}%`)} onChange={(v) => poner({ minCompletitud: v })} />
      </Grupo>
      <Grupo titulo={tx('mapa_prospectos_cerebro.sin_toque_en')}>
        <Elige valor={filtros.sinToqueDias} valores={[0, 7, 14, 30] as const} rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.todos') : tx('mapa_prospectos_cerebro.dias', { v }))} onChange={(v) => poner({ sinToqueDias: v })} />
      </Grupo>
      <div className="fld">
        <label htmlFor="cer-plaza">{tx('mapa_prospectos_cerebro.cerca_de_plaza')}</label>
        <input
          id="cer-plaza" className="inp" list="cerebro-plazas" placeholder={tx('mapa_prospectos_cerebro.escribe_una_ciudad')} value={plazaTexto ?? filtros.centro?.nombre ?? ''}
          onChange={(e) => {
            const plaza = c.plazas.find((x) => x.nombre === e.target.value);
            setPlazaTexto(plaza ? null : e.target.value);
            poner(plaza ? { centro: { lat: plaza.lat, lng: plaza.lng, nombre: plaza.nombre }, radioKm: filtros.radioKm || 50 } : { centro: null, radioKm: 0 });
          }}
        />
        <datalist id="cerebro-plazas">{c.plazas.map((x) => <option key={x.nombre} value={x.nombre} />)}</datalist>
        <p className="muted sm">{tx('mapa_prospectos_cerebro.elige_una_ciudad_de_la_lista')}</p>
      </div>
      <Grupo titulo={tx('mapa_prospectos_cerebro.radio')}>
        <Elige valor={filtros.centro ? filtros.radioKm : 0} valores={[0, 25, 50, 100, 200]} rotulo={(v) => (v === 0 ? tx('mapa_prospectos_cerebro.sin_radio') : `${v} km`)} onChange={(v) => poner({ radioKm: v })} />
      </Grupo>
    </Cajon>
  );
}
