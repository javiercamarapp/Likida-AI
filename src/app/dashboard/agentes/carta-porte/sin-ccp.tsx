import { esperaCorta, numero } from '@/lib/formato';
import { aCsvSinCcp, type ColorAntiguedad, type ListadoSinCcp } from '@/lib/likida/carta_porte_docs/viajes_sin_ccp';
import { FilaLista, Insignia, Lista, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Aviso, clasesBoton, EstadoError } from '../piezas';
import { TR_ES, rico, type TrAgentes } from '../i18n-agentes';

const TONO: Record<ColorAntiguedad, TonoInsignia> = { verde: 'gris', ambar: 'alerta', rojo: 'critico' };
/** La tarjeta lateral enseña los que más llevan; el reporte trae todos. */
const VISIBLES = 8;

/** T-A3-66: viajes que ya salieron y siguen sin Carta Porte, del que más lleva al que menos. SOLO LECTURA: no envía mensajes ni cierra viajes. */
export function ViajesSinCcp({ listado, tr = TR_ES }: { listado: ListadoSinCcp | 'no_leido'; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const titulo = tx('cartaporte.vista.viajes_salidos_sin_carta_porte');
  if (listado === 'no_leido') return <Tarjeta titulo={titulo}><EstadoError reintentar>{tx('cartaporte.vista.no_se_pudo_leer_la')}</EstadoError></Tarjeta>;
  // A3-01 (cierre100): null no es 0. Sin ningún viaje importado del TMS no se puede decir que no haya viajes sin Carta Porte: ni cifra ni
  // estado vacío verde, ni descarga.
  if (listado.sinDatosTms?.motivo === 'sin_viajes') {
    return (
      <Tarjeta titulo={titulo}>
        <Aviso tono="warn">
          {rico(tx('cartaporte.vista.no_se_puede_decir_si'), { strong: <strong>{tx('cartaporte.vista.sin_datos_del_tms')}</strong>, v1: listado.sinDatosTms.ultimoImportadoEn ? tx('cartaporte.vista.el_ultimo_que_entro_fue', { v0: esperaCorta((listado.sinDatosTms.horasDesdeImportacion ?? 0) * 60, tr.idioma) }) : '' })}
        </Aviso>
      </Tarjeta>
    );
  }
  const ligados = listado.ligadosPorFolio;
  // A3-02: si casi nada liga por folio, el supuesto «folio del TMS = folio del cliente» probablemente es falso y TODO saldría «sin CCP».
  const pocoLigado = !!ligados && ligados.total >= 10 && ligados.ligados / ligados.total < 0.05;
  const viajes = listado.grupos.flatMap((g) => g.viajes.map((v) => ({ ...v, cliente: g.clienteNombre }))).sort((a, b) => b.horas - a.horas);
  return (
    <Tarjeta titulo={listado.vacio ? titulo : tx('cartaporte.vista.viajes_salidos_sin_carta_porte_2', { total: numero(listado.total) })}
      accion={listado.vacio ? undefined : (
        <a download="viajes-sin-carta-porte.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(aCsvSinCcp(listado))}`} className={clasesBoton('secondary', 'sm')}>{tx('cpp.descargar')}</a>
      )}>
      {listado.sinDatosTms?.motivo === 'importacion_vieja' && <Aviso tono="warn">{tx('cartaporte.vista.la_ultima_importacion_de_viajes', { v0: esperaCorta((listado.sinDatosTms.horasDesdeImportacion ?? 0) * 60, tr.idioma) })}</Aviso>}
      {pocoLigado && <Aviso tono="warn">{tx('cartaporte.vista.casi_ningun_viaje_liga_con')}</Aviso>}
      {listado.truncado && <Aviso tono="warn">{tx('cartaporte.vista.la_lista_esta_incompleta_hay')}</Aviso>}
      {listado.vacio && !listado.truncado && !listado.sinDatosTms
        ? <Vacio icono="checkc" titulo={tx('cartaporte.vista.no_hay_viajes_salidos_sin')} sub={tx('cartaporte.vista.cuando_salga_uno_sin_complemento')} />
        : (
          <Lista etiqueta={titulo}>
            {viajes.slice(0, VISIBLES).map((v) => (
              <FilaLista key={v.viajeId} icono="truck" titulo={v.folio ?? tx('cartaporte.vista.sin_folio')} sub={`${v.cliente}${v.localAbierto ? ` · ${tx('cpp.local_abierto')}` : ''}`}
                fin={<Insignia tono={TONO[v.color]}>{esperaCorta(v.horas * 60, tr.idioma)}</Insignia>} />
            ))}
          </Lista>
        )}
      {viajes.length > VISIBLES && <p className="muted sm mt">{tx('cpp.sin_ccp_mas', { n: numero(VISIBLES), total: numero(listado.total) })}</p>}
      {ligados && <p className="muted sm mt">{tx('cartaporte.vista.de_viajes_ligados_a_un', { ligados: numero(ligados.ligados), total: numero(ligados.total) })}</p>}
    </Tarjeta>
  );
}
