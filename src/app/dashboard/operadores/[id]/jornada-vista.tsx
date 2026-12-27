import { fechaCorta, fechaMx, horaMx, hoyMx, numero } from '@/lib/formato';
import { aHoras, type Asiento } from '@/lib/likida/jornada/modelo';
import type { PoliticaFlota, Veredicto } from '@/lib/likida/jornada/riesgo';
import type { SemanaEvaluada, VentanaSemanas } from '@/lib/likida/jornada/semanas';
import { BotonEnlace, Insignia, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Calendario, type DiaCalor } from '@/app/ui-proto/visual/graficas-visual';
import { VIS_ES, type TrVis } from '../../viajes/vis';
import { AvisoCompacto, EstadoError } from '../../agentes/piezas';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';
import { BotonAgregarMarca, BotonDia, type AccionesJornada, type FilaJornada } from './jornada-formas';

const TONO: Record<Veredicto, TonoInsignia> = {
  exceso: 'critico', dato_insuficiente: 'alerta', sin_registro_declarado: 'gris', sin_senal_de_exceso: 'ok',
};

export interface PropsVistaJornada {
  /** `null` = no se pudo leer: se dice, nunca se pinta como «sin registro». */
  lectura: { filas: FilaJornada[]; semanas: SemanaEvaluada[] | null; truncada: boolean; politica: PoliticaFlota | null } | null;
  ventana: VentanaSemanas;
  /** `null` = este rol (o este patio) solo mira. Cada acción lo vuelve a decidir en el servidor. */
  acciones: AccionesJornada | null;
  otroPatio: boolean;
  hrefVentana: (hasta: string) => string;
  hrefCsv: string | null;
  hrefPolitica: string | null;
  tr?: TrOperacion;
  /** Los textos de la capa visual; sin él, español. */
  vis?: TrVis;
}

/** Todos los días de la ventana, de `desde` a `hasta` (AAAA-MM-DD, ambos incluidos). */
function diasDe(desde: string, hasta: string): string[] {
  const dias: string[] = [];
  for (let ms = Date.parse(`${desde}T00:00:00Z`); ms <= Date.parse(`${hasta}T00:00:00Z`); ms += 86_400_000) dias.push(new Date(ms).toISOString().slice(0, 10));
  return dias;
}

