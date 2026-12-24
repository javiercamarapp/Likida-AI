'use client';

import { useState, useActionState, useEffect } from 'react';
import { useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';
import { Boton, Icono } from '../piezas';
import './peajes.css';
import { numero } from '@/lib/formato';
import { useT } from '@/lib/i18n/proveedor';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { rico as ricoT } from '@/lib/i18n/rico';

import type { PasoAtipicos, PasoVinculos } from '@/lib/likida/peajes/conciliar_completo';

export type ResumenCruce = {
  total: number;
  cuadra: number;
  noCuadra: number;
  sinContraparte: number;
  noEscritas: number;
  /** El cruce por caseta con el GPS (0375). Ausentes en corridas anteriores. */
  gpsConfirma?: number;
  gpsNoCoincide?: number;
  gpsSinDatos?: number;
  /** B3: los otros dos pasos de «Conciliar» y si corrieron. */
  atipicos?: PasoAtipicos;
  vinculos?: PasoVinculos;
};
export type EstadoConciliar = { error?: string; resumen?: ResumenCruce } | null;
export type AccionConciliar = (prev: EstadoConciliar, fd: FormData) => Promise<EstadoConciliar>;

/**
 * «Conciliar» con confirmación en dos pasos — el mismo patrón que el barrido
 * (`controles.tsx`) y por la misma razón: re-corre el cruce COMPLETO del
 * desglose contra los gastos de caseta de hoy y reescribe las tres cubetas,
 * y un botón que reescribe de un clic es un accidente esperando turno. El
 * acuse dice lo que quedó EN LA BASE, incluidas las líneas que no se
 * pudieron escribir.
 */
export function BotonConciliar({ conciliar, desgloseId }: {
  conciliar: AccionConciliar;
  desgloseId: string;
}) {
  const { t: tx } = useT('agentes', agentesEs);
  const [estado, accion] = useActionState(conciliar, null);
  const [confirmando, setConfirmando] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (estado?.resumen) router.refresh();
  }, [estado, router]);

  const r = estado?.resumen;

  return (
    <div className="rv-pj-control">
      {confirmando ? (
        <form action={accion} onSubmit={() => setConfirmando(false)} className="rv-pj-confirmar">
          <input type="hidden" name="desglose" value={desgloseId} />{ricoT(tx('rest.e0_re_cruzar_el_desglose_completo'), { e0: (c) => <span className="rv-pj-sub">{c}</span> })}<BotonConfirmar />
          <Boton variante="ghost" tamano="sm" onClick={() => setConfirmando(false)}>{tx('cobranza.controles.cancelar')}</Boton>
        </form>
      ) : (
        <Boton title={tx('rest.volver_a_cruzar_todas_las_lineas')} variante="secondary" tamano="sm" onClick={() => setConfirmando(true)} icono={<Icono icono={RefreshCw} tam={14} />}>{tx('rest.conciliar')}</Boton>
      )}

      {estado?.error && <p className="rv-pj-sub rv-pj-malo" role="alert">{estado.error}</p>}
      {r && !confirmando && (
        <p className="rv-pj-sub" role="status">{tx('rest.cruce')}{' '}<strong className="rv-ag-num">{r.total}</strong>{' '}{tx('rest.lineas')}{' '}<strong className="rv-ag-num">{r.cuadra}</strong> cuadran,{' '}
          <span className="rv-ag-num">{r.noCuadra}</span>{' '}{tx('rest.con_discrepancia')}{' '}<span className="rv-ag-num">{r.sinContraparte}</span>{' '}{tx('rest.sin_contraparte')}{r.gpsConfirma !== undefined && (
            <>{tx('rest.gps')}{' '}<span className="rv-ag-num">{r.gpsConfirma}</span> confirman, <span className="rv-ag-num">{r.gpsNoCoincide ?? 0}</span>{' '}{tx('rest.no_coinciden')}{' '}<span className="rv-ag-num">{r.gpsSinDatos ?? 0}</span>{' '}{tx('rest.sin_datos')}</>
          )}
          {r.noEscritas > 0 && (
            <span className="rv-pj-malo">{tx('rest.no_se_pudieron_escribir_vuelve_a', { noEscritas: r.noEscritas })}</span>
          )}.
        </p>
      )}
      {r && !confirmando && <AcusePasos atipicos={r.atipicos} vinculos={r.vinculos} />}
    </div>
  );
}

/** Qué pasó con los cruces inusuales y con el vínculo a viajes: corrió, está apagado o no se pudo. Nunca se calla. */
export function AcusePasos({ atipicos: a, vinculos: v }: Pick<ResumenCruce, 'atipicos' | 'vinculos'>) {
  const { t: tx } = useT('agentes', agentesEs);
  const malo = (e: string) => (e === 'fallo' || e === 'sin_tiempo' ? 'rv-pj-sub rv-pj-malo' : 'rv-pj-sub');
  return (
    <>
      {a && <p className={malo(a.estado)}>{a.estado === 'ok' ? tx('pjp.re.inusuales_ok', { n: numero(a.hallazgos), nuevos: numero(a.nuevos) }) : tx(`pjp.re.inusuales_${a.estado}`)}</p>}
      {v && (
        <p className={malo(v.estado)}>{v.estado === 'ok'
          ? tx('pjp.re.viajes_ok', { ligados: numero(v.ligados), ambiguos: numero(v.ambiguos), conflictos: numero(v.conflictos), sinViaje: numero(v.sinViaje), sinUnidad: numero(v.sinUnidad) })
          : tx(`pjp.re.viajes_${v.estado}`)}</p>
      )}
    </>
  );
}

function BotonConfirmar() {
  const { t: tx } = useT('agentes', agentesEs);
  const { pending } = useFormStatus();
  return (
    <Boton type="submit" variante="primary" tamano="sm" loading={pending} icono={<Icono icono={RefreshCw} tam={14} />}>
      {pending ? 'Cruzando…' : tx('rest.si_cruzar')}
    </Boton>
  );
}
