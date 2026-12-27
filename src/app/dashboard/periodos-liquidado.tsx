import { Barras, Linea } from '@/app/ui-proto/graficas';
import { Cifra } from '@/app/ui-proto/cifra';
import type { PanelPeriodo } from '@/app/ui-proto/graficas-cliente';
import { fechaCorta, mxn, numero, porcentaje, type IdiomaFormato } from '@/lib/formato';
import { periodosDisponibles, type Barra, type ClavePeriodo, type DiaDeSerie } from '@/lib/likida/periodos_grafica';
import { numeroSemanaIso } from '@/lib/likida/inicio_lecturas';
import type { TrDe } from '@/lib/i18n/tr_tipos';

// ═══════════════════════════════════════════════════════════════════════════
// LO LIQUIDADO POR DÍA, SEMANA, MES O AÑO: un panel por periodo, con su cifra, su gráfica y el globo con el monto exacto y cuántas fueron.
// Solo salen los periodos que la historia de la flota ya permite comparar (`periodosDisponibles`), y avanzan con la fecha.
// ═══════════════════════════════════════════════════════════════════════════

type T = TrDe<'proto'>;

const mesCorto = (dia: string, idioma: IdiomaFormato) => fechaCorta(dia, idioma).replace(/[^\p{L}]/gu, '');

function rotulo(b: Barra, clave: ClavePeriodo, idioma: IdiomaFormato, t: T): { corto: string; largo: string } {
  if (clave === 'dia') return { corto: b.desde.slice(8), largo: fechaCorta(b.desde, idioma) };
  if (clave === 'anio') return { corto: b.desde.slice(0, 4), largo: b.desde.slice(0, 4) };
  if (clave === 'mes') return { corto: mesCorto(b.desde, idioma), largo: `${mesCorto(b.desde, idioma)} ${b.desde.slice(0, 4)}` };
  const semana = t('ini.l.semana', { n: numeroSemanaIso(b.desde) });
  return { corto: semana, largo: `${semana} (${fechaCorta(b.desde, idioma)} – ${fechaCorta(b.hasta, idioma)})` };
}

/** Lo mismo para «Viajes por día»: solo cuenta viajes. */
export function panelesViajes({ viajes, hoy, idioma, t }: { viajes: ReadonlyArray<{ dia: string; valor: number }>; hoy: string; idioma: IdiomaFormato; t: T }): PanelPeriodo[] {
  const serie = viajes.map((v) => ({ dia: v.dia, monto: 0, enviadas: v.valor, acusadas: 0, otraMoneda: 0 }));
  return periodosDisponibles(serie, hoy).map(({ clave, barras }) => {
    const rotulos = barras.map((b) => rotulo(b, clave, idioma, t));
    return {
      clave, nombre: t(`ini.p.${clave}`),
      contenido: <Linea valores={barras.map((b) => b.enviadas)} etiquetas={rotulos.map((r) => r.corto)} aria={t('ini.v.aria_p')}
        textos={barras.map((b, i) => `${rotulos[i].largo}: ${t(b.enviadas === 1 ? 'ini.p.via.uno' : 'ini.p.via.otros', { n: numero(b.enviadas, idioma) })}`)} />,
    };
  });
}

export function panelesLiquidado({ serie, hoy, veDinero, idioma, t, ancho, alto = 120, conCifra = true, conResumen = true }: {
  serie: readonly DiaDeSerie[]; hoy: string; veDinero: boolean; idioma: IdiomaFormato; t: T; ancho?: number; alto?: number;
  /** La tarjeta del Resumen lleva la cifra grande arriba de cada gráfica. */
  conCifra?: boolean;
  /** Sin resumen, la pantalla ya dice sus totales: queda la gráfica sola, con la última barra en tinta. */
  conResumen?: boolean;
}): PanelPeriodo[] {
  return periodosDisponibles(serie, hoy).map(({ clave, barras }) => {
    const rotulos = barras.map((b) => rotulo(b, clave, idioma, t));
    // Dos o tres barras estiradas a todo lo ancho salían como bloques: se les da un ancho propio.
    const angosto = barras.length <= 3 ? barras.length * 90 : undefined;
    // Días: la suma de los que se ven. Semana, mes y año: el que va corriendo, para que lo recibido hoy se vea hoy.
    const hi = !conResumen ? barras.length - 1 : clave === 'dia' ? barras.reduce((u, b, i) => (b.enviadas > 0 ? i : u), 0) : barras.length - 1;
    const cuentan = clave === 'dia' ? barras : [barras[hi]];
    const suma = (k: 'monto' | 'enviadas' | 'acusadas' | 'otraMoneda') => Math.round(cuentan.reduce((a, b) => a + b[k], 0) * 100) / 100;
    const [monto, enviadas, acusadas, otra] = [suma('monto'), suma('enviadas'), suma('acusadas'), suma('otraMoneda')];
    const cuantas = (n: number) => t(n === 1 ? 'ini.p.liq.uno' : 'ini.p.liq.otros', { n: numero(n, idioma) });
    const titulo = clave === 'dia' ? t('ini.p.t.dia', { n: barras.length }) : t(`ini.p.t.${clave}`);
    return {
      clave, nombre: t(`ini.p.${clave}`),
      contenido: (
        <>
          {conCifra ? (
            <>
              <p className="muted sm">{titulo}</p>
              <b className="kpi-v cifra-g">{veDinero ? <Cifra valor={monto} formato="money" info="resumen.liquidado_semana" /> : <Cifra valor={enviadas} info="resumen.desgloses_enviados" />}</b>
              <p className="muted sm">
                {enviadas === 0 ? t('ini.l.sub_cero') : t(enviadas === 1 ? 'ini.l.sub.uno' : 'ini.l.sub.otros', { n: numero(enviadas, idioma), pct: porcentaje((acusadas / enviadas) * 100, 0, idioma) })}
                {veDinero && otra > 0 ? ` · ${t('ini.l.otra_moneda', { n: numero(otra, idioma) })}` : ''}
              </p>
            </>
          ) : !conResumen ? null : <p className="muted sm">{`${titulo}: ${veDinero ? `${mxn(monto, idioma)} · ` : ''}${cuantas(enviadas)}`}</p>}
          <div className="mt-s" style={angosto ? { maxWidth: angosto } : undefined}>
            <Barras valores={barras.map((b) => (veDinero ? b.monto : b.enviadas))} etiquetas={rotulos.map((r) => r.corto)} hi={hi} ancho={angosto ?? ancho} alto={alto}
              aria={titulo} textos={barras.map((b, i) => `${rotulos[i].largo}: ${veDinero ? `${mxn(b.monto, idioma)} · ` : ''}${cuantas(b.enviadas)}`)} />
          </div>
        </>
      ),
    };
  });
}