/** La jornada de UN operador: sus días de las últimas semanas, y cada semana completa contra el tope del año. */
export function VistaJornadaOperador({ lectura, ventana, acciones, otroPatio, hrefVentana, hrefCsv, hrefPolitica, tr = TR_OPERACION_ES, vis = VIS_ES }: PropsVistaJornada) {
  const { t, tp, idioma } = tr;
  const n = (v: number) => numero(v, idioma);
  const horas = (h: number) => t('opj.horas', { h: n(h) });

  const marca = (a: Asiento | null, dia: string) => a === null ? <span className="muted">{t('opj.falta')}</span> : (
    <>
      {/* Un turno que cruza la medianoche trae su fecha: «02:10» a secas parecería del mismo día. */}
      {hoyMx(new Date(a.momento)) === dia ? null : `${fechaCorta(a.momento, idioma)} `}{horaMx(a.momento, idioma)}
      <span className="muted sm liqp-ayuda">{t(`opj.proc.${a.procedencia}`)}</span>
    </>
  );
  const total = ({ jornada: j }: FilaJornada) => {
    const efectivas = aHoras(j.minutosEfectivos);
    if (efectivas !== null) return horas(efectivas);
    const brutas = aHoras(j.minutosBrutos);
    return brutas === null ? <span className="muted">{t('opj.no_calcula')}</span>
      : <>{horas(brutas)}<span className="muted sm liqp-ayuda">{t('opj.sin_descanso')}</span></>;
  };

  // Un cuadro por día de la ventana. Con la lectura recortada no se dibuja: un día que no llegó se leería como «sin registro».
  const jornadas = new Map((lectura?.filas ?? []).map((f) => [f.dia, f.jornada]));
  const dias: DiaCalor[] = !lectura || lectura.truncada || lectura.filas.length === 0 ? [] : diasDe(ventana.desde, ventana.hasta).map((dia) => {
    const j = jornadas.get(dia);
    const valor = j ? aHoras(j.minutosEfectivos) ?? aHoras(j.minutosBrutos) : null;
    const corto = fechaCorta(dia, idioma);
    return { dia, valor, texto: !j ? vis.t('opj.cal.vacio', { dia: corto }) : valor === null ? vis.t('opj.cal.nd', { dia: corto }) : vis.t('opj.cal.dia', { dia: corto, horas: horas(valor) }) };
  });

  const pol = lectura?.politica ?? null;
  const umbrales = pol === null ? [] : [
    ...(pol.horasMaxJornada !== null ? [t('opj.pol.jornada', { h: n(pol.horasMaxJornada) })] : []),
    ...(pol.minutosMinDescanso !== null ? [t('opj.pol.descanso', { m: n(pol.minutosMinDescanso) })] : []),
    ...(pol.horasMinEntreJornadas !== null ? [t('opj.pol.entre', { h: n(pol.horasMinEntreJornadas) })] : []),
  ];

  return (
    <>
      <Tarjeta id="jornada" variante="flush" clase="mt liqp-sec" titulo={t('opj.titulo')}
        accion={(
          <span className="row">
            {hrefCsv && lectura && lectura.filas.length > 0 ? <BotonEnlace href={hrefCsv} variante="g" tam="sm">{t('opj.csv')}</BotonEnlace> : null}
            {acciones ? <BotonAgregarMarca capturar={acciones.capturar} /> : null}
          </span>
        )}>
        {lectura === null ? <div className="liqp-pad"><EstadoError reintentar>{t('opj.error')}</EstadoError></div> : (
          <>
            {lectura.truncada ? <div className="liqp-pad"><AvisoCompacto tono="warn" resumen={t('opj.truncada')} /></div> : null}
            {dias.length > 0 ? (
              <div className="liqp-pad">
                <p className="muted sm mb">{vis.t('opj.cal')}</p>
                <Calendario dias={dias} iniciales={([1, 2, 3, 4, 5, 6, 7] as const).map((n) => vis.t(`dia.${n}`))} aria={vis.t('opj.cal')}
                  leyenda={{ menos: vis.t('opj.cal.menos'), mas: vis.t('opj.cal.mas'), sinDato: vis.t('opj.cal.sin') }} />
              </div>
            ) : null}
            {lectura.filas.length === 0 ? <Vacio icono="clock" titulo={t('opj.vacio')} sub={t('opj.vacio.texto')} /> : (
              <Tabla etiqueta={t('opj.titulo')}
                columnas={[
                  { titulo: t('opj.col.dia') }, { titulo: t('opj.col.inicio') }, { titulo: t('opj.col.fin') }, { titulo: t('opj.col.horas'), num: true },
                  { titulo: t('opj.col.lectura') }, { titulo: t('opj.col.estado') }, { titulo: t('opj.col.detalle') },
                ]}
                filas={lectura.filas.map((f) => ({
                  clave: f.jornadaId,
                  celdas: [
                    <b key="d">{fechaCorta(f.dia, idioma)}</b>, marca(f.jornada.inicio, f.dia), marca(f.jornada.fin, f.dia), total(f),
                    <Insignia key="l" tono={TONO[f.riesgo.veredicto]}>{t(`opj.ver.${f.riesgo.veredicto}`)}</Insignia>,
                    <span key="e">
                      {f.estado === 'cerrado' ? t('opj.cerrado') : t('opj.abierto')}
                      {f.conformeOperadorEn ? <span className="muted sm liqp-ayuda">{t('opj.conforme')}</span> : null}
                    </span>,
                    <BotonDia key="b" fila={f} rotuloDia={fechaMx(f.dia, idioma)} acciones={acciones} />,
                  ],
                }))} />
            )}
          </>
        )}
        <div className="row liqp-pad">
          <span className="muted sm">{t('opj.rango', { desde: fechaCorta(ventana.desde, idioma), hasta: fechaCorta(ventana.hasta, idioma) })}</span>
          <span className="sp" />
          <BotonEnlace href={hrefVentana(ventana.anterior)} tam="sm">{t('opj.anteriores')}</BotonEnlace>
          {ventana.siguiente ? <BotonEnlace href={hrefVentana(ventana.siguiente)} tam="sm">{t('opj.siguientes')}</BotonEnlace> : null}
        </div>
        <p className="muted sm liqp-pad">{otroPatio ? `${t('opp.otro_patio')} ` : null}{t('opj.leyenda')}</p>
      </Tarjeta>

      {lectura === null ? null : (
        <Tarjeta variante="flush" clase="mt" titulo={t('opj.sem.titulo')}>
          {lectura.semanas === null ? <div className="liqp-pad"><AvisoCompacto tono="warn" resumen={t('opj.sem.recortada')} /></div>
            : lectura.semanas.length === 0 ? <Vacio icono="clock" titulo={t('opj.sem.ninguna')} sub={t('opj.sem.ninguna.texto')} /> : (
              <Tabla etiqueta={t('opj.sem.titulo')}
                columnas={[{ titulo: t('opj.sem.semana') }, { titulo: t('opj.sem.horas'), num: true }, { titulo: t('opj.sem.tope'), num: true }, { titulo: t('opj.col.lectura') }]}
                filas={lectura.semanas.map((s) => ({
                  clave: s.desde,
                  celdas: [
                    <b key="s">{fechaCorta(s.desde, idioma)} – {fechaCorta(s.hasta, idioma)}</b>,
                    s.riesgo.horasMedidas === null ? <span className="muted">{t('opj.no_calcula')}</span> : horas(s.riesgo.horasMedidas),
                    s.riesgo.topeOrdinariaHoras === null ? t('opj.sem.sin_tope') : horas(s.riesgo.topeOrdinariaHoras),
                    <span key="l">
                      <Insignia tono={TONO[s.riesgo.veredicto]}>{t(`opj.ver.${s.riesgo.veredicto}`)}</Insignia>
                      {s.riesgo.senales.map((x, i) => <span key={`${x.clase}-${i}`} className="muted sm liqp-ayuda">{x.dice}{x.fundamento ? ` ${x.fundamento}` : ''}</span>)}
                      {s.diasSinExpediente.length > 0 ? <span className="muted sm liqp-ayuda">{tp('opj.sem.faltan', s.diasSinExpediente.length)}</span> : null}
                    </span>,
                  ],
                }))} />
            )}
          <div className="row liqp-pad">
            <span className="muted sm">{umbrales.length > 0 ? t('opj.pol.flota', { texto: umbrales.join(' · ') }) : t('opj.pol.ninguno')}</span>
            {hrefPolitica ? <BotonEnlace href={hrefPolitica} variante="g" tam="sm">{t('opj.pol.cambiar')}</BotonEnlace> : null}
          </div>
        </Tarjeta>
      )}
    </>
  );
}
